import assert from 'node:assert/strict';
import test from 'node:test';
import { FIRST_DATE, GROUPS, validGroup, validAvailabilityDate, slotsOn, validPerson, markKey } from '../lib/core.js';
import { isCloudReady, getGroupData } from '../lib/server.js';
import * as statusApi from '../api/status.js';
import * as groupApi from '../api/group.js';
import * as markApi from '../api/mark.js';
import * as memberApi from '../api/member.js';

const url = (path) => `https://common-time.example${path}`;
const request = (path, method = 'GET', data) => new Request(url(path), {
  method,
  headers: { 'Content-Type': 'application/json' },
  ...(data ? { body: JSON.stringify(data) } : {})
});

function fakeRedis() {
  const hashes = new Map();
  const sets = new Map();
  const commands = [];
  return {
    commands,
    fetch: async (_url, options) => {
      const [cmd, key, ...params] = JSON.parse(options.body);
      commands.push([cmd, key, ...params]);
      let result;
      switch (cmd) {
        case 'SMEMBERS': result = Array.from(sets.get(key) || []); break;
        case 'SADD': {
          if (!sets.has(key)) sets.set(key, new Set());
          const countBefore = sets.get(key).size;
          sets.get(key).add(params[0]);
          result = sets.get(key).size - countBefore;
          break;
        }
        case 'SREM': { result = (sets.get(key) || new Set()).delete(params[0]) ? 1 : 0; break; }
        case 'HGETALL': {
          const value = hashes.get(key) || new Map();
          result = Array.from(value.entries()).flat();
          break;
        }
        case 'HSET': {
          if (!hashes.has(key)) hashes.set(key, new Map());
          hashes.get(key).set(params[0], params[1]);
          result = 1; break;
        }
        case 'HDEL': {
          result = 0;
          for (const field of params) if ((hashes.get(key) || new Map()).delete(field)) result++;
          break;
        }
        default: throw new Error(`Unexpected command ${cmd}`);
      }
      return Response.json({ result });
    }
  };
}

test('calendar rules preserve the original spreadsheet', () => {
  assert.equal(FIRST_DATE, '2026-11-14');
  assert.deepEqual(GROUPS['the-boys'].defaults, ['Trevor', 'Gavin', 'Blake', 'Aaron']);
  assert.equal(GROUPS['the-boys'].label, 'The Boys');
  assert.equal(GROUPS['small-group'].label, 'Small Group');
  assert.equal(GROUPS['the-girls'].label, 'The Girls');
  assert.deepEqual(Object.keys(GROUPS), ['the-boys', 'small-group', 'the-girls']);
  for (const id of Object.keys(GROUPS)) {
    assert.equal(validGroup(id), true);
    assert.equal(GROUPS[id].id, id);
  }
  for (const legacy of ['friends', 'small', 'girls']) assert.equal(validGroup(legacy), false);
  assert.deepEqual(GROUPS['small-group'].defaults, ['Hartmans', 'Bowsers', 'Mitchells', 'Andersons']);
  assert.deepEqual(GROUPS['the-girls'].defaults, ['Sophie', 'Hannah', 'Kate', 'Maddie']);
  assert.deepEqual(slotsOn('2026-11-14'), ['Morning', 'Afternoon', 'Evening']);
  assert.deepEqual(slotsOn('2026-11-15'), ['Morning', 'Afternoon', 'Evening']);
  assert.deepEqual(slotsOn('2026-11-16'), ['Evening']);
  assert.equal(validAvailabilityDate('2026-11-16', 'Morning'), false);
  assert.equal(validAvailabilityDate('2026-11-16', 'Evening'), true);
  assert.equal(validAvailabilityDate('2026-11-13', 'Evening'), false);
  assert.equal(validAvailabilityDate('2026-02-31', 'Evening'), false);
  assert.equal(validPerson('Alice'), true);
  assert.equal(validPerson('Anything|bad'), false);
  assert.equal(markKey('2026-11-14', 'Morning', 'Trevor'), '2026-11-14|Morning|Trevor');
});

test('without a database, the website is a no-account local preview', async () => {
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.KV_REST_API_URL;
  delete process.env.KV_REST_API_TOKEN;
  assert.equal(isCloudReady(), false);
  const response = await statusApi.GET();
  assert.deepEqual(await response.json(), { mode: 'local' });
  assert.equal((await groupApi.GET(request('/api/group?group=the-boys'))).status, 503);
});

test('any visitor can read and edit all three separate groups without login or password', async () => {
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-redis.invalid';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-token';
  const oldFetch = globalThis.fetch;
  const mock = fakeRedis();
  globalThis.fetch = mock.fetch;
  try {
    assert.equal(isCloudReady(), true);
    assert.deepEqual(await (await statusApi.GET()).json(), { mode: 'cloud' });

    // No cookies, usernames, headers, site passwords, or authorization screens.
    const boysResponse = await groupApi.GET(request('/api/group?group=the-boys'));
    assert.equal(boysResponse.status, 200);
    const initial = await boysResponse.json();
    assert.deepEqual(initial.members, GROUPS['the-boys'].defaults);
    assert.deepEqual(initial.marks, {});
    const smallResponse = await groupApi.GET(request('/api/group?group=small-group'));
    assert.equal(smallResponse.status, 200);
    assert.deepEqual((await smallResponse.json()).members, GROUPS['small-group'].defaults);
    const girlsResponse = await groupApi.GET(request('/api/group?group=the-girls'));
    assert.equal(girlsResponse.status, 200);
    assert.deepEqual((await girlsResponse.json()).members, GROUPS['the-girls'].defaults);

    let response = await markApi.POST(request('/api/mark', 'POST', {
      group: 'the-boys', date: '2026-11-14', slot: 'Morning', member: 'Trevor', available: true
    }));
    assert.equal(response.status, 200);
    assert.equal((await getGroupData('the-boys')).marks['2026-11-14|Morning|Trevor'], true);
    // A different visitor can clear the X (same request, no login).
    response = await markApi.POST(request('/api/mark', 'POST', {
      group: 'the-boys', date: '2026-11-14', slot: 'Morning', member: 'Trevor', available: false
    }));
    assert.equal(response.status, 200);
    assert.equal((await getGroupData('the-boys')).marks['2026-11-14|Morning|Trevor'], undefined);

    const invalid = await markApi.POST(request('/api/mark', 'POST', {
      group: 'the-boys', date: '2026-11-16', slot: 'Morning', member: 'Trevor', available: true
    }));
    assert.equal(invalid.status, 400);
    assert.equal((await memberApi.POST(request('/api/member', 'POST', {
      group: 'the-boys', name: 'Trevor', action: 'remove'
    }))).status, 400);

    const added = await memberApi.POST(request('/api/member', 'POST', {
      group: 'small-group', name: 'Alex', action: 'add'
    }));
    assert.equal(added.status, 200);
    assert.deepEqual((await added.json()).members, [...GROUPS['small-group'].defaults, 'Alex']);
    const duplicate = await memberApi.POST(request('/api/member', 'POST', {
      group: 'small-group', name: 'alex', action: 'add'
    }));
    assert.equal(duplicate.status, 409);

    assert.equal((await markApi.POST(request('/api/mark', 'POST', {
      group: 'small-group', date: '2026-11-14', slot: 'Evening', member: 'Alex', available: true
    }))).status, 200);
    assert.equal((await getGroupData('small-group')).marks['2026-11-14|Evening|Alex'], true);
    assert.equal((await getGroupData('the-boys')).marks['2026-11-14|Evening|Alex'], undefined);
    assert.equal((await memberApi.POST(request('/api/member', 'POST', {
      group: 'small-group', name: 'Alex', action: 'remove'
    }))).status, 200);
    assert.deepEqual((await getGroupData('small-group')).marks, {});
    assert.equal((await markApi.POST(request('/api/mark', 'POST', {
      group: 'the-girls', date: '2026-11-14', slot: 'Evening', member: 'Sophie', available: true
    }))).status, 200);
    assert.equal((await getGroupData('the-girls')).marks['2026-11-14|Evening|Sophie'], true);
    assert.equal((await getGroupData('the-boys')).marks['2026-11-14|Evening|Sophie'], undefined);
    assert.equal((await getGroupData('small-group')).marks['2026-11-14|Evening|Sophie'], undefined);
    assert.ok(mock.commands.length > 8);
  } finally {
    globalThis.fetch = oldFetch;
  }
});
