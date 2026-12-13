import { validGroup } from '../lib/core.js';
import { requireAccess } from '../lib/auth.js';
import { getGroupData, json, requireStorage } from '../lib/server.js';

export async function GET(request) {
  const authError = requireAccess(request);
  if (authError) return authError;
  const group = new URL(request.url).searchParams.get('group');
  if (!validGroup(group)) return json({ error: 'Unknown group.' }, 400);
  const storageError = requireStorage();
  if (storageError) return storageError;
  try {
    return json(await getGroupData(group));
  } catch (error) {
    console.error('group read failed', error);
    return json({ error: 'Could not load shared availability right now.' }, 503);
  }
}
