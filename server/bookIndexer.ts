import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { PDFDocument } from 'pdf-lib';
import type { GoogleGenAI } from '@google/genai';

const execFileAsync = promisify(execFile);

const CACHE_DIR = path.join(os.tmpdir(), 'sonia_book_index_cache');
const MAX_PDF_BYTES = 260 * 1024 * 1024; // 260 MB guard
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const DRIVE_DOWNLOAD_TIMEOUT_MS = 35_000; // 35s max per Drive fetch
const OCR_TIMEOUT_MS = 38_000; // 38s generous timeout for robust OCR reading
const GS_TIMEOUT_MS = 15_000; // 15s max per Ghostscript render
const OCR_CONCURRENCY = 2; // Bounded parallel workers
const TEXT_LAYER_MIN_CHARS = 100;
const TEXT_LAYER_MIN_WORDS = 15;

let cachedParsedDoc: {
  fileId: string;
  doc: PDFDocument;
  pdfJsDoc: any | null;
  totalPages: number;
  loadedAt: number;
} | null = null;

let ghostscriptAvailable: boolean | null = null;

async function isGhostscriptAvailable(): Promise<boolean> {
  if (ghostscriptAvailable !== null) return ghostscriptAvailable;
  try {
    await execFileAsync('gs', ['--version'], { timeout: 3000 });
    ghostscriptAvailable = true;
  } catch {
    ghostscriptAvailable = false;
  }
  return ghostscriptAvailable;
}

let pdfjsLibPromise: Promise<any> | null = null;

async function getPdfjsLib(): Promise<any | null> {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist/legacy/build/pdf.mjs').catch(() => null);
  }
  return pdfjsLibPromise;
}

export type BookIndexStage =
  | 'drive_download'
  | 'pdf_parse'
  | 'text_layer'
  | 'ocr'
  | 'gemini_quota'
  | 'timeout'
  | 'done';

export type PageExtractionMethod =
  | 'text_layer'
  | 'ocr_gemini'
  | 'ocr_gemini_light'
  | 'missing';

export type PageLanguageProfile = 'english_mixed' | 'arabic_science' | 'arabic';

export interface ExtractedBookPageQuestion {
  number: string;
  text: string;
  options: string[];
  answerHint: string;
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface ExtractedBookPage {
  fileId: string;
  filePageNumber: number;
  printedPageNumber: string;
  unitTitle: string;
  lessonTitle: string;
  isCoverOrToc: boolean;
  bodyText: string;
  summaryPoints: string[];
  questions: ExtractedBookPageQuestion[];
  extractionMethod: PageExtractionMethod;
  missing?: boolean;
  pageError?: string;
  diagnostic?: {
    step: string;
    hasTextLayer: boolean;
    textLayerChars: number;
    imageBytes: number;
    imageWidth: number;
    imageHeight: number;
    timingMs: Record<string, number>;
    methodChosen: string;
  };
}

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function safeId(raw: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_\-]/g, '');
  if (!cleaned || cleaned.length > 128) {
    throw new Error('INVALID_FILE_ID');
  }
  return cleaned;
}

function getCachePath(fileId: string): string {
  return path.join(CACHE_DIR, `${safeId(fileId)}.pdf`);
}

export function cleanupExpiredBookCaches(): void {
  try {
    ensureCacheDir();
    const now = Date.now();
    for (const name of fs.readdirSync(CACHE_DIR)) {
      const full = path.join(CACHE_DIR, name);
      const stat = fs.statSync(full);
      if (now - stat.mtimeMs > CACHE_TTL_MS) {
        fs.unlinkSync(full);
      }
    }
    if (cachedParsedDoc && now - cachedParsedDoc.loadedAt > 10 * 60 * 1000) {
      try {
        cachedParsedDoc.pdfJsDoc?.destroy?.();
      } catch {
        // Ignore
      }
      cachedParsedDoc = null;
    }
  } catch {
    // Non-fatal cleanup
  }
}

export function removeBookCache(fileId: string): void {
  try {
    if (cachedParsedDoc?.fileId === fileId) {
      try {
        cachedParsedDoc.pdfJsDoc?.destroy?.();
      } catch {
        // Ignore
      }
      cachedParsedDoc = null;
    }
    const p = getCachePath(fileId);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {
    // Non-fatal
  }
}

async function downloadDrivePdfToCache(
  fileId: string,
  driveFileId: string,
  driveAccessToken: string
): Promise<string> {
  cleanupExpiredBookCaches();
  ensureCacheDir();
  const safeDriveId = safeId(driveFileId);
  const cachePath = getCachePath(fileId);

  if (fs.existsSync(cachePath)) {
    const stat = fs.statSync(cachePath);
    if (stat.size > 100 && Date.now() - stat.mtimeMs < CACHE_TTL_MS) {
      return cachePath;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DRIVE_DOWNLOAD_TIMEOUT_MS);

  try {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeDriveId)}?alt=media`;
    const resp = await fetch(url, {
      headers: {
        Authorization: `Bearer ${driveAccessToken}`,
      },
      signal: controller.signal,
    });

    if (!resp.ok) {
      if (resp.status === 401 || resp.status === 403) {
        throw new Error('DRIVE_AUTH_EXPIRED');
      }
      throw new Error(`DRIVE_DOWNLOAD_HTTP_${resp.status}`);
    }

    const contentLength = Number(resp.headers.get('content-length') || 0);
    if (contentLength > MAX_PDF_BYTES) {
      throw new Error('PDF_TOO_LARGE');
    }

    const arrBuf = await resp.arrayBuffer();
    if (arrBuf.byteLength > MAX_PDF_BYTES) {
      throw new Error('PDF_TOO_LARGE');
    }
    const buf = Buffer.from(arrBuf);
    const magic = buf.subarray(0, 5).toString('ascii');
    if (magic !== '%PDF-') {
      throw new Error('INVALID_PDF_MAGIC');
    }

    const tmpPath = `${cachePath}.tmp_${Date.now()}`;
    fs.writeFileSync(tmpPath, buf);
    fs.renameSync(tmpPath, cachePath);
    return cachePath;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('DRIVE_DOWNLOAD_TIMEOUT');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function loadCachedPdfDocs(
  fileId: string,
  cachePath: string
): Promise<{ doc: PDFDocument; pdfJsDoc: any | null; totalPages: number }> {
  if (
    cachedParsedDoc &&
    cachedParsedDoc.fileId === fileId &&
    Date.now() - cachedParsedDoc.loadedAt < 10 * 60 * 1000
  ) {
    return {
      doc: cachedParsedDoc.doc,
      pdfJsDoc: cachedParsedDoc.pdfJsDoc,
      totalPages: cachedParsedDoc.totalPages,
    };
  }

  if (cachedParsedDoc?.pdfJsDoc) {
    try {
      cachedParsedDoc.pdfJsDoc.destroy?.();
    } catch {
      // Ignore
    }
  }

  const fullBytes = fs.readFileSync(cachePath);
  const srcDoc = await PDFDocument.load(fullBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();

  let pdfJsDoc: any | null = null;
  try {
    const pdfjs = await getPdfjsLib();
    if (pdfjs && typeof pdfjs.getDocument === 'function') {
      const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(fullBytes),
        disableFontFace: true,
        isEvalSupported: false,
        useSystemFonts: false,
        verbosity: 0,
      });
      pdfJsDoc = await loadingTask.promise;
    }
  } catch {
    pdfJsDoc = null;
  }

  cachedParsedDoc = {
    fileId,
    doc: srcDoc,
    pdfJsDoc,
    totalPages,
    loadedAt: Date.now(),
  };

  return { doc: srcDoc, pdfJsDoc, totalPages };
}

function detectPageLanguage(
  subjectId: string,
  bookTitle: string,
  sampleText: string
): PageLanguageProfile {
  const s = `${subjectId || ''} ${bookTitle || ''}`.toLowerCase();
  const isEnglishBook =
    subjectId === 'english' ||
    /(english|انجليزي|إنجليزي|انجلش|bit\s*by\s*bit|gem|el-?moasser\s*eng|المعاصر\s*انجليزي|المعاصر\s*إنجليزي|hello|new\s*hello)/.test(
      s
    );
  if (isEnglishBook) return 'english_mixed';

  const latinChars = (sampleText.match(/[a-zA-Z]/g) || []).length;
  const arabicChars = (sampleText.match(/[\u0600-\u06ff]/g) || []).length;
  if (latinChars >= 30 && latinChars >= arabicChars * 0.5) {
    return 'english_mixed';
  }

  if (
    subjectId === 'math' ||
    subjectId === 'science' ||
    subjectId === 'ict' ||
    /(رياضيات|علوم|math|science|ict|تكنولوجيا|حاسب)/.test(s)
  ) {
    return 'arabic_science';
  }

  return 'arabic';
}

async function extractEmbeddedTextLayer(
  pdfJsDoc: any | null,
  pageNumber: number
): Promise<{ text: string; usable: boolean }> {
  if (!pdfJsDoc) return { text: '', usable: false };
  try {
    const page = await pdfJsDoc.getPage(pageNumber);
    const content = await page.getTextContent({ normalizeWhitespace: true });
    const items: any[] = Array.isArray(content?.items) ? content.items : [];
    const lines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;

    for (const item of items) {
      const str = String(item?.str || '');
      if (!str) continue;
      const y = Array.isArray(item?.transform) ? Math.round(Number(item.transform[5]) / 5) : null;
      if (lastY !== null && y !== null && y !== lastY && currentLine.trim()) {
        lines.push(currentLine.trim());
        currentLine = str;
      } else {
        currentLine += (currentLine && !currentLine.endsWith(' ') && !str.startsWith(' ') ? ' ' : '') + str;
      }
      if (item?.hasEOL && currentLine.trim()) {
        lines.push(currentLine.trim());
        currentLine = '';
        lastY = null;
      } else if (y !== null) {
        lastY = y;
      }
    }
    if (currentLine.trim()) lines.push(currentLine.trim());

    const joined = lines.join('\n').replace(/[ \t]{2,}/g, ' ').trim();
    if (!joined) return { text: '', usable: false };

    const badChars = (joined.match(/[\uFFFD\uE000-\uF8FF]/g) || []).length;
    if (badChars > joined.length * 0.08) {
      return { text: joined, usable: false };
    }

    const meaningfulChars = (joined.match(/[a-zA-Z0-9\u0600-\u06ff]/g) || []).length;
    const words = joined
      .split(/\s+/)
      .filter((w) => /[a-zA-Z\u0600-\u06ff]{2,}/.test(w)).length;

    const usable = meaningfulChars >= TEXT_LAYER_MIN_CHARS && words >= TEXT_LAYER_MIN_WORDS;
    return { text: joined, usable };
  } catch {
    return { text: '', usable: false };
  }
}

function buildPageFromTextLayer(params: {
  fileId: string;
  filePageNumber: number;
  text: string;
  previousLessonTitle: string;
  previousUnitTitle: string;
}): ExtractedBookPage {
  const lines = params.text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let printedPageNumber = 'unknown';
  const edgeLines = [...lines.slice(0, 2), ...lines.slice(-2)];
  for (const l of edgeLines) {
    const m = l.match(/^(?:صفحة|page|p\.?)?\s*(\d{1,4})\s*$/i);
    if (m) {
      printedPageNumber = m[1];
      break;
    }
  }

  let unitTitle = '';
  let lessonTitle = '';
  for (const l of lines.slice(0, 10)) {
    if (!unitTitle && /^(?:unit\s*\d+|الوحدة\s+|الباب\s+|module\s*\d+)/i.test(l)) {
      unitTitle = l.slice(0, 160);
    } else if (
      !lessonTitle &&
      /^(?:lesson\s*\d+|الدرس\s+|chapter\s*\d+|part\s*\d+|test\s*\d+|quiz\s*\d+|exam\s*\d+|exercise)/i.test(l)
    ) {
      lessonTitle = l.slice(0, 180);
    }
  }

  const lowerHead = lines.slice(0, 8).join(' ').toLowerCase();
  const isCoverOrToc =
    params.filePageNumber <= 2 &&
    /(contents|فهرس|table of contents|المحتويات|الغلاف|إصدار|edition|وزارة التربية)/.test(lowerHead) &&
    lines.length <= 28;

  const questions: ExtractedBookPageQuestion[] = [];
  for (let i = 0; i < lines.length && questions.length < 20; i++) {
    const line = lines[i];
    const qMatch = line.match(
      /^(?:س\s*(\d+)|(\d{1,2})\s*[\.\-\)]\s+)(.{8,})/
    );
    if (qMatch) {
      const qNum = String(qMatch[1] || qMatch[2]);
      const qText = qMatch[3].trim();
      if (!/(^\d+\s*$|^http|^www\.)/i.test(qText)) {
        const options: string[] = [];
        for (let k = i + 1; k < Math.min(lines.length, i + 5); k++) {
          const opt = lines[k];
          if (/^(?:[a-dA-D][\.\)\-]\s+|[أبجد][\.\)\-]\s+)/.test(opt)) {
            options.push(opt.slice(0, 180));
          } else {
            break;
          }
        }
        questions.push({
          number: qNum,
          text: qText.slice(0, 480),
          options: options.slice(0, 6),
          answerHint: '',
          difficulty: 'medium',
        });
      }
    }
  }

  const summaryPoints = lines
    .filter((l) => l.length >= 24 && l.length <= 240 && !/^(?:[a-dA-D]|[أبجد])[\.\)]/.test(l))
    .slice(0, 6)
    .map((l) => l.slice(0, 240));

  return {
    fileId: params.fileId,
    filePageNumber: params.filePageNumber,
    printedPageNumber,
    unitTitle: (unitTitle || (!isCoverOrToc ? params.previousUnitTitle : '')).slice(0, 160),
    lessonTitle: (lessonTitle || (!isCoverOrToc ? params.previousLessonTitle : '')).slice(0, 180),
    isCoverOrToc,
    bodyText: params.text.slice(0, 10000),
    summaryPoints,
    questions,
    extractionMethod: 'text_layer',
  };
}

/**
 * Render ONE PDF page to a precise 150 DPI grayscale JPEG using Ghostscript.
 */
async function renderPageToGrayscaleJpeg(
  cachePath: string,
  pageNumber: number
): Promise<{ base64: string; width: number; height: number; sizeBytes: number } | null> {
  if (!(await isGhostscriptAvailable())) return null;
  ensureCacheDir();
  const dpi = 150;
  const quality = 70;
  // Contrast boost transfer curve: darkens faint ink, pushes off-white background to pure white
  const transfer = '{0.15 sub 1.40 mul dup 0 lt {pop 0} if dup 1 gt {pop 1} if} settransfer';

  const outPath = path.join(
    CACHE_DIR,
    `tmp_ocr_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}_p${pageNumber}.jpg`
  );

  try {
    await execFileAsync(
      'gs',
      [
        '-q',
        '-dNOPAUSE',
        '-dBATCH',
        '-dSAFER',
        '-sDEVICE=jpeggray',
        `-r${dpi}`,
        `-dJPEGQ=${quality}`,
        '-dTextAlphaBits=4',
        '-dGraphicsAlphaBits=4',
        `-dFirstPage=${pageNumber}`,
        `-dLastPage=${pageNumber}`,
        '-c',
        transfer,
        '-f',
        cachePath,
        `-sOutputFile=${outPath}`,
      ],
      { timeout: GS_TIMEOUT_MS }
    );
    if (!fs.existsSync(outPath)) return null;
    const buf = fs.readFileSync(outPath);
    if (buf.length < 500) return null;
    return {
      base64: buf.toString('base64'),
      width: 1240, // typical 150 DPI A4 approx
      height: 1754,
      sizeBytes: buf.length,
    };
  } catch {
    return null;
  } finally {
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {
      // Ignore cleanup error
    }
  }
}

const PAGE_EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    printedPageNumber: {
      type: 'string',
      description: 'Printed page number on the paper itself (e.g. "3" or "25") or "unknown".',
    },
    unitTitle: {
      type: 'string',
      description: 'Unit/chapter heading if visible on this page, or "".',
    },
    lessonTitle: {
      type: 'string',
      description: 'Lesson/test/section heading on this page, or "".',
    },
    isCoverOrToc: {
      type: 'boolean',
      description: 'true only if cover, table of contents, or ad page.',
    },
    bodyText: {
      type: 'string',
      description: 'Complete verbatim text extracted from the page (preserve original English vocabulary, sentences, and Arabic instructions accurately). Do not invent anything.',
    },
    summaryPoints: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 6 concise ordered key points from this page.',
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          number: { type: 'string', description: 'Exact printed question number (e.g. "1", "س2", "A").' },
          text: { type: 'string', description: 'Full question text exactly as printed.' },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: 'Multiple choice options if present, else [].',
          },
          answerHint: {
            type: 'string',
            description: 'Answer or short hint if printed on the same page, else "".',
          },
          difficulty: {
            type: 'string',
            description: 'easy | medium | hard',
          },
        },
        required: ['number', 'text', 'options', 'answerHint', 'difficulty'],
      },
      description: 'All questions/exercises on this page numbered as printed (up to 20).',
    },
  },
  required: [
    'printedPageNumber',
    'unitTitle',
    'lessonTitle',
    'isCoverOrToc',
    'bodyText',
    'summaryPoints',
    'questions',
  ],
};

function buildOcrSystemPrompt(params: {
  language: PageLanguageProfile;
  subjectName: string;
  bookTitle: string;
  filePageNumber: number;
  previousLessonTitle: string;
}): string {
  const prevHint = params.previousLessonTitle || 'غير محدد';
  if (params.language === 'english_mixed') {
    return `You are a precise bilingual OCR & indexing engine (English AND Arabic) for the Egyptian curriculum book "${params.bookTitle}" (${params.subjectName}), page ${params.filePageNumber}.
Strict rules:
1. Read EVERY English word, vocabulary item, grammar rule, reading passage, choice (a/b/c/d), AND every Arabic instruction/translation accurately. Do NOT drop English text or substitute Arabic translation for English content.
2. Put the printed page number in printedPageNumber (or "unknown").
3. If no new lesson title appears, carry forward "${prevHint}" when clearly continuing the same lesson.
4. Extract every exercise/question on this page with its exact printed number into questions[].
5. Never invent text not visible on the page. Return compact JSON.`;
  }

  if (params.language === 'arabic_science') {
    return `أنت نظام فهرسة وOCR دقيق للمنهج المصري (${params.subjectName} — ${params.bookTitle}) صفحة ${params.filePageNumber}.
اقرأ النص العربي والرموز العلمية والأرقام والمعادلات الإنجليزية بدقة كاملة.
1. رقم الصفحة المطبوع في printedPageNumber (وإلا "unknown").
2. استمرار الدرس السابق (${prevHint}) إذا لم يظهر عنوان جديد.
3. استخرج كل الأسئلة والتدريبات المرقمة كما هي في الكتاب داخل questions.
4. ممنوع اختراع أي نص.`;
  }

  return `أنت نظام فهرسة وOCR عربي دقيق لكتب المنهج المصري (${params.subjectName} — ${params.bookTitle}).
المطلوب: قراءة الصفحة رقم ${params.filePageNumber} قراءة كاملة وحرفية.
1. استخرج رقم الصفحة المطبوع في printedPageNumber (وإلا "unknown").
2. إذا كانت الصفحة امتداداً للدرس السابق احتفظ بعنوان (${prevHint}).
3. استخرج كل الأسئلة والتدريبات بنفس أرقامها المطبوعة في questions.
4. ممنوع اختراع أي نص أو سؤال غير موجود.`;
}

/**
 * Persistent helper to execute single-page OCR with the provided Gemini client instance.
 * Single persistent client session across server lifetime.
 */
async function runSinglePageOcrPersistent(params: {
  ai: GoogleGenAI;
  cachePath: string;
  srcDoc: PDFDocument;
  fileId: string;
  filePageNumber: number;
  bookTitle: string;
  subjectId?: string;
  subjectName: string;
  previousLessonTitle: string;
  previousUnitTitle: string;
  onGeminiCall: (is429: boolean) => void;
}): Promise<ExtractedBookPage & { diagnostic: any }> {
  const t0 = Date.now();
  const timings: Record<string, number> = {};

  // Step A: Check embedded text layer
  const tEmb = Date.now();
  let pdfJsDoc: any | null = null;
  try {
    const loaded = await loadCachedPdfDocs(params.fileId, params.cachePath);
    pdfJsDoc = loaded.pdfJsDoc;
  } catch {
    // Ignore
  }
  const embedded = await extractEmbeddedTextLayer(pdfJsDoc, params.filePageNumber);
  timings.textLayerCheckMs = Date.now() - tEmb;

  if (embedded.usable && embedded.text.trim().length >= 80) {
    const built = buildPageFromTextLayer({
      fileId: params.fileId,
      filePageNumber: params.filePageNumber,
      text: embedded.text,
      previousLessonTitle: params.previousLessonTitle,
      previousUnitTitle: params.previousUnitTitle,
    });
    timings.totalMs = Date.now() - t0;
    return {
      ...built,
      extractionMethod: 'text_layer',
      diagnostic: {
        step: 'text_layer_success',
        hasTextLayer: true,
        textLayerChars: embedded.text.length,
        imageBytes: 0,
        imageWidth: 0,
        imageHeight: 0,
        timingMs: timings,
        methodChosen: 'text_layer',
      },
    };
  }

  // Step B: Render 150 DPI Grayscale JPEG
  const tRender = Date.now();
  const jpegInfo = await renderPageToGrayscaleJpeg(params.cachePath, params.filePageNumber);
  timings.renderJpegMs = Date.now() - tRender;

  let mediaInput: any;
  let imgBytes = 0;
  let imgW = 0;
  let imgH = 0;

  if (jpegInfo) {
    mediaInput = {
      type: 'image',
      mime_type: 'image/jpeg',
      data: jpegInfo.base64,
    };
    imgBytes = jpegInfo.sizeBytes;
    imgW = jpegInfo.width;
    imgH = jpegInfo.height;
  } else {
    const singleDoc = await PDFDocument.create();
    const [copied] = await singleDoc.copyPages(params.srcDoc, [params.filePageNumber - 1]);
    singleDoc.addPage(copied);
    const miniBytes = await singleDoc.save();
    mediaInput = {
      type: 'document',
      mime_type: 'application/pdf',
      data: Buffer.from(miniBytes).toString('base64'),
    };
    imgBytes = miniBytes.length;
  }

  const language = detectPageLanguage(params.subjectId || '', params.bookTitle, embedded.text);
  const sysPrompt = buildOcrSystemPrompt({
    language,
    subjectName: params.subjectName,
    bookTitle: params.bookTitle,
    filePageNumber: params.filePageNumber,
    previousLessonTitle: params.previousLessonTitle,
  });

  const tOcr = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const interaction = await Promise.race([
      params.ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: sysPrompt,
        input: [
          mediaInput,
          {
            type: 'text',
            text:
              language === 'english_mixed'
                ? `Extract page ${params.filePageNumber} of "${params.bookTitle}" verbatim (English + Arabic), printed page number, unit/lesson title, summary bullets, and all numbered questions.`
                : `استخرج محتوى الصفحة ${params.filePageNumber} من "${params.bookTitle}" حرفياً، رقم الصفحة المطبوع، عنوان الوحدة/الدرس، نقاط الشرح، وكل الأسئلة المرقمة.`,
          },
        ],
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: PAGE_EXTRACT_SCHEMA,
        },
        store: false,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('PAGE_OCR_TIMEOUT')), OCR_TIMEOUT_MS);
      }),
    ]);

    params.onGeminiCall(false);
    timings.ocrCallMs = Date.now() - tOcr;
    timings.totalMs = Date.now() - t0;

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');

    const questions: ExtractedBookPageQuestion[] = Array.isArray(parsed?.questions)
      ? parsed.questions
          .slice(0, 25)
          .map((q: any, idx: number) => ({
            number: String(q?.number || idx + 1).slice(0, 24),
            text: String(q?.text || '').slice(0, 500),
            options: Array.isArray(q?.options)
              ? q.options.slice(0, 6).map((o: any) => String(o).slice(0, 200))
              : [],
            answerHint: String(q?.answerHint || '').slice(0, 300),
            difficulty:
              q?.difficulty === 'easy' || q?.difficulty === 'hard' ? q.difficulty : 'medium',
          }))
          .filter((q: ExtractedBookPageQuestion) => q.text.trim().length > 2)
      : [];

    const summaryPoints: string[] = Array.isArray(parsed?.summaryPoints)
      ? parsed.summaryPoints
          .slice(0, 10)
          .map((s: any) => String(s).trim().slice(0, 260))
          .filter(Boolean)
      : [];

    const lessonRaw = String(parsed?.lessonTitle || '').trim();
    const unitRaw = String(parsed?.unitTitle || '').trim();
    const isCoverOrToc = Boolean(parsed?.isCoverOrToc);
    const bodyText = String(parsed?.bodyText || '').trim().slice(0, 10000);
    const missing = !isCoverOrToc && bodyText.length < 10 && questions.length === 0;

    return {
      fileId: params.fileId,
      filePageNumber: params.filePageNumber,
      printedPageNumber: String(parsed?.printedPageNumber || 'unknown').trim().slice(0, 20),
      unitTitle: (unitRaw || (!isCoverOrToc ? params.previousUnitTitle : '')).slice(0, 160),
      lessonTitle: (lessonRaw || (!isCoverOrToc ? params.previousLessonTitle : '')).slice(0, 180),
      isCoverOrToc,
      bodyText,
      summaryPoints,
      questions,
      extractionMethod: 'ocr_gemini',
      missing,
      diagnostic: {
        step: 'ocr_success',
        hasTextLayer: embedded.usable,
        textLayerChars: embedded.text.length,
        imageBytes: imgBytes,
        imageWidth: imgW,
        imageHeight: imgH,
        timingMs: timings,
        methodChosen: 'ocr_gemini',
      },
    };
  } catch (err: any) {
    const msg = String(err?.message || '');
    const is429 = err?.status === 429 || /429|quota|RESOURCE_EXHAUSTED/i.test(msg);
    if (is429) params.onGeminiCall(true);
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Dedicated test function for Page 25 diagnostic as requested by the user.
 */
export async function testSinglePageDiagnostic(params: {
  ai: GoogleGenAI;
  fileId: string;
  driveFileId: string;
  driveAccessToken: string;
  bookTitle: string;
  subjectId?: string;
  subjectName: string;
  pageNumber?: number;
  onGeminiCall: (is429: boolean) => void;
}): Promise<{
  ok: boolean;
  pageNumber: number;
  hasTextLayer: boolean;
  textLayerChars: number;
  imageBytes: number;
  imageWidth: number;
  imageHeight: number;
  bodyChars: number;
  questionsCount: number;
  timingMs: Record<string, number>;
  methodChosen: string;
  sampleBody: string;
  error?: string;
}> {
  const pNum = params.pageNumber || 25;
  const startedAt = Date.now();
  const timings: Record<string, number> = {};

  const tDl = Date.now();
  let cachePath = '';
  try {
    cachePath = await downloadDrivePdfToCache(params.fileId, params.driveFileId, params.driveAccessToken);
  } catch (err: any) {
    return {
      ok: false,
      pageNumber: pNum,
      hasTextLayer: false,
      textLayerChars: 0,
      imageBytes: 0,
      imageWidth: 0,
      imageHeight: 0,
      bodyChars: 0,
      questionsCount: 0,
      timingMs: { downloadMs: Date.now() - tDl },
      methodChosen: 'failed_download',
      sampleBody: '',
      error: `فشل تنزيل ملف Drive في اختبار صفحة 25: ${err?.message || 'خطأ'}`,
    };
  }
  timings.downloadMs = Date.now() - tDl;

  let srcDoc: PDFDocument;
  let pdfJsDoc: any | null;
  try {
    const loaded = await loadCachedPdfDocs(params.fileId, cachePath);
    srcDoc = loaded.doc;
    pdfJsDoc = loaded.pdfJsDoc;
  } catch (err: any) {
    return {
      ok: false,
      pageNumber: pNum,
      hasTextLayer: false,
      textLayerChars: 0,
      imageBytes: 0,
      imageWidth: 0,
      imageHeight: 0,
      bodyChars: 0,
      questionsCount: 0,
      timingMs: timings,
      methodChosen: 'failed_parse',
      sampleBody: '',
      error: `فشل قراءة بنية PDF في صفحة 25: ${err?.message || 'خطأ'}`,
    };
  }

  try {
    const res = await runSinglePageOcrPersistent({
      ai: params.ai,
      cachePath,
      srcDoc,
      fileId: params.fileId,
      filePageNumber: pNum,
      bookTitle: params.bookTitle,
      subjectId: params.subjectId,
      subjectName: params.subjectName,
      previousLessonTitle: '',
      previousUnitTitle: '',
      onGeminiCall: params.onGeminiCall,
    });

    return {
      ok: true,
      pageNumber: pNum,
      hasTextLayer: Boolean(res.diagnostic?.hasTextLayer),
      textLayerChars: Number(res.diagnostic?.textLayerChars || 0),
      imageBytes: Number(res.diagnostic?.imageBytes || 0),
      imageWidth: Number(res.diagnostic?.imageWidth || 0),
      imageHeight: Number(res.diagnostic?.imageHeight || 0),
      bodyChars: res.bodyText.length,
      questionsCount: res.questions.length,
      timingMs: { ...timings, ...(res.diagnostic?.timingMs || {}) },
      methodChosen: res.extractionMethod,
      sampleBody: res.bodyText.slice(0, 300),
    };
  } catch (err: any) {
    return {
      ok: false,
      pageNumber: pNum,
      hasTextLayer: false,
      textLayerChars: 0,
      imageBytes: 0,
      imageWidth: 0,
      imageHeight: 0,
      bodyChars: 0,
      questionsCount: 0,
      timingMs: timings,
      methodChosen: 'failed_ocr',
      sampleBody: '',
      error: `فشل OCR في صفحة 25: ${err?.message || 'خطأ'}`,
    };
  }
}

export async function indexBookBatchFromDrive(params: {
  ai: GoogleGenAI;
  fileId: string;
  driveFileId: string;
  driveAccessToken: string;
  bookTitle: string;
  subjectId?: string;
  subjectName: string;
  startPage: number;
  batchSize: number;
  targetPages?: number[];
  lightMode?: boolean;
  lastLessonTitle?: string;
  lastUnitTitle?: string;
  isQuotaExhausted: () => boolean;
  onGeminiCall: (is429: boolean) => void;
}): Promise<{
  ok: boolean;
  totalPages: number;
  pages: ExtractedBookPage[];
  nextPage: number;
  done: boolean;
  quotaExhausted?: boolean;
  authExpired?: boolean;
  stage: BookIndexStage;
  durationMs: number;
  textLayerCount: number;
  ocrCount: number;
  failedCount: number;
  missingPages: number[];
  lastLessonTitle: string;
  lastUnitTitle: string;
  error?: string;
}> {
  const startedAt = Date.now();
  let cachePath = '';
  try {
    cachePath = await downloadDrivePdfToCache(
      params.fileId,
      params.driveFileId,
      params.driveAccessToken
    );
  } catch (err: any) {
    const msg = String(err?.message || '');
    const isAuth = msg === 'DRIVE_AUTH_EXPIRED';
    const isTimeout = msg === 'DRIVE_DOWNLOAD_TIMEOUT';
    return {
      ok: false,
      totalPages: 0,
      pages: [],
      nextPage: params.startPage || 1,
      done: false,
      authExpired: isAuth,
      stage: isTimeout ? 'timeout' : 'drive_download',
      durationMs: Date.now() - startedAt,
      textLayerCount: 0,
      ocrCount: 0,
      failedCount: 0,
      missingPages: [],
      lastLessonTitle: params.lastLessonTitle || '',
      lastUnitTitle: params.lastUnitTitle || '',
      error: isAuth
        ? 'انتهت جلسة Google Drive — أعيدي ربط Drive المدرسة للاستكمال.'
        : isTimeout
          ? 'تأخر تنزيل الملف من Google Drive أكثر من 35 ثانية (مهلة خادم).'
          : msg === 'PDF_TOO_LARGE'
            ? 'حجم الكتاب أكبر من الحد المسموح للفهرسة على الخادم (260 MB).'
            : msg === 'INVALID_PDF_MAGIC'
              ? 'الملف المحمّل من Drive ليس ملف PDF صالحاً (%PDF-).'
              : `فشل تنزيل الملف من Drive (${msg || 'خطأ غير معروف'}).`,
    };
  }

  let srcDoc: PDFDocument;
  let totalPages: number;
  try {
    const loaded = await loadCachedPdfDocs(params.fileId, cachePath);
    srcDoc = loaded.doc;
    totalPages = loaded.totalPages;
  } catch (err: any) {
    removeBookCache(params.fileId);
    return {
      ok: false,
      totalPages: 0,
      pages: [],
      nextPage: params.startPage || 1,
      done: false,
      stage: 'pdf_parse',
      durationMs: Date.now() - startedAt,
      textLayerCount: 0,
      ocrCount: 0,
      failedCount: 0,
      missingPages: [],
      lastLessonTitle: params.lastLessonTitle || '',
      lastUnitTitle: params.lastUnitTitle || '',
      error: `فشل قراءة بنية PDF على الخادم: ${String(err?.message || 'ملف تالف أو محمي').slice(0, 120)}`,
    };
  }

  const isTargetedRetry = Array.isArray(params.targetPages) && params.targetPages.length > 0;
  let pageNumbers: number[];
  if (isTargetedRetry) {
    pageNumbers = Array.from(
      new Set(
        params.targetPages!
          .map((n) => Math.round(Number(n)))
          .filter((n) => Number.isFinite(n) && n >= 1 && n <= totalPages)
      )
    )
      .sort((a, b) => a - b)
      .slice(0, 4);
  } else {
    const start = Math.max(1, Math.min(params.startPage || 1, totalPages));
    const count = Math.max(1, Math.min(params.batchSize || 3, 4));
    const end = Math.min(totalPages, start + count - 1);
    pageNumbers = [];
    for (let p = start; p <= end; p++) pageNumbers.push(p);
  }

  let currentLesson = params.lastLessonTitle || '';
  let currentUnit = params.lastUnitTitle || '';
  const resultsByPage = new Map<number, ExtractedBookPage>();

  let textLayerCount = 0;
  let ocrCount = 0;
  let failedCount = 0;
  let quotaExhausted = false;
  let lastError: string | undefined;

  let cursor = 0;
  const workerCount = Math.min(OCR_CONCURRENCY, pageNumbers.length);

  const runWorker = async () => {
    while (cursor < pageNumbers.length) {
      if (quotaExhausted || params.isQuotaExhausted()) {
        quotaExhausted = true;
        lastError = 'تم الوصول لحد حصة Gemini (429) — ستستأنف الفهرسة عند تجدد الحصة.';
        return;
      }
      const idx = cursor++;
      const pNum = pageNumbers[idx];

      try {
        const extracted = await runSinglePageOcrPersistent({
          ai: params.ai,
          cachePath,
          srcDoc,
          fileId: params.fileId,
          filePageNumber: pNum,
          bookTitle: params.bookTitle,
          subjectId: params.subjectId,
          subjectName: params.subjectName,
          previousLessonTitle: currentLesson,
          previousUnitTitle: currentUnit,
          onGeminiCall: params.onGeminiCall,
        });

        resultsByPage.set(pNum, extracted);
        if (extracted.extractionMethod === 'text_layer') {
          textLayerCount += 1;
        } else if (extracted.missing) {
          failedCount += 1;
        } else {
          ocrCount += 1;
        }
      } catch (err: any) {
        const msg = String(err?.message || '');
        const is429 = err?.status === 429 || /429|quota|RESOURCE_EXHAUSTED/i.test(msg);
        if (is429) {
          quotaExhausted = true;
          lastError = 'تم الوصول لحد حصة Gemini (429) — ستستأنف الفهرسة لاحقاً من نفس الصفحة.';
          return;
        }
        failedCount += 1;
        lastError = `تعذرت قراءة الصفحة ${pNum}: ${msg.slice(0, 120)}`;
        resultsByPage.set(pNum, {
          fileId: params.fileId,
          filePageNumber: pNum,
          printedPageNumber: 'unknown',
          unitTitle: currentUnit,
          lessonTitle: currentLesson,
          isCoverOrToc: false,
          bodyText: '',
          summaryPoints: [],
          questions: [],
          extractionMethod: 'missing',
          missing: true,
          pageError: lastError,
        });
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  let outLesson = currentLesson;
  let outUnit = currentUnit;
  const pages: ExtractedBookPage[] = [];
  const missingPages: number[] = [];

  for (const pNum of pageNumbers) {
    const p = resultsByPage.get(pNum);
    if (!p) continue;
    if (p.lessonTitle) outLesson = p.lessonTitle;
    else if (!p.isCoverOrToc && outLesson) p.lessonTitle = outLesson;
    if (p.unitTitle) outUnit = p.unitTitle;
    else if (!p.isCoverOrToc && outUnit) p.unitTitle = outUnit;
    if (p.missing || p.extractionMethod === 'missing') {
      missingPages.push(pNum);
    }
    pages.push(p);
  }

  const nextPage = isTargetedRetry
    ? totalPages + 1
    : (pageNumbers[pageNumbers.length - 1] || params.startPage) + 1;
  const done = !quotaExhausted && (isTargetedRetry ? true : nextPage > totalPages);

  const stage: BookIndexStage = quotaExhausted
    ? 'gemini_quota'
    : ocrCount === 0 && textLayerCount > 0 && failedCount === 0
      ? 'text_layer'
      : done && failedCount === 0
        ? 'done'
        : 'ocr';

  return {
    ok: !quotaExhausted,
    totalPages,
    pages,
    nextPage,
    done,
    quotaExhausted,
    stage,
    durationMs: Date.now() - startedAt,
    textLayerCount,
    ocrCount,
    failedCount,
    missingPages,
    lastLessonTitle: outLesson,
    lastUnitTitle: outUnit,
    ...(lastError ? { error: lastError } : {}),
  };
}
