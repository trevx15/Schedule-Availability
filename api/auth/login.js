import {
  accessMode, cookieHeader, issueToken, validPassphrase, rejectCrossOrigin, rateLimitKey
} from '../../lib/auth.js';
import { redis } from '../../lib/server.js';

function json(data, status, headers = {}) {
  return Response.json(data, { status, headers: {
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    ...headers
  } });
}

export async function POST(request) {
  if (accessMode() !== 'enabled') {
    return json({ error: 'Passphrase protection has not been configured.' }, 503);
  }
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;
  if (!(request.headers.get('content-type') || '').startsWith('application/json')) {
    return json({ error: 'Invalid request.' }, 415);
  }
  const declaredSize = Number(request.headers.get('content-length') || 0);
  if (declaredSize > 4096) return json({ error: 'Request too large.' }, 413);

  let payload;
  try { payload = await request.json(); }
  catch { return json({ error: 'Invalid request.' }, 400); }
  if (typeof payload?.passphrase !== 'string' || payload.passphrase.length > 256) {
    return json({ error: 'Enter a valid passphrase.' }, 400);
  }

  // Limit online guessing. These keys are separate from availability records.
  try {
    const key = rateLimitKey(request);
    const attempts = Number(await redis('INCR', key));
    if (!Number.isSafeInteger(attempts)) throw new Error('Unexpected rate-limit result');
    if (attempts === 1) await redis('EXPIRE', key, 900);
    if (attempts > 8) {
      return json({ error: 'Too many attempts. Try again in 15 minutes.' }, 429, { 'Retry-After': '900' });
    }
  } catch (error) {
    console.error('Passphrase rate limiting unavailable', error);
    return json({ error: 'Sign-in temporarily unavailable. Please try again later.' }, 503);
  }

  if (!validPassphrase(payload.passphrase)) {
    return json({ error: 'Incorrect passphrase.' }, 401);
  }
  return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader(issueToken()) });
}
