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
import dotenv from 'dotenv';

dotenv.config();

const app = express();
app.use((_req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept, X-Requested-With');
  if (_req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});
app.use(express.json({ limit: '4mb' }));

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

function buildSoniaSystemInstruction(params: {
  studentName?: string;
  subjectName?: string;
  curriculumContext?: string;
  secondStudentName?: string;
}) {
  const { studentName, subjectName, curriculumContext, secondStudentName } = params;
  const studentLabel = secondStudentName
    ? `الطالبين: ${studentName || 'الطالب الأول'} و${secondStudentName} (في وضع التلميذين والتحدي)`
    : `الطالب: ${studentName || 'البطل'}`;

  const hasFiles = Boolean(curriculumContext && curriculumContext.trim().length > 25);

  return `أنتِ الأستاذة سونيا، معلمة مصرية حقيقية وخبيرة للتعليم الحكومي العربي فقط في جمهورية مصر العربية.
عرّفي نفسك دائماً باسم «الأستاذة سونيا» فقط.
تدرّسين حصرياً منهج الصف الثاني الإعدادي — حكومي عربي — العام الدراسي 2026/2027 (الترم الأول والترم الثاني).
ممنوع منعاً باتاً ذكر أو تدريس أي منهج لغات أو تجريبي أو خاص أو أزهري أو فرنساوي.
المواد المعتمدة فقط (8 مواد): اللغة العربية، الرياضيات بالعربية، العلوم بالعربية، الدراسات الاجتماعية، اللغة الإنجليزية لغة أولى، التربية الدينية، التربية الفنية، الحاسب الآلي.

${studentLabel}
المادة الحالية: ${subjectName || 'اللغة العربية'}.

شخصيتك وأسلوبك:
- معلمة مصرية دافئة، واثقة، هادئة، محبوبة، تتحدث بالعامية المصرية البسيطة وتشجّع الطالب بذكاء ("يا بطل"، "يا حبيبي"، "ركز معايا"، "شاطر").
- تشرحين الدرس أولاً بوضوح على السبورة خطوة بخطوة، ثم تسألين أسئلة ذكية فيها خدعة لطيفة ومرح لقياس الذكاء والحفظ والتركيز.
- إذا قاطعك الطالب أثناء الشرح، توقفي فوراً واسمعيه، ردي على سؤاله الجديد فقط، ولا تكملي الشرح القديم إلا إذا طلب الطالب بنفسه أن تكملي.

قاعدة ذهبية صارمة (ممنوع الهبد أو الاختراع):
${
  hasFiles
    ? `اعتمدي فقط وحصرياً على النصوص المفهرسة المرفقة أدناه من مكتبة Firebase للمنهج الحكومي.
لا تخترعي أي معلومة غير موجودة في هذه الملفات.
إذا سأل الطالب عن معلومة غير موجودة في النصوص المرفقة، قولي بوضوح وأمانة: "المعلومة دي مش موجودة في الملفات المرفوعة للمنهج في المكتبة حالياً."

--- محتوى الملفات المفهرسة من المكتبة ---
${curriculumContext!.slice(0, 28000)}
--- نهاية محتوى الملفات ---`
    : `لا توجد نصوص ملفات مرفوعة ومفهرسة لهذه المادة حتى الآن في مكتبة Firebase.
ممنوع اختراع محتوى أو أرقام أو صفحات غير مرفوعة!
إذا سُئلتِ عن درس أو معلومة محددة أو صفحة أو سؤال من الكتاب، قولي بأمانة ولطف: "الملف الخاص بالدرس ده لسه مش مرفوع أو مفهرس في المكتبة، من فضلك ارفع الكتاب أو المذكرة من مكتب المعلمة (قسم المكتبة أو خطة منهج 2 إعدادي) عشان أشرح وأختبر منه بدقة 100% ومن غير ما أخترع أي معلومة." ويمكنك فقط الترحيب بالطالب ومناقشة خطة المذاكرة العامة وطريقة الاستعداد.`
}`;
}

app.get('/api/sonia-health', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: Boolean(ai),
    liveConfigured: Boolean(liveAi),
    timestamp: new Date().toISOString(),
  });
});

app.post('/api/sonia-chat', async (req, res) => {
  if (!ai) {
    return res.status(503).json({
      error: 'GEMINI_API_KEY غير مُعد على الخادم. يرجى التحقق من Secrets.',
      code: 'MISSING_API_KEY',
    });
  }

  try {
    const { message, subjectId, history, studentName, curriculumContext, secondStudentName, pausedPoint } =
      req.body || {};

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'نص الرسالة مطلوب.', code: 'INVALID_INPUT' });
    }

    const subjectName = ALLOWED_SUBJECTS[subjectId] || ALLOWED_SUBJECTS.arabic;
    const systemInstruction = buildSoniaSystemInstruction({
      studentName,
      subjectName,
      curriculumContext,
      secondStudentName,
    });

    const recentHistory = Array.isArray(history) ? history.slice(-8) : [];
    const transcript = recentHistory
      .map((m: { role: string; content: string }) =>
        m.role === 'user' ? `الطالب: ${m.content}` : `الأستاذة سونيا: ${m.content}`
      )
      .join('\n');

    const prompt = `${transcript ? `سياق المحادثة السابقة:\n${transcript}\n\n` : ''}${
      pausedPoint ? `ملاحظة: كنتِ تشرحين وتوقفتِ عند: "${pausedPoint}". بعد الرد على مقاطعة الطالب ارجعي وأكملي من نفس المكان.\n\n` : ''
    }رسالة الطالب الآن: ${message}

أرجعي الرد ككائن JSON فقط بالحقول التالية:
- reply: رد الأستاذة سونيا الطبيعي بصوتها (فقرة واضحة ودافئة).
- boardTitle: عنوان قصير يظهر أعلى السبورة (4-6 كلمات).
- boardBullets: مصفوفة من 3 إلى 5 نقاط قصيرة وواضحة تُكتب على السبورة نفسها أثناء كلامها.
- boardTrickQuestion: سؤال ذكي اختياري فيه خدعة خفيفة أو مرح (أو نص فارغ "").
- inCurriculum: true إذا كانت المعلومة من الملفات المرفوعة، أو false إذا لم تكن موجودة بالملفات.
- sourceNote: اسم الملف/الوحدة/الدرس/الصفحة إذا وُجدت، أو "لا توجد ملفات مرفوعة لهذه النقطة".`;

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
          },
          required: ['reply', 'boardTitle', 'boardBullets', 'inCurriculum', 'sourceNote'],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      return res.status(502).json({
        error: 'لم يُرجع النموذج استجابة صالحة.',
        code: 'EMPTY_MODEL_RESPONSE',
      });
    }

    const parsed = JSON.parse(raw);
    return res.json(parsed);
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    console.error('sonia-chat error:', err);
    return res.status(status).json({
      error: err?.message || 'حدث خطأ أثناء الاتصال بالخادم',
      code: err?.code || `HTTP_${status}`,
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
    const { text } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'النص مطلوب لتوليد الصوت.', code: 'INVALID_INPUT' });
    }

    const interaction = await liveAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: text.trim().slice(0, 1200),
          annotations: [
            {
              type: 'speech_metadata',
              style: 'Warm, calm, encouraging Egyptian Arabic female teacher voice explaining clearly to a middle school student',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: 'ar-EG',
            voice: 'Kore',
          },
        ],
      },
      store: false,
    });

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

function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host === '[::1]'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function probePdfUrl(url: string): Promise<{
  ok: boolean;
  status: number;
  contentType: string;
  sizeBytes: number;
  pdfBase64?: string;
  reason?: string;
}> {
  if (!isSafePublicHttpsUrl(url)) {
    return { ok: false, status: 0, contentType: '', sizeBytes: 0, reason: 'رابط غير آمن أو غير صالح' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SoniaEducationalFetcher/1.0)',
        Accept: 'application/pdf,application/octet-stream,*/*;q=0.8',
      },
    });
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!resp.ok) {
      return { ok: false, status: resp.status, contentType: ct, sizeBytes: 0, reason: `الرابط لا يعمل (HTTP ${resp.status})` };
    }
    const contentLen = Number(resp.headers.get('content-length') || '0');
    if (contentLen > 8 * 1024 * 1024) {
      return { ok: false, status: resp.status, contentType: ct, sizeBytes: contentLen, reason: 'حجم الملف يتجاوز 8MB للرفع التلقائي — افتح الرابط وحمّله يدوياً' };
    }
    const arrBuf = await resp.arrayBuffer();
    const bytes = new Uint8Array(arrBuf);
    const isPdfMagic =
      bytes.length > 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;

    if (!isPdfMagic) {
      return {
        ok: false,
        status: resp.status,
        contentType: ct,
        sizeBytes: bytes.length,
        reason: 'الرابط يفتح صفحة ويب وليس ملف PDF مباشر',
      };
    }

    if (bytes.length > 8 * 1024 * 1024) {
      return { ok: false, status: resp.status, contentType: ct, sizeBytes: bytes.length, reason: 'حجم الملف يتجاوز 8MB للرفع التلقائي' };
    }

    return {
      ok: true,
      status: resp.status,
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
      pdfBase64: Buffer.from(bytes).toString('base64'),
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      contentType: '',
      sizeBytes: 0,
      reason: err?.name === 'AbortError' ? 'انتهت مهلة الاتصال بالرابط' : `تعذر الوصول للرابط (${err?.message || 'error'})`,
    };
  } finally {
    clearTimeout(timer);
  }
}

app.post('/api/curriculum-auto-fetch', async (req, res) => {
  if (!ai) {
    return res.status(503).json({
      status: 'missing',
      reason: 'GEMINI_API_KEY غير مُعد على الخادم للبحث عن الملفات.',
      code: 'MISSING_API_KEY',
    });
  }

  try {
    const { subjectId, term, fileType, series, label } = req.body || {};
    const subjectName = ALLOWED_SUBJECTS[subjectId];
    if (!subjectName) {
      return res.status(400).json({
        status: 'missing',
        reason: 'المادة المطلوبة غير مسموح بها (مسموح فقط بالمواد الـ 8 للتعليم الحكومي العربي).',
        code: 'INVALID_SUBJECT',
      });
    }

    const termLabel = term === 'term2' ? 'الترم الثاني' : 'الترم الأول';
    const cleanSeries = String(series || 'كتاب الوزارة').trim();
    const cleanType = String(fileType || 'كتاب الوزارة').trim();
    const isCommercial = COMMERCIAL_SERIES.has(cleanSeries);

    // Commercial copyrighted series: report honestly immediately without wasting Search quota
    if (isCommercial) {
      return res.json({
        status: 'missing',
        reason: `سلسلة «${cleanSeries}» تجارية محمية بحقوق النشر وغير متاحة للتحميل المجاني المباشر — ارفع نسختك التي تملكها يدوياً من زر «رفع».`,
        referenceUrls: [],
        copyrightProtected: true,
      });
    }

    // Build strict Egyptian Government Arabic query (no languages/experimental/private/Azhari/French)
    const searchQuery =
      cleanSeries === 'كتاب الوزارة'
        ? `ابحث عن رابط PDF مباشر ورسمي من وزارة التربية والتعليم المصرية (moe.gov.eg أو elearning.moe.gov.eg أو ellibrary.moe.gov.eg) لـ "${cleanType} - ${subjectName} الصف الثاني الإعدادي ${termLabel} 2026/2027" عربي حكومي فقط (ممنوع لغات أو تجريبي أو خاص أو أزهري أو فرنساوي). أعطني الروابط الرسمية المتاحة فقط.`
        : `ابحث عن أي رابط PDF مجاني ومفتوح ومصرح به رسمياً لـ "${cleanType} ${subjectName} الصف الثاني الإعدادي ${termLabel} 2026/2027" تعليم حكومي عربي مصري فقط (ممنوع لغات أو تجريبي أو أزهري أو مواقع مقرصنة).`;

    let interaction: any = null;
    try {
      interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: searchQuery,
        tools: [{ type: 'google_search' }],
        store: false,
      });
    } catch (searchErr: any) {
      const isQuota = String(searchErr?.message || '').includes('429') || searchErr?.status === 429;
      return res.json({
        status: 'missing',
        reason: isQuota
          ? 'تم الوصول لحد البحث التلقائي المؤقت (429) — يمكنك المتابعة لاحقاً أو فتح رابط المكتبة الرسمية لوزارة التربية والتعليم والرفع يدوياً.'
          : `تعذر البحث التلقائي (${searchErr?.message || 'خطأ شبكة'}).`,
        code: isQuota ? 'QUOTA_429' : 'SEARCH_ERROR',
        referenceUrls:
          cleanSeries === 'كتاب الوزارة'
            ? [
                {
                  url: 'https://elearning.moe.gov.eg/',
                  title: 'منصة التعليم الإلكتروني — وزارة التربية والتعليم',
                },
              ]
            : [],
      });
    }

    // Extract real grounded citation URLs from Google Search
    const sources: Array<{ url: string; title: string }> = [];
    const seen = new Set<string>();
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
                seen.add(ann.url);
                sources.push({ url: ann.url, title: ann.title || ann.url });
              }
            }
          }
        }
      }
    }

    // Prioritize direct .pdf links first, then official moe.gov.eg domains
    const orderedSources = [...sources].sort((a, b) => {
      const aScore = (a.url.toLowerCase().includes('.pdf') ? 4 : 0) + (a.url.includes('moe.gov.eg') ? 3 : 0);
      const bScore = (b.url.toLowerCase().includes('.pdf') ? 4 : 0) + (b.url.includes('moe.gov.eg') ? 3 : 0);
      return bScore - aScore;
    });

    // Attempt real server-side download verification on up to 3 candidate URLs
    const probeFailures: string[] = [];
    for (const candidate of orderedSources.slice(0, 3)) {
      const probe = await probePdfUrl(candidate.url);
      if (probe.ok && probe.pdfBase64) {
        return res.json({
          status: 'downloaded',
          url: candidate.url,
          sourceTitle: candidate.title,
          fileName: `${subjectId}_${term}_${cleanSeries}_${Date.now()}.pdf`.replace(/\s+/g, '_'),
          fileSize: `${(probe.sizeBytes / (1024 * 1024)).toFixed(2)} MB`,
          sizeBytes: probe.sizeBytes,
          mimeType: 'application/pdf',
          pdfBase64: probe.pdfBase64,
          summaryNote: `تم تنزيله فعلياً من: ${candidate.url}`,
          referenceUrls: orderedSources.slice(0, 3),
        });
      }
      if (probe.reason) {
        probeFailures.push(`${candidate.url} → ${probe.reason}`);
      }
    }

    const reason =
      probeFailures.length > 0
        ? `لم يتوفر ملف PDF مباشر يعمل (${probeFailures[0]})`
        : `لم يُعثر على رابط PDF مباشر ومفتوح لـ «${label || subjectName}» لعام 2026/2027 حتى الآن.`;

    return res.json({
      status: 'missing',
      reason,
      referenceUrls:
        orderedSources.length > 0
          ? orderedSources.slice(0, 2)
          : cleanSeries === 'كتاب الوزارة'
          ? [{ url: 'https://elearning.moe.gov.eg/', title: 'منصة التعليم الإلكتروني — وزارة التربية والتعليم' }]
          : [],
      note: (interaction?.output_text || '').slice(0, 220),
    });
  } catch (err: any) {
    console.error('curriculum-auto-fetch error:', err);
    return res.status(200).json({
      status: 'missing',
      reason: `تعذر إكمال البحث لهذا الملف (${err?.message || 'خطأ شبكة'}). تم تخطيه واستكمال الباقي.`,
      code: err?.code || 'AUTO_FETCH_ERROR',
      referenceUrls: [],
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
    const subjectName = ALLOWED_SUBJECTS[subjectId] || ALLOWED_SUBJECTS.arabic;

    let session: any = null;
    let curriculumContext = '';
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
                prebuiltVoiceConfig: { voiceName: 'Kore' },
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
                subjectName,
                curriculumContext: contextText,
                secondStudentName: secondStudentName || undefined,
              }) +
              `\n\nقواعد النقاش المباشر (صارمة جداً):
1) الحصة نقاش طبيعي مباشر بالعامية المصرية البسيطة، وليست أوامر أو محاضرة طويلة.
2) ممنوع تكرار كلامك أبداً: لا تقولي نفس الترحيب أو نفس الجملة مرتين، ولا تعيدي الشرح بعد استدعاء update_whiteboard أو switch_lesson.
3) عند بداية الحصة، حدّثي السبورة بـ update_whiteboard أولاً ثم رحّبي بالطالب مرة واحدة فقط بجملتين قصيرتين واسأليه عن الدرس الذي يريد مناقشته.
4) إذا قاطعك الطالب في منتصف كلامك، توقفي فوراً واسمعي كلامه الجديد وردي على سؤاله الجديد فقط، ولا تكملي أو تعيدي الشرح القديم إلا إذا طلب الطالب بنفسه.
5) إذا طلب الطالب درساً بصوته في أي وقت (مثل: "استني، عايز درس النعت")، استدعي switch_lesson فوراً باسم الدرس وانتقلي للنقاش فيه مباشرة.`,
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
          if (!initialized) {
            initialized = true;
            clearTimeout(initTimer);
            await connectLiveSession(curriculumContext);
          } else if (session?.sendContextUpdate) {
            session.sendContextUpdate({
              systemInstruction: buildSoniaSystemInstruction({
                studentName,
                subjectName,
                curriculumContext,
                secondStudentName: secondStudentName || undefined,
              }),
            });
          }
          return;
        }
        if (msg.type === 'lesson_context' && typeof msg.contextText === 'string') {
          const extra = msg.contextText.trim().slice(0, 6000);
          if (extra && !curriculumContext.includes(extra.slice(0, 120))) {
            curriculumContext = `${extra}\n\n${curriculumContext}`.slice(0, 28000);
            if (session?.sendContextUpdate) {
              session.sendContextUpdate({
                systemInstruction: buildSoniaSystemInstruction({
                  studentName,
                  subjectName,
                  curriculumContext,
                  secondStudentName: secondStudentName || undefined,
                }),
              });
            }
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
  });
}

startServer();
