// The registration form the receptionist prints. Built on request, so it always shows the
// current record.
import { isolate } from '../../utils/bidiText.js';
import { dayOf } from '../../utils/day.js';
import { render } from '../clinical/clinical.pdf.js';

export function registrationPdf(patient) {
  const contact = patient.emergencyContact;
  return render('Patient registration form', [
    ['File number', patient.patientCode],
    ['Registration date', dayOf(patient.createdAt)],
    ['Full name', isolate(patient.fullName)],
    ['National ID', patient.nationalId],
    ['Date of birth', `${patient.dateOfBirth} (${patient.age} years)`],
    ['Gender', patient.gender === 'female' ? 'Female' : 'Male'],
    ['Phone', patient.phone],
    ['Address', patient.address && isolate(patient.address)],
    ['Emergency contact', contact?.name && `${isolate(contact.name)} · ${contact.phone}`],
    ['Allergies', patient.allergies && isolate(patient.allergies)],
    ['Medical conditions', patient.medicalConditions && isolate(patient.medicalConditions)],
  ]);
}
