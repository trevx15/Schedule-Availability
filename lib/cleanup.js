import { GROUPS, validAvailabilityDate } from './core.js';
import { databaseKeys, redis } from './server.js';

export const RETENTION_DAYS = 30;
export const RETENTION_TIME_ZONE = 'America/Chicago';
const DELETE_BATCH_SIZE = 100;

// Calculate an entire calendar-day cutoff in the schedule's Central time zone.
// A mark dated exactly 30 days ago is retained; older dates are removed.
export function retentionCutoff(now = new Date()) {
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: RETENTION_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now);
  const fields = Object.fromEntries(formatted.map(part => [part.type, part.value]));
  const midnightUtc = Date.UTC(Number(fields.year), Number(fields.month) - 1, Number(fields.day));
  return new Date(midnightUtc - RETENTION_DAYS * 86400000).toISOString().slice(0, 10);
}

// Upstash may return a flat [field, value, ...] array or a key/value object.
// Invalid or unrelated Redis fields are left alone, even if they look old.
export function expiredMarkFields(raw, cutoff) {
  const keys = Array.isArray(raw)
    ? raw.filter((_, index) => index % 2 === 0)
    : raw && typeof raw === 'object' ? Object.keys(raw) : [];
  return keys.filter(key => {
    if (typeof key !== 'string') return false;
    const parts = key.split('|');
    return parts.length === 3 && parts[2].length > 0 &&
      parts[0] < cutoff && validAvailabilityDate(parts[0], parts[1]);
  });
}

export async function cleanupExpiredMarks(now = new Date(), redisClient = redis) {
  const cutoff = retentionCutoff(now);
  const deletedByGroup = {};
  for (const group of Object.keys(GROUPS)) {
    const marksKey = databaseKeys(group).marks;
    const expired = expiredMarkFields(await redisClient('HGETALL', marksKey), cutoff);
    let deleted = 0;
    for (let i = 0; i < expired.length; i += DELETE_BATCH_SIZE) {
      const fields = expired.slice(i, i + DELETE_BATCH_SIZE);
      const count = await redisClient('HDEL', marksKey, ...fields);
      if (!Number.isInteger(count) || count < 0) throw new Error('Unexpected Redis delete result');
      deleted += count;
    }
    deletedByGroup[group] = deleted;
  }
  return {
    cutoff,
    retentionDays: RETENTION_DAYS,
    deletedByGroup,
    totalDeleted: Object.values(deletedByGroup).reduce((total, n) => total + n, 0)
  };
}
