/**
 * Reads the text of an uploaded agreement in the browser (PDF, DOCX, TXT).
 * Only the extracted text is sent to the server, never the file.
 *
 * - The type is checked from the file's bytes, not its name.
 * - PDF: text layer per page, with [[Page n]] markers; pages without text
 *   (scanned images) are counted and disclosed. There is no OCR.
 * - DOCX: paragraphs from word/document.xml; Heading/Title styles become "## ".
 */

export const MAX_AGREEMENT_FILE_MB = 15;
const MAX_PDF_PAGES = 400;

export interface ExtractedAgreement {
  text: string;
  pageCount?: number;
  notes: string[];
  incomplete: boolean;
}

export class ExtractionError extends Error {}

type Kind = 'pdf' | 'docx' | 'txt';

async function sniff(file: File): Promise<Kind | null> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const ascii = String.fromCharCode(...head);
  if (ascii.startsWith('%PDF-')) return 'pdf';
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return /\.docx$/i.test(file.name) || file.type.includes('wordprocessingml') ? 'docx' : null;
  if (head[0] === 0xd0 && head[1] === 0xcf) return null; // legacy .doc
  if (/\.(txt|text|md)$/i.test(file.name) || file.type.startsWith('text/')) return 'txt';
  return null;
}

export async function extractAgreementFile(file: File): Promise<ExtractedAgreement> {
  if (file.size === 0) throw new ExtractionError('This file is empty.');
  if (file.size > MAX_AGREEMENT_FILE_MB * 1024 * 1024) throw new ExtractionError(`This file is larger than ${MAX_AGREEMENT_FILE_MB} MB.`);
  const kind = await sniff(file);
  if (!kind) {
    throw new ExtractionError(
      /\.doc$/i.test(file.name)
        ? 'Old Word (.doc) files are not supported. Save it as .docx or PDF, or paste the text.'
        : 'This file type is not supported. Upload a PDF, Word (.docx) or text (.txt) file.'
    );
  }
  try {
    if (kind === 'pdf') return await extractPdf(file);
    if (kind === 'docx') return await extractDocx(file);
    return await extractTxt(file);
  } catch (err) {
    if (err instanceof ExtractionError) throw err;
    throw new ExtractionError('The text could not be read from this file. It may be damaged or password-protected. Try another copy, or paste the text.');
  }
}

async function extractTxt(file: File): Promise<ExtractedAgreement> {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf.subarray(0, 4096).some((b) => b === 0)) throw new ExtractionError('This does not look like a text file.');
  return { text: new TextDecoder('utf-8').decode(buf), notes: [], incomplete: false };
}

function looksLikeHeadingLine(line: string): boolean {
  if (line.length > 90 || line.length < 3 || /[.;,]$/.test(line)) return false;
  if (/^(section|article|clause|part)\s+[\dIVXLC]+/i.test(line)) return true;
  if (/^\d+(\.\d+)*\.?\s+[A-Z]/.test(line) && line.split(/\s+/).length <= 10) return true;
  const letters = line.replace(/[^A-Za-z]/g, '');
  return letters.length >= 4 && letters === letters.toUpperCase() && line.split(/\s+/).length <= 10;
}

async function extractPdf(file: File): Promise<ExtractedAgreement> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  }
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pageCount = pdf.numPages;
  const pages = Math.min(pageCount, MAX_PDF_PAGES);
  const out: string[] = [];
  let emptyPages = 0;
  for (let p = 1; p <= pages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    let raw = '';
    for (const item of content.items) {
      if (!('str' in item)) continue;
      raw += item.str + (item.hasEOL ? '\n' : item.str.endsWith(' ') ? '' : ' ');
    }
    const lines = raw.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (lines.join('').length < 30) {
      emptyPages++;
      continue;
    }
    // Re-join wrapped lines into paragraphs: break after sentence ends and around headings.
    let text = '';
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const prev = lines[i - 1];
      if (i === 0) text = looksLikeHeadingLine(line) ? `## ${line}` : line;
      else if (looksLikeHeadingLine(line)) text += `\n\n## ${line}`;
      else if (/[.!?:;]["')]?$/.test(prev) || looksLikeHeadingLine(prev) || /^([•\-–*]|\(?[a-z0-9]{1,3}[.)])\s/i.test(line)) text += `\n\n${line}`;
      else text += /-$/.test(prev) ? line : ` ${line}`;
    }
    out.push(`[[Page ${p}]]\n${text}`);
  }
  const notes: string[] = [];
  if (pages < pageCount) notes.push(`Only the first ${pages} of ${pageCount} pages were read.`);
  if (emptyPages) notes.push(`${emptyPages} of ${pages} page${pages === 1 ? '' : 's'} had no readable text (they may be scanned images) and could not be analysed.`);
  if (!out.length) {
    throw new ExtractionError('This PDF has no readable text: it is probably a scanned image. ChekueIT cannot read scanned agreements yet. Copy the text and paste it instead.');
  }
  return { text: out.join('\n\n'), pageCount, notes, incomplete: emptyPages > 0 || pages < pageCount };
}

async function extractDocx(file: File): Promise<ExtractedAgreement> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const entry = zip.file('word/document.xml');
  if (!entry) throw new ExtractionError('This Word file has no document text.');
  const xml = await entry.async('string');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new ExtractionError('This Word file could not be read.');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const paras = Array.from(doc.getElementsByTagNameNS(W, 'p'));
  const blocks: string[] = [];
  for (const p of paras) {
    let text = '';
    const walker = doc.createTreeWalker(p, NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode() as Element | null; n; n = walker.nextNode() as Element | null) {
      if (n.namespaceURI !== W) continue;
      if (n.localName === 't') text += n.textContent ?? '';
      else if (n.localName === 'tab') text += ' ';
      else if (n.localName === 'br' || n.localName === 'cr') text += '\n';
    }
    text = text.replace(/[ \t]+/g, ' ').trim();
    if (!text) continue;
    const style = p.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttributeNS(W, 'val') ?? '';
    const isHeading = /^(heading|title|subtitle)/i.test(style) || /^Heading\d/.test(style);
    blocks.push(isHeading ? `## ${text}` : text);
  }
  if (!blocks.length) throw new ExtractionError('No text was found in this Word file.');
  return { text: blocks.join('\n\n'), notes: [], incomplete: false };
}
