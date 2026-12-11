// The report and prescription PDFs, built when the case is completed. The registration form
// (patients.pdf.js) uses the same page.
// Text may be Arabic, English or both. Amiri (assets/fonts) has the letters of both.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { storage, storedPath } from '../../services/storage.js';
import { isolate, layoutParagraph } from '../../utils/bidiText.js';

const font = (name) => fileURLToPath(new URL(`../../../assets/fonts/${name}.ttf`, import.meta.url));
const REGULAR = font('Amiri-Regular');
const BOLD = font('Amiri-Bold');

// An empty list keeps the font's own shaping, and stops pdfkit from laying out word by word.
const SHAPING = { features: [] };

// Draws text at the current position. A paragraph that starts in Arabic is aligned right.
function write(pdf, text) {
  const { left, right, bottom } = pdf.page.margins;
  const maxWidth = pdf.page.width - left - right;
  const widthOf = (piece) => pdf.widthOfString(piece, SHAPING);

  for (const paragraph of String(text).split(/\r?\n/)) {
    const lines = layoutParagraph(paragraph, maxWidth, widthOf);
    if (!lines.length) pdf.y += pdf.currentLineHeight(true);
    for (const line of lines) {
      const height = pdf.currentLineHeight(true);
      if (pdf.y + height > pdf.page.height - bottom) pdf.addPage();
      const { y } = pdf;
      let x = line.rtl ? left + maxWidth - line.width : left;
      for (const piece of line.pieces) {
        if (!piece.space) pdf.text(piece.text, x, y, { ...SHAPING, lineBreak: false });
        x += piece.width;
      }
      pdf.x = left;
      pdf.y = y + height;
    }
  }
}

// `sections` are [heading, text] pairs; a pair with no text is left out.
export function render(title, sections) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks = [];
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    pdf.font(BOLD).fontSize(18);
    write(pdf, `Xora — ${title}`);
    for (const [heading, text] of sections) {
      if (!text) continue;
      pdf.moveDown(0.5).font(BOLD).fontSize(12);
      write(pdf, heading);
      pdf.font(REGULAR).fontSize(11);
      write(pdf, text);
    }
    pdf.end();
  });
}

const header = ({ patient, visit, doctor }) => [
  ['Patient', `${isolate(patient.fullName)} · ${patient.patientCode} · born ${patient.dateOfBirth}`],
  ['Visit', `${visit.visitCode} · ${visit.arrivalTime.toISOString().slice(0, 10)}`],
  ['Doctor', isolate(doctor.name)],
];

async function save(folder, visitCode, buffer) {
  const key = `${folder}/${visitCode}_${randomBytes(4).toString('hex')}.pdf`;
  await storage.save(key, buffer);
  return storedPath(key);
}

export function reportPdf(documents) {
  const { diagnosis, report } = documents;
  const { code, label } = diagnosis.primaryDiagnosis;
  return render('Medical report', [
    ...header(documents),
    ['Diagnosis', [`${isolate(label)} (${code})`, diagnosis.severity].filter(Boolean).join(' · ')],
    ['Clinical findings', diagnosis.clinicalFindings],
    ['Findings and plan', report.findingsAndPlan],
    ['Summary for the patient', report.patientSummary],
    ['Disposition', diagnosis.disposition.replaceAll('_', ' ')],
  ]);
}

export function prescriptionPdf(documents) {
  const { prescription } = documents;
  const lines = prescription.medications.map(
    (m, i) =>
      `${i + 1}. ${isolate(m.name)} — ${isolate(m.dose)}, ${m.route}, ${isolate(m.frequency)}, for ${isolate(m.duration)}`,
  );
  return render('Prescription', [
    ...header(documents),
    ['Medications', lines.join('\n')],
    ['Instructions', prescription.instructions],
    ['Warning', prescription.allergyWarning],
  ]);
}

export async function saveReportPdf(documents) {
  return save('reports', documents.visit.visitCode, await reportPdf(documents));
}

export async function savePrescriptionPdf(documents) {
  return save('prescriptions', documents.visit.visitCode, await prescriptionPdf(documents));
}
