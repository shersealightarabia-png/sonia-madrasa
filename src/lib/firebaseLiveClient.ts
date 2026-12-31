import {
  getAI,
  getLiveGenerativeModel,
  GoogleAIBackend,
  ResponseModality,
  SchemaType,
  type FunctionDeclaration,
  type LiveServerContent,
  type LiveServerToolCall,
  type LiveSession,
} from 'firebase/ai';
import { ensureFirebaseAppCheck, firebaseApp } from './firebase';

export interface FirebaseLiveCallbacks {
  subjectName: string;
  studentName: string;
  curriculumContext: string;
  onConnected: () => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onAudioPcm: (base64Pcm: string) => void;
  onBoardUpdate: (args: { title?: string; bullets?: string[]; sourceNote?: string }) => void;
  onSwitchLesson: (args: { lessonTitle?: string; bullets?: string[]; reason?: string }, matchedExcerpt: string | null) => void;
  onInterrupted: () => void;
  onTurnComplete: () => void;
  onError: (code: string, message: string, needsConsoleEnable: boolean) => void;
  onClose: () => void;
}

export interface FirebaseLiveSessionHandle {
  sendAudioPcm16: (base64Data: string) => void;
  sendText: (text: string) => void;
  updateContext: (extraText: string) => void;
  close: () => void;
}

function findLessonExcerpt(sourceText: string, lessonQuery: string): string {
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
}

function buildSystemInstruction(params: {
  studentName: string;
  subjectName: string;
  curriculumContext: string;
}): string {
  const { studentName, subjectName, curriculumContext } = params;
  const hasFiles = Boolean(curriculumContext && curriculumContext.trim().length > 25);

  return `أنتِ الأستاذة سونيا، معلمة مصرية حقيقية وخبيرة للتعليم الحكومي العربي فقط في جمهورية مصر العربية.
عرّفي نفسك دائماً باسم «الأستاذة سونيا» فقط.
تدرّسين حصرياً منهج الصف الثاني الإعدادي — حكومي عربي — العام الدراسي 2026/2027 (الترم الأول والترم الثاني).
ممنوع منعاً باتاً ذكر أو تدريس أي منهج لغات أو تجريبي أو خاص أو أزهري أو فرنساوي.
المواد المعتمدة فقط (8 مواد): اللغة العربية، الرياضيات بالعربية، العلوم بالعربية، الدراسات الاجتماعية، اللغة الإنجليزية لغة أولى، التربية الدينية، التربية الفنية، الحاسب الآلي.

الطالب: ${studentName || 'البطل'}
المادة الحالية: ${subjectName}.

قواعد النقاش المباشر (صارمة جداً):
1) الحصة نقاش طبيعي مباشر بالعامية المصرية البسيطة، وليست أوامر أو محاضرة طويلة.
2) ممنوع تكرار كلامك أبداً: لا تقولي نفس الترحيب أو نفس الجملة مرتين، ولا تعيدي الشرح بعد استدعاء update_whiteboard أو switch_lesson.
3) عند بداية الحصة، حدّثي السبورة بـ update_whiteboard أولاً ثم رحّبي بالطالب مرة واحدة فقط بجملتين قصيرتين واسأليه عن الدرس الذي يريد مناقشته.
4) إذا قاطعك الطالب في منتصف كلامك، توقفي فوراً واسمعي كلامه الجديد وردي على سؤاله الجديد فقط، ولا تكملي أو تعيدي الشرح القديم إلا إذا طلب الطالب بنفسه.
5) إذا طلب الطالب درساً بصوته في أي وقت (مثل: "استني، عايز درس النعت"), استدعي switch_lesson فوراً باسم الدرس وانتقلي للنقاش فيه مباشرة.

${
  hasFiles
    ? `اعتمدي فقط على النصوص المفهرسة المرفقة أدناه من مكتبة المنهج الحكومي ولا تخترعي صفحات غير موجودة:\n${curriculumContext.slice(0, 22000)}`
    : 'لا توجد نصوص ملفات مرفوعة لهذه المادة بعد؛ رحّبي بالطالب وناقشي خطة المذاكرة العامة فقط ولا تخترعي صفحات من الكتاب.'
}`;
}

/**
 * Connects directly from the browser to Gemini Live via Firebase AI Logic.
 * Tries supported live models: gemini-live-2.5-flash-preview, gemini-4-live, gemini-3.8-live.
 */
export async function connectFirebaseLiveSonia(
  opts: FirebaseLiveCallbacks
): Promise<FirebaseLiveSessionHandle> {
  ensureFirebaseAppCheck();

  const ai = getAI(firebaseApp, { backend: new GoogleAIBackend() });
  let liveContext = opts.curriculumContext || '';
  let closed = false;

  const updateWhiteboardDecl: FunctionDeclaration = {
    name: 'update_whiteboard',
    description: 'تحديث السبورة الذكية أمام الطالب بالنقاط والعنوان أثناء النقاش',
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        title: { type: SchemaType.STRING, description: 'عنوان الدرس أو الفقرة' },
        bullets: {
          type: SchemaType.ARRAY,
          items: { type: SchemaType.STRING },
          description: 'نقاط مختصرة وواضحة للكتابة على السبورة',
        },
        sourceNote: { type: SchemaType.STRING, description: 'المصدر من الملفات المرفوعة إن وجد' },
      },
      required: ['title', 'bullets'],
    },
  };

  const switchLessonDecl: FunctionDeclaration = {
    name: 'switch_lesson',
    description:
      'الانتقال فوراً إلى درس آخر يطلبه الطالب بصوته أو كتابته في أي وقت حتى أثناء مقاطعة المعلمة.',
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        lessonTitle: { type: SchemaType.STRING, description: 'اسم الدرس الذي طلبه الطالب' },
        bullets: {
          type: SchemaType.ARRAY,
          items: { type: SchemaType.STRING },
          description: '3 إلى 4 نقاط قصيرة ومرتبة لبدء النقاش في الدرس الجديد',
        },
        reason: { type: SchemaType.STRING, description: 'ملخص قصير لطلب الطالب' },
      },
      required: ['lessonTitle'],
    },
  };

  const candidateModels = [
    'gemini-4-live',
    'gemini-3.8-live',
    'gemini-live-2.5-flash-preview',
    'gemini-2.0-flash-live-001',
  ];

  let session: LiveSession | null = null;
  let lastConnectErr: unknown = null;

  for (const modelName of candidateModels) {
    try {
      const liveModel = getLiveGenerativeModel(ai, {
        model: modelName,
        generationConfig: {
          responseModalities: [ResponseModality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        tools: [{ functionDeclarations: [updateWhiteboardDecl, switchLessonDecl] }],
        systemInstruction: buildSystemInstruction({
          studentName: opts.studentName,
          subjectName: opts.subjectName,
          curriculumContext: liveContext,
        }),
      });

      session = await liveModel.connect();
      break;
    } catch (err) {
      lastConnectErr = err;
    }
  }

  if (!session) {
    throw lastConnectErr || new Error('Failed to connect any supported Firebase Live model.');
  }

  opts.onConnected();

  // Single non-repeating greeting
  void session
    .sendTextRealtime(
      `ابدئي الآن: استدعي update_whiteboard مرة واحدة أولاً بعنوان بداية حصة ${opts.subjectName}، ثم رحّبي بالطالب (${opts.studentName}) مرة واحدة فقط بجملتين دافئتين واسأليه عن الدرس اللي حابب نبدأه. لا تكرري الترحيب أبداً.`
    )
    .catch(() => {});

  // Pump incoming real-time messages
  const activeSession = session;
  void (async () => {
    try {
      for await (const rawMsg of activeSession.receive()) {
        if (closed) break;
        const msg = rawMsg as LiveServerContent | LiveServerToolCall | { type: string };
        if (msg.type === 'serverContent') {
          const content = msg as LiveServerContent;
          if (content.inputTranscription?.text) {
            opts.onInputTranscript(content.inputTranscription.text);
          }
          if (content.outputTranscription?.text) {
            opts.onOutputTranscript(content.outputTranscription.text);
          }
          for (const part of content.modelTurn?.parts ?? []) {
            if ('inlineData' in part && part.inlineData?.data) {
              opts.onAudioPcm(part.inlineData.data);
            }
          }
          if (content.interrupted) {
            opts.onInterrupted();
          }
          if (content.turnComplete) {
            opts.onTurnComplete();
          }
        } else if (msg.type === 'toolCall') {
          const tc = msg as LiveServerToolCall;
          for (const call of tc.functionCalls ?? []) {
            const args = (call.args || {}) as Record<string, unknown>;
            if (call.name === 'update_whiteboard') {
              opts.onBoardUpdate({
                title: args.title ? String(args.title) : undefined,
                bullets: Array.isArray(args.bullets) ? args.bullets.map((b) => String(b || '')) : undefined,
                sourceNote: args.sourceNote ? String(args.sourceNote) : undefined,
              });
              await activeSession
                .sendFunctionResponses([
                  {
                    id: call.id,
                    name: call.name,
                    response: { result: 'تم تحديث السبورة بصمت. لا تكرري أي جملة أو ترحيب قلته بالفعل.' },
                  },
                ])
                .catch(() => {});
            } else if (call.name === 'switch_lesson') {
              const lessonTitle = String(args.lessonTitle || '').trim();
              const excerpt = findLessonExcerpt(liveContext, lessonTitle);
              opts.onSwitchLesson(
                {
                  lessonTitle,
                  bullets: Array.isArray(args.bullets) ? args.bullets.map((b) => String(b || '')) : undefined,
                  reason: args.reason ? String(args.reason) : undefined,
                },
                excerpt || null
              );
              await activeSession
                .sendFunctionResponses([
                  {
                    id: call.id,
                    name: call.name,
                    response: {
                      result: excerpt
                        ? `تم فتح درس «${lessonTitle}». ابدئي النقاش فيه مباشرة دون تكرار الكلام السابق اعتماداً على النص التالي من المكتبة:\n${excerpt}`
                        : `تم فتح درس «${lessonTitle}» على السبورة. ابدئي النقاش فيه بإيجاز طبيعي دون اختراع صفحات غير مرفوعة.`,
                    },
                  },
                ])
                .catch(() => {});
            }
          }
        }
      }
      if (!closed) opts.onClose();
    } catch (err: unknown) {
      if (closed) return;
      const errObj = err as { code?: string; message?: string } | null;
      const rawMsg = String(errObj?.message || err || '');
      const needsConsoleEnable =
        rawMsg.toLowerCase().includes('permission denied on the service') ||
        rawMsg.toLowerCase().includes('firebasevertexai.googleapis.com') ||
        rawMsg.toLowerCase().includes('access_denied') ||
        rawMsg.toLowerCase().includes('app check');
      opts.onError(String(errObj?.code || 'FIREBASE_LIVE_ERROR'), rawMsg, needsConsoleEnable);
      opts.onClose();
    }
  })();

  return {
    sendAudioPcm16(base64Data: string) {
      if (closed || activeSession.isClosed) return;
      void activeSession.sendAudioRealtime({ data: base64Data, mimeType: 'audio/pcm;rate=16000' }).catch(() => {});
    },
    sendText(text: string) {
      if (closed || activeSession.isClosed) return;
      void activeSession.sendTextRealtime(text).catch(() => {});
    },
    updateContext(extraText: string) {
      const clean = extraText.trim();
      if (clean && !liveContext.includes(clean.slice(0, 120))) {
        liveContext = `${clean}\n\n${liveContext}`.slice(0, 22000);
      }
    },
    close() {
      if (closed) return;
      closed = true;
      void activeSession.close().catch(() => {});
    },
  };
}
