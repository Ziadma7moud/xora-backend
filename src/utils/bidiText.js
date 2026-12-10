// Arabic and English on the same line. The font engine (fontkit, inside pdfkit) joins the Arabic
// letters, but it knows nothing about the order of words on a line. This file does that part with
// the Unicode bidirectional algorithm.
import bidiFactory from 'bidi-js';

const bidi = bidiFactory();
const ARABIC = /\p{Script=Arabic}/u;
// Invisible marks that steer the direction. They are never drawn.
const CONTROL = /[؜‎‏‪-‮⁦-⁩]/;

// Keeps a value (a name, a dose) together inside an English sentence, whatever its language.
export const isolate = (text) => `⁨${text}⁩`;

const reverse = (text) => [...text].reverse().join('');

// The string to give the font engine. It reverses a string with Arabic characters by itself and
// leaves any other string as it is, so we make up the difference.
function forFont(text, level) {
  const rtl = level % 2 === 1;
  const mirrored = rtl ? [...text].map((c) => bidi.getMirroredCharacter(c) ?? c).join('') : text;
  return ARABIC.test(text) === rtl ? mirrored : reverse(mirrored);
}

// Pieces of one paragraph in reading order. A piece is all spaces or no spaces, and has one
// direction. A bracket is a piece of its own, because it is mirrored in right-to-left text.
function split(paragraph, levels) {
  const pieces = [];
  let open = null;
  for (let i = 0; i < paragraph.length; i += 1) {
    const char = paragraph[i];
    if (CONTROL.test(char)) {
      open = null;
      continue;
    }
    const level = levels[i];
    const space = /\s/.test(char);
    const alone = level % 2 === 1 && bidi.getMirroredCharacter(char) !== null;
    if (open && !alone && open.level === level && open.space === space) {
      open.text += char;
    } else {
      const piece = { text: char, level, space };
      pieces.push(piece);
      open = alone ? null : piece;
    }
  }
  return pieces;
}

// Reading order -> left-to-right order on the page (rule L2 of the algorithm).
function toVisualOrder(pieces) {
  const ordered = [...pieces];
  const highest = Math.max(0, ...ordered.map((p) => p.level));
  for (let level = highest; level > 0; level -= 1) {
    for (let start = 0; start < ordered.length; start += 1) {
      if (ordered[start].level < level) continue;
      let end = start;
      while (end < ordered.length && ordered[end].level >= level) end += 1;
      ordered.splice(start, end - start, ...ordered.slice(start, end).reverse());
      start = end;
    }
  }
  return ordered;
}

// A single word wider than the line (a long link, say) is cut in halves until it fits.
function cut(piece, maxWidth, widthOf) {
  const chars = [...piece.text];
  if (chars.length < 2 || widthOf(forFont(piece.text, piece.level)) <= maxWidth) return [piece];
  const middle = Math.ceil(chars.length / 2);
  return [chars.slice(0, middle), chars.slice(middle)].flatMap((half) =>
    cut({ ...piece, text: half.join('') }, maxWidth, widthOf),
  );
}

// One paragraph (no line breaks) as lines that fit `maxWidth`. `widthOf(text)` measures a string.
// Each line lists its pieces from left to right. `rtl` is true when the paragraph starts in Arabic.
export function layoutParagraph(paragraph, maxWidth, widthOf) {
  if (!paragraph.trim()) return [];
  const { levels, paragraphs } = bidi.getEmbeddingLevels(paragraph);
  const rtl = paragraphs[0].level % 2 === 1;
  const pieces = split(paragraph, levels)
    .flatMap((piece) => (piece.space ? [piece] : cut(piece, maxWidth, widthOf)))
    .map((piece) => {
      const text = forFont(piece.text, piece.level);
      return { ...piece, text, width: widthOf(text) };
    });

  const lines = [];
  let line = [];
  let width = 0;
  let spaces = [];
  const endLine = () => {
    if (line.length) lines.push({ rtl, width, pieces: toVisualOrder(line) });
    line = [];
    width = 0;
  };
  for (let i = 0; i < pieces.length; ) {
    if (pieces[i].space) {
      spaces.push(pieces[i]);
      i += 1;
      continue;
    }
    // A word can have several pieces, such as Arabic letters followed by a number.
    const word = [];
    while (i < pieces.length && !pieces[i].space) word.push(pieces[i++]);
    const sum = (list) => list.reduce((total, p) => total + p.width, 0);
    if (line.length && width + sum(spaces) + sum(word) > maxWidth) {
      endLine();
      spaces = [];
    }
    for (const piece of [...spaces, ...word]) {
      // Pieces of one very long word may still need several lines.
      if (line.length && !piece.space && width + piece.width > maxWidth) endLine();
      line.push(piece);
      width += piece.width;
    }
    spaces = [];
  }
  endLine();
  return lines;
}
