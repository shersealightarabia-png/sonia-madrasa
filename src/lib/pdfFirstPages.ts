/**
 * Client-side SHA-256 fingerprint, PDF header verification, and first-pages text extraction.
 * Works safely on binary PDFs (including compressed FlateDecode streams & Arabic Presentation Forms),
 * plain TXT/MD files, and handles scanned/image PDFs without crashing.
 */

export async function computeFileSha256(input: Blob | ArrayBuffer | Uint8Array): Promise<string> {
  const buffer =
    input instanceof Uint8Array
      ? input.slice().buffer
      : input instanceof ArrayBuffer
      ? input
      : await input.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(digest));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyPdfMagicBytes(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
  const text = new TextDecoder('latin1').decode(head);
  return text.includes('%PDF-');
}

/**
 * Maps Unicode Arabic Presentation Forms-A/B (FE70-FEFF) often emitted inside
 * Egyptian educational PDF streams back to standard Unicode Arabic letters.
 */
export function normalizeArabicPresentationForms(input: string): string {
  return String(input || '')
    .replace(/[\uFE80]/g, 'ء')
    .replace(/[\uFE81\uFE82]/g, 'آ')
    .replace(/[\uFE83\uFE84]/g, 'أ')
    .replace(/[\uFE85\uFE86]/g, 'ؤ')
    .replace(/[\uFE87\uFE88]/g, 'إ')
    .replace(/[\uFE89-\uFE8C]/g, 'ئ')
    .replace(/[\uFE8D\uFE8E]/g, 'ا')
    .replace(/[\uFE8F-\uFE92]/g, 'ب')
    .replace(/[\uFE93\uFE94]/g, 'ة')
    .replace(/[\uFE95-\uFE98]/g, 'ت')
    .replace(/[\uFE99-\uFE9C]/g, 'ث')
    .replace(/[\uFE9D-\uFEA0]/g, 'ج')
    .replace(/[\uFEA1-\uFEA4]/g, 'ح')
    .replace(/[\uFEA5-\uFEA8]/g, 'خ')
    .replace(/[\uFEA9\uFEAA]/g, 'د')
    .replace(/[\uFEAB\uFEAC]/g, 'ذ')
    .replace(/[\uFEAD\uFEAE]/g, 'ر')
    .replace(/[\uFEAF\uFEB0]/g, 'ز')
    .replace(/[\uFEB1-\uFEB4]/g, 'س')
    .replace(/[\uFEB5-\uFEB8]/g, 'ش')
    .replace(/[\uFEB9-\uFEBC]/g, 'ص')
    .replace(/[\uFEBD-\uFEC0]/g, 'ض')
    .replace(/[\uFEC1-\uFEC4]/g, 'ط')
    .replace(/[\uFEC5-\uFEC8]/g, 'ظ')
    .replace(/[\uFEC9-\uFECC]/g, 'ع')
    .replace(/[\uFECD-\uFED0]/g, 'غ')
    .replace(/[\uFED1-\uFED4]/g, 'ف')
    .replace(/[\uFED5-\uFED8]/g, 'ق')
    .replace(/[\uFED9-\uFEDC]/g, 'ك')
    .replace(/[\uFEDD-\uFEE0]/g, 'ل')
    .replace(/[\uFEE1-\uFEE4]/g, 'م')
    .replace(/[\uFEE5-\uFEE8]/g, 'ن')
    .replace(/[\uFEE9-\uFEEC]/g, 'ه')
    .replace(/[\uFEED\uFEEE]/g, 'و')
    .replace(/[\uFEEF\uFEF0]/g, 'ى')
    .replace(/[\uFEF1-\uFEF4]/g, 'ي')
    .replace(/[\uFEF5\uFEF6]/g, 'لآ')
    .replace(/[\uFEF7\uFEF8]/g, 'لأ')
    .replace(/[\uFEF9\uFEFA]/g, 'لإ')
    .replace(/[\uFEFB\uFEFC]/g, 'لا');
}

function decodeHexUtf16OrAscii(hex: string): string {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length < 4) return '';
  if (clean.toUpperCase().startsWith('FEFF') || clean.length % 4 === 0) {
    let out = '';
    const start = clean.toUpperCase().startsWith('FEFF') ? 4 : 0;
    for (let i = start; i + 3 < clean.length; i += 4) {
      const code = parseInt(clean.slice(i, i + 4), 16);
      if (code === 0x0a || code === 0x0d || code === 0x20 || (code >= 0x21 && code <= 0xfffd)) {
        out += String.fromCharCode(code);
      }
    }
    if (/[a-zA-Z\u0600-\u06FF\uFE70-\uFEFC]/.test(out)) return out;
  }
  return '';
}

function extractReadableTokensFromPdfStreamText(rawStream: string): string {
  const chunks: string[] = [];

  // 1. Hex-encoded UTF-16BE / CID strings <...> inside BT..ET or standalone
  const hexMatches = rawStream.matchAll(/<([0-9a-fA-F\s]{6,800})>/g);
  for (const m of hexMatches) {
    const decoded = decodeHexUtf16OrAscii(m[1]);
    if (decoded.trim().length > 1) {
      chunks.push(decoded.trim());
    }
  }

  // 2. Literal PDF strings (...) Tj / TJ
  const litMatches = rawStream.matchAll(/\(([^()\\]{2,300}(?:\\.[^()\\]{0,200})*)\)\s*(?:Tj|'|")?/g);
  for (const m of litMatches) {
    const unescaped = m[1]
      .replace(/\\n/g, ' ')
      .replace(/\\r/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\');
    if (/[a-zA-Z\u0600-\u06FF\u0660-\u0669\uFE70-\uFEFC0-9]/.test(unescaped)) {
      chunks.push(unescaped.trim());
    }
  }

  return normalizeArabicPresentationForms(chunks.join(' '))
    .replace(/\s+/g, ' ')
    .trim();
}

async function tryInflateStream(bytes: Uint8Array): Promise<string | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  for (const format of ['deflate', 'deflate-raw'] as const) {
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      await writer.write(bytes.slice());
      await writer.close();
      const ab = await new Response(ds.readable).arrayBuffer();
      const text = new TextDecoder('utf-8', { fatal: false }).decode(ab);
      if (text) return text;
    } catch {
      // try next deflate mode
    }
  }
  return null;
}

export async function extractFirstPagesText(
  blob: Blob,
  fileName: string
): Promise<{ text: string; isScannedLikely: boolean }> {
  const lowerName = (fileName || '').toLowerCase();
  const isPlainText =
    blob.type.startsWith('text/') ||
    /\.(txt|md|csv|json)$/i.test(lowerName);

  if (isPlainText) {
    try {
      const raw = await blob.slice(0, 240000).text();
      return { text: raw.trim().slice(0, 180000), isScannedLikely: false };
    } catch {
      return { text: '', isScannedLikely: false };
    }
  }

  // Inspect first 700 KB of PDF (covers metadata + first few pages)
  const sliceBytes = new Uint8Array(await blob.slice(0, 720 * 1024).arrayBuffer());
  const latinStr = new TextDecoder('latin1').decode(sliceBytes);

  const collectedParts: string[] = [];

  // Extract PDF /Title /Subject /Keywords /Author UTF-16BE or ASCII metadata if present
  const infoRegex = /\/(?:Title|Subject|Keywords|Author)\s*(?:\(([^)]{2,300})\)|<([0-9a-fA-F\s]{6,400})>)/g;
  let infoMatch: RegExpExecArray | null;
  while ((infoMatch = infoRegex.exec(latinStr)) !== null) {
    const val = infoMatch[1]
      ? infoMatch[1].replace(/\\([()\\])/g, '$1')
      : decodeHexUtf16OrAscii(infoMatch[2] || '');
    if (val && /[a-zA-Z\u0600-\u06FF]/.test(val)) {
      collectedParts.push(val.trim());
    }
  }

  // Decompress up to 16 FlateDecode streams from first pages
  let searchPos = 0;
  let streamsInspected = 0;
  while (streamsInspected < 18 && collectedParts.join(' ').length < 25000) {
    const streamMarker = latinStr.indexOf('stream', searchPos);
    if (streamMarker === -1) break;
    let dataStart = streamMarker + 6;
    if (latinStr[dataStart] === '\r' && latinStr[dataStart + 1] === '\n') dataStart += 2;
    else if (latinStr[dataStart] === '\n' || latinStr[dataStart] === '\r') dataStart += 1;

    const endMarker = latinStr.indexOf('endstream', dataStart);
    if (endMarker === -1) break;
    searchPos = endMarker + 9;

    let dataEnd = endMarker;
    while (dataEnd > dataStart && (latinStr[dataEnd - 1] === '\n' || latinStr[dataEnd - 1] === '\r')) {
      dataEnd -= 1;
    }

    const len = dataEnd - dataStart;
    if (len < 16 || len > 180_000) continue;

    // Look back slightly to see if this stream is an /Image XObject (skip image blobs)
    const headerContext = latinStr.slice(Math.max(0, streamMarker - 220), streamMarker);
    if (/\/Subtype\s*\/Image\b/.test(headerContext)) continue;

    streamsInspected += 1;
    const rawChunk = sliceBytes.subarray(dataStart, dataEnd);
    let streamText = '';
    if (/\/FlateDecode\b/.test(headerContext)) {
      const inflated = await tryInflateStream(rawChunk);
      if (inflated) streamText = inflated;
    } else {
      streamText = new TextDecoder('utf-8', { fatal: false }).decode(rawChunk);
    }

    if (streamText && (streamText.includes('BT') || streamText.includes('Tj') || streamText.includes('TJ'))) {
      const extracted = extractReadableTokensFromPdfStreamText(streamText);
      if (extracted.length > 3) {
        collectedParts.push(extracted);
      }
    }
  }

  // Fallback UTF-8 plain run scan on raw slice (catches embedded XML XMP metadata)
  try {
    const utf8Slice = new TextDecoder('utf-8', { fatal: false }).decode(sliceBytes);
    const arabicRuns = utf8Slice.match(/[\u0600-\u06FF\uFE70-\uFEFC][\u0600-\u06FF\uFE70-\uFEFC\s٠-٩0-9،؛؟.\-]{6,180}/g);
    if (arabicRuns) {
      for (const run of arabicRuns.slice(0, 25)) {
        const clean = normalizeArabicPresentationForms(run).replace(/\s+/g, ' ').trim();
        if (clean.length > 6) collectedParts.push(clean);
      }
    }
  } catch {}

  const merged = Array.from(new Set(collectedParts))
    .join('\n')
    .trim()
    .slice(0, 120000);

  return {
    text: merged,
    isScannedLikely: merged.length < 40,
  };
}
