import { validGroup, validPerson } from '../lib/core.js';
import { requireAccess, rejectCrossOrigin } from '../lib/auth.js';
import { addMember, removeMember, getGroupData, json, requireStorage } from '../lib/server.js';

export async function POST(request) {
  const authError = requireAccess(request);
  if (authError) return authError;
  const originError = rejectCrossOrigin(request);
  if (originError) return originError;
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
  const { group, name, action } = body || {};
  if (!validGroup(group) || !validPerson(name) || !['add', 'remove'].includes(action)) {
    return json({ error: 'Enter a valid name (32 characters maximum).' }, 400);
  }
  const storageError = requireStorage();
  if (storageError) return storageError;
  try {
    if (action === 'add') await addMember(group, name);
    else await removeMember(group, name);
    return json(await getGroupData(group));
  } catch (error) {
    if (!error.code) console.error('member update failed', error);
    return json({ error: error.code ? error.message : 'Could not update this group right now.' }, error.code || 503);
  }
}
