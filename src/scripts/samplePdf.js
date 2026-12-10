// Writes docs/samples/prescription-sample.pdf, to check by eye how Arabic and English come out.
// All the data is made up.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { prescriptionPdf } from '../modules/clinical/clinical.pdf.js';

const folder = new URL('../../docs/samples/', import.meta.url);
const file = new URL('prescription-sample.pdf', folder);

const buffer = await prescriptionPdf({
  patient: { fullName: 'منى عادل عبد الله', patientCode: 'PT-004191', dateOfBirth: '1997-08-21' },
  visit: { visitCode: 'ER-2026-00418', arrivalTime: new Date('2026-12-11T09:30:00.000Z') },
  doctor: { name: 'Dr. Karim Adel' },
  prescription: {
    medications: [
      {
        name: 'Ibuprofen 400 mg tablet',
        dose: '1 tablet',
        route: 'oral',
        frequency: 'Every 8 hours',
        duration: '5 days',
      },
      {
        name: 'باراسيتامول 500 مجم',
        dose: 'قرص واحد',
        route: 'oral',
        frequency: 'كل 6 ساعات',
        duration: '3 أيام',
      },
    ],
    instructions: [
      'Keep the wrist raised and dry. Come back in 7 days.',
      'حافظ على المعصم مرفوعًا وجافًا، وعُد للمتابعة بعد 7 أيام.',
      'تناول Ibuprofen 400 mg بعد الأكل (ثلاث مرات يوميًا) لمدة 5 أيام.',
      'English first, then Arabic: عند الشعور بألم شديد راجع الطوارئ فورًا.',
    ].join('\n'),
    allergyWarning: 'Allergy on record: بنسلين (طفح جلدي)',
  },
});

await mkdir(folder, { recursive: true });
await writeFile(file, buffer);
console.log(`Wrote ${fileURLToPath(file)}`);
