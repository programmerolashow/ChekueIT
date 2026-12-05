import jsQR from 'jsqr';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ProcessedDocumentClientResult {
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  sha256Hash: string;
  rawBase64?: string;
  pageImagesBase64: Array<{ mimeType: string; data: string }>;
  previewDataUrl: string;
  extractedPdfText: string;
  pageCount: number;
  embeddedQrPayloads: string[];
}

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await window.crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function scanCanvasForQr(canvas: HTMLCanvasElement): string[] {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  const results = new Set<string>();

  const tryDecode = (w: number, h: number, data: Uint8ClampedArray) => {
    const code = jsQR(data, w, h, { inversionAttempts: 'attemptBoth' });
    if (code?.data) {
      results.add(code.data.trim());
    }
  };

  const fullImage = ctx.getImageData(0, 0, canvas.width, canvas.height);
  tryDecode(canvas.width, canvas.height, fullImage.data);

  // Also scan 4 quadrants if QR code is small inside a full page document
  if (canvas.width >= 400 && canvas.height >= 400) {
    const halfW = Math.floor(canvas.width / 2);
    const halfH = Math.floor(canvas.height / 2);
    const regions = [
      [0, 0, halfW, halfH],
      [halfW, 0, halfW, halfH],
      [0, halfH, halfW, halfH],
      [halfW, halfH, halfW, halfH],
    ];
    for (const [x, y, w, h] of regions) {
      const regionData = ctx.getImageData(x, y, w, h);
      tryDecode(w, h, regionData.data);
    }
  }

  return Array.from(results);
}

async function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This image could not be opened. Please try another file.'));
    img.src = dataUrl;
  });
}

export async function extractQrFromImageFile(file: File): Promise<{ payloads: string[]; previewUrl: string }> {
  const buffer = await file.arrayBuffer();
  const base64 = arrayBufferToBase64(buffer);
  const mime = file.type || 'image/png';
  const previewUrl = `data:${mime};base64,${base64}`;
  const img = await loadImageElement(previewUrl);

  const maxDim = 1800;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { payloads: [], previewUrl };
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const payloads = scanCanvasForQr(canvas);
  return { payloads, previewUrl };
}

export async function extractQrFromPdfFile(file: File): Promise<string[]> {
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
  const found = new Set<string>();
  const pagesToScan = Math.min(pdf.numPages, 5);

  for (let p = 1; p <= pagesToScan; p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 2.0 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) continue;
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    for (const qr of scanCanvasForQr(canvas)) {
      found.add(qr);
    }
  }

  return Array.from(found);
}

export async function processDocumentFile(file: File): Promise<ProcessedDocumentClientResult> {
  const allowed = new Set(['application/pdf', 'image/png', 'image/jpeg']);
  if (!allowed.has(file.type)) {
    throw new Error('Unsupported file format. Please upload a PDF, JPEG, or PNG document.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('File exceeds the 10 MB security upload limit.');
  }

  const buffer = await file.arrayBuffer();
  const sha256Hash = await computeSha256Hex(buffer);
  // Always sent: the server hashes and validates these exact bytes.
  const rawBase64 = arrayBufferToBase64(buffer);

  if (file.type === 'application/pdf') {
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
    const pageCount = pdf.numPages;
    const pagesToRender = Math.min(pageCount, 3);
    const pageImagesBase64: Array<{ mimeType: string; data: string }> = [];
    const qrSet = new Set<string>();
    const textChunks: string[] = [];
    let previewDataUrl = '';

    for (let p = 1; p <= pagesToRender; p++) {
      const page = await pdf.getPage(p);
      const textContent = await page.getTextContent();
      const pageText = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .trim();
      if (pageText) textChunks.push(`[Page ${p}] ${pageText}`);

      const viewport = page.getViewport({ scale: 1.8 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;

      for (const qr of scanCanvasForQr(canvas)) {
        qrSet.add(qr);
      }

      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      if (p === 1) previewDataUrl = dataUrl;
      pageImagesBase64.push({
        mimeType: 'image/jpeg',
        data: dataUrl.split(',')[1],
      });
    }

    return {
      fileName: file.name,
      mimeType: file.type,
      fileSizeBytes: file.size,
      sha256Hash,
      rawBase64,
      pageImagesBase64,
      previewDataUrl,
      extractedPdfText: textChunks.join('\n'),
      pageCount,
      embeddedQrPayloads: Array.from(qrSet),
    };
  }

  // Image file (PNG / JPEG)
  const base64Original = arrayBufferToBase64(buffer);
  const dataUrl = `data:${file.type};base64,${base64Original}`;
  const img = await loadImageElement(dataUrl);

  const maxDim = 1800;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Your browser could not process this file. Please try another browser.');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const embeddedQrPayloads = scanCanvasForQr(canvas);
  const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.9);

  return {
    fileName: file.name,
    mimeType: file.type,
    fileSizeBytes: file.size,
    sha256Hash,
    rawBase64: base64Original,
    pageImagesBase64: [
      {
        mimeType: 'image/jpeg',
        data: compressedDataUrl.split(',')[1],
      },
    ],
    previewDataUrl: dataUrl,
    extractedPdfText: '',
    pageCount: 1,
    embeddedQrPayloads,
  };
}
