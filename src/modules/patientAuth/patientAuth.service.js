// Several patients may share one phone number (a mother and her child). The SMS code proves who
// holds the phone, then the user picks the patient. One password opens every patient of a phone.
import { Patient } from '../../models/index.js';
import { findLinkToken, issueLinkToken, issueOtp, useLinkToken, useOtp } from '../../services/authTokens.js';
import { signToken } from '../../services/jwt.js';
import { sendSms } from '../../services/mailer.js';
import { toPatient } from '../../services/serializers.js';
import { ApiError } from '../../utils/ApiError.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';

// Oldest first, so a code is always stored under the same patient of the phone.
const onPhone = (phone, appActivated) => Patient.find({ phone, appActivated }).sort({ createdAt: 1, _id: 1 });

// Contract schema: PatientChoice
const toChoice = ({ id, fullName }) => ({ id, fullName });

const wrongOtp = () => ApiError.validation('The code is wrong or has expired', { otp: 'wrong or expired' });

const startAgain = () =>
  ApiError.validation('Please start the activation again', { activationToken: 'invalid or expired' });

async function startSession(patient) {
  return { token: signToken(patient.id, 'patient'), patient: await toPatient(patient) };
}

// A new password logs out every older session of the phone.
async function setPhonePassword(phone, passwordHash) {
  await Patient.updateMany({ phone, appActivated: true }, { passwordHash, passwordChangedAt: new Date() });
}

export async function startActivation(phone) {
  const [first] = await onPhone(phone, false);
  if (!first) {
    if (await Patient.exists({ phone })) throw ApiError.conflict('This account is already active. Please log in');
    throw ApiError.notFound('No patient is registered with this phone number');
  }
  const otp = await issueOtp('patient_activation_otp', first._id);
  if (!otp) throw ApiError.conflict('Please wait 60 seconds before asking for a new code');
  await sendSms(phone, `Your Xora activation code is ${otp}`);
}

export async function verifyActivation(phone, otp) {
  const waiting = await onPhone(phone, false);
  if (!waiting.length || !(await useOtp('patient_activation_otp', waiting[0]._id, otp))) throw wrongOtp();
  return {
    activationToken: await issueLinkToken('patient_activation', waiting[0]._id, { phone }),
    patients: waiting.map(toChoice),
  };
}

// `patientId` may be left out when only one patient of the phone is waiting.
function pick(patients, patientId) {
  if (!patientId) {
    if (patients.length === 1) return patients[0];
    throw ApiError.validation('Choose which patient to open', { patientId: 'required' });
  }
  const chosen = patients.find((p) => p.id === patientId);
  if (!chosen) {
    throw ApiError.validation('Choose a patient of this phone number', { patientId: 'is not on this phone number' });
  }
  return chosen;
}

export async function completeActivation(activationToken, password, patientId) {
  const found = await findLinkToken('patient_activation', activationToken);
  if (!found?.phone) throw startAgain();
  const waiting = await onPhone(found.phone, false);
  if (!waiting.length) throw startAgain();

  // A wrong choice leaves the token usable, so the user can pick again.
  const patient = pick(waiting, patientId);
  if (!(await useLinkToken('patient_activation', activationToken))) throw startAgain();

  patient.appActivated = true;
  await patient.save();
  await setPhonePassword(found.phone, await hashPassword(password));
  return startSession(await Patient.findById(patient._id));
}

// The activated patients of this phone that the password opens.
async function openedBy(phone, password) {
  const accounts = await onPhone(phone, true).select('+passwordHash');
  // Family members share one hash, so it is checked once. No account still costs one check.
  const hashes = [...new Set(accounts.map((a) => a.passwordHash))];
  const right = new Set();
  for (const hash of hashes.length ? hashes : [undefined]) {
    if (await verifyPassword(password, hash)) right.add(hash);
  }
  return accounts.filter((a) => right.has(a.passwordHash));
}

export async function login(phone, password, patientId) {
  const opened = await openedBy(phone, password);
  const matching = patientId ? opened.filter((p) => p.id === patientId) : opened;
  if (!matching.length) throw ApiError.unauthorized('Invalid phone number or password');
  if (matching.length > 1) return { patients: matching.map(toChoice) };
  return startSession(matching[0]);
}

export async function forgotPassword(phone) {
  const [first] = await onPhone(phone, true);
  if (!first) return; // the answer is 200 either way
  const otp = await issueOtp('patient_reset_otp', first._id);
  if (otp) await sendSms(phone, `Your Xora password reset code is ${otp}`);
}

export async function resetPassword(phone, otp, newPassword) {
  const [first] = await onPhone(phone, true);
  if (!first || !(await useOtp('patient_reset_otp', first._id, otp))) throw wrongOtp();
  await setPhonePassword(phone, await hashPassword(newPassword));
}
