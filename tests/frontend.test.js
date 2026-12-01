import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function appHarness(search = '') {
  const content = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', hidden: false, disabled: false, classList: { toggle() {} }, querySelector() { return element('internal'); } });
    return elements.get(id);
  };
  const context = vm.createContext({
    Intl, Date, URLSearchParams, Map, Set, Object, Number, String, Math, Boolean, encodeURIComponent,
    window: { location: { search } },
    document: { getElementById: element, querySelector: () => element('query'), querySelectorAll: () => [] },
    localStorage: { getItem: () => null, setItem: () => {} },
    console
  });
  // Test the browser's real calculation/rendering code without starting its fetch/DOM listeners.
  vm.runInContext(content.replace(/\ninit\(\);\s*$/, '\n') + `
    globalThis.testAPI = { state, markKey, addDays, localToday, slotsFor, matchingSlots, renderSchedule, renderSummary, thresholdFor, toggleMark };
  `, context);
  return { ...context.testAPI, element };
}

test('client calculates correct 3-of-4 yellow and 4-of-4 green summary cards', () => {
  const { state, markKey, addDays, localToday, slotsFor, renderSummary, renderSchedule, element } = appHarness();
  const date = addDays(localToday(), 3);
  const slot = slotsFor(date)[0];
  state.activeGroup = 'the-boys';
  state.loaded.add('the-boys');
  state.groups['the-boys'].marks[markKey(date, slot, 'Trevor')] = true;
  state.groups['the-boys'].marks[markKey(date, slot, 'Gavin')] = true;
  state.groups['the-boys'].marks[markKey(date, slot, 'Blake')] = true;
  renderSummary();
  assert.match(element('summaryContent').innerHTML, /summary-card/);
  assert.match(element('summaryContent').innerHTML, /3 OF 4/);
  assert.doesNotMatch(element('summaryContent').innerHTML, /summary-card all/);
  state.groups['the-boys'].marks[markKey(date, slot, 'Aaron')] = true;
  renderSummary();
  assert.match(element('summaryContent').innerHTML, /summary-card all/);
  assert.match(element('summaryContent').innerHTML, /4 OF 4/);
  renderSchedule();
  assert.match(element('scheduleContent').innerHTML, /data-member="Trevor"/);
  assert.match(element('scheduleContent').innerHTML, /data-member="Aaron"/);
  assert.match(element('scheduleContent').innerHTML, /Morning/);
  assert.match(element('scheduleContent').innerHTML, /Evening/);
});

test('small group opens by default and all three groups have their own four members', () => {
  const { state, renderSchedule, element, thresholdFor } = appHarness();
  assert.equal(state.activeGroup, 'small-group');
  assert.deepEqual(Array.from(state.groups['small-group'].members), ['Hartmans', 'Bowsers', 'Mitchells', 'Andersons']);
  assert.deepEqual(Array.from(state.groups['the-girls'].members), ['Sophie', 'Hannah', 'Kate', 'Maddie']);
  assert.deepEqual(Array.from(state.groups['the-boys'].members), ['Trevor', 'Gavin', 'Blake', 'Aaron']);
  state.loaded.add('small-group');
  renderSchedule();
  assert.match(element('scheduleContent').innerHTML, /data-member="Hartmans"/);
  assert.match(element('scheduleContent').innerHTML, /data-member="Andersons"/);
  state.activeGroup = 'the-girls';
  state.loaded.add('the-girls');
  renderSchedule();
  assert.match(element('scheduleContent').innerHTML, /data-member="Sophie"/);
  assert.match(element('scheduleContent').innerHTML, /data-member="Maddie"/);
  assert.doesNotMatch(element('scheduleContent').innerHTML, /data-member="Hartmans"/);
  assert.equal(thresholdFor(['Alice', 'Bob', 'Casey', 'Devon']), 3);
  assert.equal(thresholdFor(['Alice', 'Bob', 'Casey']), 3);
  assert.equal(appHarness('?group=the-boys').state.activeGroup, 'the-boys');
  assert.equal(appHarness('?group=the-girls').state.activeGroup, 'the-girls');
  assert.equal(appHarness('?group=invalid').state.activeGroup, 'small-group');
});


test('single tap adds an X, second tap clears it without a login', async () => {
  const { state, toggleMark, markKey } = appHarness();
  state.mode = 'local';
  state.activeGroup = 'the-boys';
  state.loaded.add('the-boys');
  const mark = { dataset: { date: '2026-11-14', slot: 'Morning', member: 'Trevor' } };
  await toggleMark(mark);
  assert.equal(state.groups['the-boys'].marks[markKey('2026-11-14', 'Morning', 'Trevor')], true);
  await toggleMark(mark);
  assert.equal(state.groups['the-boys'].marks[markKey('2026-11-14', 'Morning', 'Trevor')], undefined);
});


test('plain HTML includes Vercel Web Analytics loader exactly once', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /window\.va = window\.va \|\| function/);
  assert.match(html, /<script defer src="\/_vercel\/insights\/script\.js"><\/script>/);
  assert.equal((html.match(/\/_vercel\/insights\/script\.js/g) || []).length, 1);
});
