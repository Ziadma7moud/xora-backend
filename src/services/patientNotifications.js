// What the patient app is told when a visit moves on. The messages hold nothing medical: no
// priority, no AI result and no cancel reason.
import { Notification, Patient } from '../models/index.js';

// The contract has no type of its own for most steps: see docs/CONTRACT_GAPS.md.
const stageChanged = { type: 'visit_stage_changed', setting: 'visitUpdates' };

// `setting` is the patient's switch that turns the message off.
const STEPS = {
  opened: {
    ...stageChanged,
    title: 'Visit opened',
    body: (code) => `Your visit ${code} is open. Please wait for the doctor.`,
  },
  xray_requested: {
    type: 'xray_requested',
    setting: 'visitUpdates',
    title: 'X-ray requested',
    body: () => 'The doctor asked for an X-ray. Please wait for the radiology team.',
  },
  under_analysis: {
    ...stageChanged,
    title: 'X-ray under analysis',
    body: () => 'Your X-ray was uploaded and is being analysed.',
  },
  waiting_doctor: {
    ...stageChanged,
    title: 'Waiting for the doctor',
    body: () => 'You are in the queue to see the doctor.',
  },
  called: {
    ...stageChanged,
    title: 'The doctor is calling you',
    body: () => 'Please go to the doctor now.',
  },
  completed: {
    ...stageChanged,
    title: 'Visit completed',
    body: (code) => `Your visit ${code} is completed.`,
  },
  cancelled: {
    ...stageChanged,
    title: 'Visit cancelled',
    body: (code) => `Your visit ${code} was cancelled. Please ask the reception desk if you have questions.`,
  },
  documents_ready: {
    type: 'documents_ready',
    setting: 'documentsReady',
    title: 'Your documents are ready',
    body: (code) => `The documents of your visit ${code} are ready.`,
  },
};

// Call after the visit is saved, so a refused change sends nothing.
export async function notifyPatient(visit, step) {
  const { type, setting, title, body } = STEPS[step];
  try {
    // `visit.patient` is an id, or the whole patient when the caller populated it.
    const patient = await Patient.findById(visit.patient._id ?? visit.patient);
    if (!patient?.notificationSettings[setting]) return;
    await Notification.create({
      patient: patient._id,
      type,
      title,
      body: body(visit.visitCode),
      link: `/visits/${visit.id}`,
    });
  } catch (err) {
    // The visit already changed, so the request must not fail now.
    console.error(`Could not notify the patient of visit ${visit.visitCode}`, err);
  }
}
