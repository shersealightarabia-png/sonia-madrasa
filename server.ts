import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import dotenv from 'dotenv';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { GoogleGenAI } from '@google/genai';
import { adminDb, adminAuth, verifyIdToken } from './server/firebaseAdmin';
import {
  indexBookBatchFromDrive,
  testSinglePageDiagnostic,
  removeBookCache,
} from './server/bookIndexer';

const execFileAsync = promisify(execFile);

dotenv.config();

// Clean up leaking globals from preload hooks that break ESM packages like vite-plugin-pwa in Node 22
if (typeof (globalThis as any).__dirname !== 'undefined') {
  delete (globalThis as any).__dirname;
}
if (typeof (globalThis as any).__filename !== 'undefined') {
  delete (globalThis as any).__filename;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '10mb' }));

// Native CORS middleware
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '';
const ai = GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY }) : null;

// Daily quota tracking for Server-side Gemini calls
const QUOTA_LIMIT_PER_DAY = 1500;
let quotaDayKey = new Date().toISOString().slice(0, 10);
let quotaCallsCount = 0;
let quotaExhaustedFlag = false;

function refreshQuotaDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== quotaDayKey) {
    quotaDayKey = today;
    quotaCallsCount = 0;
    quotaExhaustedFlag = false;
  }
}

function recordGeminiCall(is429: boolean) {
  refreshQuotaDay();
  quotaCallsCount += 1;
  if (is429 || quotaCallsCount >= QUOTA_LIMIT_PER_DAY) {
    quotaExhaustedFlag = true;
  }
}

function getPublicQuotaStatus(isOwner: boolean) {
  refreshQuotaDay();
  const level = quotaExhaustedFlag
    ? 'exhausted'
    : quotaCallsCount >= QUOTA_LIMIT_PER_DAY * 0.8
      ? 'near_limit'
      : 'ok';
  return {
    dateKey: quotaDayKey,
    callsUsed: quotaCallsCount,
    dailyLimit: QUOTA_LIMIT_PER_DAY,
    level,
    fallbackActive: quotaExhaustedFlag,
    messageArabic: quotaExhaustedFlag
      ? 'تم الوصول لحد حصة Gemini اليومية — محفوظ كل اللي اتفهرس وسيكمل تلقائياً غداً.'
      : isOwner
        ? `استهلاك Gemini اليومي: ${quotaCallsCount} / ${QUOTA_LIMIT_PER_DAY}`
        : '',
  };
}

const OWNER_EMAIL = 'soniaalmodaresa@gmail.com';

const ALLOWED_SUBJECTS: Record<string, string> = {
  arabic: 'اللغة العربية',
  math: 'الرياضيات',
  science: 'العلوم',
  social: 'الدراسات الاجتماعية',
  english: 'اللغة الإنجليزية',
  religion: 'التربية الإسلامية',
  art: 'التربية الفنية',
  ict: 'تكنولوجيا المعلومات والاتصالات',
};

// Owner Auth Middleware
async function requireOwnerAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!token) {
    return res.status(401).json({ ok: false, error: 'غير مصرح — يرجى تسجيل الدخول كمالك المدرسة.' });
  }
  try {
    const decoded = await verifyIdToken(token);
    if (!decoded || !decoded.email || decoded.email.toLowerCase() !== OWNER_EMAIL) {
      return res.status(403).json({ ok: false, error: 'هذه الوظيفة مخصصة لمسؤول المدرسة فقط (soniaalmodaresa@gmail.com).' });
    }
    (req as any).ownerEmail = decoded.email;
    (req as any).ownerUid = decoded.uid;
    next();
  } catch (err: any) {
    return res.status(401).json({ ok: false, error: `انتهت صلاحية الجلسة أو تعذر التحقق من التوكن: ${err?.message || 'auth'}` });
  }
}

// ---------------------------------------------------------------------------
// API Routes
// ---------------------------------------------------------------------------
app.get('/api/health', (req, res) => {
  res.json({ ok: true, status: 'online', service: 'sonia-backend-railway' });
});

app.get('/api/quota-status', (req, res) => {
  res.json(getPublicQuotaStatus(false));
});

// Diagnostic route for testing single page (Page 25)
app.post('/api/owner/test-page-diagnostic', requireOwnerAuth, async (req, res) => {
  if (!ai) {
    return res.status(503).json({ ok: false, error: 'مفتاح GEMINI_API_KEY غير مفعّل على الخادم.' });
  }
  const driveAccessToken = String(req.headers['x-drive-access-token'] || '').trim();
  const fileId = String(req.body?.fileId || '').trim();
  const driveFileId = String(req.body?.driveFileId || '').trim();
  const bookTitle = String(req.body?.title || 'كتاب').slice(0, 180);
  const subjectId = String(req.body?.subjectId || 'english');
  const subjectName = ALLOWED_SUBJECTS[subjectId] || 'اللغة الإنجليزية';
  const pageNumber = Number(req.body?.pageNumber) || 25;

  if (!driveAccessToken) {
    return res.status(400).json({ ok: false, error: 'يجب ربط Google Drive للمدرسة أولاً.' });
  }

  try {
    const diag = await testSinglePageDiagnostic({
      ai,
      fileId,
      driveFileId,
      driveAccessToken,
      bookTitle,
      subjectId,
      subjectName,
      pageNumber,
      onGeminiCall: (is429) => recordGeminiCall(is429),
    });
    return res.json({ ...diag, quota: getPublicQuotaStatus(true) });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: `تعذر اختبار الصفحة: ${err?.message || 'خطأ'}` });
  }
});

// ---------------------------------------------------------------------------
// Core School Repair: Owner-only Page-by-Page Book Indexer
// ---------------------------------------------------------------------------
app.post('/api/owner/index-book-batch', requireOwnerAuth, async (req, res) => {
  if (!ai) {
    return res.status(503).json({
      ok: false,
      error: 'مفتاح GEMINI_API_KEY غير مفعّل على الخادم.',
    });
  }
  refreshQuotaDay();
  if (quotaExhaustedFlag) {
    return res.status(429).json({
      ok: false,
      quotaExhausted: true,
      error: 'انتهت حصة Gemini اليومية — محفوظ كل اللي اتفهرس، تقدر تكمل بكرة.',
      quota: getPublicQuotaStatus(true),
    });
  }

  const driveAccessToken = String(req.headers['x-drive-access-token'] || '').trim();
  const fileId = String(req.body?.fileId || '').trim();
  const driveFileId = String(req.body?.driveFileId || '').trim();
  const bookTitle = String(req.body?.title || 'كتاب').slice(0, 180);
  const subjectId = String(req.body?.subjectId || 'arabic');
  const subjectName = ALLOWED_SUBJECTS[subjectId] || 'اللغة العربية';
  const startPage = Math.max(1, Number(req.body?.startPage) || 1);
  const batchSize = Math.max(1, Math.min(4, Number(req.body?.batchSize) || 3));
  const targetPages = Array.isArray(req.body?.targetPages)
    ? req.body.targetPages
        .map((n: unknown) => Math.round(Number(n)))
        .filter((n: number) => Number.isFinite(n) && n >= 1 && n <= 5000)
        .slice(0, 4)
    : undefined;
  const lightMode = Boolean(req.body?.lightMode);
  const lastLessonTitle = String(req.body?.lastLessonTitle || '').slice(0, 180);
  const lastUnitTitle = String(req.body?.lastUnitTitle || '').slice(0, 160);

  if (!driveAccessToken) {
    return res.status(400).json({
      ok: false,
      error: 'يجب ربط حساب Google Drive للمدرسة أولاً لقراءة صفحات الكتاب.',
    });
  }
  if (!/^[a-zA-Z0-9_\-]{1,128}$/.test(fileId) || !/^[a-zA-Z0-9_\-]{1,128}$/.test(driveFileId)) {
    return res.status(400).json({
      ok: false,
      error: 'معرّف الكتاب أو ملف Drive غير صالح.',
    });
  }

  try {
    const result = await indexBookBatchFromDrive({
      ai,
      fileId,
      driveFileId,
      driveAccessToken,
      bookTitle,
      subjectId,
      subjectName,
      startPage,
      batchSize,
      targetPages,
      lightMode,
      lastLessonTitle,
      lastUnitTitle,
      isQuotaExhausted: () => quotaExhaustedFlag,
      onGeminiCall: (is429) => recordGeminiCall(is429),
    });
    return res.status(result.quotaExhausted ? 429 : 200).json({
      ...result,
      quota: getPublicQuotaStatus(true),
    });
  } catch (err: any) {
    const msg = String(err?.message || 'index_error');
    const code =
      msg === 'DRIVE_AUTH_EXPIRED'
        ? 401
        : msg === 'PDF_TOO_LARGE'
          ? 413
          : 500;
    const msgArabic =
      msg === 'DRIVE_AUTH_EXPIRED'
        ? 'انتهت جلسة Google Drive — اضغط «تجديد اتصال Drive» وكمل من نفس الصفحة.'
        : msg === 'PDF_TOO_LARGE'
          ? 'حجم الكتاب أكبر من الحد المسموح للفهرسة على الخادم (260 MB).'
          : msg === 'INVALID_PDF_MAGIC'
            ? 'الملف الموجود في Drive ليس PDF صالحاً.'
            : `تعذرت فهرسة الدفعة الحالية (${msg.slice(0, 120)}).`;
    return res.status(code).json({
      ok: false,
      error: msgArabic,
      authExpired: msg === 'DRIVE_AUTH_EXPIRED',
      quota: getPublicQuotaStatus(true),
    });
  }
});

app.get('/api/owner/version-status', async (_req, res) => {
  let gsOk = false;
  let tesseractOk = false;
  let pdftoppmOk = false;
  try {
    await execFileAsync('gs', ['--version'], { timeout: 2000 });
    gsOk = true;
  } catch {}
  try {
    await execFileAsync('pdftoppm', ['-v'], { timeout: 2000 });
    pdftoppmOk = true;
  } catch {}
  try {
    await execFileAsync('tesseract', ['--version'], { timeout: 2000 });
    tesseractOk = true;
  } catch {}

  res.json({
    version: 'v2027.01.01-v8',
    lastModified: '2027-01-01 06:50',
    railwayReady: true,
    tools: {
      ghostscript: gsOk,
      tesseract: tesseractOk,
      pdftoppm: pdftoppmOk,
    },
  });
});

// ---------------------------------------------------------------------------
// Vite Middleware / Static Serving
// ---------------------------------------------------------------------------
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, 'dist')));
  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'dist', 'index.html'));
  });
} else {
  // In development, let Vite handle frontend middleware
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    root: __dirname,
    configFile: path.resolve(__dirname, 'vite.config.ts'),
    configLoader: 'native',
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Sonia Railway server running on port ${PORT}`);
});
