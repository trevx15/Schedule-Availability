const FIRST_DATE = '2026-11-14';
const GROUPS = {
  'the-boys': { label: 'The Boys', defaults: ['Trevor', 'Gavin', 'Blake', 'Aaron'], descriptor: 'Your original four-person schedule' },
  'small-group': { label: 'Small Group', defaults: ['Hartmans', 'Bowsers', 'Mitchells', 'Andersons'], descriptor: 'Plan a time to get together' },
  'the-girls': { label: 'The Girls', defaults: ['Sophie', 'Hannah', 'Kate', 'Maddie'], descriptor: 'Plan a time to get together' }
};
const STORAGE_PREFIX = 'common-time:v2:demo:';
const DATE_FORMAT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const DAY_FORMAT = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' });
const DATE_FULL = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const DATE_LONG = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

const $ = (id) => document.getElementById(id);
const requestedGroup = new URLSearchParams(window.location.search).get('group');
const state = {
  mode: 'checking',
  activeGroup: Object.hasOwn(GROUPS, requestedGroup) ? requestedGroup : 'small-group',
  groups: Object.fromEntries(Object.keys(GROUPS).map(id => [id, emptyGroup(id)])),
  loaded: new Set(),
  viewStart: initialWeekStart(),
  visibleWeeks: 4,
  showAllSummary: false,
  pending: new Map(),
  groupRequests: new Map(),
  groupErrors: new Map(),
  error: '',
  toastTimer: null
};

function emptyGroup(group) {
  return { group, members: [...GROUPS[group].defaults], marks: {} };
}
function parseISO(date) { return new Date(`${date}T12:00:00Z`); }
function iso(date) { return date.toISOString().slice(0, 10); }
function addDays(dateString, days) { const d = parseISO(dateString); d.setUTCDate(d.getUTCDate() + days); return iso(d); }
function mondayFor(dateString) { const date = parseISO(dateString); return addDays(dateString, -((date.getUTCDay() + 6) % 7)); }
function localToday() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function initialWeekStart() { const current = mondayFor(localToday()); const first = mondayFor(FIRST_DATE); return current < first ? first : current; }
function dateFormat(dateString, formatter = DATE_FORMAT) { return formatter.format(parseISO(dateString)); }
function slotsFor(date) { return [0, 6].includes(parseISO(date).getUTCDay()) ? ['Morning', 'Afternoon', 'Evening'] : ['Evening']; }
function markKey(date, slot, member) { return `${date}|${slot}|${member}`; }
function escapeHTML(value) { return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function initials(name) { return name.split(/\s+/).slice(0, 2).map(word => word.charAt(0).toUpperCase()).join(''); }
function getData() { return state.groups[state.activeGroup]; }
function countFor(data, date, slot) { return data.members.reduce((count, member) => count + Number(Boolean(data.marks[markKey(date, slot, member)])), 0); }
function thresholdFor(members) { return members.length >= 4 ? members.length - 1 : members.length; }
function countClass(count, members) { return count === members.length ? 'all' : count >= thresholdFor(members) ? 'three' : ''; }
function validName(name) { return !!name && name.length <= 32 && !/[|<>\\/\u0000-\u001f]/.test(name); }

function readLocal(group) {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_PREFIX + group) || 'null');
    if (!raw) return emptyGroup(group);
    const defaults = GROUPS[group].defaults;
    const extras = Array.isArray(raw.members) ? raw.members.filter((v) => typeof v === 'string' && validName(v) && !defaults.some((d) => d.toLowerCase() === v.toLowerCase())) : [];
    const members = [...defaults, ...extras];
    const marks = {};
    for (const [key, value] of Object.entries(raw.marks || {})) {
      const name = key.split('|')[2];
      if (value === true && members.includes(name)) marks[key] = true;
    }
    return { group, members, marks };
  } catch { return emptyGroup(group); }
}
function saveLocal(group) {
  try { localStorage.setItem(STORAGE_PREFIX + group, JSON.stringify(state.groups[group])); }
  catch { showToast('Browser storage is blocked; your marks may not be saved.'); }
}
async function api(path, options = {}) {
  const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin', ...options });
  let result;
  try { result = await response.json(); } catch { throw new Error('Server returned an invalid response.'); }
  if (!response.ok) {
    const error = new Error(result.error || 'Could not contact the server.');
    error.status = response.status;
    throw error;
  }
  return result;
}
async function post(path, body) { return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }

function init() {
  bindControls();
  updateGroupNav();
  connect();
  window.setInterval(refreshActiveGroup, 25000);
  document.addEventListener('visibilitychange', refreshActiveGroup);
}

async function connect() {
  state.mode = 'checking';
  state.error = '';
  render();
  try {
    const status = await api('/api/status');
    state.mode = status.mode;
    if (status.mode === 'local') {
      for (const id of Object.keys(GROUPS)) { state.groups[id] = readLocal(id); state.loaded.add(id); }
      render();
    } else {
      render();
      await loadGroup(state.activeGroup);
    }
  } catch {
    state.mode = 'error';
    state.error = 'Unable to reach the site right now.';
    render();
  }
}

function refreshActiveGroup() {
  const group = state.activeGroup;
  if (document.visibilityState === 'visible' && state.mode === 'cloud' && !state.groupRequests.has(group) && state.pending.size === 0) {
    return loadGroup(group, true);
  }
}

async function loadGroup(group, quiet = false) {
  if (state.mode !== 'cloud') return;
  // Only the newest fetch for this group may apply its snapshot or report an error.
  const request = { quiet };
  state.groupRequests.set(group, request);
  if (group === state.activeGroup) renderStatus();
  let data;
  try {
    data = await api(`/api/group?group=${encodeURIComponent(group)}`);
  } catch (error) {
    if (state.groupRequests.get(group) !== request) return;
    state.groupRequests.delete(group);
    state.groupErrors.set(group, error.message || 'Could not load the shared schedule.');
    if (group !== state.activeGroup) return;
    renderNotices();
    renderStatus();
    if (!state.loaded.has(group)) { renderSummary(); renderSchedule(); }
    return;
  }
  if (state.groupRequests.get(group) !== request) return;
  state.groupRequests.delete(group);
  applyGroupData(group, data);
}

function applyGroupData(group, data) {
  for (const [key, available] of state.pending) {
    if (!key.startsWith(`${group}:`)) continue;
    const mark = key.slice(group.length + 1);
    if (available) data.marks[mark] = true;
    else delete data.marks[mark];
  }
  const previous = state.groups[group];
  const needsLayout = !state.loaded.has(group) || data.members.length !== previous.members.length ||
    data.members.some((member, index) => member !== previous.members[index]);
  state.groups[group] = data;
  state.loaded.add(group);
  state.groupErrors.delete(group);
  if (group !== state.activeGroup) return;
  if (needsLayout) { render(); return; }

  renderNotices();
  renderStatus();
  const changedRows = new Set();
  for (const key of [...Object.keys(previous.marks), ...Object.keys(data.marks)]) {
    if (Boolean(data.marks[key]) !== Boolean(previous.marks[key])) changedRows.add(key.slice(0, key.lastIndexOf('|')));
  }
  if (!changedRows.size) return;
  renderSummary();
  for (const row of changedRows) updateScheduleRow(row);
}

function updateGroupNav() {
  document.querySelectorAll('.group-tab').forEach((button) => {
    const active = button.dataset.group === state.activeGroup;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
}

function render() {
  updateGroupNav();
  renderNotices();
  renderHead();
  renderSummary();
  renderSchedule();
  renderStatus();
  if ($('peopleDialog').open) renderPeople();
}
function renderNotices() {
  $('localNotice').hidden = state.mode !== 'local';
  const error = state.error || state.groupErrors.get(state.activeGroup) || '';
  $('errorNotice').hidden = !error;
  $('errorMessage').textContent = error;
}
function renderHead() {
  const data = getData();
  const group = GROUPS[state.activeGroup];
  $('eyebrowLabel').textContent = `${group.label.toUpperCase()} AVAILABILITY`;
  $('pageTitle').innerHTML = state.activeGroup === 'small-group'
    ? 'Find a time <em>for your group.</em>'
    : state.activeGroup === 'the-girls' ? 'Make time <em>for the girls.</em>' : 'Find your <em>common time.</em>';
  $('pageSubtitle').textContent = 'A simpler way to find a time that works for everyone. Just tap a square to add or remove your X.';
  $('memberAvatars').innerHTML = data.members.slice(0, 5).map((name) => `<span class="avatar" title="${escapeHTML(name)}">${escapeHTML(initials(name))}</span>`).join('');
  $('groupDetails').textContent = `${data.members.length} ${data.members.length === 1 ? 'person' : 'people'} • ${group.label}`;
}

function matchingSlots(data) {
  if (data.members.length === 0) return [];
  const start = localToday() > FIRST_DATE ? localToday() : FIRST_DATE;
  const threshold = thresholdFor(data.members);
  const matches = [];
  for (let day = 0; day < 84; day++) {
    const date = addDays(start, day);
    for (const slot of slotsFor(date)) {
      const count = countFor(data, date, slot);
      if (count >= threshold) {
        matches.push({ date, slot, count, all: count === data.members.length, available: data.members.filter((member) => data.marks[markKey(date, slot, member)]) });
      }
    }
  }
  return matches;
}
function renderSummary() {
  const data = getData();
  const total = data.members.length;
  const threshold = thresholdFor(data.members);
  $('yellowLabel').textContent = total ? `${threshold} available` : 'Almost everyone';
  $('greenLabel').textContent = 'All available';
  $('summaryDescription').textContent = total === 0 ? 'Add your group members to see overlapping time slots.' : `The next 12 weeks • showing time slots with at least ${threshold} of ${total} available.`;
  if (!state.loaded.has(state.activeGroup)) {
    const message = state.error || state.groupErrors.has(state.activeGroup)
      ? '<h3>Shared availability is unavailable</h3><p>Matching times will appear when the calendar reconnects.</p>'
      : '<h3>Loading shared availability</h3><p>Checking when your group is free.</p>';
    $('summaryContent').innerHTML = `<div class="empty-summary"><div class="empty-art" aria-hidden="true">···</div><div>${message}</div></div>`;
    $('moreSummaryButton').hidden = true;
    return;
  }
  const matches = matchingSlots(data);
  if (!matches.length) {
    $('summaryContent').innerHTML = `<div class="empty-summary"><div class="empty-art" aria-hidden="true">${total ? '✳' : '+'}</div><div><h3>${total ? 'No matching times yet' : 'Your group starts here'}</h3><p>${total ? 'Once enough people add X marks below, shared times will appear here automatically.' : 'Add members to this group to get started.'}</p></div></div>`;
    $('moreSummaryButton').hidden = true;
    return;
  }
  const shown = state.showAllSummary ? matches : matches.slice(0, 6);
  $('summaryContent').innerHTML = `<div class="summary-cards">${shown.map((match) => `
    <button class="summary-card ${match.all ? 'all' : ''}" data-date="${match.date}" data-slot="${match.slot}" type="button" aria-label="Jump to ${dateFormat(match.date, DATE_LONG)} ${match.slot}, ${match.count} of ${total} available">
      <span class="summary-top"><span class="summary-date">${dateFormat(match.date, DATE_FULL)}</span><span class="summary-count">${match.count} OF ${total}</span></span>
      <span class="summary-slot">${match.slot}</span>
      <span class="summary-bottom"><span class="mini-avatars" aria-hidden="true">${match.available.slice(0, 6).map((name) => `<span class="mini-avatar">${escapeHTML(initials(name))}</span>`).join('')}</span>${match.all ? 'Everyone is in!' : `${total - match.count} ${total - match.count === 1 ? 'person' : 'people'} missing`}</span>
    </button>
  `).join('')}</div>`;
  $('moreSummaryButton').hidden = matches.length <= 6;
  $('moreSummaryButton').innerHTML = state.showAllSummary ? `Show fewer times <span aria-hidden="true">↑</span>` : `See all ${matches.length} matching times <span aria-hidden="true">→</span>`;
}

function renderSchedule() {
  const data = getData();
  const start = state.viewStart;
  const today = localToday();
  const currentWeekStart = mondayFor(today);
  // Keep Monday-based weeks, but suppress elapsed days of the current week.
  const firstVisible = start === currentWeekStart && today >= FIRST_DATE ? today : start < FIRST_DATE ? FIRST_DATE : start;
  const end = addDays(start, state.visibleWeeks * 7 - 1);
  const fullYear = parseISO(end).getUTCFullYear();
  const startYear = parseISO(firstVisible).getUTCFullYear();
  $('dateRange').textContent = `${dateFormat(firstVisible)}${startYear === fullYear ? '' : `, ${startYear}`} – ${dateFormat(end)}, ${fullYear}`;
  document.querySelector('.date-display-small').textContent = `SHOWING ${state.visibleWeeks} WEEKS`;
  $('prevWeeks').disabled = start <= mondayFor(FIRST_DATE);
  $('loadMoreButton').textContent = 'View four more weeks →';
  $('todayButton').hidden = start === initialWeekStart();
  if (!state.loaded.has(state.activeGroup)) {
    const message = state.error || state.groupErrors.has(state.activeGroup)
      ? 'Calendar unavailable' : 'Loading the calendar…';
    $('scheduleContent').innerHTML = `<div class="empty-group"><h3>${message}</h3></div>`;
    $('loadMoreButton').hidden = true;
    return;
  }
  if (!data.members.length) {
    $('scheduleContent').innerHTML = '<div class="empty-group"><div class="empty-group-icon">+</div><h3>No members in this group yet</h3><p>Add group members to create your shared schedule. Then everyone can mark their availability with a single tap.</p><button type="button" class="action-btn primary" id="firstPersonButton">Add your first person</button></div>';
    $('loadMoreButton').hidden = true;
    return;
  }
  $('loadMoreButton').hidden = false;
  const n = data.members.length;
  const minWidth = 110 + 80 + 65 + 94 * n;
  // Allocate unused horizontal space to the full, single-line member names.
  const mobileWidth = 100 + data.members.reduce((width, name) => width + Math.max(52, Math.ceil(name.length * 6.3 + 10)), 0);
  const weeks = [];
  for (let i = 0; i < state.visibleWeeks; i++) {
    const begin = addDays(start, 7 * i);
    const finish = addDays(begin, 6);
    const firstVisibleDay = begin === currentWeekStart && today >= FIRST_DATE ? today : begin < FIRST_DATE ? FIRST_DATE : begin;
    const num = Math.floor((parseISO(begin) - parseISO(mondayFor(FIRST_DATE))) / (7 * 86400000)) + 1;
    const rows = [];
    for (let day = 0; day < 7; day++) {
      const date = addDays(begin, day);
      if (date < FIRST_DATE || (begin === currentWeekStart && date < today)) continue;
      rows.push(`<tr class="day-header-row"><td colspan="${n + 3}">${dateFormat(date, DATE_LONG)}${date === today ? ' • Today' : ''}</td></tr>`);
      for (const [index, slot] of slotsFor(date).entries()) {
        const availableCount = countFor(data, date, slot);
        rows.push(`<tr class="${index === 0 ? 'start-day' : ''}" data-row="${date}|${slot}">
          <td class="date-cell">${index === 0 ? `${dateFormat(date, DATE_FULL)}${date === today ? '<span class="today-label">Today</span>' : ''}` : ''}</td>
          <td class="time-cell">${slot}</td>
          ${data.members.map((name) => {
            const key = markKey(date, slot, name);
            const marked = Boolean(data.marks[key]);
            const pending = state.pending.has(`${state.activeGroup}:${key}`);
            const label = `${name}'s availability for ${dateFormat(date, DATE_LONG)}, ${slot}`;
            return `<td><button type="button" class="mark-button ${marked ? 'is-marked' : ''} ${pending ? 'is-pending' : ''}" data-date="${date}" data-slot="${slot}" data-member="${escapeHTML(name)}" aria-label="${escapeHTML(label)}" aria-pressed="${marked}" aria-disabled="${pending}">${marked ? 'X' : '&nbsp;'}</button></td>`;
          }).join('')}
          <td><span class="count-pill ${countClass(availableCount, data.members)}" aria-label="${availableCount} of ${n} available">${availableCount}/${n}</span></td>
        </tr>`);
      }
    }
    weeks.push(`<article class="week-card" aria-label="Week ${num}, ${dateFormat(firstVisibleDay)} through ${dateFormat(finish)}">
      <div class="week-heading"><div class="week-title"><span class="week-number">WEEK ${num}</span>${dateFormat(firstVisibleDay)} – ${dateFormat(finish)}</div><span class="week-hint">${n > 4 ? 'Swipe to see everyone' : 'Tap a square to toggle'}</span></div>
      <div class="table-scroll"><table class="availability-table" style="--table-min-width:${minWidth}px;--mobile-min-width:${mobileWidth}px">
        <thead><tr><th class="date-column" scope="col">DAY</th><th class="time-column" scope="col">TIME</th>${data.members.map((name) => `<th class="person-column" scope="col" title="${escapeHTML(name)}">${escapeHTML(name)}</th>`).join('')}<th class="count-column" scope="col">FREE</th></tr></thead>
        <tbody>${rows.join('')}</tbody>
      </table></div>
    </article>`);
  }
  $('scheduleContent').innerHTML = weeks.join('');
}

function updateScheduleRow(rowKey) {
  const row = document.querySelector(`#scheduleContent [data-row="${CSS.escape(rowKey)}"]`);
  if (!row) return;
  const group = state.activeGroup;
  const data = getData();
  const [date, slot] = rowKey.split('|');
  for (const button of row.querySelectorAll('.mark-button')) {
    const key = markKey(date, slot, button.dataset.member);
    const marked = Boolean(data.marks[key]);
    const pending = state.pending.has(`${group}:${key}`);
    if (button.getAttribute('aria-pressed') !== String(marked)) {
      button.setAttribute('aria-pressed', marked);
      button.classList.toggle('is-marked', marked);
      button.textContent = marked ? 'X' : '\u00a0';
    }
    if (button.getAttribute('aria-disabled') !== String(pending)) {
      button.setAttribute('aria-disabled', pending);
      button.classList.toggle('is-pending', pending);
    }
  }
  const pill = row.querySelector('.count-pill');
  const count = countFor(data, date, slot);
  const total = data.members.length;
  const label = `${count} of ${total} available`;
  if (pill.getAttribute('aria-label') !== label) {
    pill.setAttribute('aria-label', label);
    pill.className = `count-pill ${countClass(count, data.members)}`;
    pill.textContent = `${count}/${total}`;
  }
}

function renderStatus() {
  if (state.mode === 'error') return updateStatus('Unavailable', true);
  if (state.mode === 'checking') return updateStatus('Loading…');
  if (state.mode === 'local') return updateStatus('Saved on this device');
  if (state.pending.size > 0) return updateStatus('Saving…');
  const request = state.groupRequests.get(state.activeGroup);
  if (request && (!request.quiet || !state.loaded.has(state.activeGroup))) return updateStatus('Syncing…');
  if (state.groupErrors.has(state.activeGroup)) return updateStatus('Sync unavailable', true);
  if (state.mode === 'cloud' && state.loaded.has(state.activeGroup)) return updateStatus('Synced with your group');
  updateStatus('Loading…');
}
function updateStatus(message, error = false) {
  const el = $('syncStatus');
  el.classList.toggle('is-error', error);
  el.querySelector('span:last-child').textContent = message;
}

async function toggleMark(button) {
  if (!state.loaded.has(state.activeGroup) || !['local', 'cloud'].includes(state.mode)) return;
  const { date, slot, member } = button.dataset;
  const group = state.activeGroup;
  const data = state.groups[group];
  if (!data.members.includes(member)) return;
  const key = markKey(date, slot, member);
  const rowKey = `${date}|${slot}`;
  const pendingKey = `${group}:${key}`;
  if (state.pending.has(pendingKey)) return;
  const previous = Boolean(data.marks[key]);
  const newValue = !previous;
  if (newValue) data.marks[key] = true;
  else delete data.marks[key];
  if (state.mode === 'local') {
    saveLocal(group);
    renderSummary(); updateScheduleRow(rowKey);
    return;
  }
  state.pending.set(pendingKey, newValue);
  renderSummary(); updateScheduleRow(rowKey); renderStatus();
  try {
    await post('/api/mark', { group, date, slot, member, available: newValue });
  } catch (error) {
    if (previous) state.groups[group].marks[key] = true;
    else delete state.groups[group].marks[key];
    showToast(error.message || 'Could not save your X. Please retry.');
    if (group === state.activeGroup) renderSummary();
    return;
  } finally {
    state.pending.delete(pendingKey);
    if (group === state.activeGroup) { updateScheduleRow(rowKey); renderStatus(); }
  }
  await loadGroup(group, true);
}

async function changeGroup(group) {
  if (!GROUPS[group] || state.activeGroup === group) return;
  state.activeGroup = group;
  state.showAllSummary = false;
  const url = new URL(location.href);
  if (group === 'small-group') url.searchParams.delete('group');
  else url.searchParams.set('group', group);
  history.replaceState({}, '', url.pathname + url.search + url.hash);
  render();
  if (state.mode === 'cloud') await loadGroup(group, state.loaded.has(group));
}
function jumpTo(date, slot) {
  state.viewStart = mondayFor(date);
  state.visibleWeeks = 4;
  renderSchedule();
  const selector = `[data-row="${date}|${slot}"]`;
  requestAnimationFrame(() => {
    const row = document.querySelector(selector);
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.add('jump-highlight');
    window.setTimeout(() => row.classList.remove('jump-highlight'), 1600);
  });
}
function showToast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => el.classList.remove('show'), 3000);
}

function openPeople() {
  renderPeople();
  $('peopleDialog').showModal();
}
function renderPeople() {
  const group = state.activeGroup;
  const data = getData();
  $('peopleDialogTitle').textContent = `${GROUPS[group].label} members`;
  $('peopleError').textContent = '';
  $('memberList').innerHTML = data.members.length ? data.members.map((name) => {
    const fixed = GROUPS[group].defaults.includes(name);
    return `<div class="member-entry"><div class="person-bubble">${escapeHTML(initials(name))}</div><div class="member-name">${escapeHTML(name)}</div>${fixed ? '<span class="fixed-tag">Original member</span>' : `<button type="button" class="remove-person" data-person="${escapeHTML(name)}" aria-label="Remove ${escapeHTML(name)}">Remove</button>`}</div>`;
  }).join('') : '<div class="member-entry"><span class="fixed-tag">No members yet — add someone below.</span></div>';
}
async function addPerson(event) {
  event.preventDefault();
  const name = $('newPerson').value.trim().replace(/\s+/g, ' ');
  const group = state.activeGroup;
  const data = getData();
  if (!validName(name)) { $('peopleError').textContent = 'Enter a valid name (up to 32 characters).'; return; }
  if (data.members.some(member => member.toLowerCase() === name.toLowerCase())) { $('peopleError').textContent = 'That person is already listed.'; return; }
  if (data.members.length >= 24) { $('peopleError').textContent = 'This group already has 24 members.'; return; }
  $('addPersonButton').disabled = true;
  try {
    if (state.mode === 'cloud') {
      await post('/api/member', { group, name, action: 'add' });
      await loadGroup(group, true);
    } else if (state.mode === 'local') {
      data.members.push(name); saveLocal(group);
      render();
    } else throw new Error('Not connected.');
    $('newPerson').value = '';
    showToast(`${name} added to ${GROUPS[group].label}.`);
  } catch (error) { $('peopleError').textContent = error.message; }
  finally { $('addPersonButton').disabled = false; }
}
async function removePerson(button) {
  const name = button.dataset.person;
  const group = state.activeGroup;
  if (!window.confirm(`Remove ${name} from ${GROUPS[group].label}? Their X marks will also be deleted.`)) return;
  try {
    if (state.mode === 'cloud') {
      await post('/api/member', { group, name, action: 'remove' });
      await loadGroup(group, true);
    } else if (state.mode === 'local') {
      const data = state.groups[group];
      data.members = data.members.filter(member => member !== name);
      for (const key of Object.keys(data.marks)) if (key.endsWith(`|${name}`)) delete data.marks[key];
      saveLocal(group);
      render();
    } else throw new Error('Not connected.');
    showToast(`${name} removed.`);
  } catch (error) { $('peopleError').textContent = error.message; }
}
function bindControls() {
  $('retryButton').addEventListener('click', () => {
    if (state.mode === 'error') connect();
    else if (state.mode === 'cloud' && !state.groupRequests.has(state.activeGroup)) loadGroup(state.activeGroup);
  });
  $('groupNav').addEventListener('click', (event) => {
    const tab = event.target.closest('[data-group]');
    if (tab) changeGroup(tab.dataset.group);
  });
  $('prevWeeks').addEventListener('click', () => {
    state.viewStart = addDays(state.viewStart, -28);
    if (state.viewStart < mondayFor(FIRST_DATE)) state.viewStart = mondayFor(FIRST_DATE);
    state.visibleWeeks = 4;
    renderSchedule();
  });
  $('nextWeeks').addEventListener('click', () => { state.viewStart = addDays(state.viewStart, 28); state.visibleWeeks = 4; renderSchedule(); });
  $('todayButton').addEventListener('click', () => { state.viewStart = initialWeekStart(); state.visibleWeeks = 4; renderSchedule(); });
  $('loadMoreButton').addEventListener('click', () => { state.visibleWeeks += 4; renderSchedule(); });
  $('moreSummaryButton').addEventListener('click', () => { state.showAllSummary = !state.showAllSummary; renderSummary(); });
  $('summaryContent').addEventListener('click', event => {
    const card = event.target.closest('.summary-card');
    if (card) jumpTo(card.dataset.date, card.dataset.slot);
  });
  $('scheduleContent').addEventListener('click', event => {
    const mark = event.target.closest('.mark-button');
    if (mark) toggleMark(mark);
    if (event.target.closest('#firstPersonButton')) openPeople();
  });
  $('shareButton').addEventListener('click', async () => {
    const url = new URL(location.href);
    if (state.activeGroup === 'small-group') url.searchParams.delete('group');
    else url.searchParams.set('group', state.activeGroup);
    const accessNote = state.mode === 'local' ? 'Preview changes stay on this device.' : 'Enter the shared passphrase if prompted. Access includes editing all three groups.';
    try {
      await navigator.clipboard.writeText(url.toString());
      showToast(`Group link copied. ${accessNote}`);
    } catch {
      window.prompt(`Copy this group link. ${accessNote}`, url.toString());
    }
  });
  $('peopleButton').addEventListener('click', openPeople);
  $('closePeople').addEventListener('click', () => $('peopleDialog').close());
  $('donePeople').addEventListener('click', () => $('peopleDialog').close());
  $('addPersonForm').addEventListener('submit', addPerson);
  $('memberList').addEventListener('click', event => { const remove = event.target.closest('.remove-person'); if (remove) removePerson(remove); });
}

init();
