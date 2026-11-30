export const FIRST_DATE = '2026-11-14';
export const GROUPS = Object.freeze({
  'the-boys': { id: 'the-boys', label: 'The Boys', description: 'Trevor, Gavin, Blake & Aaron', defaults: ['Trevor', 'Gavin', 'Blake', 'Aaron'] },
  'small-group': { id: 'small-group', label: 'Small Group', description: 'Hartmans, Bowsers, Mitchells & Andersons', defaults: ['Hartmans', 'Bowsers', 'Mitchells', 'Andersons'] },
  'the-girls': { id: 'the-girls', label: 'The Girls', description: 'Sophie, Hannah, Kate & Maddie', defaults: ['Sophie', 'Hannah', 'Kate', 'Maddie'] }
});
export const MAX_PEOPLE = 24;

export function validGroup(group) {
  return typeof group === 'string' && Object.hasOwn(GROUPS, group);
}

export function normalizePerson(input) {
  if (typeof input !== 'string') return '';
  return input.trim().replace(/\s+/g, ' ');
}

export function validPerson(input) {
  const person = normalizePerson(input);
  return person.length >= 1 && person.length <= 32 && !/[|<>\\/\u0000-\u001f]/.test(person);
}

export function dateFromISO(input) {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input)) return null;
  const date = new Date(`${input}T12:00:00Z`);
  if (!Number.isFinite(date.valueOf())) return null;
  return date.toISOString().slice(0, 10) === input ? date : null;
}

export function slotsOn(dateString) {
  const date = dateFromISO(dateString);
  if (!date) return [];
  const day = date.getUTCDay();
  return day === 0 || day === 6 ? ['Morning', 'Afternoon', 'Evening'] : ['Evening'];
}

export function validAvailabilityDate(dateString, slot) {
  const date = dateFromISO(dateString);
  return !!date && dateString >= FIRST_DATE && date.getUTCFullYear() <= 2100 && slotsOn(dateString).includes(slot);
}

export function markKey(date, slot, name) {
  return `${date}|${slot}|${name}`;
}
