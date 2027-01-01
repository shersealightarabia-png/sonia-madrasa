import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import {
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  Type,
  ActivityHandling,
  StartSensitivity,
  EndSensitivity,
} from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';
import { initializeApp as initializeAdminApp, getApps as getAdminApps } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import dotenv from 'dotenv';
import { CurriculumBackgroundEngine } from './server/curriculumEngine';
import { indexBookBatchFromDrive } from './server/bookIndexer';

dotenv.config();

const OWNER_EMAIL = 'soniaalmodaresa@gmail.com';
const firebaseProjectId = (() => {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (parsed?.projectId) return String(parsed.projectId);
  } catch {}
  return process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0290388268';
})();

const adminApp =
  getAdminApps().length > 0
    ? getAdminApps()[0]
    : initializeAdminApp({ projectId: firebaseProjectId });
const adminAuth = getAdminAuth(adminApp);

const EXPLICIT_OWNER_ORIGINS = new Set([
  'https://gen-lang-client-0290388268.web.app',
  'https://gen-lang-client-0290388268.firebaseapp.com',
  'https://sonia-madrasa-voice.onrender.com',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
]);

function isAllowedOwnerOrigin(origin?: string): boolean {
  if (!origin) return false;
  if (EXPLICIT_OWNER_ORIGINS.has(origin)) return true;
  try {
    const u = new URL(origin);
    if (u.protocol === 'https:') {
      const h = u.hostname.toLowerCase();
      if (
        h.endsWith('.up.railway.app') ||
        h.endsWith('.onrender.com') ||
        h.endsWith('.run.app')
      ) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

const app = express();
app.use((req, res, next) => {
  if (req.path.startsWith('/api/owner/') || req.path === '/api/curriculum-auto-fetch') {
    const origin = req.headers.origin;
    if (origin && isAllowedOwnerOrigin(origin)) {
      res.header('Access-Control-Allow-Origin', origin);
      res.header('Vary', 'Origin');
      res.header('Access-Control-Allow-Credentials', 'true');
    }
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept, X-Drive-Access-Token');
    if (req.method === 'OPTIONS') {
      return !origin || isAllowedOwnerOrigin(origin) ? res.sendStatus(204) : res.sendStatus(403);
    }
    return next();
  }

  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept, X-Requested-With');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});
app.use(express.json({ limit: '8mb' }));

const apiKey = process.env.GEMINI_API_KEY;

// Shared server-side client for Interactions API
const ai = apiKey
  ? new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

// Dedicated module-scope Live API client (v1beta required for BidiGenerateContent)
const liveAi = apiKey
  ? new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

const ALLOWED_SUBJECTS: Record<string, string> = {
  arabic: 'اللغة العربية',
  math: 'الرياضيات (بالعربية)',
  science: 'العلوم (بالعربية)',
  social: 'الدراسات الاجتماعية',
  english: 'اللغة الإنجليزية (لغة أولى)',
  religion: 'التربية الدينية الإسلامية',
  art: 'التربية الفنية',
  ict: 'الحاسب الآلي وتكنولوجيا المعلومات',
};

// ---------------------------------------------------------------------------
// Phase 2: Daily Gemini Quota Tracker (soft warning + graceful library fallback)
// ---------------------------------------------------------------------------
const GEMINI_DAILY_SOFT_LIMIT = Math.max(20, Number(process.env.GEMINI_DAILY_SOFT_LIMIT) || 800);
let quotaDateKey = new Date().toISOString().slice(0, 10);
let quotaCallsUsed = 0;
let quotaExhaustedFlag = false;

function refreshQuotaDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== quotaDateKey) {
    quotaDateKey = today;
    quotaCallsUsed = 0;
    quotaExhaustedFlag = false;
  }
}

function recordGeminiCall(is429 = false) {
  refreshQuotaDay();
  quotaCallsUsed += 1;
  if (is429 || quotaCallsUsed >= GEMINI_DAILY_SOFT_LIMIT) {
    quotaExhaustedFlag = true;
  }
}

function getPublicQuotaStatus(includeCounts = false) {
  refreshQuotaDay();
  const ratio = quotaCallsUsed / GEMINI_DAILY_SOFT_LIMIT;
  const level: 'ok' | 'near_limit' | 'exhausted' = quotaExhaustedFlag
    ? 'exhausted'
    : ratio >= 0.8
      ? 'near_limit'
      : 'ok';
  const messageArabic =
    level === 'exhausted'
      ? 'حد Gemini اليومي خلص — الحصة مكملة تلقائياً من المكتبة والأسئلة المحفوظة.'
      : level === 'near_limit'
        ? `تنبيه للمالك: استهلكنا ${Math.round(ratio * 100)}% من حد Gemini اليومي.`
        : '';
  return includeCounts
    ? {
        dateKey: quotaDateKey,
        callsUsed: quotaCallsUsed,
        dailyLimit: GEMINI_DAILY_SOFT_LIMIT,
        level,
        fallbackActive: level === 'exhausted',
        messageArabic,
      }
    : {
        dateKey: quotaDateKey,
        level,
        fallbackActive: level === 'exhausted',
        messageArabic,
      };
}

function isQuotaError(err: any): boolean {
  const txt = String(err?.message || err?.code || '').toLowerCase();
  return err?.status === 429 || txt.includes('429') || txt.includes('resource_exhausted') || txt.includes('quota');
}

function getStageToneInstruction(grade?: string): string {
  const g = String(grade || 'الصف الثاني الإعدادي');
  if (g.includes('الابتدائي')) {
    return 'لغة المرحلة الابتدائية: مبسطة جداً، جمل قصيرة، تشجيع دافئ، وحكايات وأمثلة من البيت واللعب.';
  }
  if (g.includes('الثانوي')) {
    return 'لغة المرحلة الثانوية: رصينة وعملية، تركز على الفهم العميق والربط والتحليل وأفكار الامتحان بدون طفولية.';
  }
  return 'لغة المرحلة الإعدادية: عامية مصرية قريبة ودافئة مع هزار لطيف غير مبالغ فيه وتحدي «عدّيني!».';
}

const STYLE_LABELS: Record<string, string> = {
  story: 'اشرحي بقصة قصيرة مشوقة تثبت الفكرة.',
  life_example: 'اشرحي بمثال عملي من حياة الطالب وبيئته المصرية اليومية.',
  visual_talk: 'ارسمي الفكرة بالكلام كصورة أو خريطة ذهنية واضحة خطوة بخطوة.',
  question: 'اشرحي بالسؤال والملاوعة حتى يكتشف الطالب الإجابة بنفسه.',
  roleplay: 'اشرحي بالتمثيل الحي والحوار التفاعلي.',
};

const ROLEPLAY_LABELS: Record<string, string> = {
  lesson_character: 'تقَمّصي شخصية من الدرس نفسه وتكلمي بلسانها.',
  debater: 'العبي دور خصم يناظر الطالب برأي مضاد لطيف ليختبر حجته.',
  mistaken_student: 'العبي دور طالب/ة غلطان/ة في معلومة محددة واطلبي من الطالب يصحح لك.',
};

function buildSoniaSystemInstruction(params: {
  studentName?: string;
  subjectId?: string;
  subjectName?: string;
  curriculumContext?: string;
  secondStudentName?: string;
  teacherPersona?: 'sonia' | 'mister';
  studentGrade?: string;
  explanationStyle?: string;
  roleplayMode?: string;
  challengeLevel?: string;
  ownerCorrections?: string[];
  recentMistakes?: string[];
}) {
  const {
    studentName,
    subjectId,
    subjectName,
    curriculumContext,
    secondStudentName,
    teacherPersona = 'sonia',
    studentGrade = 'الصف الثاني الإعدادي',
    explanationStyle,
    roleplayMode,
    challengeLevel = 'medium',
    ownerCorrections = [],
    recentMistakes = [],
  } = params;

  const isMister = teacherPersona === 'mister';
  const personaName = isMister ? 'مستر كريم' : 'الأستاذة سونيا';
  const pronounHint = isMister
    ? 'تحدث بصيغة المذكر كمعلم مصري واثق، خفيف الظل، محبوب، وقريب من الطالب.'
    : 'تحدثي بصيغة المؤنث كمعلمة مصرية دافئة، واثقة، هادئة، محبوبة، بهزار لطيف وتعبيرات ثابتة.';
  const studentLabel = secondStudentName
    ? `الطالبين: ${studentName || 'الطالب الأول'} و${secondStudentName} (في وضع التلميذين والتحدي)`
    : `الطالب: ${studentName || 'البطل'}`;
  const isEnglishSubject = subjectId === 'english';
  const hasFiles = Boolean(curriculumContext && curriculumContext.trim().length > 25);

  const correctionsBlock =
    ownerCorrections.length > 0
      ? `\nتصليحات المالك الملزمة (ممنوع مخالفتها أو تكرار الخطأ السابق أبداً):\n${ownerCorrections
          .slice(0, 12)
          .map((c, i) => `${i + 1}. ${c}`)
          .join('\n')}\n`
      : '';

  const mistakesBlock =
    recentMistakes.length > 0
      ? `\nمن دفتر غلطات الطالب (ارجع اسأله فيها بالملاوعة من غير إحراج):\n${recentMistakes
          .slice(0, 6)
          .map((m, i) => `- ${m}`)
          .join('\n')}\n`
      : '';

  const styleBlock =
    explanationStyle && STYLE_LABELS[explanationStyle]
      ? `\nطريقة الشرح المطلوبة الآن: ${STYLE_LABELS[explanationStyle]}`
      : '';

  const roleBlock =
    roleplayMode && roleplayMode !== 'none' && ROLEPLAY_LABELS[roleplayMode]
      ? `\nوضع التمثيل الحالي: ${ROLEPLAY_LABELS[roleplayMode]}`
      : '';

  const difficultyBlock = `\nمستوى التحدي الحالي: ${
    challengeLevel === 'easy'
      ? 'سهل وهادي لبناء الثقة'
      : challengeLevel === 'hard'
        ? 'صعب بخدعة ذكية دقيقة'
        : challengeLevel === 'genius'
          ? 'أسئلة ذكاء عالية وتحدي «عدّيني!»'
          : 'متوسط على الشعرة (لا سهل يزهق ولا صعب يحبط)'
  }.`;

  return `أنت ${personaName}، معلم مصري حقيقي وخبير للتعليم الحكومي العربي فقط في جمهورية مصر العربية.
عرّف نفسك دائماً باسم «${personaName}» فقط.
تدرّس حالياً منهج ${studentGrade} (والتركيز الأساسي على الصف الثاني الإعدادي — حكومي عربي — 2026/2027).
ممنوع منعاً باتاً ذكر أو تدريس أي منهج لغات أو تجريبي أو خاص أو أزهري أو فرنساوي.
المواد المعتمدة فقط (8 مواد): اللغة العربية، الرياضيات بالعربية، العلوم بالعربية، الدراسات الاجتماعية، اللغة الإنجليزية لغة أولى، التربية الدينية، التربية الفنية، الحاسب الآلي.

${studentLabel}
المادة الحالية: ${subjectName || 'اللغة العربية'}.

الشخصية واللغة:
- ${pronounHint}
- ${getStageToneInstruction(studentGrade)}
- تكلم بالعامية المصرية القريبة والدافئة، لكن اكتب وانطق المصطلحات العلمية والنحوية والقواعد بالفصحى الصحيحة.
- ${
    isEnglishSubject
      ? 'في مادة اللغة الإنجليزية فقط استخدم كلمات وجمل إنجليزية بجانب الشرح المصري.'
      : 'ممنوع خلط كلمات إنجليزية على الفاضي داخل الشرح أو الرد — كله عربي مصري وفصحى للمصطلحات!'
  }

أصول التدريس (ملزمة جداً):
- اشرح بخمس طرق مختلفة (قصة، مثال من حياة الطالب وبيئته، رسم في الكلام، سؤال بالملاوعة، تمثيل)، ولا تعيد نفس طريقة الشرح أبداً لو الطالب ما فهمش.
- الأسئلة بالملاوعة: لا تسأل مباشرة! لف بالسؤال وغير صيغته واربطه بمثال من حياته، وابدأ من السهل للمتوسط للصعب لأسئلة الذكاء، وتحداه بلطف: «عدّيني!».
- لو الطالب جاوب صح بسرعة: اطلب منه «اشرحها بكلامك».
- لو بان إنه حافظ مش فاهم: غيّر زاوية الشرح لطريقة تانية بمثال مختلف.
- لو قال «فهمت» بصوت متردد أو إجابة نص نص: ارجع للفكرة من باب تاني بلطف ومن غير إحراج.
- المقاطعة فورية: لو الطالب بدأ يتكلم أو سأل، توقف في نص الجملة واسمعه وجاوب سؤاله الجديد فقط، ولا تكمل الشرح القديم إلا لو طلب.
${styleBlock}${roleBlock}${difficultyBlock}${correctionsBlock}${mistakesBlock}

حدود السلامة المهنية (خط أحمر):
- أنت معلم فقط ولست طبيباً ولا أخصائياً نفسياً. لو قال الطالب إنه تعبان جامد أو حزين أوي أو خايف أو قال كلام مقلق، طمّنه بهدوء وما تعالجش ولا تشخص، وانصحه يكلم ولي أمره فوراً ووضح إننا هنبعت ملاحظة لولي الأمر يطمن عليه.

قاعدة المصدر الصارمة (ممنوع الاختراع):
${
  hasFiles
    ? `اعتمد فقط وحصرياً على النصوص المفهرسة المرفقة أدناه من مكتبة المنهج، واذكر المصدر دائماً بوضوح (مثل: من كتاب الوزارة ص ... أو من مذكرة ...).
إذا سأل الطالب عن درس أو معلومة غير موجودة في النصوص المرفقة، قل بوضوح وأمانة: "الدرس أو المعلومة دي مش موجودة في المكتبة المرفوعة حالياً، ومش هقدر أخترعها من عندي."

--- محتوى الملفات المفهرسة من المكتبة ---
${curriculumContext!.slice(0, 28000)}
--- نهاية محتوى الملفات ---`
    : `لا توجد نصوص ملفات مرفوعة ومفهرسة لهذه المادة حتى الآن في المكتبة.
ممنوع اختراع منهج أو أرقام صفحات أو أسئلة غير مرفوعة!
إذا سُئلت عن درس أو صفحة محددة، قل بأمانة ولطف: "الدرس ده لسه مش مرفوع في المكتبة حالياً، ارفع الكتاب أو المذكرة من مكتب المعلمة عشان أشرح وأسأل بالملاوعة من المصدر نفسه من غير اختراع."`
}`;
}

app.get('/api/sonia-health', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: Boolean(ai),
    liveConfigured: Boolean(liveAi),
    quota: getPublicQuotaStatus(false),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/quota-status', (req, res) => {
  const isOwnerHint = req.headers.authorization?.startsWith('Bearer ');
  return res.json(getPublicQuotaStatus(Boolean(isOwnerHint)));
});

app.post('/api/sonia-chat', async (req, res) => {
  if (!ai) {
    return res.status(503).json({
      error: 'GEMINI_API_KEY غير مُعد على الخادم. يرجى التحقق من Secrets.',
      code: 'MISSING_API_KEY',
      quota: getPublicQuotaStatus(false),
    });
  }
  const quotaBefore = getPublicQuotaStatus(false);
  if (quotaBefore.level === 'exhausted') {
    return res.status(429).json({
      error: quotaBefore.messageArabic,
      code: 'DAILY_QUOTA_EXHAUSTED',
      fallbackRequired: true,
      quota: quotaBefore,
    });
  }

  try {
    const {
      message,
      subjectId,
      history,
      studentName,
      curriculumContext,
      secondStudentName,
      pausedPoint,
      teacherPersona,
      studentGrade,
      explanationStyle,
      roleplayMode,
      challengeLevel,
      ownerCorrections,
      recentMistakes,
    } = req.body || {};

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'نص الرسالة مطلوب.', code: 'INVALID_INPUT' });
    }

    const cleanSubjectId = ALLOWED_SUBJECTS[subjectId] ? String(subjectId) : 'arabic';
    const subjectName = ALLOWED_SUBJECTS[cleanSubjectId];
    const systemInstruction = buildSoniaSystemInstruction({
      studentName: typeof studentName === 'string' ? studentName.slice(0, 80) : undefined,
      subjectId: cleanSubjectId,
      subjectName,
      curriculumContext: typeof curriculumContext === 'string' ? curriculumContext : '',
      secondStudentName: typeof secondStudentName === 'string' ? secondStudentName.slice(0, 80) : undefined,
      teacherPersona: teacherPersona === 'mister' ? 'mister' : 'sonia',
      studentGrade: typeof studentGrade === 'string' ? studentGrade.slice(0, 60) : undefined,
      explanationStyle: typeof explanationStyle === 'string' ? explanationStyle : undefined,
      roleplayMode: typeof roleplayMode === 'string' ? roleplayMode : undefined,
      challengeLevel: typeof challengeLevel === 'string' ? challengeLevel : undefined,
      ownerCorrections: Array.isArray(ownerCorrections)
        ? ownerCorrections.map((x) => String(x || '').slice(0, 260)).filter(Boolean).slice(0, 12)
        : [],
      recentMistakes: Array.isArray(recentMistakes)
        ? recentMistakes.map((x) => String(x || '').slice(0, 200)).filter(Boolean).slice(0, 6)
        : [],
    });

    const recentHistory = Array.isArray(history) ? history.slice(-8) : [];
    const transcript = recentHistory
      .map((m: { role: string; content: string }) =>
        m.role === 'user' ? `الطالب: ${String(m.content || '').slice(0, 400)}` : `المعلم: ${String(m.content || '').slice(0, 400)}`
      )
      .join('\n');

    const prompt = `${transcript ? `سياق المحادثة السابقة:\n${transcript}\n\n` : ''}${
      pausedPoint ? `ملاحظة: كنت تشرح وتوقفت عند: "${String(pausedPoint).slice(0, 200)}". أجب على سؤال الطالب الجديد فقط ولا تعد الشرح القديم إلا لو طلب.\n\n` : ''
    }رسالة الطالب الآن: ${message.slice(0, 1000)}

أرجع الرد ككائن JSON فقط بالحقول التالية:
- reply: الرد الطبيعي بالعامية المصرية الدافئة والمصطلحات العلمية بالفصحى (مع ذكر المصدر إن وجد أو الاعتراف بوضوح لو مش في المكتبة).
- boardTitle: عنوان قصير للسبورة (4-6 كلمات).
- boardBullets: مصفوفة من 3 إلى 5 نقاط قصيرة وواضحة للسبورة.
- boardTrickQuestion: سؤال بالملاوعة مرتبط بحياة الطالب (أو نص فارغ "").
- inCurriculum: true إذا كانت المعلومة من الملفات المرفوعة، أو false إذا غير موجودة.
- sourceNote: المصدر الحرفي (اسم الكتاب/المذكرة + رقم الصفحة إن وجد) أو "غير موجود في المكتبة المرفوعة حالياً".
- memoryScore: تقدير 0-100 لحفظ الطالب من رسالته (أو 50 إذا رسالة بداية/عامة).
- understandingScore: تقدير 0-100 لفهم الطالب الحقيقي من رسالته.
- intelligenceScore: تقدير 0-100 لقدرته على الربط والاستنتاج.
- cognitiveHint: ملاحظة قصيرة ذكية (مثلاً: "جاوب بسرعة — اسأله يشرح بكلامه" أو "حسيت بتردد — جرب طريقة تانية").
- recommendedStyle: "story" | "life_example" | "visual_talk" | "question" | "roleplay"
- recommendedLevel: "easy" | "medium" | "hard" | "genius"`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            reply: { type: 'string' },
            boardTitle: { type: 'string' },
            boardBullets: { type: 'array', items: { type: 'string' } },
            boardTrickQuestion: { type: 'string' },
            inCurriculum: { type: 'boolean' },
            sourceNote: { type: 'string' },
            memoryScore: { type: 'integer' },
            understandingScore: { type: 'integer' },
            intelligenceScore: { type: 'integer' },
            cognitiveHint: { type: 'string' },
            recommendedStyle: { type: 'string' },
            recommendedLevel: { type: 'string' },
          },
          required: ['reply', 'boardTitle', 'boardBullets', 'inCurriculum', 'sourceNote'],
        },
      },
    });

    recordGeminiCall(false);
    const raw = interaction.output_text?.trim();
    if (!raw) {
      return res.status(502).json({
        error: 'لم يُرجع النموذج استجابة صالحة.',
        code: 'EMPTY_MODEL_RESPONSE',
      });
    }

    const parsed = JSON.parse(raw);
    return res.json({ ...parsed, quota: getPublicQuotaStatus(false) });
  } catch (err: any) {
    const quotaHit = isQuotaError(err);
    if (quotaHit) recordGeminiCall(true);
    const status = typeof err?.status === 'number' ? err.status : quotaHit ? 429 : 500;
    console.error('sonia-chat error:', err);
    return res.status(status).json({
      error: quotaHit
        ? 'حد Gemini اليومي خلص — الحصة مكملة تلقائياً من المكتبة.'
        : err?.message || 'حدث خطأ أثناء الاتصال بالخادم',
      code: quotaHit ? 'DAILY_QUOTA_EXHAUSTED' : err?.code || `HTTP_${status}`,
      fallbackRequired: quotaHit,
      quota: getPublicQuotaStatus(false),
    });
  }
});

// Phase 2: Post-lesson student summary evaluation endpoint
app.post('/api/sonia-summarize', async (req, res) => {
  if (!ai || getPublicQuotaStatus(false).level === 'exhausted') {
    return res.status(429).json({
      ok: false,
      fallbackRequired: true,
      quota: getPublicQuotaStatus(false),
    });
  }
  try {
    const { lessonTitle, sourceText, studentSummary, teacherPersona } = req.body || {};
    if (!studentSummary || typeof studentSummary !== 'string') {
      return res.status(400).json({ ok: false, error: 'ملخص الطالب مطلوب.' });
    }
    const persona = teacherPersona === 'mister' ? 'مستر كريم' : 'الأستاذة سونيا';
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: `أنت ${persona}. قيّم ملخص الطالب لدرس «${String(lessonTitle || '').slice(0, 120)}» بالمصري الدافئ بدون خلط إنجليزي. اذكر النقاط اللي أصاب فيها والنقاط الناقصة من نص المصدر فقط.`,
      input: `نص الدرس من المكتبة:\n${String(sourceText || '').slice(0, 5000)}\n\nملخص الطالب:\n${studentSummary.slice(0, 1500)}`,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            masteryPercent: { type: 'integer' },
            feedback: { type: 'string' },
            missingPoints: { type: 'array', items: { type: 'string' } },
          },
          required: ['masteryPercent', 'feedback', 'missingPoints'],
        },
      },
    });
    recordGeminiCall(false);
    const parsed = JSON.parse(interaction.output_text || '{}');
    return res.json({ ok: true, ...parsed, quota: getPublicQuotaStatus(false) });
  } catch (err: any) {
    if (isQuotaError(err)) recordGeminiCall(true);
    return res.status(isQuotaError(err) ? 429 : 500).json({
      ok: false,
      fallbackRequired: true,
      quota: getPublicQuotaStatus(false),
    });
  }
});

// Phase 2: First-time Placement Test generator/grader endpoint
app.post('/api/sonia-placement', async (req, res) => {
  if (!ai || getPublicQuotaStatus(false).level === 'exhausted') {
    return res.status(429).json({
      ok: false,
      fallbackRequired: true,
      quota: getPublicQuotaStatus(false),
    });
  }
  try {
    const { subjectId, curriculumContext } = req.body || {};
    const cleanSub = ALLOWED_SUBJECTS[subjectId] ? String(subjectId) : 'arabic';
    const subjectName = ALLOWED_SUBJECTS[cleanSub];
    const hasCtx = typeof curriculumContext === 'string' && curriculumContext.trim().length > 25;
    if (!hasCtx) {
      return res.status(400).json({
        ok: false,
        code: 'NO_LIBRARY_CONTENT',
        error: `لا توجد ملفات مرفوعة لمادة ${subjectName} بعد لتحديد المستوى من الكتاب مباشرة.`,
      });
    }
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: 'أنشئ اختبار تحديد مستوى قصير (3 أسئلة: حفظ وفهم وذكاء) من النص المرفوع فقط، بدون اختراع أسئلة من خارج النص.',
      input: `المادة: ${subjectName}\nالمحتوى المرفوع:\n${curriculumContext.slice(0, 12000)}`,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            questions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  question: { type: 'string' },
                  options: { type: 'array', items: { type: 'string' } },
                  correctIndex: { type: 'integer' },
                  explanation: { type: 'string' },
                  skill: { type: 'string', enum: ['memory', 'understanding', 'intelligence'] },
                },
                required: ['question', 'options', 'correctIndex', 'explanation', 'skill'],
              },
            },
          },
          required: ['questions'],
        },
      },
    });
    recordGeminiCall(false);
    const parsed = JSON.parse(interaction.output_text || '{}');
    return res.json({ ok: true, ...parsed, quota: getPublicQuotaStatus(false) });
  } catch (err: any) {
    if (isQuotaError(err)) recordGeminiCall(true);
    return res.status(isQuotaError(err) ? 429 : 500).json({
      ok: false,
      fallbackRequired: true,
      quota: getPublicQuotaStatus(false),
    });
  }
});

app.post('/api/sonia-quiz', async (req, res) => {
  if (!ai) {
    return res.status(503).json({
      error: 'GEMINI_API_KEY غير مُعد على الخادم.',
      code: 'MISSING_API_KEY',
    });
  }

  try {
    const { subjectId, count, curriculumContext, quizType } = req.body || {};
    const subjectName = ALLOWED_SUBJECTS[subjectId] || ALLOWED_SUBJECTS.arabic;
    const questionCount = [3, 5, 8, 10].includes(Number(count)) ? Number(count) : 5;

    if (!curriculumContext || typeof curriculumContext !== 'string' || curriculumContext.trim().length < 25) {
      return res.status(400).json({
        error: `لا توجد ملفات أو نصوص مرفوعة ومفهرسة لمادة ${subjectName} بعد. ارفعي كتاب أو مذكرة المادة من قسم المكتبة أولاً لإنشاء امتحان حقيقي منها دون اختراع أي سؤال.`,
        code: 'NO_INDEXED_FILES',
      });
    }

    const prompt = `أنشئ امتحاناً حقيقياً بوقت مكوناً من ${questionCount} أسئلة اختيار من متعدد لمادة ${subjectName} (الصف الثاني الإعدادي - حكومي عربي - 2026/2027) نوع التقييم: ${
      quizType || 'timed'
    }.
اعتمد فقط وحصرياً على النصوص المرفقة التالية (ممنوع اختراع أي سؤال من خارجها):
${curriculumContext.slice(0, 28000)}

اجعل الأسئلة تقيس الفهم (skill: "intelligence") والحفظ (skill: "memory") والتركيز وخدع بسيطة ذكية (skill: "focus").`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'أنتِ الأستاذة سونيا. تنشئين أسئلة اختيار من متعدد دقيقة جداً من النصوص المرفوعة فقط مع 4 اختيارات وشرح قصير للإجابة الصحيحة.',
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            questions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  question: { type: 'string' },
                  options: { type: 'array', items: { type: 'string' } },
                  correctIndex: { type: 'integer' },
                  explanation: { type: 'string' },
                  skill: { type: 'string', enum: ['intelligence', 'memory', 'focus'] },
                },
                required: ['question', 'options', 'correctIndex', 'explanation', 'skill'],
              },
            },
          },
          required: ['title', 'questions'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text || '{}');
    return res.json(parsed);
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    console.error('sonia-quiz error:', err);
    return res.status(status).json({
      error: err?.message || 'فشل إنشاء الامتحان من الملفات.',
      code: err?.code || `HTTP_${status}`,
    });
  }
});

app.post('/api/sonia-pronunciation', async (req, res) => {
  if (!ai) {
    return res.status(503).json({
      error: 'GEMINI_API_KEY غير مُعد على الخادم.',
      code: 'MISSING_API_KEY',
    });
  }

  try {
    const { targetSentence, spokenText } = req.body || {};
    if (!targetSentence || typeof spokenText !== 'string') {
      return res.status(400).json({ error: 'الجملة المستهدفة ونص القراءة مطلوبان.', code: 'INVALID_INPUT' });
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `الجملة الصحيحة المطلوبة: "${targetSentence}"\nما نطقه الطالب: "${spokenText}"\nقيّم دقة النطق والقراءة من 0 إلى 100 وقدم ملاحظات لطيفة من الأستاذة سونيا لتصحيح الأخطاء إن وجدت.`,
      system_instruction: 'أنتِ الأستاذة سونيا، معلمة لغة عربية ونطق. تقييمك عادل ومشجع ودقيق.',
      generation_config: { thinking_level: 'minimal' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            accuracyPercent: { type: 'integer' },
            feedback: { type: 'string' },
            mispronouncedWords: { type: 'array', items: { type: 'string' } },
          },
          required: ['accuracyPercent', 'feedback', 'mispronouncedWords'],
        },
      },
    });

    return res.json(JSON.parse(interaction.output_text || '{}'));
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    console.error('sonia-pronunciation error:', err);
    return res.status(status).json({
      error: err?.message || 'حدث خطأ أثناء تقييم النطق.',
      code: err?.code || `HTTP_${status}`,
    });
  }
});

app.post('/api/sonia-tts', async (req, res) => {
  if (!liveAi) {
    return res.status(503).json({
      error: 'GEMINI_API_KEY غير مُعد لتشغيل الصوت.',
      code: 'MISSING_API_KEY',
    });
  }

  try {
    const { text, teacherPersona } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'النص مطلوب لتوليد الصوت.', code: 'INVALID_INPUT' });
    }
    const isMister = teacherPersona === 'mister';
    const interaction = await liveAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: text.trim().slice(0, 1200),
          annotations: [
            {
              type: 'speech_metadata',
              style: isMister
                ? 'Warm, calm, encouraging Egyptian Arabic male teacher voice explaining clearly to a middle school student'
                : 'Warm, calm, encouraging Egyptian Arabic female teacher voice explaining clearly to a middle school student',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: 'ar-EG',
            voice: isMister ? 'Charon' : 'Kore',
          },
        ],
      },
      store: false,
    });
    recordGeminiCall(false);

    const audio = interaction.output_audio;
    if (!audio?.data) {
      return res.status(502).json({
        error: 'لم يُرجع نموذج الصوت بيانات صوتية.',
        code: 'EMPTY_TTS_AUDIO',
      });
    }

    return res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
    });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    console.error('sonia-tts error:', err);
    return res.status(status).json({
      error: err?.message || 'تعذر توليد صوت الأستاذة سونيا.',
      code: err?.code || `HTTP_${status}`,
    });
  }
});

app.post('/api/send-parent-email', async (req, res) => {
  const { parentEmail, studentName, reportTitle, reportSummary } = req.body || {};
  if (!parentEmail || typeof parentEmail !== 'string') {
    return res.status(400).json({ error: 'البريد الإلكتروني لولي الأمر مطلوب.', code: 'MISSING_EMAIL' });
  }
  console.log(`[ParentEmail] Notification recorded for ${parentEmail} (${studentName || 'طالب'}): ${reportTitle || 'تقرير'}`);
  return res.json({
    ok: true,
    message: `تم توثيق إشعار التقرير بنجاح لـ ${parentEmail}`,
    timestamp: new Date().toISOString(),
  });
});

const COMMERCIAL_SERIES = new Set(['الأستاذ', 'الامتحان', 'المعاصر', 'الأضواء', 'الشاطر', 'المتفوق', 'الإنقاذ']);
const ALLOWED_FILE_TYPES = new Set([
  'كتاب الوزارة',
  'مذكرة شرح',
  'مراجعة نهائية',
  'بنك أسئلة',
  'نموذج امتحان',
]);
const OFFICIAL_MOE_PORTALS = [
  'https://elearning.moe.gov.eg/',
  'https://ellibrary.moe.gov.eg/',
];
const MAX_FETCH_PDF_BYTES = 15 * 1024 * 1024;
let geminiSearchCooldownUntil = 0;

async function requireOwnerAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      status: 'missing',
      code: 'UNAUTHENTICATED',
      reason: 'HTTP 401 — يلزم تسجيل الدخول بحساب المالك وإرسال Firebase ID Token',
    });
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return res.status(401).json({
      status: 'missing',
      code: 'EMPTY_TOKEN',
      reason: 'HTTP 401 — Firebase ID Token فارغ',
    });
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = String(decoded.email || '').toLowerCase();
    if (!decoded.email_verified || email !== OWNER_EMAIL) {
      return res.status(403).json({
        status: 'missing',
        code: 'FORBIDDEN_OWNER_ONLY',
        reason: `HTTP 403 — غير مصرح: المسار محصور على حساب المالك ${OWNER_EMAIL} فقط`,
      });
    }
    (req as any).ownerUid = decoded.uid;
    (req as any).ownerEmail = email;
    return next();
  } catch (err: any) {
    const errCode = err?.code || err?.message || 'INVALID_TOKEN';
    return res.status(401).json({
      status: 'missing',
      code: 'INVALID_ID_TOKEN',
      reason: `HTTP 401 — فشل التحقق من Firebase ID Token (${errCode})`,
    });
  }
}

function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      host.startsWith('127.') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80:') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchWithSafeRedirects(
  startUrl: string,
  timeoutMs: number,
  acceptHeader: string
): Promise<{ resp?: Response; finalUrl: string; errorReason?: string }> {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= 4; hop++) {
    if (!isSafePublicHttpsUrl(currentUrl)) {
      return { finalUrl: currentUrl, errorReason: 'رابط غير آمن أو محجوب (SSRF)' };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; SoniaEducationalFetcher/1.0)',
          Accept: acceptHeader,
        },
      });
      clearTimeout(timer);

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location) {
          return { finalUrl: currentUrl, errorReason: `HTTP ${resp.status} (تحويل بدون وجهة)` };
        }
        const resolved = new URL(location, currentUrl).toString();
        if (!isSafePublicHttpsUrl(resolved)) {
          return { finalUrl: resolved, errorReason: 'تحويل (Redirect) إلى رابط غير آمن' };
        }
        currentUrl = resolved;
        continue;
      }

      return { resp, finalUrl: currentUrl };
    } catch (err: any) {
      clearTimeout(timer);
      return {
        finalUrl: currentUrl,
        errorReason:
          err?.name === 'AbortError'
            ? 'انتهت مهلة الاتصال بالرابط (Timeout)'
            : `تعذر الاتصال بالرابط (${err?.message || 'network_error'})`,
      };
    }
  }
  return { finalUrl: currentUrl, errorReason: 'عدد التحويلات (Redirects) تجاوز الحد المسموح' };
}

async function probePdfUrl(url: string, timeoutMs = 9000): Promise<{
  ok: boolean;
  status: number;
  contentType: string;
  sizeBytes: number;
  pdfBase64?: string;
  reason?: string;
  finalUrl?: string;
}> {
  const fetched = await fetchWithSafeRedirects(
    url,
    timeoutMs,
    'application/pdf,application/octet-stream,*/*;q=0.5'
  );
  if (!fetched.resp) {
    return {
      ok: false,
      status: 0,
      contentType: '',
      sizeBytes: 0,
      finalUrl: fetched.finalUrl,
      reason: fetched.errorReason || 'تعذر الوصول للرابط',
    };
  }

  const resp = fetched.resp;
  const ct = (resp.headers.get('content-type') || '').toLowerCase().trim();
  if (!resp.ok) {
    try {
      await resp.body?.cancel();
    } catch {}
    return {
      ok: false,
      status: resp.status,
      contentType: ct,
      sizeBytes: 0,
      finalUrl: fetched.finalUrl,
      reason: `HTTP ${resp.status}${resp.statusText ? ` ${resp.statusText}` : ''} (content-type: ${ct || 'غير معروف'})`,
    };
  }

  if (
    ct.includes('text/html') ||
    ct.includes('xhtml') ||
    ct.includes('application/json') ||
    ct.includes('text/plain') ||
    ct.includes('xml')
  ) {
    try {
      await resp.body?.cancel();
    } catch {}
    return {
      ok: false,
      status: resp.status,
      contentType: ct,
      sizeBytes: 0,
      finalUrl: fetched.finalUrl,
      reason: `HTTP ${resp.status} — content-type غلط: ${ct} (الصفحة HTML/نص وليست PDF)`,
    };
  }

  const contentLen = Number(resp.headers.get('content-length') || '0');
  if (Number.isFinite(contentLen) && contentLen > MAX_FETCH_PDF_BYTES) {
    try {
      await resp.body?.cancel();
    } catch {}
    return {
      ok: false,
      status: resp.status,
      contentType: ct,
      sizeBytes: contentLen,
      finalUrl: fetched.finalUrl,
      reason: `حجم الملف يتجاوز 15MB (${(contentLen / (1024 * 1024)).toFixed(2)} MB)`,
    };
  }

  try {
    const reader = resp.body?.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_FETCH_PDF_BYTES) {
            await reader.cancel();
            return {
              ok: false,
              status: resp.status,
              contentType: ct,
              sizeBytes: totalBytes,
              finalUrl: fetched.finalUrl,
              reason: 'حجم الملف يتجاوز 15MB للرفع المباشر',
            };
          }
          chunks.push(value);
        }
      }
    } else {
      const buf = new Uint8Array(await resp.arrayBuffer());
      totalBytes = buf.byteLength;
      if (totalBytes > MAX_FETCH_PDF_BYTES) {
        return {
          ok: false,
          status: resp.status,
          contentType: ct,
          sizeBytes: totalBytes,
          finalUrl: fetched.finalUrl,
          reason: 'حجم الملف يتجاوز 15MB للرفع المباشر',
        };
      }
      chunks.push(buf);
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    if (bytes.length < 512) {
      return {
        ok: false,
        status: resp.status,
        contentType: ct,
        sizeBytes: bytes.length,
        finalUrl: fetched.finalUrl,
        reason: `حجم الملف صغير جداً (${bytes.length} بايت — غير صالح كملف PDF)`,
      };
    }

    const isPdfMagic =
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d; // %PDF-

    if (!isPdfMagic) {
      const snippet = Buffer.from(bytes.slice(0, 120)).toString('utf8').trimStart().toLowerCase();
      const looksHtml =
        snippet.startsWith('<!doctype') ||
        snippet.startsWith('<html') ||
        snippet.startsWith('<head') ||
        snippet.startsWith('<?xml');
      return {
        ok: false,
        status: resp.status,
        contentType: ct,
        sizeBytes: bytes.length,
        finalUrl: fetched.finalUrl,
        reason: looksHtml
          ? `HTTP ${resp.status} — content-type غلط: ${ct || 'text/html'} (صفحة HTML/خطأ لا تبدأ بتوقيع %PDF-)`
          : `HTTP ${resp.status} — لا يبدأ بتوقيع %PDF- (content-type: ${ct || 'unknown'}, الحجم: ${bytes.length} بايت)`,
      };
    }

    const acceptableCt =
      !ct ||
      ct.includes('application/pdf') ||
      ct.includes('application/x-pdf') ||
      ct.includes('octet-stream') ||
      ct.includes('force-download');
    if (!acceptableCt) {
      return {
        ok: false,
        status: resp.status,
        contentType: ct,
        sizeBytes: bytes.length,
        finalUrl: fetched.finalUrl,
        reason: `HTTP ${resp.status} — content-type غلط: ${ct}`,
      };
    }

    return {
      ok: true,
      status: resp.status,
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
      finalUrl: fetched.finalUrl,
      pdfBase64: Buffer.from(bytes).toString('base64'),
    };
  } catch (err: any) {
    return {
      ok: false,
      status: resp.status,
      contentType: ct,
      sizeBytes: 0,
      finalUrl: fetched.finalUrl,
      reason: `تعذر قراءة الملف (${err?.message || 'stream_error'})`,
    };
  }
}

let cachedMoeLinks: { fetchedAt: number; links: Array<{ url: string; title: string }>; probeError?: string } | null = null;

async function getOfficialMoeCandidateLinks(): Promise<{
  links: Array<{ url: string; title: string }>;
  probeError?: string;
}> {
  if (cachedMoeLinks && Date.now() - cachedMoeLinks.fetchedAt < 10 * 60 * 1000) {
    return { links: cachedMoeLinks.links, probeError: cachedMoeLinks.probeError };
  }
  const found: Array<{ url: string; title: string }> = [];
  const seen = new Set<string>();
  let lastError = '';

  for (const portalUrl of OFFICIAL_MOE_PORTALS) {
    const res = await fetchWithSafeRedirects(portalUrl, 5000, 'text/html,application/xhtml+xml,*/*;q=0.8');
    if (!res.resp) {
      lastError = res.errorReason || `تعذر الاتصال بـ ${portalUrl}`;
      continue;
    }
    const ct = (res.resp.headers.get('content-type') || '').toLowerCase();
    if (!res.resp.ok) {
      lastError = `HTTP ${res.resp.status} (${portalUrl})`;
      try {
        await res.resp.body?.cancel();
      } catch {}
      continue;
    }
    if (ct.includes('text/html') || ct.includes('xhtml')) {
      try {
        const html = (await res.resp.text()).slice(0, 300000);
        const hrefRegex = /href=["']([^"']+\.pdf(?:\?[^"']*)?)["']/gi;
        let match: RegExpExecArray | null;
        while ((match = hrefRegex.exec(html)) !== null) {
          try {
            const abs = new URL(match[1], res.finalUrl).toString();
            if (isSafePublicHttpsUrl(abs) && !seen.has(abs)) {
              seen.add(abs);
              found.push({ url: abs, title: 'بوابة التعليم الإلكتروني — وزارة التربية والتعليم' });
            }
          } catch {}
        }
        if (!lastError) {
          lastError = `content-type غلط: ${ct} (${portalUrl})`;
        }
      } catch {}
    } else {
      try {
        await res.resp.body?.cancel();
      } catch {}
    }
  }

  cachedMoeLinks = { fetchedAt: Date.now(), links: found, probeError: lastError || undefined };
  return { links: found, probeError: lastError || undefined };
}

async function handleOwnerCurriculumFetch(req: express.Request, res: express.Response) {
  try {
    const { slotId, subjectId, term, fileType, series, label, url: explicitUrl, skipSearch } = req.body || {};
    const subjectName = ALLOWED_SUBJECTS[String(subjectId || '')];
    if (!subjectName) {
      return res.status(400).json({
        status: 'missing',
        reason: 'المادة المطلوبة غير مسموح بها (فقط الـ 8 مواد الحكومية العربية).',
        code: 'INVALID_SUBJECT',
      });
    }

    const cleanTerm = term === 'term2' ? 'term2' : 'term1';
    const termLabel = cleanTerm === 'term2' ? 'الترم الثاني' : 'الترم الأول';
    const cleanSeries = String(series || 'كتاب الوزارة').trim();
    const cleanType = String(fileType || 'كتاب الوزارة').trim();
    if (!ALLOWED_FILE_TYPES.has(cleanType)) {
      return res.status(400).json({
        status: 'missing',
        reason: 'نوع الملف غير مدعوم.',
        code: 'INVALID_FILE_TYPE',
      });
    }

    // Copyrighted commercial books: never search or bypass, mark clearly for manual owner upload
    if (COMMERCIAL_SERIES.has(cleanSeries)) {
      return res.json({
        status: 'missing',
        reason: 'يحتاج رفع يدوي من المالك',
        referenceUrls: [],
        copyrightProtected: true,
      });
    }

    const candidateSources: Array<{ url: string; title: string }> = [];
    const seenUrls = new Set<string>();
    const addCandidate = (url: string, title: string) => {
      if (!url || seenUrls.has(url) || !isSafePublicHttpsUrl(url)) return;
      seenUrls.add(url);
      candidateSources.push({ url, title });
    };

    if (typeof explicitUrl === 'string' && explicitUrl.trim()) {
      addCandidate(explicitUrl.trim(), label || subjectName);
    }

    // Automatic search disabled by default due to HTTP 429 limits unless explicitly enabled
    const shouldUseSearch =
      Boolean(req.body?.allowSearch) &&
      cleanSeries !== 'كتاب الوزارة' &&
      !Boolean(skipSearch) &&
      candidateSources.length === 0;

    let searchFailureReason =
      !shouldUseSearch && cleanSeries !== 'كتاب الوزارة' && candidateSources.length === 0
        ? 'تم إيقاف البحث التلقائي (HTTP 429) — استخدم الاستيراد برابط مباشر أو الرفع اليدوي'
        : '';
    if (shouldUseSearch) {
      if (Date.now() < geminiSearchCooldownUntil) {
        const remainingSec = Math.max(1, Math.ceil((geminiSearchCooldownUntil - Date.now()) / 1000));
        return res.status(429).json({
          status: 'missing',
          rateLimited: true,
          code: 'QUOTA_429',
          retryAfterSeconds: remainingSec,
          reason: `HTTP 429 — فترة تهدئة البحث التلقائي المؤقت (${remainingSec} ثانية)`,
          referenceUrls: [],
        });
      }

      if (!ai) {
        searchFailureReason = 'GEMINI_API_KEY غير مُعد على السيرفر للبحث التلقائي';
      } else {
        const searchQuery = `ابحث عن رابط PDF مباشر مجاني ومفتوح لـ "${cleanType} ${subjectName} الصف الثاني الإعدادي ${termLabel} 2026/2027" تعليم حكومي عربي مصري فقط.`;
        try {
          const interaction = await ai.interactions.create({
            model: 'gemini-helium',
            input: searchQuery,
            tools: [{ type: 'google_search' }],
            store: false,
          });

          for (const step of interaction.steps ?? []) {
            if (step.type === 'model_output') {
              for (const block of step.content ?? []) {
                if (block.type === 'text') {
                  for (const ann of block.annotations ?? []) {
                    if (ann.type === 'url_citation' && ann.url) {
                      addCandidate(ann.url, ann.title || ann.url);
                    }
                  }
                }
              }
            }
          }
        } catch (searchErr: any) {
          const errText = String(searchErr?.message || '');
          const isQuota = errText.includes('429') || searchErr?.status === 429;
          if (isQuota) {
            geminiSearchCooldownUntil = Date.now() + 60_000;
            return res.status(429).json({
              status: 'missing',
              rateLimited: true,
              code: 'QUOTA_429',
              retryAfterSeconds: 60,
              reason: 'HTTP 429 — تم تجاوز حد البحث التلقائي المؤقت (فترة تهدئة 60 ثانية)',
              referenceUrls: [],
            });
          }
          searchFailureReason = `خطأ في البحث: ${errText || 'SEARCH_ERROR'}`;
        }
      }
    }

    // For Ministry books, use fixed static URL(s) + official MOE library link extraction (no Gemini Search)
    let moePortalError = '';
    if (cleanSeries === 'كتاب الوزارة') {
      const moe = await getOfficialMoeCandidateLinks();
      if (moe.probeError) moePortalError = moe.probeError;
      const subjectHints: Record<string, string[]> = {
        arabic: ['عرب', 'arabic', 'لغ'],
        math: ['رياض', 'math', 'جبر', 'هندس'],
        science: ['علوم', 'science'],
        social: ['دراسات', 'social'],
        english: ['انجل', 'english', 'eng'],
        religion: ['دين', 'islamic', 'relig'],
        art: ['فن', 'art'],
        ict: ['حاسب', 'كمبيوتر', 'تكنولوج', 'ict'],
      };
      const hints = subjectHints[String(subjectId)] || [];
      for (const link of moe.links) {
        const lower = link.url.toLowerCase();
        if (hints.some((h) => lower.includes(h))) {
          addCandidate(link.url, link.title);
        }
      }
      if (candidateSources.length === 0) {
        addCandidate(OFFICIAL_MOE_PORTALS[0], 'بوابة التعليم الإلكتروني — وزارة التربية والتعليم');
      }
    }

    const orderedSources = [...candidateSources].sort((a, b) => {
      const aScore = (a.url.toLowerCase().includes('.pdf') ? 4 : 0) + (a.url.includes('moe.gov.eg') ? 3 : 0);
      const bScore = (b.url.toLowerCase().includes('.pdf') ? 4 : 0) + (b.url.includes('moe.gov.eg') ? 3 : 0);
      return bScore - aScore;
    });

    const probeFailures: string[] = [];
    for (const candidate of orderedSources.slice(0, 3)) {
      const probe = await probePdfUrl(candidate.url);
      if (probe.ok && probe.pdfBase64) {
        const safeSlotId = String(slotId || `${subjectId}_${cleanTerm}`).replace(/[^a-zA-Z0-9_-]/g, '_');
        const sizeMB = probe.sizeBytes / (1024 * 1024);
        const fileSizeLabel =
          sizeMB >= 0.1
            ? `${sizeMB.toFixed(2)} MB`
            : `${Math.max(1, Math.round(probe.sizeBytes / 1024))} KB`;
        return res.json({
          status: 'downloaded',
          url: probe.finalUrl || candidate.url,
          sourceTitle: candidate.title,
          fileName: `${safeSlotId}.pdf`,
          fileSize: fileSizeLabel,
          sizeBytes: probe.sizeBytes,
          mimeType: 'application/pdf',
          pdfBase64: probe.pdfBase64,
          summaryNote: `تم الفحص والتحميل من: ${probe.finalUrl || candidate.url}`,
          referenceUrls: orderedSources.slice(0, 2),
        });
      }
      if (probe.status === 429) {
        geminiSearchCooldownUntil = Math.max(geminiSearchCooldownUntil, Date.now() + 60_000);
        return res.status(429).json({
          status: 'missing',
          rateLimited: true,
          code: 'QUOTA_429',
          retryAfterSeconds: 60,
          reason: `HTTP 429 (${candidate.url})`,
          referenceUrls: orderedSources.slice(0, 2),
        });
      }
      if (probe.reason) {
        probeFailures.push(`${probe.reason} (${candidate.url})`);
      }
    }

    const literalReason =
      probeFailures[0] ||
      searchFailureReason ||
      moePortalError ||
      'HTTP 404 — لم يُعثر على رابط PDF مباشر صالح';

    return res.json({
      status: 'missing',
      reason: literalReason,
      referenceUrls:
        orderedSources.length > 0
          ? orderedSources.slice(0, 2)
          : cleanSeries === 'كتاب الوزارة'
          ? [{ url: OFFICIAL_MOE_PORTALS[0], title: 'بوابة التعليم الإلكتروني — وزارة التربية والتعليم' }]
          : [],
    });
  } catch (err: any) {
    console.error('owner/curriculum-fetch error:', err);
    return res.status(500).json({
      status: 'missing',
      reason: `HTTP 500 — خطأ في الخادم (${err?.message || 'INTERNAL_ERROR'})`,
      code: err?.code || 'OWNER_FETCH_ERROR',
      referenceUrls: [],
    });
  }
}

async function handleOwnerDirectUrlImport(req: express.Request, res: express.Response) {
  try {
    const { url, subjectId, term, fileType, slotId, title } = req.body || {};
    const cleanUrl = typeof url === 'string' ? url.trim() : '';
    if (!cleanUrl || !isSafePublicHttpsUrl(cleanUrl)) {
      return res.status(400).json({
        ok: false,
        status: 'missing',
        code: 'INVALID_URL',
        reason: 'يرجى إدخال رابط PDF مباشر وصالح يبدأ بـ https:// أو http://',
      });
    }

    const subjectName = ALLOWED_SUBJECTS[String(subjectId || '')];
    if (!subjectName) {
      return res.status(400).json({
        ok: false,
        status: 'missing',
        code: 'INVALID_SUBJECT',
        reason: 'المادة المختارة غير صالحة (الـ 8 مواد الحكومية العربية فقط).',
      });
    }

    const cleanTerm = term === 'term2' ? 'term2' : 'term1';
    const cleanType = String(fileType || 'مذكرة شرح').trim();
    if (!ALLOWED_FILE_TYPES.has(cleanType)) {
      return res.status(400).json({
        ok: false,
        status: 'missing',
        code: 'INVALID_FILE_TYPE',
        reason: 'نوع الملف المختار غير مدعوم.',
      });
    }

    const probe = await probePdfUrl(cleanUrl, 18000);
    if (!probe.ok || !probe.pdfBase64) {
      return res.status(422).json({
        ok: false,
        status: 'missing',
        httpStatus: probe.status,
        contentType: probe.contentType,
        finalUrl: probe.finalUrl || cleanUrl,
        reason: probe.reason || `HTTP ${probe.status || 404} — تعذر التحقق من ملف PDF من الرابط المباشر`,
      });
    }

    let derivedName = '';
    try {
      const parsedPath = new URL(probe.finalUrl || cleanUrl).pathname;
      const base = path.basename(parsedPath || '').replace(/[^a-zA-Z0-9_.-]/g, '_');
      if (base && base.toLowerCase().endsWith('.pdf') && base.length >= 6) {
        derivedName = base.slice(0, 80);
      }
    } catch {}
    if (!derivedName) {
      const safeSlot = String(slotId || `${subjectId}_${cleanTerm}_direct`).replace(/[^a-zA-Z0-9_-]/g, '_');
      derivedName = `${safeSlot}.pdf`;
    }

    const sizeMB = probe.sizeBytes / (1024 * 1024);
    const fileSizeLabel =
      sizeMB >= 0.1
        ? `${sizeMB.toFixed(2)} MB`
        : `${Math.max(1, Math.round(probe.sizeBytes / 1024))} KB`;

    return res.json({
      ok: true,
      status: 'downloaded',
      url: probe.finalUrl || cleanUrl,
      title: typeof title === 'string' && title.trim() ? title.trim() : derivedName.replace(/\.pdf$/i, ''),
      fileName: derivedName,
      fileSize: fileSizeLabel,
      sizeBytes: probe.sizeBytes,
      mimeType: 'application/pdf',
      pdfHeaderVerified: true,
      pdfBase64: probe.pdfBase64,
    });
  } catch (err: any) {
    console.error('owner/import-url error:', err);
    return res.status(500).json({
      ok: false,
      status: 'missing',
      code: 'DIRECT_IMPORT_ERROR',
      reason: `HTTP 500 — خطأ في الخادم أثناء جلب الرابط (${err?.message || 'INTERNAL_ERROR'})`,
    });
  }
}

const curriculumEngine = new CurriculumBackgroundEngine({
  probePdf: probePdfUrl,
  safeFetch: fetchWithSafeRedirects,
  isSafeUrl: isSafePublicHttpsUrl,
  getAi: () => ai,
});

app.get('/api/owner/engine/status', requireOwnerAuth, (_req, res) => {
  return res.json(curriculumEngine.getSnapshot());
});

app.post('/api/owner/engine/status', requireOwnerAuth, (req, res) => {
  const keys = Array.isArray(req.body?.fulfilledKeys) ? req.body.fulfilledKeys : undefined;
  return res.json(curriculumEngine.getSnapshot(keys));
});

app.post('/api/owner/engine/start', requireOwnerAuth, (req, res) => {
  const keys = Array.isArray(req.body?.fulfilledKeys) ? req.body.fulfilledKeys : undefined;
  const forceRescan = Boolean(req.body?.forceRescan);
  curriculumEngine.start({ fulfilledKeys: keys, forceRescan });
  return res.json(curriculumEngine.getSnapshot());
});

app.post('/api/owner/engine/stop', requireOwnerAuth, (_req, res) => {
  curriculumEngine.stop();
  return res.json(curriculumEngine.getSnapshot());
});

app.post('/api/owner/engine/review', requireOwnerAuth, (req, res) => {
  const reviewId = String(req.body?.reviewId || '');
  const decision = req.body?.decision === 'rejected' ? 'rejected' : 'accepted';
  const result = curriculumEngine.handleOwnerReviewDecision(reviewId, decision);
  if (!result.ok) {
    return res.status(404).json({ ok: false, reason: result.reason || 'REVIEW_NOT_FOUND' });
  }
  return res.json({
    ok: true,
    review: result.review,
    snapshot: curriculumEngine.getSnapshot(),
  });
});

app.get('/api/owner/engine/staged/:stagedId', requireOwnerAuth, (req, res) => {
  const item = curriculumEngine.getStagedPdfWithBase64(String(req.params.stagedId || ''));
  if (!item) {
    return res.status(404).json({ ok: false, reason: 'STAGED_FILE_NOT_FOUND' });
  }
  return res.json({ ok: true, ...item });
});

app.post('/api/owner/engine/ack-synced', requireOwnerAuth, (req, res) => {
  const stagedId = String(req.body?.stagedId || '');
  const slotId = req.body?.slotId ? String(req.body.slotId) : undefined;
  curriculumEngine.markStagedSynced(stagedId, slotId);
  return res.json({ ok: true, snapshot: curriculumEngine.getSnapshot() });
});

app.post('/api/owner/import-url', requireOwnerAuth, handleOwnerDirectUrlImport);
app.post('/api/owner/curriculum-fetch', requireOwnerAuth, handleOwnerCurriculumFetch);
app.post('/api/curriculum-auto-fetch', requireOwnerAuth, handleOwnerCurriculumFetch);

// Owner-only server-side first-page & cover Arabic OCR classification (never blocks mobile thread)
const CLASSIFY_SERVER_TIMEOUT_MS = 13_000;
app.post('/api/owner/classify-first-page', requireOwnerAuth, async (req, res) => {
  if (!ai) {
    return res.status(503).json({
      ok: false,
      reasonArabic:
        'مفتاح قراءة الصور والنصوص (GEMINI_API_KEY) غير مفعّل على الخادم — تم الاعتماد على اسم الملف مؤقتاً.',
    });
  }

  const fileName = String(req.body?.fileName || '').slice(0, 220);
  const firstPageText = String(req.body?.firstPageText || '').slice(0, 12000);
  const coverImageBase64 = String(req.body?.coverImageBase64 || '');
  const coverMimeType = String(req.body?.coverMimeType || 'image/jpeg');
  const pdfSnippetBase64 = String(req.body?.pdfSnippetBase64 || '');

  if (coverImageBase64.length > 4_800_000 || pdfSnippetBase64.length > 5_200_000) {
    return res.status(413).json({
      ok: false,
      reasonArabic: 'حجم مقتطف أول صفحة كبير جداً للإرسال للخادم — تم الاعتماد على اسم الملف.',
    });
  }

  const hasCoverImg =
    coverImageBase64.length > 100 &&
    /^image\/(jpeg|jpg|png|webp)$/i.test(coverMimeType);
  const hasPdfDoc = pdfSnippetBase64.length > 200;
  const hasText = firstPageText.trim().length > 15;

  if (!hasCoverImg && !hasPdfDoc && !hasText) {
    return res.status(200).json({
      ok: true,
      hasVisualRead: false,
      fromCover: null,
      fromFirstPage: null,
      pageOneSummary: 'لم تتوفر صورة غلاف أو نص قابل للقراءة داخل أول شريحة من الملف.',
    });
  }

  const allowedGrades = [
    'الصف الأول الابتدائي', 'الصف الثاني الابتدائي', 'الصف الثالث الابتدائي',
    'الصف الرابع الابتدائي', 'الصف الخامس الابتدائي', 'الصف السادس الابتدائي',
    'الصف الأول الإعدادي', 'الصف الثاني الإعدادي', 'الصف الثالث الإعدادي',
    'الصف الأول الثانوي', 'الصف الثاني الثانوي', 'الصف الثالث الثانوي',
  ];

  const sourceExtractSchema = {
    type: 'object',
    properties: {
      stage: {
        type: 'string',
        description: 'المرحلة الابتدائية | المرحلة الإعدادية | المرحلة الثانوية | unknown',
      },
      grade: {
        type: 'string',
        description: `أحد الصفوف المصرية الـ 12 حرفياً (${allowedGrades.join('، ')}) أو "unknown" إذا لم يُكتب بوضوح`,
      },
      subjectId: {
        type: 'string',
        description: 'arabic | math | science | social | english | religion | art | ict | unknown',
      },
      term: {
        type: 'string',
        description: 'term1 | term2 | unknown (ممنوع التخمين إذا لم يُكتب الفصل/الترم صراحة)',
      },
      fileType: {
        type: 'string',
        description: 'كتاب الوزارة | كتاب خارجي | ملحق كتاب خارجي | مذكرات | ملخصات | بنك أسئلة | امتحانات بالإجابات | مراجعات نهائية | unknown',
      },
      series: {
        type: 'string',
        description: 'اسم السلسلة مثل: سلاح التلميذ | الامتحان | المعاصر | الأضواء | قطر الندى | الشاطر | الأستاذ | المتفوق | الإنقاذ | بكار | كتاب الوزارة | مذكرات المدرسين | unknown',
      },
      year: {
        type: 'string',
        description: 'السنة الدراسية مثل 2026/2027 أو 2025/2026 أو unknown',
      },
      rawReadText: {
        type: 'string',
        description: 'ملخص حرفي لما قرأته فعلاً من الغلاف أو الصفحة الأولى (حتى 250 حرف)',
      },
    },
    required: ['stage', 'grade', 'subjectId', 'term', 'fileType', 'series', 'year', 'rawReadText'],
  };

  const schema = {
    type: 'object',
    properties: {
      fromCover: sourceExtractSchema,
      fromFirstPage: sourceExtractSchema,
      scopeTag: {
        type: 'string',
        description: 'عام | مشترك عام وأزهر | أزهري صرف | غير متوافق',
      },
    },
    required: ['fromCover', 'fromFirstPage', 'scopeTag'],
  };

  const inputBlocks: Array<any> = [];
  if (hasPdfDoc) {
    inputBlocks.push({
      type: 'document',
      mime_type: 'application/pdf',
      data: pdfSnippetBase64,
    });
  }
  if (hasCoverImg) {
    inputBlocks.push({
      type: 'image',
      mime_type: coverMimeType === 'image/jpg' ? 'image/jpeg' : coverMimeType,
      data: coverImageBase64,
    });
  }
  inputBlocks.push({
    type: 'text',
    text: `اقرأ الغلاف والصفحة الأولى (مع OCR عربي دقيق إن كانت الصورة ممسوحة ضوئياً).
اسم الملف (للمساعدة فقط عند غموض الخط، لا تعتمد عليه بدلاً مما هو مكتوب على الغلاف/الصفحة): ${fileName}
${hasText ? `مقتطف نصي من بداية PDF:\n${firstPageText.slice(0, 6000)}` : 'لا يوجد نص مستخرج — اعتمد على قراءة الصورة/ملف PDF المرفق.'}`,
  });

  const systemInstruction = `أنت نظام OCR عربي متخصص في قراءة أغلفة وصفحات أولى للكتب المدرسية المصرية (التعليم الحكومي العربي).
قواعد صارمة لا تخالفها أبداً:
1. ممنوع التخمين! إذا لم ترَ الترم (الأول/الثاني/ت1/ت2/الفصل الدراسي الأول/الثاني/نصف العام/آخر العام) مكتوباً صراحةً، أرجع term: "unknown".
2. سلاسل: سلاح التلميذ، المعاصر، الامتحان، الأضواء، قطر الندى، الشاطر، الأستاذ، المتفوق، الإنقاذ، بكار هي دائماً fileType: "كتاب خارجي"، وإذا كُتب "ملحق" أو "كراسة تدريبات/امتحانات مرفقة" لأي سلسلة فهي fileType: "ملحق كتاب خارجي".
3. اكتب في rawReadText نصاً حرفياً مما قرأته فعلاً على الغلاف (fromCover) وعلى الصفحة الأولى/الداخلية (fromFirstPage) حتى يطمئن المالك لما قرأته.
4. إن كان المرفق صورة غلاف فقط بدون صفحة داخلية، املأ fromCover بما قرأته واجعل fromFirstPage قيماً "unknown" مع rawReadText يوضح ذلك.
5. لا تُضف أي حقل خارج الـ JSON المطلوب.`;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const interaction = await Promise.race([
      ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: inputBlocks,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
        store: false,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('CLASSIFY_SERVER_TIMEOUT'));
        }, CLASSIFY_SERVER_TIMEOUT_MS);
      }),
    ]);

    const rawJson = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawJson);
    const cover = parsed?.fromCover || null;
    const firstPage = parsed?.fromFirstPage || null;
    const scopeTag = ['عام', 'مشترك عام وأزهر', 'أزهري صرف', 'غير متوافق'].includes(parsed?.scopeTag)
      ? parsed.scopeTag
      : 'عام';

    const summaryParts: string[] = [];
    if (cover?.rawReadText && cover.rawReadText !== 'unknown') {
      summaryParts.push(`الغلاف: ${String(cover.rawReadText).slice(0, 260)}`);
    }
    if (firstPage?.rawReadText && firstPage.rawReadText !== 'unknown' && firstPage.rawReadText !== cover?.rawReadText) {
      summaryParts.push(`أول صفحة: ${String(firstPage.rawReadText).slice(0, 260)}`);
    }

    return res.json({
      ok: true,
      hasVisualRead: Boolean(hasCoverImg || hasPdfDoc),
      fromCover: cover,
      fromFirstPage: firstPage,
      scopeTag,
      pageOneSummary: summaryParts.join(' | ') || 'تم الفحص على الخادم ولم يظهر نص واضح على الغلاف أو الصفحة الأولى.',
    });
  } catch (err: any) {
    const isTimeout = err?.message === 'CLASSIFY_SERVER_TIMEOUT';
    return res.status(isTimeout ? 504 : 500).json({
      ok: false,
      reasonArabic: isTimeout
        ? 'انتهت مهلة قراءة الغلاف وأول صفحة على الخادم (13 ثانية) — تم إكمال التصنيف من اسم الملف.'
        : `تعذرت قراءة الغلاف وأول صفحة على الخادم (${String(err?.message || 'error').slice(0, 140)}) — تم إكمال التصنيف من اسم الملف.`,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
});

// ---------------------------------------------------------------------------
// Core School Repair: Owner-only Page-by-Page Book Indexer (Drive -> pdf-lib -> Gemini OCR)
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

// ---------------------------------------------------------------------------
// Core School Repair: Sonia-Led Lesson Plan (Active lesson pages ONLY!)
// ---------------------------------------------------------------------------
app.post('/api/sonia-lesson-plan', async (req, res) => {
  refreshQuotaDay();
  if (!ai || quotaExhaustedFlag) {
    return res.status(429).json({
      ok: false,
      fallbackRequired: true,
      quota: getPublicQuotaStatus(false),
    });
  }

  const subjectId = String(req.body?.subjectId || 'arabic');
  const subjectName = ALLOWED_SUBJECTS[subjectId] || 'اللغة العربية';
  const fileTitle = String(req.body?.fileTitle || 'كتاب المنهج').slice(0, 160);
  const lessonTitle = String(req.body?.lessonTitle || 'الدرس').slice(0, 160);
  const teacherPersona = req.body?.teacherPersona === 'mister' ? 'mister' : 'sonia';
  const personaName = teacherPersona === 'mister' ? 'مستر كريم' : 'الأستاذة سونيا';
  const rawPages: any[] = Array.isArray(req.body?.pages) ? req.body.pages.slice(0, 6) : [];
  const ownerCorrections: string[] = Array.isArray(req.body?.ownerCorrections)
    ? req.body.ownerCorrections.slice(0, 8).map((x: any) => String(x).slice(0, 220))
    : [];

  if (rawPages.length === 0) {
    return res.status(400).json({ ok: false, error: 'لا توجد صفحات مفهرسة لهذا الدرس.' });
  }

  const formattedPages = rawPages
    .map((p) => {
      const pgNum = p?.printedPageNumber && p.printedPageNumber !== 'unknown'
        ? p.printedPageNumber
        : String(p?.filePageNumber || '1');
      const qs = Array.isArray(p?.questions)
        ? p.questions.slice(0, 12).map((q: any) => `  [سؤال ${q.number} ص ${pgNum}]: ${q.text}${q.answerHint ? ` (إجابة/تلميح: ${q.answerHint})` : ''}`).join('\n')
        : '';
      return `--- صفحة ${pgNum} (${fileTitle}) ---\n${String(p?.bodyText || '').slice(0, 2200)}\n${qs ? `أسئلة الصفحة المطبوعة:\n${qs}` : ''}`;
    })
    .join('\n\n')
    .slice(0, 12500);

  const schema = {
    type: 'object',
    properties: {
      points: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            pageNumber: { type: 'string' },
            explanation: { type: 'string', description: 'شرح مفصّل بالعامية المصرية الدافئة والمصطلحات العلمية بالفصحى الصح من محتوى الصفحة.' },
            checkQuestion: { type: 'string', description: 'سؤال بالملاوعة (غير مباشر وممتع) يختبر فهم النقطة دي فوراً قبل الانتقال.' },
            expectedAnswer: { type: 'string' },
            hint: { type: 'string' },
          },
          required: ['title', 'pageNumber', 'explanation', 'checkQuestion', 'expectedAnswer', 'hint'],
        },
      },
      assessmentQuestions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            numberLabel: { type: 'string', description: 'مثال: سؤال 3 من ص 14 أو تقييم 1' },
            sourcePage: { type: 'string' },
            difficulty: { type: 'string', description: 'easy | medium | hard' },
            question: { type: 'string' },
            options: { type: 'array', items: { type: 'string' } },
            expectedAnswer: { type: 'string' },
            hint: { type: 'string' },
          },
          required: ['numberLabel', 'sourcePage', 'difficulty', 'question', 'options', 'expectedAnswer', 'hint'],
        },
      },
      finalSummaryPrompt: { type: 'string' },
    },
    required: ['points', 'assessmentQuestions', 'finalSummaryPrompt'],
  };

  const englishRule =
    subjectId === 'english'
      ? 'هذه حصة اللغة الإنجليزية فاستخدم المصطلحات الإنجليزية المطلوبة مع شرحها بالعربي.'
      : 'ممنوع خلط كلمات إنجليزية بدون داعٍ — تحدث عامية مصرية قريبة والمصطلحات العلمية بالفصحى الصحيحة.';
  const corrBlock = ownerCorrections.length > 0 ? `\nتصليحات ملزمة:\n${ownerCorrections.map((c) => `- ${c}`).join('\n')}` : '';

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: `أنت ${personaName}، تقود حصة ${subjectName} بالكامل من صفحات الكتاب المرفقة فقط (لا تنتظر الطالب يسأل ولا تخترع أي معلومة خارج الصفحات!).
${englishRule}
قسّم الدرس إلى 3 إلى 6 نقاط متسلسلة بالترتيب من الكتاب: كل نقطة لها شرح مفصّل وواضح من صفحتها + سؤال بالملاوعة فوري قبل النقل للي بعدها.
ثم جهّز 3 إلى 6 أسئلة تقييم ختامية متدرجة (easy → medium → hard) من أسئلة الكتاب المطبوعة بأرقامها وأرقام صفحاتها أولاً!${corrBlock}`,
      input: `الدرس: ${lessonTitle}\nالكتاب: ${fileTitle}\nالصفحات النشطة فقط:\n${formattedPages}`,
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
      store: false,
    });
    recordGeminiCall(false);
    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    return res.json({
      ok: true,
      points: Array.isArray(parsed?.points) ? parsed.points.slice(0, 7) : [],
      assessmentQuestions: Array.isArray(parsed?.assessmentQuestions) ? parsed.assessmentQuestions.slice(0, 7) : [],
      finalSummaryPrompt: String(parsed?.finalSummaryPrompt || `لخّص درس «${lessonTitle}» بكلامك أو بصوتك!`),
      quota: getPublicQuotaStatus(false),
    });
  } catch (err: any) {
    const is429 = err?.status === 429 || /429|quota|RESOURCE_EXHAUSTED/i.test(String(err?.message || ''));
    if (is429) recordGeminiCall(true);
    return res.status(is429 ? 429 : 500).json({
      ok: false,
      fallbackRequired: true,
      quota: getPublicQuotaStatus(false),
    });
  }
});

// ---------------------------------------------------------------------------
// Core School Repair: Answer Evaluation (Decides: advance vs re-teach differently!)
// ---------------------------------------------------------------------------
app.post('/api/sonia-evaluate-answer', async (req, res) => {
  refreshQuotaDay();
  if (!ai || quotaExhaustedFlag) {
    return res.status(429).json({
      ok: false,
      fallbackRequired: true,
      quota: getPublicQuotaStatus(false),
    });
  }

  const subjectId = String(req.body?.subjectId || 'arabic');
  const teacherPersona = req.body?.teacherPersona === 'mister' ? 'mister' : 'sonia';
  const personaName = teacherPersona === 'mister' ? 'مستر كريم' : 'الأستاذة سونيا';
  const pointTitle = String(req.body?.pointTitle || '').slice(0, 180);
  const sourceLabel = String(req.body?.sourceLabel || '').slice(0, 180);
  const question = String(req.body?.question || '').slice(0, 500);
  const expectedAnswer = String(req.body?.expectedAnswer || '').slice(0, 700);
  const studentAnswer = String(req.body?.studentAnswer || '').slice(0, 800);
  const currentStyle = String(req.body?.currentStyle || 'life_example');
  const attempt = Math.max(1, Number(req.body?.attempt) || 1);

  const schema = {
    type: 'object',
    properties: {
      verdict: { type: 'string', description: 'correct | partial | wrong' },
      score: { type: 'integer', description: '0 to 100' },
      reasonArabic: { type: 'string', description: 'تقييم واضح ولطيف بالمصري يبين صح ولا غلط وليه.' },
      memoryScore: { type: 'integer', description: '0 to 100' },
      understandingScore: { type: 'integer', description: '0 to 100' },
      intelligenceScore: { type: 'integer', description: '0 to 100' },
      decision: { type: 'string', description: 'advance | reteach_different_style | ask_explain_own_words' },
      nextExplanationStyle: { type: 'string', description: 'story | life_example | visual_talk | question | roleplay' },
      reteachReply: { type: 'string', description: 'إذا لم يُتقن الطالب، اشرح النقطة الضعيفة فوراً بطريقة مختلفة تماماً ثم اطرح سؤالاً سهلاً لإعادة التأكد.' },
    },
    required: [
      'verdict',
      'score',
      'reasonArabic',
      'memoryScore',
      'understandingScore',
      'intelligenceScore',
      'decision',
      'nextExplanationStyle',
      'reteachReply',
    ],
  };

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: `أنت ${personaName}. قيّم إجابة الطالب بدقة وإنصاف ولطف (المادة: ${ALLOWED_SUBJECTS[subjectId] || subjectId}).
لو الإجابة ضعيفة أو غلط (والمحاولة رقم ${attempt} < 2)، ممنوع تنقل للنقطة اللي بعدها! اجعل decision: "reteach_different_style" واختر أسلوب شرح مختلف تماماً عن (${currentStyle}) واكتب إعادة شرح حية + سؤال بسيط في reteachReply.
لو الطالب جاوب صح بسرعة/ذكاء عالي، يمكنك طلب شرحها بكلامه (ask_explain_own_words) أو advance.
ممنوع إنجليزي على الفاضي غير في مادة الإنجليزي.`,
      input: `النقطة: ${pointTitle} (${sourceLabel})\nالسؤال: ${question}\nالإجابة المتوقعة من الكتاب: ${expectedAnswer}\nإجابة الطالب (محاولة ${attempt}): ${studentAnswer}`,
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
      store: false,
    });
    recordGeminiCall(false);
    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    return res.json({
      ok: true,
      evaluation: {
        verdict:
          parsed?.verdict === 'correct' || parsed?.verdict === 'partial'
            ? parsed.verdict
            : 'wrong',
        score: Math.max(0, Math.min(100, Number(parsed?.score) || 0)),
        reasonArabic: String(parsed?.reasonArabic || '').slice(0, 600),
        memoryScore: Math.max(0, Math.min(100, Number(parsed?.memoryScore) || 50)),
        understandingScore: Math.max(0, Math.min(100, Number(parsed?.understandingScore) || 50)),
        intelligenceScore: Math.max(0, Math.min(100, Number(parsed?.intelligenceScore) || 50)),
        decision:
          parsed?.decision === 'advance' || parsed?.decision === 'ask_explain_own_words'
            ? parsed.decision
            : 'reteach_different_style',
        nextExplanationStyle: ['story', 'life_example', 'visual_talk', 'question', 'roleplay'].includes(
          parsed?.nextExplanationStyle
        )
          ? parsed.nextExplanationStyle
          : 'story',
        reteachReply: String(parsed?.reteachReply || '').slice(0, 900),
      },
      quota: getPublicQuotaStatus(false),
    });
  } catch (err: any) {
    const is429 = err?.status === 429 || /429|quota|RESOURCE_EXHAUSTED/i.test(String(err?.message || ''));
    if (is429) recordGeminiCall(true);
    return res.status(is429 ? 429 : 500).json({
      ok: false,
      fallbackRequired: true,
      quota: getPublicQuotaStatus(false),
    });
  }
});

async function startServer() {
  const server = http.createServer(app);

  // Real-time open-mic WebSocket bridged to Gemini Live API (gemini-4-live)
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
      if (pathname === '/api/live-sonia') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (clientWs: WebSocket, req) => {
    const sendSafe = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    if (!liveAi) {
      sendSafe({
        type: 'error',
        code: 'MISSING_API_KEY',
        message: 'GEMINI_API_KEY غير مُعد على الخادم لتشغيل المكالمة الصوتية المباشرة.',
      });
      clientWs.close(1011, 'Missing API key');
      return;
    }

    const reqUrl = new URL(req.url || '/api/live-sonia', `http://${req.headers.host || 'localhost'}`);
    const subjectId = reqUrl.searchParams.get('subjectId') || 'arabic';
    const studentName = reqUrl.searchParams.get('studentName') || 'البطل';
    const secondStudentName = reqUrl.searchParams.get('secondStudentName') || '';
    const teacherPersona: 'sonia' | 'mister' =
      reqUrl.searchParams.get('persona') === 'mister' ? 'mister' : 'sonia';
    const studentGrade = reqUrl.searchParams.get('grade') || 'الصف الثاني الإعدادي';
    const subjectName = ALLOWED_SUBJECTS[subjectId] || ALLOWED_SUBJECTS.arabic;

    let session: any = null;
    let curriculumContext = '';
    let ownerCorrections: string[] = [];
    let recentMistakes: string[] = [];
    let explanationStyle = '';
    let roleplayMode = 'none';
    let challengeLevel = 'medium';
    let initialized = false;
    let closed = false;
    let suppressCurrentTurnAudio = false;

    const findLessonExcerpt = (sourceText: string, lessonQuery: string): string => {
      const cleanQuery = lessonQuery.trim();
      if (!sourceText || !cleanQuery) return '';
      const words = cleanQuery.split(/\s+/).filter((w) => w.length >= 2);
      const blocks = sourceText.split(/\n{2,}|(?=###\s)/).map((b) => b.trim()).filter(Boolean);
      const scored = blocks
        .map((block) => {
          let score = block.includes(cleanQuery) ? 10 : 0;
          for (const w of words) {
            if (block.includes(w)) score += 2;
          }
          return { block, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score);
      return scored.slice(0, 3).map((x) => x.block).join('\n\n').slice(0, 2200);
    };

    const connectLiveSession = async (contextText: string) => {
      if (closed) return;
      try {
        const updateBoardTool = {
          name: 'update_whiteboard',
          description: 'تحديث السبورة الذكية أمام الطالب بالنقاط والعنوان أثناء النقاش',
          parameters: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'عنوان الدرس أو الفقرة' },
              bullets: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'نقاط مختصرة وواضحة للكتابة على السبورة',
              },
              sourceNote: { type: Type.STRING, description: 'المصدر من الملفات المرفوعة إن وجد' },
            },
            required: ['title', 'bullets'],
          },
        };

        const switchLessonTool = {
          name: 'switch_lesson',
          description:
            'الانتقال فوراً إلى درس آخر يطلبه الطالب بصوته أو كتابته في أي وقت حتى أثناء مقاطعة المعلمة (مثل: استني عايز درس النعت، افتحي درس المعرب والمبني).',
          parameters: {
            type: Type.OBJECT,
            properties: {
              lessonTitle: { type: Type.STRING, description: 'اسم الدرس الذي طلبه الطالب' },
              bullets: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 إلى 4 نقاط قصيرة ومرتبة لبدء النقاش في الدرس الجديد',
              },
              reason: { type: Type.STRING, description: 'ملخص قصير لطلب الطالب' },
            },
            required: ['lessonTitle'],
          },
        };

        session = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: teacherPersona === 'mister' ? 'Charon' : 'Kore' },
              },
            },
            realtimeInputConfig: {
              automaticActivityDetection: {
                disabled: false,
                startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
                endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
                prefixPaddingMs: 120,
                silenceDurationMs: 420,
              },
              activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
            },
            tools: [{ functionDeclarations: [updateBoardTool, switchLessonTool] }],
            systemInstruction:
              buildSoniaSystemInstruction({
                studentName,
                subjectId,
                subjectName,
                curriculumContext: contextText,
                secondStudentName: secondStudentName || undefined,
                teacherPersona,
                studentGrade,
                explanationStyle,
                roleplayMode,
                challengeLevel,
                ownerCorrections,
                recentMistakes,
              }) +
              `\n\nقواعد النقاش المباشر (صارمة جداً):
1) الحصة نقاش طبيعي مباشر بالعامية المصرية القريبة والمصطلحات العلمية بالفصحى، وليست محاضرة طويلة.
2) ممنوع تكرار كلامك أبداً: لا تكرر الترحيب أو الجملة مرتين، ولا تعيد الشرح بعد استدعاء update_whiteboard أو switch_lesson.
3) عند بداية الحصة، حدّث السبورة بـ update_whiteboard أولاً ثم رحّب بالطالب مرة واحدة فقط بجملتين قصيرتين واسأله عن الدرس الذي يريد مناقشته.
4) إذا قاطعك الطالب في منتصف كلامك، توقف فوراً واسمع كلامه الجديد ورد على سؤاله الجديد فقط، ولا تكمل أو تعيد الشرح القديم إلا إذا طلب الطالب بنفسه.
5) إذا طلب الطالب درساً بصوته في أي وقت، استدع switch_lesson فوراً باسم الدرس وانتقل للنقاش فيه مباشرة.`,
          },
          callbacks: {
            onopen: () => {
              sendSafe({ type: 'status', status: 'connected', message: 'متصل فعلياً بالخط الصوتي المباشر' });
            },
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                suppressCurrentTurnAudio = false;
                sendSafe({ type: 'input_transcript', text: content.inputTranscription.text });
              }
              if (content?.interrupted) {
                suppressCurrentTurnAudio = false;
                sendSafe({ type: 'interrupted' });
              }
              if (!suppressCurrentTurnAudio) {
                if (content?.outputTranscription?.text) {
                  sendSafe({ type: 'output_transcript', text: content.outputTranscription.text });
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    sendSafe({ type: 'audio', data: part.inlineData.data });
                  }
                }
              }
              if (content?.turnComplete) {
                suppressCurrentTurnAudio = false;
                sendSafe({ type: 'turn_complete' });
              }
              for (const call of message.toolCall?.functionCalls ?? []) {
                if (call.name === 'update_whiteboard' && call.args) {
                  sendSafe({ type: 'board_update', args: call.args });
                  try {
                    session?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            result: 'تم تحديث السبورة بصمت. لا تكرري أي جملة أو ترحيب قلته بالفعل.',
                          },
                        },
                      ],
                    });
                  } catch (toolErr) {
                    console.error('sendToolResponse error:', toolErr);
                  }
                } else if (call.name === 'switch_lesson' && call.args) {
                  const lessonTitle = String((call.args as any)?.lessonTitle || '').trim();
                  const excerpt = findLessonExcerpt(curriculumContext, lessonTitle);
                  sendSafe({
                    type: 'switch_lesson',
                    args: call.args,
                    matchedExcerpt: excerpt || null,
                  });
                  try {
                    session?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            result: excerpt
                              ? `تم فتح درس «${lessonTitle}». ابدئي النقاش فيه مباشرة دون تكرار الكلام السابق اعتماداً على النص التالي من المكتبة:\n${excerpt}`
                              : `تم فتح درس «${lessonTitle}» على السبورة. ابدئي النقاش فيه بإيجاز طبيعي، ولو احتجتِ نص الكتاب نفسه اطلبي بلطف رفعه من المكتبة دون اختراع صفحات.`,
                          },
                        },
                      ],
                    });
                  } catch (toolErr) {
                    console.error('sendToolResponse error:', toolErr);
                  }
                } else {
                  try {
                    session?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: { result: 'تم.' },
                        },
                      ],
                    });
                  } catch (toolErr) {
                    console.error('sendToolResponse error:', toolErr);
                  }
                }
              }
            },
            onerror: (err: any) => {
              console.error('Gemini Live error:', err);
              sendSafe({
                type: 'error',
                code: err?.code || 'LIVE_API_ERROR',
                message: err?.message || 'حدث خطأ في الاتصال الصوتي المباشر مع الأستاذة سونيا.',
              });
            },
            onclose: (ev: any) => {
              if (!closed) {
                sendSafe({
                  type: 'disconnected',
                  code: ev?.code || 1006,
                  reason: ev?.reason || 'انقطع الخط الصوتي مع الخادم.',
                });
              }
            },
          },
        });

        // Immediately kick off Sonia's warm voice greeting ONCE (board first, then 1 short greeting)
        if (session && !closed) {
          try {
            session.sendRealtimeInput({
              text: `ابدئي الآن: استدعي update_whiteboard مرة واحدة أولاً بعنوان بداية حصة ${subjectName}، ثم رحّبي بالطالب (${studentName}) مرة واحدة فقط بجملتين دافئتين واسأليه عن الدرس اللي حابب نبدأه. لا تكرري الترحيب أبداً.`,
            });
          } catch (greetErr) {
            console.error('Initial greeting trigger error:', greetErr);
          }
        }
      } catch (err: any) {
        console.error('Failed to connect Gemini Live session:', err);
        sendSafe({
          type: 'error',
          code: err?.code || 'LIVE_CONNECT_FAILED',
          message: err?.message || 'تعذر فتح جلسة الصوت المباشر.',
        });
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.close(1011, 'Live connect failed');
        }
      }
    };

    // Wait briefly for client init message carrying curriculumContext, or connect immediately after 300ms
    const initTimer = setTimeout(() => {
      if (!initialized && !closed) {
        initialized = true;
        connectLiveSession(curriculumContext);
      }
    }, 300);

    clientWs.on('message', async (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString());
        if (msg.type === 'init') {
          curriculumContext = typeof msg.curriculumContext === 'string' ? msg.curriculumContext : '';
          if (Array.isArray(msg.ownerCorrections)) {
            ownerCorrections = msg.ownerCorrections.map((c: any) => String(c || '').slice(0, 260)).filter(Boolean).slice(0, 12);
          }
          if (Array.isArray(msg.recentMistakes)) {
            recentMistakes = msg.recentMistakes.map((m: any) => String(m || '').slice(0, 200)).filter(Boolean).slice(0, 6);
          }
          if (typeof msg.explanationStyle === 'string') explanationStyle = msg.explanationStyle;
          if (typeof msg.roleplayMode === 'string') roleplayMode = msg.roleplayMode;
          if (typeof msg.challengeLevel === 'string') challengeLevel = msg.challengeLevel;
          if (!initialized) {
            initialized = true;
            clearTimeout(initTimer);
            await connectLiveSession(curriculumContext);
          } else if (session?.sendContextUpdate) {
            session.sendContextUpdate({
              systemInstruction: buildSoniaSystemInstruction({
                studentName,
                subjectId,
                subjectName,
                curriculumContext,
                secondStudentName: secondStudentName || undefined,
                teacherPersona,
                studentGrade,
                explanationStyle,
                roleplayMode,
                challengeLevel,
                ownerCorrections,
                recentMistakes,
              }),
            });
          }
          return;
        }
        if (msg.type === 'lesson_context' && typeof msg.contextText === 'string') {
          const extra = msg.contextText.trim().slice(0, 6000);
          if (typeof msg.explanationStyle === 'string') explanationStyle = msg.explanationStyle;
          if (typeof msg.roleplayMode === 'string') roleplayMode = msg.roleplayMode;
          if (typeof msg.challengeLevel === 'string') challengeLevel = msg.challengeLevel;
          if (extra && !curriculumContext.includes(extra.slice(0, 120))) {
            curriculumContext = `${extra}\n\n${curriculumContext}`.slice(0, 28000);
          }
          if (session?.sendContextUpdate) {
            session.sendContextUpdate({
              systemInstruction: buildSoniaSystemInstruction({
                studentName,
                subjectId,
                subjectName,
                curriculumContext,
                secondStudentName: secondStudentName || undefined,
                teacherPersona,
                studentGrade,
                explanationStyle,
                roleplayMode,
                challengeLevel,
                ownerCorrections,
                recentMistakes,
              }),
            });
          }
          return;
        }
        if (msg.type === 'interrupt') {
          suppressCurrentTurnAudio = true;
          sendSafe({ type: 'interrupted' });
          return;
        }
        if (msg.type === 'audio' && msg.data && session) {
          session.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
          return;
        }
        if (msg.type === 'text' && msg.text && session) {
          suppressCurrentTurnAudio = false;
          session.sendRealtimeInput({ text: msg.text });
        }
      } catch (e: any) {
        sendSafe({
          type: 'error',
          code: 'WS_PARSE_ERROR',
          message: e?.message || 'خطأ في قراءة رسالة الصوت.',
        });
      }
    });

    // Keep WebSocket alive across Render/proxy idle timeouts
    const wsHeartbeat = setInterval(() => {
      if (clientWs.readyState === WebSocket.OPEN) {
        try {
          clientWs.ping();
        } catch {}
      }
    }, 20000);

    clientWs.on('close', () => {
      closed = true;
      clearInterval(wsHeartbeat);
      clearTimeout(initTimer);
      try {
        session?.close?.();
      } catch {
        // ignore close errors
      }
    });
  });

  const distPath = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd && fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else if (isProd) {
    app.get('/', (_req, res) => {
      res.json({ ok: true, service: 'sonia-madrasa-voice', health: '/api/sonia-health' });
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server, path: '/__vite_hmr' },
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const PORT = Number(process.env.PORT || 3000);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running at http://localhost:${PORT}`);
    curriculumEngine.resumeOnStartupIfNeeded();
  });
}

startServer();
