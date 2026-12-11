// "Today" is the hospital's day: midnight to midnight in Cairo. Dates are still stored and sent
// in UTC.
import { TIME_ZONE } from '../constants/rules.js';

const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function wallClock(date) {
  return Object.fromEntries(clock.formatToParts(date).map(({ type, value }) => [type, value]));
}

// How far Cairo is ahead of UTC at that moment (2 or 3 hours: Egypt has summer time).
function offsetMs(date) {
  const { year, month, day, hour, minute, second } = wallClock(date);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

// The date in Cairo, as YYYY-MM-DD.
export function dayOf(date = new Date()) {
  const { year, month, day } = wallClock(date);
  return `${year}-${month}-${day}`;
}

// The moment a Cairo day (YYYY-MM-DD) starts.
export function startOfDay(day = dayOf()) {
  const midnightUtc = Date.parse(`${day}T00:00:00.000Z`);
  const guess = midnightUtc - offsetMs(new Date(midnightUtc));
  // A second look, for the two days a year when the clock changes in between.
  return new Date(midnightUtc - offsetMs(new Date(guess)));
}

// From the start of a Cairo day to the start of the next one.
export function dayRange(day) {
  const next = new Date(Date.parse(`${day}T00:00:00.000Z`) + 24 * 60 * 60_000).toISOString().slice(0, 10);
  return { $gte: startOfDay(day), $lt: startOfDay(next) };
}
