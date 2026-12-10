// The report and prescription PDFs, built when the case is completed.
// The built-in PDF font has Latin letters only.
import { randomBytes } from 'node:crypto';
import PDFDocument from 'pdfkit';
import { storage, storedPath } from '../../services/storage.js';

// `sections` are [heading, text] pairs; a pair with no text is left out.
function render(title, sections) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks = [];
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    pdf.font('Helvetica-Bold').fontSize(18).text(`Xora — ${title}`);
    for (const [heading, text] of sections) {
      if (!text) continue;
      pdf.moveDown().font('Helvetica-Bold').fontSize(12).text(heading);
      pdf.font('Helvetica').fontSize(11).text(text);
    }
    pdf.end();
  });
}

const header = ({ patient, visit, doctor }) => [
  ['Patient', `${patient.fullName} · ${patient.patientCode} · born ${patient.dateOfBirth}`],
  ['Visit', `${visit.visitCode} · ${visit.arrivalTime.toISOString().slice(0, 10)}`],
  ['Doctor', doctor.name],
];

async function save(folder, visitCode, buffer) {
  const key = `${folder}/${visitCode}_${randomBytes(4).toString('hex')}.pdf`;
  await storage.save(key, buffer);
  return storedPath(key);
}

export async function saveReportPdf(documents) {
  const { visit, diagnosis, report } = documents;
  const { code, label } = diagnosis.primaryDiagnosis;
  const buffer = await render('Medical report', [
    ...header(documents),
    ['Diagnosis', [`${label} (${code})`, diagnosis.severity].filter(Boolean).join(' · ')],
    ['Clinical findings', diagnosis.clinicalFindings],
    ['Findings and plan', report.findingsAndPlan],
    ['Summary for the patient', report.patientSummary],
    ['Disposition', diagnosis.disposition.replaceAll('_', ' ')],
  ]);
  return save('reports', visit.visitCode, buffer);
}

export async function savePrescriptionPdf(documents) {
  const { visit, prescription } = documents;
  const lines = prescription.medications.map(
    (m, i) => `${i + 1}. ${m.name} — ${m.dose}, ${m.route}, ${m.frequency}, for ${m.duration}`,
  );
  const buffer = await render('Prescription', [
    ...header(documents),
    ['Medications', lines.join('\n')],
    ['Instructions', prescription.instructions],
    ['Warning', prescription.allergyWarning],
  ]);
  return save('prescriptions', visit.visitCode, buffer);
}
