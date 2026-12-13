import assert from 'node:assert/strict';
import test from 'node:test';
import { retentionCutoff, expiredMarkFields, cleanupExpiredMarks } from '../lib/cleanup.js';
import { GET } from '../api/cron/cleanup.js';

function sampleRedis() {
  const groups=['the-boys','small-group','the-girls'];
  const hashes=new Map(groups.map(group=>[`common-time:v2:${group}:marks`,new Map([
    ['2026-11-14|Morning|Hartmans','1'],
    ['2026-11-15|Evening|Hartmans','1'],
    ['2026-12-14|Evening|Hartmans','1'],
    ['2026-12-20|Morning|Hartmans','1'],
    ['invalid|junk|entry','1']
  ])]));
  const calls=[];
  async function redis(...command) {
    const [op,key,...args]=command;
    calls.push(command);
    if (op==='HGETALL')return [...hashes.get(key).entries()].flat();
    if (op==='HDEL'){let total=0;for(const field of args) if(hashes.get(key).delete(field))total++;return total;}
    throw Error('Unexpected Redis op '+op);
  }
  return {hashes,calls,redis};
}

test('retains the full 30-day window in Central time and handles daylight saving time',()=>{
  assert.equal(retentionCutoff(new Date('2026-12-15T12:00:00Z')),'2026-11-15');
  assert.equal(retentionCutoff(new Date('2026-12-15T02:00:00Z')),'2026-11-14');
  assert.equal(retentionCutoff(new Date('2027-03-15T09:00:00Z')),'2027-02-13');
});

test('only valid past availability fields are expired',()=>{
  const fields=['2026-11-14|Morning|Hartmans','2026-11-15|Evening|Hartmans',
    '2026-12-15|Evening|Hartmans','2026-02-31|Morning|Hartmans',
    '2026-11-14|Wrong|Hartmans','garbage','2026-11-14|Morning|'];
  assert.deepEqual(expiredMarkFields(fields.flatMap(x=>[x,'1']),'2026-11-15'), ['2026-11-14|Morning|Hartmans']);
  assert.deepEqual(expiredMarkFields(Object.fromEntries(fields.map(x=>[x,'1'])),'2026-11-15'),['2026-11-14|Morning|Hartmans']);
  assert.deepEqual(expiredMarkFields(null,'2026-11-15'),[]);
});

test('daily cleanup deletes only older than 30 days, preserving future marks and all group keys',async()=>{
  const fixture=sampleRedis();
  const summary=await cleanupExpiredMarks(new Date('2026-12-15T12:00:00Z'), fixture.redis);
  assert.equal(summary.cutoff,'2026-11-15');
  assert.equal(summary.totalDeleted,3);
  assert.deepEqual(summary.deletedByGroup,{'the-boys':1,'small-group':1,'the-girls':1});
  for(const hash of fixture.hashes.values()){
    assert.equal(hash.has('2026-11-14|Morning|Hartmans'),false);
    assert.equal(hash.has('2026-11-15|Evening|Hartmans'),true);
    assert.equal(hash.has('2026-12-14|Evening|Hartmans'),true);
    assert.equal(hash.has('2026-12-20|Morning|Hartmans'),true);
    assert.equal(hash.has('invalid|junk|entry'),true);
  }
  assert.equal(fixture.calls.every(x=>x[1].startsWith('common-time:v2:')&&x[1].endsWith(':marks')),true);
  assert.equal((await cleanupExpiredMarks(new Date('2026-12-15T12:00:00Z'),fixture.redis)).totalDeleted,0);
});

test('cleanup endpoint fails closed without cron secret and rejects unauthorized calls',async()=>{
  delete process.env.CRON_SECRET;
  let response=await GET(new Request('https://common.test/api/cron/cleanup'));
  assert.equal(response.status,503);
  process.env.CRON_SECRET='this-is-a-very-long-unique-cron-secret-1234567890';
  response=await GET(new Request('https://common.test/api/cron/cleanup'));
  assert.equal(response.status,401);
  response=await GET(new Request('https://common.test/api/cron/cleanup',{headers:{authorization:'Bearer wrong'}}));
  assert.equal(response.status,401);
  delete process.env.CRON_SECRET;
});
