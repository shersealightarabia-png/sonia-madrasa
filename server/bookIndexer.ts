import fs from 'fs';
import path from 'path';
import os from 'os';
import { PDFDocument } from 'pdf-lib';
import type { GoogleGenAI } from '@google/genai';

const CACHE_DIR = path.join(os.tmpdir(), 'sonia_book_index_cache');
const MAX_PDF_BYTES = 260 * 1024 * 1024; // 260 MB guard
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const DRIVE_DOWNLOAD_TIMEOUT_MS = 35_000; // 35s max per Drive fetch
const PAGE_OCR_TIMEOUT_MS = 25_000; // 25s max per single-page OCR

// Keep 1 parsed PDFDocument in memory briefly so 1-page batches stay fast without re-parsing 100MB every request
let cachedParsedDoc: {
  fileId: string;
  doc: PDFDocument;
  totalPages: number;
  loadedAt: number;
} | null = null;

export type BookIndexStage =
  | 'drive_download'
  | 'pdf_parse'
  | 'ocr'
  | 'gemini_quota'
  | 'timeout'
  | 'done';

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
  pageError?: string;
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
      cachedParsedDoc = null;
    }
  } catch {
    // Non-fatal cleanup
  }
}

export function removeBookCache(fileId: string): void {
  try {
    if (cachedParsedDoc?.fileId === fileId) {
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

async function loadCachedPdfDoc(fileId: string, cachePath: string): Promise<PDFDocument> {
  if (
    cachedParsedDoc &&
    cachedParsedDoc.fileId === fileId &&
    Date.now() - cachedParsedDoc.loadedAt < 10 * 60 * 1000
  ) {
    return cachedParsedDoc.doc;
  }

  const fullBytes = fs.readFileSync(cachePath);
  const srcDoc = await PDFDocument.load(fullBytes, { ignoreEncryption: true });
  cachedParsedDoc = {
    fileId,
    doc: srcDoc,
    totalPages: srcDoc.getPageCount(),
    loadedAt: Date.now(),
  };
  return srcDoc;
}

const PAGE_EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    printedPageNumber: {
      type: 'string',
      description: 'رقم الصفحة المطبوع على الورقة نفسه (مثل "3" أو "12") أو "unknown" إذا لم يوجد رقم واضح.',
    },
    unitTitle: {
      type: 'string',
      description: 'عنوان الوحدة أو الباب إن ظهر في الصفحة، أو "" إن لم يظهر.',
    },
    lessonTitle: {
      type: 'string',
      description: 'عنوان الدرس الرئيسي في هذه الصفحة بدقة، أو "" إن كانت غلافاً أو فهرساً أو بدون عنوان.',
    },
    isCoverOrToc: {
      type: 'boolean',
      description: 'true فقط إذا كانت الصفحة غلافاً أو فهرساً أو صفحة إعلانية.',
    },
    bodyText: {
      type: 'string',
      description: 'النص العربي الكامل الدقيق المستخرج من الصفحة (OCR كامل للصور إن كانت ممسوحة ضوئياً). لا تخترع أي معلومة.',
    },
    summaryPoints: {
      type: 'array',
      items: { type: 'string' },
      description: 'أهم نقاط الشرح بالترتيب داخل الصفحة (حتى 6 نقاط قصيرة وواضحة).',
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          number: { type: 'string', description: 'رقم السؤال كما هو مطبوع في الكتاب مثل "1" أو "س2" أو "أ".' },
          text: { type: 'string', description: 'نص السؤال كاملاً كما ورد في الصفحة.' },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: 'الاختيارات إن كان السؤال اختيار من متعدد، وإلا مصفوفة فارغة [].',
          },
          answerHint: {
            type: 'string',
            description: 'الإجابة الصحيحة أو تلميح مختصر من نفس الصفحة إن وُجد، وإلا "".',
          },
          difficulty: {
            type: 'string',
            description: 'easy | medium | hard',
          },
        },
        required: ['number', 'text', 'options', 'answerHint', 'difficulty'],
      },
      description: 'كل الأسئلة والتدريبات الموجودة في هذه الصفحة مرقّمة كما هي في الكتاب (حتى 20 سؤالاً).',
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

async function extractSinglePageWithGemini(params: {
  ai: GoogleGenAI;
  singlePageBase64: string;
  fileId: string;
  filePageNumber: number;
  bookTitle: string;
  subjectName: string;
  previousLessonTitle: string;
  previousUnitTitle: string;
  onGeminiCall: (is429: boolean) => void;
}): Promise<ExtractedBookPage> {
  const sysPrompt = `أنت نظام فهرسة وOCR عربي دقيق لكتب المنهج المصري (${params.subjectName} — ${params.bookTitle}).
المطلوب: قراءة الصفحة رقم ${params.filePageNumber} من الملف قراءة كاملة وحرفية (نصاً وصورة ممسوحة ضوئياً).
قواعد صارمة:
1. استخرج رقم الصفحة المطبوع على الورقة نفسه في printedPageNumber (وإلا "unknown").
2. إذا لم يظهر عنوان درس جديد على الصفحة وكانت الصفحة امتداداً للدرس السابق، احتفظ بعنوان الدرس السابق (${params.previousLessonTitle || 'غير محدد'}) إن كان واضحاً أنها استكمال له.
3. استخرج كل الأسئلة والتدريبات الموجودة في هذه الصفحة تحديداً بنفس أرقامها المطبوعة في الكتاب داخل مصفوفة questions.
4. ممنوع اختراع أي نص أو سؤال غير موجود في الصفحة.
5. حافظ على المصطلحات العلمية بالفصحى الصحيحة والآيات/القواعد/الأرقام بدقة.`;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const interaction = await Promise.race([
      params.ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: sysPrompt,
        input: [
          {
            type: 'document',
            mime_type: 'application/pdf',
            data: params.singlePageBase64,
          },
          {
            type: 'text',
            text: `افهرس هذه الصفحة الواحدة (${params.filePageNumber} من ملف "${params.bookTitle}"). استخرج النص الكامل، رقم الصفحة المطبوع، عنوان الوحدة/الدرس، نقاط الشرح بالترتيب، وكل الأسئلة المرقمة كما في الكتاب.`,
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
        timer = setTimeout(() => reject(new Error('PAGE_OCR_TIMEOUT')), PAGE_OCR_TIMEOUT_MS);
      }),
    ]);

    params.onGeminiCall(false);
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

    return {
      fileId: params.fileId,
      filePageNumber: params.filePageNumber,
      printedPageNumber: String(parsed?.printedPageNumber || 'unknown').trim().slice(0, 20),
      unitTitle: (unitRaw || (!isCoverOrToc ? params.previousUnitTitle : '')).slice(0, 160),
      lessonTitle: (lessonRaw || (!isCoverOrToc ? params.previousLessonTitle : '')).slice(0, 180),
      isCoverOrToc,
      bodyText: String(parsed?.bodyText || '').trim().slice(0, 10000),
      summaryPoints,
      questions,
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

export async function indexBookBatchFromDrive(params: {
  ai: GoogleGenAI;
  fileId: string;
  driveFileId: string;
  driveAccessToken: string;
  bookTitle: string;
  subjectName: string;
  startPage: number;
  batchSize: number;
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
  try {
    srcDoc = await loadCachedPdfDoc(params.fileId, cachePath);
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
      lastLessonTitle: params.lastLessonTitle || '',
      lastUnitTitle: params.lastUnitTitle || '',
      error: `فشل قراءة بنية PDF على الخادم: ${String(err?.message || 'ملف تالف أو محمي').slice(0, 120)}`,
    };
  }

  const totalPages = srcDoc.getPageCount();
  const start = Math.max(1, Math.min(params.startPage || 1, totalPages));
  // Small batch (default 1 page per call) so Railway never hits request timeout and progress moves visibly
  const count = Math.max(1, Math.min(params.batchSize || 1, 2));
  const end = Math.min(totalPages, start + count - 1);

  const pages: ExtractedBookPage[] = [];
  let currentLesson = params.lastLessonTitle || '';
  let currentUnit = params.lastUnitTitle || '';
  let quotaExhausted = false;
  let lastStage: BookIndexStage = 'ocr';
  let lastError: string | undefined;

  for (let pNum = start; pNum <= end; pNum++) {
    if (params.isQuotaExhausted()) {
      quotaExhausted = true;
      lastStage = 'gemini_quota';
      lastError = 'تم الوصول لحد حصة Gemini اليومية (429) — ستستأنف الفهرسة عند تجدد الحصة.';
      break;
    }

    try {
      const singleDoc = await PDFDocument.create();
      const [copied] = await singleDoc.copyPages(srcDoc, [pNum - 1]);
      singleDoc.addPage(copied);
      const miniBytes = await singleDoc.save();
      const miniBase64 = Buffer.from(miniBytes).toString('base64');

      const extracted = await extractSinglePageWithGemini({
        ai: params.ai,
        singlePageBase64: miniBase64,
        fileId: params.fileId,
        filePageNumber: pNum,
        bookTitle: params.bookTitle,
        subjectName: params.subjectName,
        previousLessonTitle: currentLesson,
        previousUnitTitle: currentUnit,
        onGeminiCall: params.onGeminiCall,
      });

      if (extracted.lessonTitle) currentLesson = extracted.lessonTitle;
      if (extracted.unitTitle) currentUnit = extracted.unitTitle;
      pages.push(extracted);
    } catch (err: any) {
      const msg = String(err?.message || '');
      const is429 = err?.status === 429 || /429|quota|RESOURCE_EXHAUSTED/i.test(msg);
      if (is429) {
        quotaExhausted = true;
        lastStage = 'gemini_quota';
        lastError = 'تم الوصول لحد حصة Gemini (429) — ستستأنف الفهرسة لاحقاً من نفس الصفحة.';
        break;
      }
      const isTimeout = msg === 'PAGE_OCR_TIMEOUT';
      lastStage = isTimeout ? 'timeout' : 'ocr';
      lastError = isTimeout
        ? `انتهت مهلة OCR للصفحة ${pNum} (25 ثانية)`
        : `تعذر OCR للصفحة ${pNum}: ${msg.slice(0, 120)}`;
      pages.push({
        fileId: params.fileId,
        filePageNumber: pNum,
        printedPageNumber: 'unknown',
        unitTitle: currentUnit,
        lessonTitle: currentLesson,
        isCoverOrToc: false,
        bodyText: '',
        summaryPoints: [],
        questions: [],
        pageError: lastError,
      });
    }
  }

  const nextPage = start + pages.length;
  const done = !quotaExhausted && nextPage > totalPages;
  if (done) {
    removeBookCache(params.fileId);
    lastStage = 'done';
  }

  return {
    ok: !quotaExhausted,
    totalPages,
    pages,
    nextPage,
    done,
    quotaExhausted,
    stage: lastStage,
    durationMs: Date.now() - startedAt,
    lastLessonTitle: currentLesson,
    lastUnitTitle: currentUnit,
    ...(lastError ? { error: lastError } : {}),
  };
}
