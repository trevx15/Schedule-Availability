import { createHash, timingSafeEqual } from 'node:crypto';
import { cleanupExpiredMarks } from '../../lib/cleanup.js';
import { json, requireStorage } from '../../lib/server.js';

function authorizedCron(request) {
  const secret = process.env.CRON_SECRET || '';
  if (secret.length < 32) return false;
  const supplied = request.headers.get('authorization') || '';
  const expected = createHash('sha256').update(`Bearer ${secret}`).digest();
  const received = createHash('sha256').update(supplied).digest();
  return timingSafeEqual(expected, received);
}

export async function GET(request) {
  if (!process.env.CRON_SECRET || process.env.CRON_SECRET.length < 32) {
    return json({ error: 'Cleanup requires a configured CRON_SECRET.' }, 503);
  }
  if (!authorizedCron(request)) return json({ error: 'Unauthorized.' }, 401);
  const storageError = requireStorage();
  if (storageError) return storageError;
  try {
    return json({ ok: true, ...(await cleanupExpiredMarks()) });
  } catch (error) {
    console.error('Expired-availability cleanup failed', error);
    return json({ error: 'Could not finish the scheduled cleanup.' }, 503);
  }
}
