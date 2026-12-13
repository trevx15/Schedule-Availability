import { markKey, validAvailabilityDate, validGroup } from '../lib/core.js';
import { requireAccess, rejectCrossOrigin } from '../lib/auth.js';
import { databaseKeys, getGroupData, json, redis, requireStorage } from '../lib/server.js';

export async function POST(request) {
  const authError = requireAccess(request);
  if (authError) return authError;
  const originError = rejectCrossOrigin(request);
  if (originError) return originError;
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
  const { group, date, slot, member, available } = body || {};
  if (!validGroup(group) || !validAvailabilityDate(date, slot) || typeof member !== 'string' || typeof available !== 'boolean') {
    return json({ error: 'Invalid availability selection.' }, 400);
  }
  const storageError = requireStorage();
  if (storageError) return storageError;
  try {
    const { members } = await getGroupData(group);
    if (!members.includes(member)) return json({ error: 'That person is not a member of this group.' }, 400);
    const key = markKey(date, slot, member);
    if (available) await redis('HSET', databaseKeys(group).marks, key, '1');
    else await redis('HDEL', databaseKeys(group).marks, key);
    return json({ ok: true, date, slot, member, available });
  } catch (error) {
    console.error('mark failed', error);
    return json({ error: 'Could not save the change. Please retry.' }, 503);
  }
}
