import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Shared-site access only. Does not change any of the existing availability keys.
export const COOKIE_NAME = '__Host-ct_session';
export const SESSION_TTL_SECONDS = 90 * 24 * 60 * 60;
const RENEW_AFTER_SECONDS = 24 * 60 * 60;

export function accessMode() {
  const phrase = process.env.COMMON_TIME_ACCESS_PASSPHRASE || '';
  const secret = process.env.COMMON_TIME_SESSION_SECRET || '';
  if (!phrase && !secret) return 'disabled'; // Preserve the working site until configured in Vercel.
  if (phrase.length < 12 || secret.length < 32) return 'invalid';
  return 'enabled';
}

function signatureKey() {
  const secret = process.env.COMMON_TIME_SESSION_SECRET;
  const phrase = process.env.COMMON_TIME_ACCESS_PASSPHRASE;
  // Changing either Vercel variable immediately invalidates old sessions.
  return createHmac('sha256', secret).update('common-time-session-v1\0').update(phrase).digest();
}

function sign(body) {
  return createHmac('sha256', signatureKey()).update(body).digest('hex');
}

export function validPassphrase(input) {
  if (accessMode() !== 'enabled' || typeof input !== 'string') return false;
  const candidate = createHash('sha256').update(input, 'utf8').digest();
  const expected = createHash('sha256').update(process.env.COMMON_TIME_ACCESS_PASSPHRASE, 'utf8').digest();
  return timingSafeEqual(candidate, expected);
}

export function issueToken(now = Math.floor(Date.now() / 1000)) {
  if (accessMode() !== 'enabled') throw new Error('Access protection is not configured');
  const body = ['v1', now, now + SESSION_TTL_SECONDS, randomBytes(16).toString('base64url')].join('.');
  return body + '.' + sign(body);
}

export function verifyToken(token, now = Math.floor(Date.now() / 1000)) {
  if (accessMode() !== 'enabled' || typeof token !== 'string') return null;
  const match = /^v1\.(\d{10,11})\.(\d{10,11})\.([A-Za-z0-9_-]{20,32})\.([a-f0-9]{64})$/.exec(token);
  if (!match) return null;
  const issued = Number(match[1]);
  const expires = Number(match[2]);
  if (!Number.isSafeInteger(issued) || !Number.isSafeInteger(expires) ||
      issued > now + 300 || expires <= now ||
      expires - issued !== SESSION_TTL_SECONDS) return null;
  const body = token.slice(0, token.lastIndexOf('.'));
  const actual = Buffer.from(match[4], 'hex');
  const expected = Buffer.from(sign(body), 'hex');
  if (!timingSafeEqual(actual, expected)) return null;
  return { issued, expires, renew: now - issued >= RENEW_AFTER_SECONDS };
}

export function getCookie(request) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const ix = part.indexOf('=');
    if (ix > -1 && part.slice(0, ix).trim() === COOKIE_NAME) return part.slice(ix + 1).trim();
  }
  return '';
}

export function cookieHeader(token) {
  return COOKIE_NAME + '=' + token + '; Max-Age=' + SESSION_TTL_SECONDS +
    '; Path=/; Secure; HttpOnly; SameSite=Lax';
}

export function clearCookieHeader() {
  return COOKIE_NAME + '=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax';
}

export function sessionFromRequest(request, now = Math.floor(Date.now() / 1000)) {
  return verifyToken(getCookie(request), now);
}

export function sameOrigin(request) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  return (!origin || origin === new URL(request.url).origin) && site !== 'cross-site';
}

function jsonError(error, status) {
  return Response.json({ error }, { status, headers: {
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff'
  } });
}

// Every API uses this as a second access check, independent of middleware.
export function requireAccess(request) {
  const mode = accessMode();
  if (mode === 'disabled') return null;
  if (mode === 'invalid') return jsonError('Site access is not configured correctly.', 503);
  if (!request || !sessionFromRequest(request)) return jsonError('Passphrase required.', 401);
  return null;
}

export function rejectCrossOrigin(request) {
  return sameOrigin(request) ? null : jsonError('Cross-origin requests are not accepted.', 403);
}

export function rateLimitKey(request) {
  const raw = request.headers.get('x-real-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const fingerprint = createHmac('sha256', process.env.COMMON_TIME_SESSION_SECRET)
    .update(raw.slice(0, 120)).digest('hex').slice(0, 32);
  return 'common-time:auth:attempts:v1:' + fingerprint;
}
