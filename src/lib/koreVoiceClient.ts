export interface SoniaBackendHealth {
  available: boolean;
  geminiConfigured: boolean;
  liveConfigured: boolean;
  httpStatus?: number;
  errorReason?: string;
  serverUrl?: string;
}

export const SHARED_BACKEND_ORIGIN = 'https://sonia-madrasa-voice.onrender.com';
export const SHARED_BACKEND_WSS = 'wss://sonia-madrasa-voice.onrender.com';

/**
 * Resolves the active backend server URL.
 * Allows custom override via ?backend=... or localStorage 'sonia_custom_backend_url'.
 * Default for Firebase Hosting is the free Render voice server.
 */
export function resolveBackendBaseUrl(): string {
  if (typeof window === 'undefined') return SHARED_BACKEND_ORIGIN;
  try {
    const urlParam = new URLSearchParams(window.location.search).get('backend');
    if (urlParam && urlParam.startsWith('http')) {
      localStorage.setItem('sonia_custom_backend_url', urlParam.replace(/\/+$/, ''));
      return urlParam.replace(/\/+$/, '');
    }
  } catch {}
  try {
    const custom = localStorage.getItem('sonia_custom_backend_url');
    if (custom && custom.startsWith('http')) {
      return custom.replace(/\/+$/, '');
    }
  } catch {}
  const host = window.location.hostname.toLowerCase();
  if (host.includes('web.app') || host.includes('firebaseapp.com') || host.includes('github.io')) {
    return SHARED_BACKEND_ORIGIN;
  }
  return window.location.origin;
}

/**
 * Resolves the WebSocket URL for live full-duplex session with Kore.
 */
export function resolveLiveWsUrl(
  subjectId: string,
  studentName: string,
  opts?: { persona?: 'sonia' | 'mister'; grade?: string }
): string {
  const base = resolveBackendBaseUrl();
  const wsProto = base.startsWith('https:') ? 'wss:' : 'ws:';
  const wsHost = base.replace(/^https?:\/\//, '');
  const personaParam = opts?.persona === 'mister' ? '&persona=mister' : '&persona=sonia';
  const gradeParam = opts?.grade ? `&grade=${encodeURIComponent(opts.grade)}` : '';
  return `${wsProto}//${wsHost}/api/live-sonia?subjectId=${encodeURIComponent(
    subjectId
  )}&studentName=${encodeURIComponent(studentName)}${personaParam}${gradeParam}`;
}

let cachedHealth: SoniaBackendHealth | null = null;
let cachedAt = 0;
let lastPreWakeAt = 0;
const HEALTH_CACHE_MS = 30_000;

/**
 * Non-blocking pre-wake ping for sleeping Render Free service when the student opens the app
 * or clicks into a lesson, so the server finishes booting before audio starts.
 */
export function wakeUpSoniaBackend(): void {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (now - lastPreWakeAt < 60_000) return;
  lastPreWakeAt = now;
  const baseUrl = resolveBackendBaseUrl();
  void fetch(`${baseUrl}/api/sonia-health`, {
    method: 'GET',
    mode: 'cors',
    cache: 'no-store',
  })
    .then(async (res) => {
      if (!res.ok) return;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('application/json')) return;
      const data = await res.json();
      if (data?.ok) {
        cachedHealth = {
          available: true,
          geminiConfigured: Boolean(data?.geminiConfigured),
          liveConfigured: Boolean(data?.liveConfigured),
          httpStatus: res.status,
          serverUrl: baseUrl,
        };
        cachedAt = Date.now();
      }
    })
    .catch(() => {});
}

/**
 * Probes GET /api/sonia-health with patient retry loop to wake up sleeping Render Free server (~30-50s cold start).
 */
export async function probeSoniaBackend(
  baseUrl = resolveBackendBaseUrl(),
  timeoutMs = 8000,
  maxRetries = 8,
  onAttempt?: (attempt: number, maxRetries: number) => void
): Promise<SoniaBackendHealth> {
  const now = Date.now();
  if (cachedHealth && cachedHealth.available && now - cachedAt < HEALTH_CACHE_MS) {
    return cachedHealth;
  }

  let lastStatus: number | undefined;
  let lastReason = 'تعذر الاتصال بالخادم';

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    onAttempt?.(attempt, maxRetries);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}/api/sonia-health`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      lastStatus = res.status;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !ct.includes('application/json')) {
        lastReason =
          res.status === 404
            ? 'HTTP 404 (السيرفر غير منشور أو الرابط غير متاح)'
            : res.status === 502 || res.status === 503 || res.status === 504
              ? `HTTP ${res.status} (السيرفر يستيقظ الآن)`
              : res.status === 302
                ? 'HTTP 302 (الرابط محمي بتسجيل دخول)'
                : !ct.includes('application/json')
                  ? `HTTP ${res.status} (استجابة ليست JSON)`
                  : `HTTP ${res.status}`;
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 1800));
          continue;
        }
        return {
          available: false,
          geminiConfigured: false,
          liveConfigured: false,
          httpStatus: lastStatus,
          errorReason: lastReason,
          serverUrl: baseUrl,
        };
      }

      const data = await res.json();
      const result: SoniaBackendHealth = {
        available: Boolean(data?.ok),
        geminiConfigured: Boolean(data?.geminiConfigured),
        liveConfigured: Boolean(data?.liveConfigured),
        httpStatus: res.status,
        serverUrl: baseUrl,
      };
      if (result.available) {
        cachedHealth = result;
        cachedAt = now;
      }
      return result;
    } catch (e: any) {
      const isTimeout = e?.name === 'AbortError';
      lastReason = isTimeout
        ? 'انتهت المهلة (الخادم نائم أو يستيقظ)'
        : e?.message || 'خطأ في الاتصال بالشبكة';
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 1800));
        continue;
      }
      return {
        available: false,
        geminiConfigured: false,
        liveConfigured: false,
        httpStatus: lastStatus,
        errorReason: lastReason,
        serverUrl: baseUrl,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    available: false,
    geminiConfigured: false,
    liveConfigured: false,
    httpStatus: lastStatus,
    errorReason: lastReason,
    serverUrl: baseUrl,
  };
}

export function resetSoniaHealthCache(): void {
  cachedHealth = null;
  cachedAt = 0;
}

export interface KoreTtsAudio {
  audioBase64: string;
  mimeType: string;
}

/**
 * Requests natural Egyptian Arabic female voice ("Kore") from server.ts POST /api/sonia-tts.
 */
export async function requestKoreTts(
  text: string,
  signal?: AbortSignal,
  baseUrl = resolveBackendBaseUrl(),
  teacherPersona: 'sonia' | 'mister' = 'sonia'
): Promise<KoreTtsAudio | null> {
  const clean = text.trim();
  if (!clean) return null;
  try {
    const res = await fetch(`${baseUrl}/api/sonia-tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ text: clean.slice(0, 1100), teacherPersona }),
      signal,
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !ct.includes('application/json')) return null;
    const data = await res.json();
    if (!data?.audioBase64) return null;
    return {
      audioBase64: String(data.audioBase64),
      mimeType: String(data.mimeType || 'audio/wav'),
    };
  } catch {
    return null;
  }
}

export interface SoniaChatReply {
  reply: string;
  boardTitle: string;
  boardBullets: string[];
  boardTrickQuestion?: string;
  inCurriculum: boolean;
  sourceNote: string;
  memoryScore?: number;
  understandingScore?: number;
  intelligenceScore?: number;
  cognitiveHint?: string;
  recommendedStyle?: string;
  recommendedLevel?: string;
  fallbackRequired?: boolean;
  quota?: {
    dateKey: string;
    callsUsed?: number;
    dailyLimit?: number;
    level: 'ok' | 'near_limit' | 'exhausted';
    fallbackActive: boolean;
    messageArabic?: string;
  };
}

/**
 * Sends message to Gemini via server.ts POST /api/sonia-chat when Live WS is reconnecting
 * or when sending Phase 2 pedagogical context.
 */
export async function requestSoniaChat(params: {
  message: string;
  subjectId: string;
  studentName: string;
  curriculumContext?: string;
  teacherPersona?: 'sonia' | 'mister';
  studentGrade?: string;
  explanationStyle?: string;
  roleplayMode?: string;
  challengeLevel?: string;
  pausedPoint?: string;
  ownerCorrections?: string[];
  recentMistakes?: string[];
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal?: AbortSignal;
  baseUrl?: string;
}): Promise<SoniaChatReply | null> {
  const baseUrl = params.baseUrl || resolveBackendBaseUrl();
  try {
    const res = await fetch(`${baseUrl}/api/sonia-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        message: params.message,
        subjectId: params.subjectId,
        studentName: params.studentName,
        curriculumContext: params.curriculumContext || '',
        teacherPersona: params.teacherPersona || 'sonia',
        studentGrade: params.studentGrade || 'الصف الثاني الإعدادي',
        explanationStyle: params.explanationStyle || '',
        roleplayMode: params.roleplayMode || 'none',
        challengeLevel: params.challengeLevel || 'medium',
        pausedPoint: params.pausedPoint || '',
        ownerCorrections: params.ownerCorrections || [],
        recentMistakes: params.recentMistakes || [],
        history: params.history || [],
      }),
      signal: params.signal,
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return null;
    const data = await res.json();
    if (res.status === 429 || data?.fallbackRequired) {
      return {
        reply: '',
        boardTitle: '',
        boardBullets: [],
        inCurriculum: false,
        sourceNote: '',
        fallbackRequired: true,
        quota: data?.quota,
      };
    }
    if (!res.ok) return null;
    return data as SoniaChatReply;
  } catch {
    return null;
  }
}

export async function requestQuotaStatus(baseUrl = resolveBackendBaseUrl(), idToken?: string) {
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    const res = await fetch(`${baseUrl}/api/quota-status`, { headers, cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function requestSoniaSummarize(params: {
  lessonTitle: string;
  sourceText: string;
  studentSummary: string;
  teacherPersona?: 'sonia' | 'mister';
  baseUrl?: string;
}): Promise<{ ok: boolean; masteryPercent?: number; feedback?: string; missingPoints?: string[]; fallbackRequired?: boolean } | null> {
  const baseUrl = params.baseUrl || resolveBackendBaseUrl();
  try {
    const res = await fetch(`${baseUrl}/api/sonia-summarize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function requestSoniaPlacement(params: {
  subjectId: string;
  curriculumContext: string;
  baseUrl?: string;
}): Promise<{
  ok: boolean;
  fallbackRequired?: boolean;
  error?: string;
  questions?: Array<{
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
    skill: 'memory' | 'understanding' | 'intelligence';
  }>;
} | null> {
  const baseUrl = params.baseUrl || resolveBackendBaseUrl();
  try {
    const res = await fetch(`${baseUrl}/api/sonia-placement`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function requestIndexBookBatch(params: {
  idToken: string;
  driveAccessToken: string;
  fileId: string;
  driveFileId: string;
  title: string;
  subjectId: string;
  startPage: number;
  batchSize?: number;
  targetPages?: number[];
  lightMode?: boolean;
  lastLessonTitle?: string;
  lastUnitTitle?: string;
  timeoutMs?: number;
  baseUrl?: string;
}): Promise<{
  ok: boolean;
  totalPages?: number;
  pages?: Array<{
    fileId: string;
    filePageNumber: number;
    printedPageNumber: string;
    unitTitle: string;
    lessonTitle: string;
    isCoverOrToc: boolean;
    bodyText: string;
    summaryPoints: string[];
    questions: Array<{
      number: string;
      text: string;
      options: string[];
      answerHint: string;
      difficulty: 'easy' | 'medium' | 'hard';
    }>;
    extractionMethod?: 'text_layer' | 'ocr_gemini' | 'ocr_gemini_light' | 'missing';
    missing?: boolean;
    pageError?: string;
  }>;
  nextPage?: number;
  done?: boolean;
  quotaExhausted?: boolean;
  authExpired?: boolean;
  timedOut?: boolean;
  stage?: 'drive_download' | 'pdf_parse' | 'text_layer' | 'ocr' | 'gemini_quota' | 'timeout' | 'done' | 'network';
  durationMs?: number;
  textLayerCount?: number;
  ocrCount?: number;
  failedCount?: number;
  missingPages?: number[];
  lastLessonTitle?: string;
  lastUnitTitle?: string;
  error?: string;
} | null> {
  const baseUrl = params.baseUrl || resolveBackendBaseUrl();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), params.timeoutMs ?? 65_000);
  try {
    const res = await fetch(`${baseUrl}/api/owner/index-book-batch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${params.idToken}`,
        'X-Drive-Access-Token': params.driveAccessToken,
      },
      body: JSON.stringify({
        fileId: params.fileId,
        driveFileId: params.driveFileId,
        title: params.title,
        subjectId: params.subjectId,
        startPage: params.startPage,
        batchSize: params.batchSize ?? 3,
        ...(params.targetPages?.length ? { targetPages: params.targetPages } : {}),
        ...(params.lightMode ? { lightMode: true } : {}),
        lastLessonTitle: params.lastLessonTitle || '',
        lastUnitTitle: params.lastUnitTitle || '',
      }),
      signal: controller.signal,
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) {
      return {
        ok: false,
        stage: 'network',
        error: `الخادم لم يرد ببيانات صالحة (HTTP ${res.status}) — ربما يُعاد تشغيل Railway الآن.`,
      };
    }
    return await res.json();
  } catch (e: any) {
    const isAbort = e?.name === 'AbortError';
    return {
      ok: false,
      timedOut: isAbort,
      stage: isAbort ? 'timeout' : 'network',
      error: isAbort
        ? 'انتهت مهلة انتظار الخادم لدفعة الصفحات (65 ثانية) — قد يكون الخادم نائماً أو الملف كبير جداً.'
        : e?.message || 'تعذر الاتصال بالخادم أثناء الفهرسة.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function requestSoniaLessonPlan(params: {
  subjectId: string;
  fileTitle: string;
  lessonTitle: string;
  teacherPersona: 'sonia' | 'mister';
  pages: Array<{
    filePageNumber: number;
    printedPageNumber: string;
    bodyText: string;
    questions?: Array<{ number: string; text: string; options: string[]; answerHint: string; difficulty: string }>;
  }>;
  ownerCorrections?: string[];
  baseUrl?: string;
}): Promise<{
  ok: boolean;
  fallbackRequired?: boolean;
  points?: Array<{
    title: string;
    pageNumber: string;
    explanation: string;
    checkQuestion: string;
    expectedAnswer: string;
    hint: string;
  }>;
  assessmentQuestions?: Array<{
    numberLabel: string;
    sourcePage: string;
    difficulty: 'easy' | 'medium' | 'hard';
    question: string;
    options: string[];
    expectedAnswer: string;
    hint: string;
  }>;
  finalSummaryPrompt?: string;
  quota?: any;
} | null> {
  const baseUrl = params.baseUrl || resolveBackendBaseUrl();
  try {
    const res = await fetch(`${baseUrl}/api/sonia-lesson-plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function requestSoniaEvaluateAnswer(params: {
  subjectId: string;
  teacherPersona: 'sonia' | 'mister';
  pointTitle: string;
  sourceLabel: string;
  question: string;
  expectedAnswer: string;
  studentAnswer: string;
  currentStyle: string;
  attempt: number;
  baseUrl?: string;
}): Promise<{
  ok: boolean;
  fallbackRequired?: boolean;
  evaluation?: {
    verdict: 'correct' | 'partial' | 'wrong';
    score: number;
    reasonArabic: string;
    memoryScore: number;
    understandingScore: number;
    intelligenceScore: number;
    decision: 'advance' | 'reteach_different_style' | 'ask_explain_own_words';
    nextExplanationStyle?: 'story' | 'life_example' | 'visual_talk' | 'question' | 'roleplay';
    reteachReply?: string;
  };
  quota?: any;
} | null> {
  const baseUrl = params.baseUrl || resolveBackendBaseUrl();
  try {
    const res = await fetch(`${baseUrl}/api/sonia-evaluate-answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function float32ToPcm16Base64(samples: Float32Array): string {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return bytesToBase64(new Uint8Array(pcm.buffer));
}

export function pcm16Base64ToFloat32(b64: string): Float32Array {
  const bytes = base64ToBytes(b64);
  const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const out = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    out[i] = int16[i] / 0x8000;
  }
  return out;
}

export function playBase64AudioClip(
  audioBase64: string,
  mimeType: string,
  callbacks: { onStart?: () => void; onEnd?: () => void; onError?: () => void }
): { stop: () => void } {
  let stopped = false;
  let audioEl: HTMLAudioElement | null = null;
  let objUrl: string | null = null;

  const cleanup = () => {
    if (audioEl) {
      audioEl.onplay = null;
      audioEl.onended = null;
      audioEl.onerror = null;
      try {
        audioEl.pause();
        audioEl.currentTime = 0;
        audioEl.removeAttribute('src');
        audioEl.load();
      } catch {}
      audioEl = null;
    }
    if (objUrl) {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {}
      objUrl = null;
    }
  };

  try {
    const bytes = base64ToBytes(audioBase64);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType || 'audio/wav' });
    objUrl = URL.createObjectURL(blob);
    audioEl = new Audio(objUrl);
    audioEl.onplay = () => {
      if (!stopped) callbacks.onStart?.();
    };
    audioEl.onended = () => {
      cleanup();
      if (!stopped) callbacks.onEnd?.();
    };
    audioEl.onerror = () => {
      cleanup();
      if (!stopped) callbacks.onError?.();
    };
    void audioEl.play().catch(() => {
      cleanup();
      if (!stopped) callbacks.onError?.();
    });
  } catch {
    cleanup();
    callbacks.onError?.();
  }

  return {
    stop() {
      stopped = true;
      cleanup();
    },
  };
}
