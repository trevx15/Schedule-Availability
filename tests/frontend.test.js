import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function appHarness() {
  const content = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', hidden: false, disabled: false, classList: { toggle() {} }, querySelector() { return element('internal'); } });
    return elements.get(id);
  };
  const context = vm.createContext({
    Intl, Date, URLSearchParams, Map, Set, Object, Number, String, Math, Boolean, encodeURIComponent,
    window: { location: { search: '' } },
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
  state.loaded.add('friends');
  state.groups.friends.marks[markKey(date, slot, 'Trevor')] = true;
  state.groups.friends.marks[markKey(date, slot, 'Gavin')] = true;
  state.groups.friends.marks[markKey(date, slot, 'Blake')] = true;
  renderSummary();
  assert.match(element('summaryContent').innerHTML, /summary-card/);
  assert.match(element('summaryContent').innerHTML, /3 OF 4/);
  assert.doesNotMatch(element('summaryContent').innerHTML, /summary-card all/);
  state.groups.friends.marks[markKey(date, slot, 'Aaron')] = true;
  renderSummary();
  assert.match(element('summaryContent').innerHTML, /summary-card all/);
  assert.match(element('summaryContent').innerHTML, /4 OF 4/);
  renderSchedule();
  assert.match(element('scheduleContent').innerHTML, /data-member="Trevor"/);
  assert.match(element('scheduleContent').innerHTML, /data-member="Aaron"/);
  assert.match(element('scheduleContent').innerHTML, /Morning/);
  assert.match(element('scheduleContent').innerHTML, /Evening/);
});

test('client supports a second, initially empty group', () => {
  const { state, renderSchedule, element, thresholdFor } = appHarness();
  state.loaded.add('small');
  state.activeGroup = 'small';
  renderSchedule();
  assert.match(element('scheduleContent').innerHTML, /No members in this group yet/);
  assert.equal(thresholdFor(['Alice', 'Bob', 'Casey', 'Devon']), 3);
  assert.equal(thresholdFor(['Alice', 'Bob', 'Casey']), 3);
});


test('single tap adds an X, second tap clears it without a login', async () => {
  const { state, toggleMark, markKey } = appHarness();
  state.mode = 'local';
  state.loaded.add('friends');
  const mark = { dataset: { date: '2026-11-14', slot: 'Morning', member: 'Trevor' } };
  await toggleMark(mark);
  assert.equal(state.groups.friends.marks[markKey('2026-11-14', 'Morning', 'Trevor')], true);
  await toggleMark(mark);
  assert.equal(state.groups.friends.marks[markKey('2026-11-14', 'Morning', 'Trevor')], undefined);
});
