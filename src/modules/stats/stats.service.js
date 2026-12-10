// Reports & Statistics: visits per week and how long patients waited, by priority.
import { PRIORITIES } from '../../constants/enums.js';
import { Visit } from '../../models/index.js';

const WEEK_MS = 7 * 24 * 60 * 60_000;

// Weeks start on Monday, in UTC like every date of the API.
function mondayOf(date) {
  const day = new Date(`${date.toISOString().slice(0, 10)}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day;
}

// From the AI result to the moment a doctor took the case. null while nobody has.
function waitedMinutes({ prioritySetAt, timeline }) {
  const taken = timeline.find(({ event, at }) => event === 'assigned' && at >= prioritySetAt);
  return taken ? (taken.at - prioritySetAt) / 60_000 : null;
}

// `weeks` includes the current one, oldest first. Cancelled visits and visits without a priority
// are not counted.
export async function get(weeks) {
  const first = new Date(mondayOf(new Date()).getTime() - (weeks - 1) * WEEK_MS);
  const visits = await Visit.find({
    arrivalTime: { $gte: first },
    priority: { $ne: null },
    status: { $ne: 'cancelled' },
  })
    .select('arrivalTime priority prioritySetAt timeline.event timeline.at')
    .lean();

  const visitsPerWeek = Array.from({ length: weeks }, (_, i) => {
    const start = first.getTime() + i * WEEK_MS;
    const ofWeek = visits.filter((v) => v.arrivalTime >= start && v.arrivalTime < start + WEEK_MS);
    return {
      weekStart: new Date(start).toISOString().slice(0, 10),
      ...Object.fromEntries(PRIORITIES.map((p) => [p, ofWeek.filter((v) => v.priority === p).length])),
    };
  });

  // A priority nobody waited under is left out: 0 would look like "seen at once".
  const averageWaitMinutes = {};
  for (const priority of PRIORITIES) {
    const waits = visits.filter((v) => v.priority === priority).map(waitedMinutes).filter((m) => m !== null);
    if (waits.length) {
      averageWaitMinutes[priority] = Math.round((waits.reduce((a, b) => a + b, 0) / waits.length) * 10) / 10;
    }
  }
  return { visitsPerWeek, averageWaitMinutes };
}
