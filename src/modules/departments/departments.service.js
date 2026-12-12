// Departments and today's load on each. Counts only: the admin sees no patient data.
import { OPEN_VISIT_STATUSES, STAFF_ROLES } from '../../constants/enums.js';
import { IMAGING_OVERDUE_MINUTES, OVERDUE_STATUSES, SHIFT_HOURS } from '../../constants/rules.js';
import { Analysis, Department, ImagingRequest, Patient, User, Visit } from '../../models/index.js';
import { startOfDay } from '../../utils/day.js';

const byName = () => Department.find().sort({ name: 1 });

export async function list() {
  return (await byName()).map(({ id, name }) => ({ id, name }));
}

const metric = (label, value) => ({ label, value: String(value) });
const counted = (n, thing) => `${n} ${thing}${n === 1 ? '' : 's'}`;

// A department has no cases of its own, so its card shows the work of the role most of its
// staff have.
const CARDS = {
  async doctor() {
    const now = new Date();
    const [active, waiting, overdue] = await Promise.all([
      Visit.countDocuments({ status: { $in: OPEN_VISIT_STATUSES } }),
      Visit.find({ status: 'waiting_doctor' }).select('prioritySetAt').lean(),
      Visit.countDocuments({ status: { $in: OVERDUE_STATUSES }, dueAt: { $lte: now } }),
    ]);
    const minutes = waiting.reduce((sum, v) => sum + (now - v.prioritySetAt) / 60_000, 0);
    return {
      metrics: [
        metric('Active cases', active),
        metric('Waiting for a doctor', waiting.length),
        metric('Avg. wait', `${waiting.length ? Math.round(minutes / waiting.length) : 0} min`),
      ],
      note: overdue ? counted(overdue, 'overdue patient') : null,
    };
  },

  async radiographer() {
    const cancelled = await Visit.distinct('_id', { status: 'cancelled' });
    // A case completed without the AI needs no retry any more.
    const closed = [...cancelled, ...(await Visit.distinct('_id', { status: 'completed', aiUnavailable: true }))];
    const waiting = { status: { $in: ['pending', 'verified'] }, visitId: { $nin: cancelled } };
    const lateSince = new Date(Date.now() - IMAGING_OVERDUE_MINUTES * 60_000);
    const [pending, overdue, processing, failed] = await Promise.all([
      ImagingRequest.countDocuments(waiting),
      ImagingRequest.countDocuments({ ...waiting, ...ImagingRequest.waitingSince(lateSince) }),
      Analysis.countDocuments({ status: 'processing' }),
      ImagingRequest.countDocuments({ status: 'failed', visitId: { $nin: closed } }),
    ]);
    return {
      metrics: [metric('Pending X-rays', pending), metric('AI processing', processing), metric('AI failed', failed)],
      note: overdue ? counted(overdue, 'overdue request') : null,
    };
  },

  async receptionist() {
    const today = { $gte: startOfDay() };
    const [registrations, visits, waiting] = await Promise.all([
      Patient.countDocuments({ createdAt: today }),
      Visit.countDocuments({ arrivalTime: today }),
      Visit.countDocuments({ status: 'registered' }),
    ]);
    return {
      metrics: [
        metric('Registrations today', registrations),
        metric('Visits today', visits),
        metric('Awaiting first exam', waiting),
      ],
      note: null,
    };
  },

  async admin() {
    const [active, invited, inactive] = await Promise.all(
      ['active', 'invited', 'inactive'].map((status) => User.countDocuments({ status })),
    );
    return {
      metrics: [
        metric('Active accounts', active),
        metric('Pending invites', invited),
        metric('Inactive accounts', inactive),
      ],
      note: null,
    };
  },
};

export async function overview() {
  const shiftStart = new Date(Date.now() - SHIFT_HOURS * 60 * 60_000);
  const [departments, staff] = await Promise.all([
    byName(),
    User.find({ status: 'active', department: { $ne: null } }).select('department role lastActiveAt').lean(),
  ]);

  const cards = departments.map(async (department) => {
    const own = staff.filter((user) => user.department?.equals(department._id));
    const countOf = (role) => own.filter((user) => user.role === role).length;
    const mainRole = own.length ? [...STAFF_ROLES].sort((a, b) => countOf(b) - countOf(a))[0] : null;
    const { metrics, note } = mainRole ? await CARDS[mainRole]() : { metrics: [], note: null };
    return {
      id: department.id,
      name: department.name,
      load: note ? 'high' : 'normal',
      // "On shift" means signed in within the last shift: there is no shift schedule.
      staffOnShift: own.filter((user) => user.lastActiveAt >= shiftStart).length,
      staffTotal: own.length,
      metrics,
      ...(note && { note }),
    };
  });
  return { updatedAt: new Date(), departments: await Promise.all(cards) };
}
