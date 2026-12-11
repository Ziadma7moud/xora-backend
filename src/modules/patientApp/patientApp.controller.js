// Every call passes the logged-in patient, never an id from the request, so the service can
// only reach that patient's own data.
import { sendCreatedEmpty, sendOk } from '../../utils/respond.js';
import * as service from './patientApp.service.js';

function sendFile(res, { name, type, content }) {
  res.attachment(name); // handles non-English file names
  res.set({ 'content-type': type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
  res.send(content);
}

export async function home(req, res) {
  sendOk(res, await service.home(req.auth.patient));
}

export async function activeVisit(req, res) {
  sendOk(res, await service.activeVisit(req.auth.patient));
}

export async function visits(req, res) {
  sendOk(res, await service.visits(req.auth.patient));
}

export async function visit(req, res) {
  sendOk(res, await service.visit(req.auth.patient, req.params.id));
}

export async function records(req, res) {
  sendOk(res, await service.records(req.auth.patient));
}

export async function xrays(req, res) {
  sendOk(res, await service.xrays(req.auth.patient));
}

export async function xrayFile(req, res) {
  sendFile(res, await service.xrayFile(req.auth.patient, req.params.id));
}

export async function reports(req, res) {
  sendOk(res, await service.reports(req.auth.patient));
}

export async function report(req, res) {
  sendOk(res, await service.report(req.auth.patient, req.params.id));
}

export async function reportPdf(req, res) {
  sendFile(res, await service.reportPdf(req.auth.patient, req.params.id));
}

export async function prescriptions(req, res) {
  sendOk(res, await service.prescriptions(req.auth.patient));
}

export async function prescription(req, res) {
  sendOk(res, await service.prescription(req.auth.patient, req.params.id));
}

export async function prescriptionPdf(req, res) {
  sendFile(res, await service.prescriptionPdf(req.auth.patient, req.params.id));
}

export async function notifications(req, res) {
  sendOk(res, await service.notifications(req.auth.patient));
}

export async function readNotification(req, res) {
  await service.readNotification(req.auth.patient, req.params.id);
  sendOk(res);
}

export async function profile(req, res) {
  sendOk(res, await service.profile(req.auth.patient));
}

export async function updateProfile(req, res) {
  sendOk(res, await service.updateProfile(req.auth.patient, req.body.emergencyContact));
}

export async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.body;
  await service.changePassword(req.auth.patient, currentPassword, newPassword);
  sendOk(res);
}

export async function notificationSettings(req, res) {
  sendOk(res, service.notificationSettings(req.auth.patient));
}

export async function updateNotificationSettings(req, res) {
  const { visitUpdates, documentsReady } = req.body;
  sendOk(res, await service.updateNotificationSettings(req.auth.patient, { visitUpdates, documentsReady }));
}

export async function support(req, res) {
  const { subject, message } = req.body;
  await service.contactSupport(req.auth.patient, subject, message);
  sendCreatedEmpty(res);
}
