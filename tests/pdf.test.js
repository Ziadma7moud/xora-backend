// Arabic and English in the PDFs. How it looks is checked by eye: `npm run pdf:sample`.
import './env.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { prescriptionPdf } from '../src/modules/clinical/clinical.pdf.js';
import { isolate, layoutParagraph } from '../src/utils/bidiText.js';

// One unit of width per character.
const lay = (text, width = 1000) => layoutParagraph(text, width, (piece) => piece.length);
const drawn = (line) => line.pieces.map((piece) => piece.text).join('');

describe('layout of Arabic and English text', () => {
  test('puts the words of an Arabic name right to left', () => {
    const [line] = lay('منى عادل');
    assert.equal(line.rtl, true);
    // The font engine reverses the letters of each word; we reverse the order of the words.
    assert.equal(drawn(line), 'عادل منى');
  });

  test('leaves an English name alone', () => {
    const [line] = lay('Mona Adel');
    assert.equal(line.rtl, false);
    assert.equal(drawn(line), 'Mona Adel');
  });

  test('keeps English words and numbers readable inside an Arabic line', () => {
    const [line] = lay('تناول Ibuprofen 400 mg يوميا');
    assert.equal(line.rtl, true);
    assert.equal(drawn(line), 'يوميا Ibuprofen 400 mg تناول');
  });

  test('keeps an Arabic value in place inside an English line', () => {
    const [line] = lay(`Patient ${isolate('منى عادل')} · PT-004191`);
    assert.equal(line.rtl, false);
    assert.equal(drawn(line), 'Patient عادل منى · PT-004191');
  });

  test('mirrors brackets in Arabic text', () => {
    assert.equal(drawn(lay('بنسلين (طفح)')[0]), '(طفح) بنسلين');
  });

  test('keeps Arabic digits in their order', () => {
    // The font engine reverses any string with Arabic characters, so the digits go in reversed.
    assert.equal(drawn(lay('العمر ٢٥')[0]), '٥٢ العمر');
  });

  test('wraps long text in reading order', () => {
    const lines = lay('واحد اثنان ثلاثة', 11);
    assert.deepEqual(lines.map(drawn), ['اثنان واحد', 'ثلاثة']);
  });
});

describe('prescription PDF', () => {
  test('embeds a font that has Arabic and Latin letters', async () => {
    const buffer = await prescriptionPdf({
      patient: { fullName: 'منى عادل', patientCode: 'PT-004191', dateOfBirth: '1997-08-21' },
      visit: { visitCode: 'ER-2026-00418', arrivalTime: new Date() },
      doctor: { name: 'Dr. Karim Adel' },
      prescription: {
        medications: [
          { name: 'Ibuprofen', dose: 'قرص', route: 'oral', frequency: 'Every 8 hours', duration: '5 days' },
        ],
        instructions: 'تناول Ibuprofen بعد الأكل\nTake after food',
      },
    });
    assert.equal(buffer.subarray(0, 5).toString(), '%PDF-');
    assert.match(buffer.toString('latin1'), /\/BaseFont \/[A-Z]{6}\+Amiri/);
  });
});
