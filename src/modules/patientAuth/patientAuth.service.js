import { Patient } from '../../models/index.js';
import { issueLinkToken, issueOtp, useLinkToken, useOtp } from '../../services/authTokens.js';
import { signToken } from '../../services/jwt.js';
import { sendSms } from '../../services/mailer.js';
import { toPatient } from '../../services/serializers.js';
import { ApiError } from '../../utils/ApiError.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';

const findActivated = (phone) => Patient.findOne({ phone, appActivated: true });

const wrongOtp = () => ApiError.validation('The code is wrong or has expired', { otp: 'wrong or expired' });

async function startSession(patient) {
  return { token: signToken(patient.id, 'patient'), patient: await toPatient(patient) };
}

function setPassword(patient, passwordHash) {
  patient.passwordHash = passwordHash;
  patient.passwordChangedAt = new Date();
}

export async function startActivation(phone) {
  const patients = await Patient.find({ phone });
  if (patients.length === 0) throw ApiError.notFound('No patient is registered with this phone number');
  if (patients.some((p) => p.appActivated)) throw ApiError.conflict('This account is already active. Please log in');
  // Guessing between family members could open the wrong medical file.
  if (patients.length > 1) {
    throw ApiError.conflict('Several patients share this phone number. Please ask the reception desk');
  }

  const otp = await issueOtp('patient_activation_otp', patients[0]._id);
  if (!otp) throw ApiError.conflict('Please wait 60 seconds before asking for a new code');
  await sendSms(phone, `Your Xora activation code is ${otp}`);
}

export async function verifyActivation(phone, otp) {
  const patients = await Patient.find({ phone, appActivated: false });
  if (patients.length !== 1) throw wrongOtp();
  const [patient] = patients;
  if (!(await useOtp('patient_activation_otp', patient._id, otp))) throw wrongOtp();
  return issueLinkToken('patient_activation', patient._id);
}

export async function completeActivation(activationToken, password) {
  const patientId = await useLinkToken('patient_activation', activationToken);
  const patient = patientId && (await Patient.findOne({ _id: patientId, appActivated: false }));
  if (!patient) {
    throw ApiError.validation('Please start the activation again', { activationToken: 'invalid or expired' });
  }
  setPassword(patient, await hashPassword(password));
  patient.appActivated = true;
  await patient.save();
  return startSession(patient);
}

export async function login(phone, password) {
  const patient = await findActivated(phone).select('+passwordHash');
  if (!(await verifyPassword(password, patient?.passwordHash))) {
    throw ApiError.unauthorized('Invalid phone number or password');
  }
  return startSession(patient);
}

export async function forgotPassword(phone) {
  const patient = await findActivated(phone);
  if (!patient) return; // the answer is 200 either way
  const otp = await issueOtp('patient_reset_otp', patient._id);
  if (otp) await sendSms(phone, `Your Xora password reset code is ${otp}`);
}

export async function resetPassword(phone, otp, newPassword) {
  const patient = await findActivated(phone);
  if (!patient || !(await useOtp('patient_reset_otp', patient._id, otp))) throw wrongOtp();
  setPassword(patient, await hashPassword(newPassword));
  await patient.save();
}
