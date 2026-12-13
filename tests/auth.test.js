import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accessMode, COOKIE_NAME, SESSION_TTL_SECONDS, cookieHeader, clearCookieHeader,
  issueToken, verifyToken, validPassphrase, sessionFromRequest, requireAccess, sameOrigin
} from '../lib/auth.js';
import { POST as logIn } from '../api/auth/login.js';
import { POST as logOut } from '../api/auth/logout.js';
import { GET as groupGET } from '../api/group.js';
import { POST as markPOST } from '../api/mark.js';

const site = 'https://commontime.test';
const phrase = 'a shared passphrase for friends';
const signingSecret = 'abcdef0123456789'.repeat(5);

function configure() {
  process.env.COMMON_TIME_ACCESS_PASSPHRASE = phrase;
  process.env.COMMON_TIME_SESSION_SECRET = signingSecret;
}

function cleanup() {
  delete process.env.COMMON_TIME_ACCESS_PASSPHRASE;
  delete process.env.COMMON_TIME_SESSION_SECRET;
}

function request(path, method = 'GET', body, extraHeaders = {}) {
  return new Request(site + path, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json', origin: site } : {}),
      ...extraHeaders
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
}

function fakeRedis() {
  const counts = new Map();
  const hashes = new Map();
  const commands = [];
  return {
    commands,
    async fetch(_url, options) {
      const [name, key, ...args] = JSON.parse(options.body);
      commands.push([name, key, ...args]);
      let result = 1;
      if (name === 'INCR') {
        result = (counts.get(key) || 0) + 1;
        counts.set(key, result);
      } else if (name === 'EXPIRE') result = 1;
      else if (name === 'SMEMBERS') result = [];
      else if (name === 'HGETALL') result = Array.from((hashes.get(key) || new Map()).entries()).flat();
      else if (name === 'HSET') {
        if (!hashes.has(key)) hashes.set(key, new Map());
        hashes.get(key).set(args[0], args[1]);
      } else if (name === 'HDEL') result = (hashes.get(key) || new Map()).delete(args[0]) ? 1 : 0;
      else throw new Error('Unexpected Redis command: ' + name);
      return Response.json({ result });
    }
  };
}

test('authentication remains unconfigured until Vercel secrets are supplied', () => {
  cleanup();
  assert.equal(accessMode(), 'disabled');
  assert.equal(requireAccess(request('/api/group?group=small-group')), null);
  process.env.COMMON_TIME_ACCESS_PASSPHRASE = phrase;
  assert.equal(accessMode(), 'invalid');
  assert.equal(requireAccess(request('/api/group?group=small-group')).status, 503);
  cleanup();
});

test('90-day cookie is signed, secure, renewable, and revoked on credential change', () => {
  configure();
  try {
    const at = 1810000000;
    const token = issueToken(at);
    assert.equal(SESSION_TTL_SECONDS, 90 * 24 * 60 * 60);
    assert.equal(verifyToken(token, at + 30).renew, false);
    assert.equal(verifyToken(token, at + 86401).renew, true);
    assert.equal(verifyToken(token, at + SESSION_TTL_SECONDS), null);
    assert.equal(verifyToken(token + 'tampered', at + 60), null);
    assert.equal(validPassphrase(phrase), true);
    assert.equal(validPassphrase('wrong passphrase'), false);
    const header = cookieHeader(token);
    assert.match(header, /Max-Age=7776000/);
    assert.match(header, /HttpOnly/);
    assert.match(header, /Secure/);
    assert.match(header, /SameSite=Lax/);
    assert.match(header, /Path=\//);
    assert.equal(header.includes(phrase), false);
    const cookie = header.split(';')[0];
    assert.ok(cookie.startsWith(COOKIE_NAME + '='));
    const recognized = sessionFromRequest(request('/', 'GET', undefined, {cookie}), at + 20);
    assert.ok(recognized);
    assert.match(clearCookieHeader(), /Max-Age=0/);
    process.env.COMMON_TIME_ACCESS_PASSPHRASE = phrase + ' changed';
    assert.equal(verifyToken(token, at + 30), null);
  } finally { cleanup(); }
});

test('cross-origin requests are rejected', () => {
  const valid = request('/api/auth/login', 'POST', {passphrase:phrase});
  const wrong = request('/api/auth/login', 'POST', {passphrase:phrase}, {origin:'https://other.example'});
  assert.equal(sameOrigin(valid), true);
  assert.equal(sameOrigin(wrong), false);
});

test('passphrase is required for the real API and successful login permits the existing schedule', async () => {
  configure();
  process.env.UPSTASH_REDIS_REST_URL = 'https://fake-redis.test';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-db-token';
  const mock = fakeRedis(), realFetch = globalThis.fetch;
  globalThis.fetch = mock.fetch;
  try {
    let response = await groupGET(request('/api/group?group=small-group'));
    assert.equal(response.status, 401);
    const login = await logIn(request('/api/auth/login', 'POST', {passphrase:phrase}));
    assert.equal(login.status, 200);
    const setCookie = login.headers.get('set-cookie');
    assert.ok(setCookie);
    const cookie = setCookie.split(';')[0];
    const headers = {cookie};
    response = await groupGET(request('/api/group?group=small-group','GET',undefined,headers));
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).members, ['Hartmans','Bowsers','Mitchells','Andersons']);
    response = await markPOST(request('/api/mark','POST',{
      group:'small-group',date:'2026-12-14',slot:'Evening',member:'Hartmans',available:true
    }));
    assert.equal(response.status, 401);
    response = await markPOST(request('/api/mark','POST',{
      group:'small-group',date:'2026-12-14',slot:'Evening',member:'Hartmans',available:true
    },headers));
    assert.equal(response.status, 200);
    assert.equal(mock.commands.some(c=>c[0]==='HSET'&&c[1]==='common-time:v2:small-group:marks'),true);
    const loggedOut = logOut(request('/api/auth/logout','POST',{},headers));
    assert.equal(loggedOut.status, 200);
    assert.match(loggedOut.headers.get('set-cookie'), /Max-Age=0/);
  } finally {
    globalThis.fetch = realFetch;
    cleanup();
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  }
});

test('incorrect login is refused and brute-force attempts are rate limited', async () => {
  configure();
  process.env.UPSTASH_REDIS_REST_URL = 'https://fake-redis.test';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-db-token';
  const mock = fakeRedis(), realFetch = globalThis.fetch;
  globalThis.fetch = mock.fetch;
  try {
    for (let i=0; i<8; i++) {
      const result = await logIn(request('/api/auth/login','POST',{passphrase:'incorrect passphrase'}));
      assert.equal(result.status, 401);
    }
    const blocked = await logIn(request('/api/auth/login','POST',{passphrase:phrase}));
    assert.equal(blocked.status, 429);
    assert.equal(mock.commands.some(x=>x[0]==='EXPIRE'&&x[2]===900),true);
  } finally {
    globalThis.fetch = realFetch;
    cleanup();
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  }
});
