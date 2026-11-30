import { GROUPS, MAX_PEOPLE, normalizePerson } from './core.js';

const DB_PREFIX = 'common-time:v2';


function redisConfig() {
  return {
    url: process.env.UPSTASH_REDIS_REST_URL
      || process.env.KV_REST_API_URL
      || process.env.UPSTASH_REDIS_REST_KV_REST_API_URL
      || '',
    token: process.env.UPSTASH_REDIS_REST_TOKEN
      || process.env.KV_REST_API_TOKEN
      || process.env.UPSTASH_REDIS_REST_KV_REST_API_TOKEN
      || ''
  };
}


export function isCloudReady() {
  const { url, token } = redisConfig();
  return Boolean(url && token);
}

export async function redis(...command) {
  if (!isCloudReady()) throw new Error('Shared storage is not configured');
  const { url, token } = redisConfig();
  const response = await fetch(url.replace(/\/$/, ''), {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    cache: 'no-store',
    signal: AbortSignal.timeout(9000)
  });
  if (!response.ok) throw new Error(`Storage request failed (${response.status})`);
  const parsed = await response.json();
  if (parsed.error) throw new Error(`Storage error: ${parsed.error}`);
  return parsed.result;
}

export function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0', ...headers } });
}

export function requireStorage() {
  if (!isCloudReady()) return json({ error: 'Shared storage is not configured; this site is in single-device preview mode.' }, 503);
  return null;
}

export function databaseKeys(group) {
  return { members: `${DB_PREFIX}:${group}:members`, marks: `${DB_PREFIX}:${group}:marks` };
}

function hashResultToMap(result) {
  if (!result) return {};
  if (Array.isArray(result)) {
    const obj = {};
    for (let i = 0; i + 1 < result.length; i += 2) obj[result[i]] = result[i + 1];
    return obj;
  }
  if (typeof result === 'object') return result;
  return {};
}

export async function getGroupData(group) {
  const keys = databaseKeys(group);
  const [membersResult, marksResult] = await Promise.all([
    redis('SMEMBERS', keys.members), redis('HGETALL', keys.marks)
  ]);
  const defaults = GROUPS[group].defaults;
  const extra = (Array.isArray(membersResult) ? membersResult : [])
    .filter((name) => !defaults.some((preset) => preset.toLowerCase() === String(name).toLowerCase()))
    .sort((a, b) => a.localeCompare(b));
  const members = [...defaults, ...extra];
  const rawMarks = hashResultToMap(marksResult);
  const validNames = new Set(members);
  const marks = {};
  for (const [key, value] of Object.entries(rawMarks)) {
    const parts = key.split('|');
    if (parts.length === 3 && validNames.has(parts[2]) && value !== null && value !== '0') marks[key] = true;
  }
  return { group, members, marks };
}

export async function addMember(group, input) {
  const name = normalizePerson(input);
  const { members } = await getGroupData(group);
  if (members.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
    throw Object.assign(new Error('That person is already in this group.'), { code: 409 });
  }
  if (members.length >= MAX_PEOPLE) throw Object.assign(new Error(`Each group supports up to ${MAX_PEOPLE} people.`), { code: 400 });
  await redis('SADD', databaseKeys(group).members, name);
  return name;
}

export async function removeMember(group, input) {
  const name = normalizePerson(input);
  if (GROUPS[group].defaults.some((person) => person.toLowerCase() === name.toLowerCase())) {
    throw Object.assign(new Error('The original four people are fixed in this group.'), { code: 400 });
  }
  const { members, marks } = await getGroupData(group);
  const exact = members.find((person) => person.toLowerCase() === name.toLowerCase());
  if (!exact) throw Object.assign(new Error('Person not found.'), { code: 404 });
  const keys = databaseKeys(group);
  await redis('SREM', keys.members, exact);
  const toRemove = Object.keys(marks).filter((mark) => mark.endsWith(`|${exact}`));
  // Remove availability entries too, so re-adding a name does not revive old entries.
  for (let i = 0; i < toRemove.length; i += 100) {
    await redis('HDEL', keys.marks, ...toRemove.slice(i, i + 100));
  }
}
