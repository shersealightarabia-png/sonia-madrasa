/**
 * Memory-safe, slice-based SHA-256 fingerprint, PDF header verification, and first-pages text extraction.
 * Designed for large mobile PDFs (up to 200+ MB): NEVER reads the full file into memory at once.
 * Detects Android/Chrome temporary File handle expiration cleanly and throws an Arabic error naming the file.
 */

const SHA256_SLICE_BYTES = 4 * 1024 * 1024; // 4 MiB chunks for streaming SHA-256

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

class Sha256Stream {
  private h0 = 0x6a09e667;
  private h1 = 0xbb67ae85;
  private h2 = 0x3c6ef372;
  private h3 = 0xa54ff53a;
  private h4 = 0x510e527f;
  private h5 = 0x9b05688c;
  private h6 = 0x1f83d9ab;
  private h7 = 0x5be0cd19;
  private block = new Uint8Array(64);
  private blockLen = 0;
  private totalBytes = 0;
  private w = new Uint32Array(64);

  update(chunk: Uint8Array): void {
    const len = chunk.length;
    this.totalBytes += len;
    let offset = 0;

    while (offset < len) {
      const space = 64 - this.blockLen;
      const take = Math.min(space, len - offset);
      this.block.set(chunk.subarray(offset, offset + take), this.blockLen);
      this.blockLen += take;
      offset += take;
      if (this.blockLen === 64) {
        this.compress(this.block);
        this.blockLen = 0;
      }
    }
  }

  private compress(blk: Uint8Array): void {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const j = i * 4;
      w[i] = ((blk[j] << 24) | (blk[j + 1] << 16) | (blk[j + 2] << 8) | blk[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = this.h0;
    let b = this.h1;
    let c = this.h2;
    let d = this.h3;
    let e = this.h4;
    let f = this.h5;
    let g = this.h6;
    let h = this.h7;

    for (let i = 0; i < 64; i++) {
      const S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    this.h0 = (this.h0 + a) >>> 0;
    this.h1 = (this.h1 + b) >>> 0;
    this.h2 = (this.h2 + c) >>> 0;
    this.h3 = (this.h3 + d) >>> 0;
    this.h4 = (this.h4 + e) >>> 0;
    this.h5 = (this.h5 + f) >>> 0;
    this.h6 = (this.h6 + g) >>> 0;
    this.h7 = (this.h7 + h) >>> 0;
  }

  digestHex(): string {
    const bitLen = this.totalBytes * 8;
    const padBuf = new Uint8Array([0x80]);
    this.update(padBuf);
    // Revert totalBytes addition from padding helper
    this.totalBytes -= 1;

    const zeroPadLen = this.blockLen <= 56 ? 56 - this.blockLen : 120 - this.blockLen;
    if (zeroPadLen > 0) {
      const zeros = new Uint8Array(zeroPadLen);
      this.block.set(zeros.subarray(0, Math.min(zeros.length, 64 - this.blockLen)), this.blockLen);
      if (this.blockLen + zeros.length >= 64) {
        this.compress(this.block);
        this.blockLen = (this.blockLen + zeros.length) - 64;
        if (this.blockLen > 0) {
          this.block.fill(0, 0, this.blockLen);
        }
      } else {
        this.blockLen += zeroPadLen;
      }
    }

    const highBits = Math.floor(bitLen / 0x100000000);
    const lowBits = bitLen >>> 0;
    const dv = new DataView(this.block.buffer, 56, 8);
    dv.setUint32(0, highBits, false);
    dv.setUint32(4, lowBits, false);
    this.compress(this.block);

    return [this.h0, this.h1, this.h2, this.h3, this.h4, this.h5, this.h6, this.h7]
      .map((v) => v.toString(16).padStart(8, '0'))
      .join('');
  }
}

export class FileHandleLostError extends Error {
  readonly code = 'FILE_HANDLE_LOST';
  readonly fileName: string;

  constructor(fileName: string) {
    super(`اختار الملف ده تاني (${fileName}) — المتصفح فقد صلاحية قراءة الملف من الهاتف قبل اكتمال العملية.`);
    this.name = 'FileHandleLostError';
    this.fileName = fileName;
  }
}

export function isFileHandleLostError(err: unknown): boolean {
  if (err instanceof FileHandleLostError) return true;
  const anyErr = err as { name?: string; code?: string; message?: string } | null;
  if (!anyErr) return false;
  if (anyErr.code === 'FILE_HANDLE_LOST') return true;
  const name = String(anyErr.name || '');
  const msg = String(anyErr.message || '');
  return (
    name === 'NotFoundError' ||
    name === 'NotReadableError' ||
    /could not be found|not found|not readable|requested file/i.test(msg)
  );
}

/**
 * Reads a bounded slice of a File/Blob safely and translates Chrome/Android handle expiration into Arabic.
 */
export async function safeReadBlobSlice(
  blob: Blob,
  start: number,
  end: number,
  fileName?: string
): Promise<ArrayBuffer> {
  const safeStart = Math.max(0, Math.min(start, blob.size));
  const safeEnd = Math.max(safeStart, Math.min(end, blob.size));
  try {
    return await blob.slice(safeStart, safeEnd).arrayBuffer();
  } catch (err) {
    if (isFileHandleLostError(err)) {
      throw new FileHandleLostError(fileName || (blob as File).name || 'الملف');
    }
    throw err;
  }
}

export async function verifyFileReadable(file: File): Promise<void> {
  if (file.size === 0) {
    throw new Error(`الملف «${file.name}» فارغ (0 بايت) — تأكد من الملف واختره مجدداً.`);
  }
  await safeReadBlobSlice(file, 0, Math.min(64, file.size), file.name);
}

export class UploadCancelledError extends Error {
  readonly code = 'UPLOAD_CANCELLED';

  constructor(message = 'تم إلغاء رفع الملف.') {
    super(message);
    this.name = 'UploadCancelledError';
  }
}

export function isUploadCancelledError(err: unknown): boolean {
  if (err instanceof UploadCancelledError) return true;
  const anyErr = err as { name?: string; code?: string } | null;
  return Boolean(anyErr && (anyErr.code === 'UPLOAD_CANCELLED' || anyErr.name === 'AbortError'));
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new UploadCancelledError();
  }
}

export async function computeFileSha256(
  input: Blob | ArrayBuffer | Uint8Array,
  opts?: { fileName?: string; onProgress?: (percent: number) => void; signal?: AbortSignal }
): Promise<string> {
  throwIfAborted(opts?.signal);

  if (input instanceof Uint8Array) {
    const stream = new Sha256Stream();
    stream.update(input);
    opts?.onProgress?.(100);
    return stream.digestHex();
  }
  if (input instanceof ArrayBuffer) {
    const stream = new Sha256Stream();
    stream.update(new Uint8Array(input));
    opts?.onProgress?.(100);
    return stream.digestHex();
  }

  const blob = input;
  const total = blob.size;
  const fileName = opts?.fileName || (blob as File).name || 'الملف';
  if (total === 0) {
    opts?.onProgress?.(100);
    return new Sha256Stream().digestHex();
  }

  const stream = new Sha256Stream();
  let offset = 0;
  while (offset < total) {
    throwIfAborted(opts?.signal);
    const nextEnd = Math.min(offset + SHA256_SLICE_BYTES, total);
    const sliceBuf = await safeReadBlobSlice(blob, offset, nextEnd, fileName);
    throwIfAborted(opts?.signal);
    stream.update(new Uint8Array(sliceBuf));
    offset = nextEnd;
    opts?.onProgress?.(Math.min(100, Math.round((offset / total) * 100)));
  }

  return stream.digestHex();
}

export async function verifyPdfMagicBytes(blob: Blob, fileName?: string): Promise<boolean> {
  const headBuf = await safeReadBlobSlice(blob, 0, Math.min(1024, blob.size), fileName);
  const head = new Uint8Array(headBuf);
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

  const hexMatches = rawStream.matchAll(/<([0-9a-fA-F\s]{6,600})>/g);
  for (const m of hexMatches) {
    const decoded = decodeHexUtf16OrAscii(m[1]);
    if (decoded.trim().length > 1) {
      chunks.push(decoded.trim());
    }
    if (chunks.length >= 200) break;
  }

  // Linear scan for PDF (...) text literals to guarantee O(n) execution (no regex backtracking)
  const sanitized = rawStream.replace(/\\([()\\])/g, ' ');
  const litMatches = sanitized.matchAll(/\(([^()]{2,260})\)/g);
  for (const m of litMatches) {
    const unescaped = m[1].replace(/\\[nrt]/g, ' ');
    if (/[a-zA-Z\u0600-\u06FF\u0660-\u0669\uFE70-\uFEFC0-9]/.test(unescaped)) {
      chunks.push(unescaped.trim());
    }
    if (chunks.length >= 400) break;
  }

  return normalizeArabicPresentationForms(chunks.join(' '))
    .replace(/\s+/g, ' ')
    .trim();
}

async function tryInflateStream(bytes: Uint8Array, signal?: AbortSignal): Promise<string | null> {
  if (typeof DecompressionStream === 'undefined' || signal?.aborted) return null;
  for (const format of ['deflate', 'deflate-raw'] as const) {
    if (signal?.aborted) return null;
    try {
      const ds = new DecompressionStream(format);
      // Read concurrently BEFORE writing so large/partial zlib streams never deadlock on backpressure
      const readPromise = new Response(ds.readable).arrayBuffer();
      const writer = ds.writable.getWriter();
      void writer
        .write(bytes.slice())
        .then(() => writer.close())
        .catch(() => {
          try {
            void writer.abort();
          } catch {}
        });

      const ab = await Promise.race<ArrayBuffer | null>([
        readPromise,
        new Promise<null>((resolve) => {
          setTimeout(() => resolve(null), 250);
        }),
      ]);
      if (ab && ab.byteLength > 0) {
        const text = new TextDecoder('utf-8', { fatal: false }).decode(ab);
        if (text) return text;
      }
    } catch {
      // try next deflate mode
    }
  }
  return null;
}

export const FIRST_PAGES_TIMEOUT_MS = 10_000;

export function isMobileDeviceBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = String(navigator.userAgent || '');
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua);
}

export async function extractFirstPagesText(
  blob: Blob,
  fileName: string,
  opts?: { timeoutMs?: number; signal?: AbortSignal; skipCompressedStreams?: boolean }
): Promise<{
  text: string;
  isScannedLikely: boolean;
  timedOut?: boolean;
  fallbackNotice?: string;
}> {
  throwIfAborted(opts?.signal);
  const deadlineMs = opts?.timeoutMs ?? FIRST_PAGES_TIMEOUT_MS;
  const localController = new AbortController();
  const isMobile = isMobileDeviceBrowser();
  const skipCompressedStreams = opts?.skipCompressedStreams ?? isMobile;

  const onParentAbort = () => localController.abort();
  opts?.signal?.addEventListener('abort', onParentAbort, { once: true });

  const timeoutHandle = setTimeout(() => {
    localController.abort();
  }, deadlineMs);

  const runExtraction = async (): Promise<{
    text: string;
    isScannedLikely: boolean;
    timedOut?: boolean;
    fallbackNotice?: string;
  }> => {
    const lowerName = (fileName || '').toLowerCase();
    const isPlainText =
      (blob.type || '').startsWith('text/') ||
      /\.(txt|md|csv|json)$/i.test(lowerName);

    if (isPlainText) {
      const ab = await safeReadBlobSlice(blob, 0, Math.min(240000, blob.size), fileName);
      throwIfAborted(opts?.signal);
      const raw = new TextDecoder('utf-8', { fatal: false }).decode(ab);
      return { text: raw.trim().slice(0, 180000), isScannedLikely: false };
    }

    // Read ONLY a bounded initial slice (256 KB on mobile / 512 KB on desktop) so main thread never freezes
    const sliceLimit = isMobile ? 256 * 1024 : 512 * 1024;
    const ab = await safeReadBlobSlice(blob, 0, Math.min(sliceLimit, blob.size), fileName);
    throwIfAborted(opts?.signal);
    if (localController.signal.aborted) {
      return {
        text: '',
        isScannedLikely: true,
        timedOut: true,
        fallbackNotice: 'انتهت مهلة قراءة أول صفحات (10 ثواني) — تم الاعتماد على تصنيف اسم الملف تلقائياً.',
      };
    }

    // Yield once so timer callbacks/cancel clicks can always run smoothly
    await new Promise<void>((r) => setTimeout(r, 0));
    if (localController.signal.aborted) {
      return {
        text: '',
        isScannedLikely: true,
        timedOut: true,
        fallbackNotice: 'انتهت مهلة قراءة أول صفحات (10 ثواني) — تم الاعتماد على تصنيف اسم الملف تلقائياً.',
      };
    }

    const sliceBytes = new Uint8Array(ab);
    const latinStr = new TextDecoder('latin1').decode(sliceBytes);

    const collectedParts: string[] = [];

    const infoRegex = /\/(?:Title|Subject|Keywords|Author)\s*(?:\(([^()]{2,220})\)|<([0-9a-fA-F\s]{6,320})>)/g;
    let infoMatch: RegExpExecArray | null;
    while ((infoMatch = infoRegex.exec(latinStr)) !== null) {
      const val = infoMatch[1]
        ? infoMatch[1].replace(/\\([()\\])/g, '$1')
        : decodeHexUtf16OrAscii(infoMatch[2] || '');
      if (val && /[a-zA-Z\u0600-\u06FF]/.test(val)) {
        collectedParts.push(val.trim());
      }
      if (collectedParts.length >= 16) break;
    }

    let skippedCompressedOnPhone = false;
    if (!skipCompressedStreams && !localController.signal.aborted) {
      let searchPos = 0;
      let streamsInspected = 0;
      while (
        streamsInspected < 8 &&
        collectedParts.join(' ').length < 15000 &&
        !localController.signal.aborted
      ) {
        throwIfAborted(opts?.signal);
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
        if (len < 16 || len > 120_000) continue;

        const headerContext = latinStr.slice(Math.max(0, streamMarker - 200), streamMarker);
        if (/\/Subtype\s*\/Image\b/.test(headerContext)) continue;

        streamsInspected += 1;
        const rawChunk = sliceBytes.subarray(dataStart, dataEnd);
        let streamText = '';
        if (/\/FlateDecode\b/.test(headerContext)) {
          const inflated = await tryInflateStream(rawChunk, localController.signal);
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
        // Yield macrotask between streams so 10s Promise.race timer cannot be starved
        await new Promise<void>((r) => setTimeout(r, 0));
      }
    } else if (skipCompressedStreams && latinStr.includes('/FlateDecode')) {
      skippedCompressedOnPhone = true;
    }

    if (!localController.signal.aborted) {
      try {
        const utf8Slice = new TextDecoder('utf-8', { fatal: false }).decode(sliceBytes);
        const arabicRuns = utf8Slice.match(/[\u0600-\u06FF\uFE70-\uFEFC][\u0600-\u06FF\uFE70-\uFEFC\s٠-٩0-9،؛؟.\-]{6,140}/g);
        if (arabicRuns) {
          for (const run of arabicRuns.slice(0, 15)) {
            const clean = normalizeArabicPresentationForms(run).replace(/\s+/g, ' ').trim();
            if (clean.length > 6) collectedParts.push(clean);
          }
        }
      } catch {}
    }

    const merged = Array.from(new Set(collectedParts))
      .join('\n')
      .trim()
      .slice(0, 120000);

    let fallbackNotice: string | undefined;
    if (localController.signal.aborted && !opts?.signal?.aborted) {
      fallbackNotice =
        'انتهت مهلة قراءة أول صفحات (10 ثواني) — تم التصنيف تلقائياً من اسم الملف ومتابعة الرفع.';
    } else if (skippedCompressedOnPhone && merged.length < 40) {
      fallbackNotice =
        'قراءة الجداول المضغوطة في PDF معطلة على الهاتف لتفادي التوقف — تم الاعتماد على اسم الملف لمتابعة الرفع فوراً.';
    }

    return {
      text: merged,
      isScannedLikely: merged.length < 40,
      ...(localController.signal.aborted && !opts?.signal?.aborted ? { timedOut: true } : {}),
      ...(fallbackNotice ? { fallbackNotice } : {}),
    };
  };

  let raceTimeoutHandle: ReturnType<typeof setTimeout> | undefined;
  let onRaceAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      runExtraction(),
      new Promise<{
        text: string;
        isScannedLikely: boolean;
        timedOut: boolean;
        fallbackNotice: string;
      }>((resolve, reject) => {
        if (opts?.signal) {
          onRaceAbort = () => reject(new UploadCancelledError());
          opts.signal.addEventListener('abort', onRaceAbort, { once: true });
        }
        raceTimeoutHandle = setTimeout(() => {
          localController.abort();
          resolve({
            text: '',
            isScannedLikely: true,
            timedOut: true,
            fallbackNotice:
              'انتهت مهلة قراءة أول صفحات (10 ثواني) — تم الاعتماد على تصنيف اسم الملف ومتابعة الرفع.',
          });
        }, deadlineMs);
      }),
    ]);
  } catch (err: any) {
    if (isFileHandleLostError(err) || isUploadCancelledError(err)) {
      throw err;
    }
    return {
      text: '',
      isScannedLikely: true,
      timedOut: false,
      fallbackNotice: `تعذر قراءة محتوى صفحات PDF على هذا المتصفح (${err?.message || 'worker_error'}) — تم التصنيف من اسم الملف ومتابعة الرفع.`,
    };
  } finally {
    clearTimeout(timeoutHandle);
    if (raceTimeoutHandle !== undefined) clearTimeout(raceTimeoutHandle);
    opts?.signal?.removeEventListener('abort', onParentAbort);
    if (onRaceAbort) opts?.signal?.removeEventListener('abort', onRaceAbort);
  }
}

export interface CoverAndHeadSlice {
  firstPageText: string;
  coverImageBase64?: string;
  coverMimeType?: 'image/jpeg';
  pdfSnippetBase64?: string;
  isScannedLikely: boolean;
  fallbackNotice?: string;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

/**
 * Finds the first embedded JPEG stream (FF D8 FF ... FF D9) inside the PDF head slice
 * so Railway Gemini Vision can OCR Arabic scanned covers without hanging the mobile browser.
 */
function findFirstEmbeddedJpeg(bytes: Uint8Array): Uint8Array | null {
  const MIN_JPEG_BYTES = 8 * 1024;
  const MAX_JPEG_BYTES = 2_200_000;
  let searchIdx = 0;

  while (searchIdx + 3 < bytes.length) {
    // Look for JPEG SOI marker FF D8 FF
    let soi = -1;
    for (let i = searchIdx; i + 2 < bytes.length; i++) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
        soi = i;
        break;
      }
    }
    if (soi === -1) return null;

    // Look for JPEG EOI marker FF D9 after minimum cover size
    let eoi = -1;
    const limit = Math.min(bytes.length - 1, soi + MAX_JPEG_BYTES);
    for (let i = soi + MIN_JPEG_BYTES; i < limit; i++) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
        eoi = i + 2;
        break;
      }
    }
    if (eoi !== -1) {
      return bytes.subarray(soi, eoi);
    }

    searchIdx = soi + 3;
  }
  return null;
}

/**
 * Safely reads a bounded head slice (max 3 MB in 512 KB chunks) from a File/Blob
 * to extract first-page text, embedded cover JPEG, or a full PDF snippet (when <= 3.5 MB).
 * Hard-capped with Promise.race so mobile devices never hang.
 */
export async function extractCoverImageAndHeadSlice(
  blob: Blob,
  fileName: string,
  opts?: { timeoutMs?: number; maxHeadBytes?: number; signal?: AbortSignal }
): Promise<CoverAndHeadSlice> {
  throwIfAborted(opts?.signal);
  const timeoutMs = opts?.timeoutMs ?? 8_000;
  const maxHeadBytes = Math.min(opts?.maxHeadBytes ?? 3 * 1024 * 1024, blob.size);
  const isSmallPdf =
    blob.size > 0 &&
    blob.size <= 3.5 * 1024 * 1024 &&
    (/\.pdf$/i.test(fileName) || blob.type === 'application/pdf');

  let raceTimer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  const runWork = async (): Promise<CoverAndHeadSlice> => {
    const firstPages = await extractFirstPagesText(blob, fileName, {
      timeoutMs: Math.min(timeoutMs, 5_000),
      signal: opts?.signal,
    });

    // If plain text file, return text directly without binary JPEG scanning
    if ((blob.type || '').startsWith('text/') || /\.(txt|md|csv|json)$/i.test(fileName)) {
      return {
        firstPageText: firstPages.text,
        isScannedLikely: false,
        fallbackNotice: firstPages.fallbackNotice,
      };
    }

    // Small PDF (<=3.5 MB): send raw PDF bytes so Railway Gemini Vision reads cover & page 1 natively
    if (isSmallPdf) {
      const fullBuf = await safeReadBlobSlice(blob, 0, blob.size, fileName);
      throwIfAborted(opts?.signal);
      const pdfBytes = new Uint8Array(fullBuf);
      const header = new TextDecoder('latin1').decode(pdfBytes.subarray(0, Math.min(1024, pdfBytes.length)));
      if (header.includes('%PDF-')) {
        return {
          firstPageText: firstPages.text,
          pdfSnippetBase64: uint8ToBase64(pdfBytes),
          isScannedLikely: firstPages.isScannedLikely,
          fallbackNotice: firstPages.fallbackNotice,
        };
      }
    }

    // Larger PDF: read bounded head in 512 KB slices to locate embedded cover JPEG
    const chunkBytes = 512 * 1024;
    const targetBytes = Math.max(0, Math.min(maxHeadBytes, blob.size));
    const headBuf = new Uint8Array(targetBytes);
    let offset = 0;
    while (offset < targetBytes) {
      throwIfAborted(opts?.signal);
      const end = Math.min(offset + chunkBytes, targetBytes);
      const part = await safeReadBlobSlice(blob, offset, end, fileName);
      headBuf.set(new Uint8Array(part), offset);
      offset = end;
      await new Promise<void>((r) => setTimeout(r, 0));
    }

    const jpeg = findFirstEmbeddedJpeg(headBuf);
    return {
      firstPageText: firstPages.text,
      ...(jpeg
        ? {
            coverImageBase64: uint8ToBase64(jpeg),
            coverMimeType: 'image/jpeg' as const,
          }
        : {}),
      isScannedLikely: firstPages.isScannedLikely || !jpeg,
      fallbackNotice: firstPages.fallbackNotice,
    };
  };

  try {
    return await Promise.race([
      runWork(),
      new Promise<CoverAndHeadSlice>((resolve, reject) => {
        if (opts?.signal) {
          onAbort = () => reject(new UploadCancelledError());
          opts.signal.addEventListener('abort', onAbort, { once: true });
        }
        raceTimer = setTimeout(() => {
          resolve({
            firstPageText: '',
            isScannedLikely: true,
            fallbackNotice: 'انتهت مهلة تجهيز صورة الغلاف محلياً — تم إكمال التصنيف من اسم الملف.',
          });
        }, timeoutMs);
      }),
    ]);
  } catch (err: any) {
    if (isFileHandleLostError(err) || isUploadCancelledError(err)) {
      throw err;
    }
    return {
      firstPageText: '',
      isScannedLikely: true,
      fallbackNotice: `تعذر تجهيز غلاف الملف محلياً (${err?.message || 'slice_error'}) — تم التصنيف من اسم الملف.`,
    };
  } finally {
    if (raceTimer !== undefined) clearTimeout(raceTimer);
    if (onAbort) opts?.signal?.removeEventListener('abort', onAbort);
  }
}

export async function callServerClassifyFirstPage(params: {
  backendBaseUrl: string;
  idToken: string;
  fileName: string;
  firstPageText?: string;
  coverImageBase64?: string;
  coverMimeType?: string;
  pdfSnippetBase64?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{
  ok: boolean;
  hasVisualRead?: boolean;
  fromCover?: Record<string, any> | null;
  fromFirstPage?: Record<string, any> | null;
  scopeTag?: 'عام' | 'مشترك عام وأزهر' | 'أزهري صرف' | 'غير متوافق';
  pageOneSummary?: string;
  reasonArabic?: string;
}> {
  const controller = new AbortController();
  const timeoutMs = params.timeoutMs ?? 14_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const resp = await fetch(`${params.backendBaseUrl}/api/owner/classify-first-page`, {
      method: 'POST',
      mode: 'cors',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        fileName: params.fileName,
        firstPageText: params.firstPageText || '',
        coverImageBase64: params.coverImageBase64 || '',
        coverMimeType: params.coverMimeType || 'image/jpeg',
        pdfSnippetBase64: params.pdfSnippetBase64 || '',
      }),
      signal: controller.signal,
    });

    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) {
      return {
        ok: false,
        reasonArabic: `استجابة غير متوقعة من الخادم (HTTP ${resp.status}) — تم إكمال التصنيف من اسم الملف.`,
      };
    }

    const data = await resp.json();
    if (!resp.ok || !data?.ok) {
      return {
        ok: false,
        reasonArabic: String(
          data?.reasonArabic || `تعذر فحص الغلاف وأول صفحة على الخادم (HTTP ${resp.status}).`
        ),
      };
    }

    return data;
  } catch (err: any) {
    if (params.signal?.aborted) {
      throw new UploadCancelledError();
    }
    const isAbort = err?.name === 'AbortError';
    return {
      ok: false,
      reasonArabic: isAbort
        ? 'انتهت مهلة فحص الغلاف على الخادم (14 ثانية) — تم إكمال التصنيف من اسم الملف.'
        : `تعذر الاتصال بخادم فحص الغلاف (${err?.message || 'network_error'}) — تم إكمال التصنيف من اسم الملف.`,
    };
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

