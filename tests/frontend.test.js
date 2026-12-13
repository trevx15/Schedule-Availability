import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function appHarness(search = '', today = null, fetch = undefined) {
  const content = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', hidden: false, disabled: false, classList: { toggle() {} }, querySelector() { return element('internal'); } });
    return elements.get(id);
  };
  const context = vm.createContext({
    Intl, Date, URLSearchParams, Map, Set, Object, Number, String, Math, Boolean, encodeURIComponent, fetch,
    CSS: { escape: value => value },
    window: { location: { search } },
    document: {
      visibilityState: 'visible', getElementById: element,
      querySelector: selector => selector.startsWith('#scheduleContent ') ? null : element('query'),
      querySelectorAll: () => []
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    console,
    __testToday: today
  });
  // Test the browser's real calculation/rendering code without starting its fetch/DOM listeners.
  vm.runInContext(content.replace(/\ninit\(\);\s*$/, '\n') + `
    if (__testToday) { localToday = () => __testToday; state.viewStart = initialWeekStart(); }
    globalThis.testAPI = { state, markKey, addDays, localToday, slotsFor, mondayFor, initialWeekStart, matchingSlots, renderSchedule, renderSummary, thresholdFor, toggleMark, loadGroup, refreshActiveGroup };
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

test('a slow group refresh cannot undo a confirmed mark', async () => {
  const group = 'small-group';
  const cell = { date: '2026-12-08', slot: 'Evening', member: 'Hartmans' };
  const key = `${cell.date}|${cell.slot}|${cell.member}`;
  let completeOldRequest;
  const oldRequest = new Promise(resolve => { completeOldRequest = resolve; });
  const members = ['Hartmans', 'Bowsers', 'Mitchells', 'Andersons'];
  let groupRequests = 0;
  const { state, loadGroup, toggleMark } = appHarness('', cell.date, (path, options) => {
    if (path === '/api/mark') {
      assert.equal(JSON.parse(options.body).available, true);
      return Response.json({ ok: true });
    }
    if (++groupRequests === 1) return oldRequest;
    return Response.json({ group, members, marks: { [key]: true } });
  });
  state.mode = 'cloud';
  state.loaded.add(group);
  const oldRefresh = loadGroup(group, true);
  await toggleMark({ dataset: cell });
  completeOldRequest(Response.json({ group, members, marks: {} }));
  await oldRefresh;
  assert.equal(state.groups[group].marks[key], true);
});

test('polling recovers after the first group request fails', async () => {
  const group = 'small-group';
  let requests = 0;
  const { state, loadGroup, refreshActiveGroup, element } = appHarness('', '2026-12-08', () => {
    if (++requests === 1) return Response.json({ error: 'Temporary storage error.' }, { status: 503 });
    return Response.json({ group, members: ['Hartmans'], marks: {} });
  });
  state.mode = 'cloud';
  await loadGroup(group);
  assert.equal(element('errorNotice').hidden, false);
  assert.match(element('scheduleContent').innerHTML, /Calendar unavailable/);
  assert.equal(state.loaded.has(group), false);

  await refreshActiveGroup();
  assert.equal(requests, 2);
  assert.equal(element('errorNotice').hidden, true);
  assert.match(element('scheduleContent').innerHTML, /data-member="Hartmans"/);
});


test('plain HTML includes Vercel Web Analytics loader exactly once', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /window\.va = window\.va \|\| function/);
  assert.match(html, /<script defer src="\/_vercel\/insights\/script\.js"><\/script>/);
  assert.equal((html.match(/\/_vercel\/insights\/script\.js/g) || []).length, 1);
});

test('all group calendars are Monday-to-Sunday and hide elapsed current-week days', () => {
  for (const group of ['small-group', 'the-boys', 'the-girls']) {
    const { state, renderSchedule, element, mondayFor, initialWeekStart } = appHarness('', '2026-12-08');
    assert.equal(initialWeekStart(), '2026-12-07');
    assert.equal(mondayFor('2026-12-13'), '2026-12-07');
    state.activeGroup = group;
    state.loaded.add(group);
    renderSchedule();
    let html = element('scheduleContent').innerHTML;
    assert.doesNotMatch(html, /data-row="2026-12-05\|/);
    assert.doesNotMatch(html, /data-row="2026-12-06\|/);
    assert.doesNotMatch(html, /data-row="2026-12-07\|/);
    assert.match(html, /data-row="2026-12-08\|Evening"/);
    assert.match(html, /data-row="2026-12-12\|Morning"/);
    assert.match(html, /data-row="2026-12-13\|Evening"/);
    assert.match(html, /WEEK 5/);
    assert.match(html, /Dec 8 – Dec 13/);
    assert.match(element('dateRange').textContent, /Dec 8/);

    state.viewStart = '2026-12-14';
    state.visibleWeeks = 1;
    renderSchedule();
    html = element('scheduleContent').innerHTML;
    assert.match(html, /Dec 14 – Dec 20/);
    assert.match(html, /data-row="2026-12-14\|Evening"/);
    assert.match(html, /data-row="2026-12-20\|Morning"/);

    state.viewStart = '2026-11-30';
    renderSchedule();
    html = element('scheduleContent').innerHTML;
    assert.match(html, /Nov 30 – Dec 6/);
    assert.match(html, /data-row="2026-11-30\|Evening"/);
    assert.match(html, /data-row="2026-12-06\|Morning"/);

    state.viewStart = '2026-11-09';
    renderSchedule();
    html = element('scheduleContent').innerHTML;
    assert.match(html, /Nov 14 – Nov 15/);
    assert.match(html, /data-row="2026-11-14\|Morning"/);
    assert.doesNotMatch(html, /data-row="2026-11-13\|/);
  }
});

test('full group member names fit on one line using flexible mobile columns', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /Mobile schedule: fit full names/);
  assert.match(css, /table-layout:auto/);
  assert.match(css, /thead th\.person-column\s*\{[^}]*white-space:nowrap/);
  assert.match(css, /thead th\.person-column\s*\{[^}]*text-overflow:clip/);
  for (const [group, members] of [
    ['small-group', ['Hartmans', 'Bowsers', 'Mitchells', 'Andersons']],
    ['the-boys', ['Trevor', 'Gavin', 'Blake', 'Aaron']],
    ['the-girls', ['Sophie', 'Hannah', 'Kate', 'Maddie']]
  ]) {
    const { state, renderSchedule, element } = appHarness('', '2026-12-07');
    state.activeGroup = group;
    state.loaded.add(group);
    renderSchedule();
    const html = element('scheduleContent').innerHTML;
    for (const name of members) assert.ok(html.includes(`>${name}</th>`), `Missing full header for ${name}`);
    assert.match(html, /--mobile-min-width:\d+px/);
  }
});
