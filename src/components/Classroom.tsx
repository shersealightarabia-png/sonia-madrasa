import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  ArrowRight,
  UserCircle2,
  Download,
  Coffee,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Send,
  Check,
  Search,
  WifiOff,
  FileCheck2,
  ExternalLink,
} from 'lucide-react';
import {
  StudentProfile,
  SubjectId,
  CurriculumFileRecord,
  WhiteboardState,
  LessonPageContext,
  SessionReport,
  TeacherPersonaId,
  ExplanationStyle,
  RoleplayMode,
  ChallengeLevel,
  CognitiveScores,
  OwnerCorrection,
  MistakeNotebookEntry,
  SoniaUtteranceLog,
  SafetyAlertEntry,
  LessonMasteryItem,
  QuotaStatus,
  ActiveLessonPlan,
  ConductorPhase,
  IndexedBookPage,
  LessonAnswerEvaluation,
} from '../types';
import { LessonControlsDrawer } from './Phase2LearningHub';
import { LessonConductorPanel } from './BookIndexAndConductor';
import { splitFileIntoPages } from '../lib/arabicSearch';
import {
  buildLocalLessonPlan,
  evaluateLocalAnswer,
  findIndexedPageByNumber,
  findMatchingPagesForLesson,
  formatPageQuestionsReply,
  loadCachedLessonPlan,
  makeLessonPlanKey,
  parseRequestedPageNumber,
  saveCachedLessonPlan,
} from '../lib/lessonConductor';
import {
  buildStyledLocalExplanation,
  detectChildDistressOrRisk,
  evaluateLocalCognitiveTurn,
  getTeacherPersonaConfig,
  nextDifferentExplanationStyle,
  stepChallengeLevel,
} from '../lib/soniaTeachingEngine';
import { loadLessonResumeState, saveLessonResumeState } from '../lib/phase2Store';
import { getSubjectById } from '../data/curriculumData';
import { OfflineSubjectSearch } from './OfflineSubjectSearch';
import {
  buildInitialLocalLesson,
  generateLocalTutorReply,
  splitPageIntoLines,
} from '../lib/localTutorEngine';
import { CallStatus, createHandsFreeVoiceController } from '../lib/handsFreeVoice';
import {
  probeSoniaBackend,
  requestKoreTts,
  requestSoniaChat,
  resetSoniaHealthCache,
  playBase64AudioClip,
  float32ToPcm16Base64,
  pcm16Base64ToFloat32,
  resolveBackendBaseUrl,
  resolveLiveWsUrl,
  requestSoniaLessonPlan,
  requestSoniaEvaluateAnswer,
} from '../lib/koreVoiceClient';
import { getOrCreateOutputAudioContext, unlockAudioPlayback } from '../lib/audioUnlock';
import {
  MicAcquireResult,
  MicFailureInfo,
  buildMicFailureInfo,
  isRunningInIframe,
  requestMicStreamOnGesture,
  stopMediaStreamSafely,
} from '../lib/micPermission';
import {
  connectFirebaseLiveSonia,
  type FirebaseLiveSessionHandle,
} from '../lib/firebaseLiveClient';
import { checkAppCheckTokenStatus } from '../lib/firebase';

interface ClassroomProps {
  student: StudentProfile;
  subjectId: SubjectId;
  curriculumFiles: CurriculumFileRecord[];
  initialLessonPage?: LessonPageContext | null;
  micAcquirePromiseRef?: React.MutableRefObject<Promise<MicAcquireResult> | null>;
  onClearInitialLessonPage?: () => void;
  onExplainPage?: (lesson: LessonPageContext) => void;
  onSaveSessionReport?: (report: Omit<SessionReport, 'id' | 'createdAt' | 'savedInFirebase'>) => Promise<void>;
  onOpenReports?: () => void;
  onBack: () => void;
  onOpenAccount: () => void;
  onOpenOffice: () => void;
  onInstallPWA: () => void;
  isInstalled: boolean;
  isOwner?: boolean;
  ownerCorrections?: OwnerCorrection[];
  dueMistakes?: MistakeNotebookEntry[];
  quotaStatus?: QuotaStatus | null;
  onQuotaChange?: (q: QuotaStatus) => void;
  onAddMistake?: (entry: {
    subjectId: SubjectId;
    lessonTitle: string;
    questionText: string;
    studentAnswer: string;
    correctAnswer: string;
    reason: string;
  }) => Promise<void> | void;
  onLogUtterance?: (entry: Omit<SoniaUtteranceLog, 'id' | 'createdAt'>) => void;
  onTriggerSafetyAlert?: (entry: Omit<SafetyAlertEntry, 'id' | 'createdAt'>) => Promise<void> | void;
  onSaveLessonMastery?: (item: LessonMasteryItem) => Promise<void> | void;
  onLoadIndexedPages?: (fileId: string) => Promise<IndexedBookPage[]>;
  onPrioritizeIndexBook?: (file: CurriculumFileRecord) => void;
}

interface ChatMessage {
  id: string;
  sender: 'student' | 'sonia';
  text: string;
  via?: 'voice' | 'text';
  streaming?: boolean;
}

type VoiceMode = 'local' | 'tts' | 'live';

function splitWords(line: string): string[] {
  return line.trim().split(/\s+/).filter(Boolean);
}

function downsampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  const targetRate = 16000;
  if (!input.length || inputRate === targetRate) return input;
  const ratio = inputRate / targetRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    out[i] = count > 0 ? sum / count : input[Math.min(start, input.length - 1)];
  }
  return out;
}

function buildCurriculumContext(files: CurriculumFileRecord[], subjectId: SubjectId): string {
  const matched = files.filter((f) => f.subjectId === subjectId && f.contentText && f.contentText.trim().length > 10);
  if (!matched.length) return '';
  let combined = '';
  for (const f of matched) {
    const header = `\n### ${f.title || f.fileName} (${f.term === 'term2' ? 'الترم الثاني' : 'الترم الأول'})\n`;
    const body = (f.contentText || '').trim();
    if (!body) continue;
    const remaining = 24000 - combined.length;
    if (remaining <= 100) break;
    combined += (header + body).slice(0, remaining);
  }
  return combined.trim();
}

function normalizeArabicForEcho(s: string): string {
  return s
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\u0600-\u06FFa-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isLikelySoniaEcho(spokenText: string, soniaSentence: string): boolean {
  const normSpoken = normalizeArabicForEcho(spokenText);
  const normSonia = normalizeArabicForEcho(soniaSentence);
  if (!normSpoken || !normSonia) return false;
  if (normSonia.includes(normSpoken)) return true;
  const spokenWords = normSpoken.split(' ').filter((w) => w.length >= 2);
  if (spokenWords.length < 2) return false;
  let matched = 0;
  for (const w of spokenWords) {
    if (normSonia.includes(w)) matched += 1;
  }
  return matched / spokenWords.length >= 0.75;
}

const CornerFiligree: React.FC<{ pos: 'tl' | 'tr' | 'bl' | 'br'; light?: boolean }> = ({ pos, light }) => {
  const map = {
    tl: 'top-1.5 left-1.5 border-t-[1.8px] border-l-[1.8px] rounded-tl-md',
    tr: 'top-1.5 right-1.5 border-t-[1.8px] border-r-[1.8px] rounded-tr-md',
    bl: 'bottom-1.5 left-1.5 border-b-[1.8px] border-l-[1.8px] rounded-bl-md',
    br: 'bottom-1.5 right-1.5 border-b-[1.8px] border-r-[1.8px] rounded-br-md',
  };
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute w-3.5 h-3.5 z-10 ${
        light ? 'border-[#f3d77c]/75' : 'border-[#b98924]/75'
      } ${map[pos]}`}
    />
  );
};

export const Classroom: React.FC<ClassroomProps> = ({
  student,
  subjectId,
  curriculumFiles,
  initialLessonPage,
  micAcquirePromiseRef,
  onClearInitialLessonPage,
  onExplainPage,
  onSaveSessionReport,
  onOpenReports,
  onBack,
  onOpenAccount,
  onOpenOffice,
  onInstallPWA,
  isInstalled,
  isOwner = false,
  ownerCorrections = [],
  dueMistakes = [],
  quotaStatus = null,
  onQuotaChange,
  onAddMistake,
  onLogUtterance,
  onTriggerSafetyAlert,
  onSaveLessonMastery,
  onLoadIndexedPages,
  onPrioritizeIndexBook,
}) => {
  const teacherPersona: TeacherPersonaId = student.teacherPersona || 'sonia';
  const personaCfg = getTeacherPersonaConfig(teacherPersona, student.grade);
  const subject = getSubjectById(subjectId);
  const initialLesson = buildInitialLocalLesson({
    studentName: student.name,
    subjectId,
    curriculumFiles,
  });

  const recognitionCtor = useMemo(() => {
    if (typeof window === 'undefined') return null;
    return (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;
  }, []);

  // Hands-free call state (NO mic button!)
  const [callStatus, setCallStatus] = useState<CallStatus>(
    recognitionCtor ? 'starting' : 'unsupported'
  );
  const [interimText, setInterimText] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [isBreak, setIsBreak] = useState(false);
  const [showOfflineSearch, setShowOfflineSearch] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string>('');
  const [micFailure, setMicFailure] = useState<MicFailureInfo | null>(null);
  const [highlightInput, setHighlightInput] = useState(false);
  const inIframe = useMemo(() => isRunningInIframe(), []);
  const fullPageUrl = useMemo(
    () => (typeof window !== 'undefined' ? window.location.href : ''),
    []
  );
  const [questionInput, setQuestionInput] = useState('');
  const [chatLog, setChatLog] = useState<ChatMessage[]>([
    {
      id: 'init',
      sender: 'sonia',
      text: initialLesson.spokenText,
      via: 'text',
    },
  ]);
  const [reportSavedBanner, setReportSavedBanner] = useState('');
  const [voiceDiagnostic, setVoiceDiagnostic] = useState<string>('نسخة Kore رقم 2 | جاري فحص مسار الصوت النشط...');
  const [pageCursor, setPageCursor] = useState(0);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' && navigator.onLine === false
  );

  const [board, setBoard] = useState<WhiteboardState>(initialLesson.board);
  const [revealedCount, setRevealedCount] = useState(initialLesson.board.bullets.length);
  const [activeLineIndex, setActiveLineIndex] = useState(0);
  const [activeWordIndex, setActiveWordIndex] = useState(0);

  // Phase 2 pedagogical state (non-intrusive; leaves voice barge-in untouched)
  const [showLessonTools, setShowLessonTools] = useState(false);
  const [explanationStyle, setExplanationStyle] = useState<ExplanationStyle>('life_example');
  const [roleplayMode, setRoleplayMode] = useState<RoleplayMode>('none');
  const [challengeLevel, setChallengeLevel] = useState<ChallengeLevel>('medium');
  const [cognitiveScores, setCognitiveScores] = useState<CognitiveScores>({
    memory: 50,
    understanding: 50,
    intelligence: 50,
  });
  const [cognitiveHint, setCognitiveHint] = useState('');
  const [breakReminderShown, setBreakReminderShown] = useState(false);
  const lastTeacherAskAtRef = useRef<number>(Date.now());
  const savedResume = useMemo(() => loadLessonResumeState(subjectId), [subjectId]);
  const [resumeDismissed, setResumeDismissed] = useState(false);

  // Core School Repair: Sonia-led Lesson Conductor state
  const subjectFilesForConductor = useMemo(
    () => curriculumFiles.filter((f) => f.subjectId === subjectId && !f.needsReview),
    [curriculumFiles, subjectId]
  );
  const [conductorPhase, setConductorPhase] = useState<ConductorPhase>('idle');
  const [activePlan, setActivePlan] = useState<ActiveLessonPlan | null>(null);
  const [pointIndex, setPointIndex] = useState(0);
  const [pointAttempt, setPointAttempt] = useState(1);
  const [assessmentIndex, setAssessmentIndex] = useState(0);
  const [lastEval, setLastEval] = useState<LessonAnswerEvaluation | null>(null);
  const [conductorScores, setConductorScores] = useState<number[]>([]);
  const [conductorStrengths, setConductorStrengths] = useState<string[]>([]);
  const [conductorWeaknesses, setConductorWeaknesses] = useState<string[]>([]);
  const activeBookPagesRef = useRef<IndexedBookPage[]>([]);
  const activeBookFileRef = useRef<CurriculumFileRecord | null>(null);
  const conductorBusyRef = useRef(false);

  // Gentle 15-minute focus reminder encouraging a 3-minute break
  useEffect(() => {
    const minutes = student.dailySessionMinutes || 15;
    const t = window.setTimeout(() => {
      if (mountedRef.current) setBreakReminderShown(true);
    }, Math.max(5, Math.min(45, minutes)) * 60 * 1000);
    return () => window.clearTimeout(t);
  }, [student.dailySessionMinutes, subjectId]);

  // Save lightweight resume checkpoint whenever board or style changes
  useEffect(() => {
    saveLessonResumeState({
      subjectId,
      lessonTitle: board.title || subject.name,
      sourceNote: board.sourceNote || '',
      pageLabel: board.sourcePage,
      explanationStyle,
      roleplayMode,
      challengeLevel,
      pausedBullet: board.bullets[activeLineIndex],
      cursor: pageCursor,
      savedAt: new Date().toISOString(),
    });
  }, [
    subjectId,
    board.title,
    board.sourceNote,
    board.sourcePage,
    board.bullets,
    activeLineIndex,
    explanationStyle,
    roleplayMode,
    challengeLevel,
    pageCursor,
    subject.name,
  ]);

  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const controllerRef = useRef<ReturnType<typeof createHandsFreeVoiceController> | null>(null);
  const isBreakRef = useRef(false);
  const voiceMutedRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const soniaSpeechStartedAtRef = useRef(0);
  const soniaSpeechFinishedAtRef = useRef(0);
  const soniaCurrentTextRef = useRef('');
  const handleStudentTurnRef = useRef<(text: string, via?: 'voice' | 'text') => void>(() => {});
  const mountedRef = useRef(true);

  // Dual-mode natural Kore voice refs (auto-enabled only when server.ts responds JSON)
  const voiceModeRef = useRef<VoiceMode>('local');
  const backendTtsAvailableRef = useRef(false);
  const liveWsRef = useRef<WebSocket | null>(null);
  const fbLiveSessionRef = useRef<FirebaseLiveSessionHandle | null>(null);
  const liveConnectedRef = useRef(false);
  const liveTurnCompleteRef = useRef(true);
  const liveSpeakingRef = useRef(false);
  const liveResumeMicTimerRef = useRef<number | null>(null);
  const liveMicStreamRef = useRef<MediaStream | null>(null);
  const liveMicCtxRef = useRef<AudioContext | null>(null);
  const liveMicNodeRef = useRef<ScriptProcessorNode | null>(null);
  const liveActiveSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const liveNextPlayTimeRef = useRef(0);
  const bargeInIgnoreTurnUntilRef = useRef(0);
  const vadNoiseFloorRef = useRef(0.012);
  const vadSpeechFramesRef = useRef(0);
  const activeTtsClipRef = useRef<{ stop: () => void } | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const speakSeqRef = useRef(0);
  const liveGreetingReceivedRef = useRef(false);
  const liveActiveRef = useRef(false);
  const didFallbackRef = useRef(false);
  const hasSpokenGreetingRef = useRef(false);
  const curriculumFilesRef = useRef(curriculumFiles);
  const boardRef = useRef(board);

  const reconnectTimerRef = useRef<number | null>(null);
  const startDualModeRef = useRef<(isReconnect?: boolean) => void>(() => {});
  const reconnectingRef = useRef(false);

  // Real session tracking for automatic Parent Lesson Report
  const sessionStartRef = useRef<number>(Date.now());
  const questionsAskedRef = useRef<string[]>([]);
  const weakPointsRef = useRef<string[]>([]);
  const savedReportForSessionRef = useRef<boolean>(false);

  useEffect(() => {
    curriculumFilesRef.current = curriculumFiles;
  }, [curriculumFiles]);

  useEffect(() => {
    boardRef.current = board;
  }, [board]);

  useEffect(() => {
    isBreakRef.current = isBreak;
  }, [isBreak]);

  useEffect(() => {
    voiceMutedRef.current = voiceMuted;
  }, [voiceMuted]);

  useEffect(() => {
    isSpeakingRef.current = isSpeaking;
  }, [isSpeaking]);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    const onFirstGesture = () => {
      void unlockAudioPlayback();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('touchstart', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('touchstart', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [chatLog, interimText]);

  const stopBrowserTts = useCallback(() => {
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
  }, []);

  const stopKoreTtsClip = useCallback(() => {
    try {
      ttsAbortRef.current?.abort();
    } catch {}
    ttsAbortRef.current = null;
    try {
      activeTtsClipRef.current?.stop();
    } catch {}
    activeTtsClipRef.current = null;
  }, []);

  const clearLiveAudioQueue = useCallback(() => {
    if (liveResumeMicTimerRef.current !== null) {
      window.clearTimeout(liveResumeMicTimerRef.current);
      liveResumeMicTimerRef.current = null;
    }
    for (const src of liveActiveSourcesRef.current) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {}
    }
    liveActiveSourcesRef.current.clear();
    liveNextPlayTimeRef.current = 0;
    liveSpeakingRef.current = false;
    soniaSpeechFinishedAtRef.current = Date.now();
  }, []);

  const stopLiveMicCapture = useCallback(() => {
    try {
      liveMicNodeRef.current?.disconnect();
    } catch {}
    liveMicNodeRef.current = null;
    try {
      liveMicCtxRef.current?.close();
    } catch {}
    liveMicCtxRef.current = null;
    // Note: keep liveMicStreamRef alive across subject switches when releasing nodes only
  }, []);

  const releaseAllMicTracks = useCallback(() => {
    stopLiveMicCapture();
    stopMediaStreamSafely(liveMicStreamRef.current);
    liveMicStreamRef.current = null;
  }, [stopLiveMicCapture]);

  const teardownLiveSession = useCallback(() => {
    liveConnectedRef.current = false;
    liveTurnCompleteRef.current = true;
    clearLiveAudioQueue();
    stopLiveMicCapture();
    const fbSession = fbLiveSessionRef.current;
    fbLiveSessionRef.current = null;
    if (fbSession) {
      try {
        fbSession.close();
      } catch {}
    }
    const ws = liveWsRef.current;
    liveWsRef.current = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {}
    }
  }, [clearLiveAudioQueue, stopLiveMicCapture]);

  const sealLiveTranscripts = useCallback((sender?: 'student' | 'sonia') => {
    setChatLog((prev) => {
      const last = prev[prev.length - 1];
      if (!last || !last.streaming) return prev;
      if (sender && last.sender !== sender) return prev;
      if (last.sender === 'student' && last.text.trim()) {
        questionsAskedRef.current.push(last.text.trim());
      }
      const next = prev.slice(0, -1);
      next.push({ ...last, streaming: false });
      return next;
    });
  }, []);

  const stopSpeech = useCallback(() => {
    speakSeqRef.current += 1;
    stopKoreTtsClip();
    clearLiveAudioQueue();
    stopBrowserTts();
    isSpeakingRef.current = false;
    setIsSpeaking(false);
    controllerRef.current?.notifyTeacherSpeakingEnd();
  }, [clearLiveAudioQueue, stopBrowserTts, stopKoreTtsClip]);

  const interruptSoniaImmediately = useCallback(
    (reason: 'voice' | 'tap' | 'server' = 'voice') => {
      speakSeqRef.current += 1;
      stopKoreTtsClip();
      clearLiveAudioQueue();
      stopBrowserTts();
      liveTurnCompleteRef.current = true;
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      sealLiveTranscripts('sonia');
      controllerRef.current?.notifyTeacherSpeakingEnd();

      if (reason === 'voice' || reason === 'tap') {
        bargeInIgnoreTurnUntilRef.current = Date.now() + 2800;
        if (reason === 'tap' && liveWsRef.current?.readyState === WebSocket.OPEN) {
          try {
            liveWsRef.current.send(JSON.stringify({ type: 'interrupt' }));
          } catch {}
        }
      } else {
        bargeInIgnoreTurnUntilRef.current = 0;
      }

      if (!isBreakRef.current) {
        if (voiceModeRef.current === 'live') {
          setCallStatus(liveMicStreamRef.current ? 'listening' : 'denied');
        } else {
          setCallStatus('listening');
        }
      }
    },
    [clearLiveAudioQueue, sealLiveTranscripts, stopBrowserTts, stopKoreTtsClip]
  );

  const speakArabic = useCallback(
    (text: string) => {
      if (voiceModeRef.current === 'live' || liveActiveRef.current) {
        return;
      }

      const seq = ++speakSeqRef.current;
      stopKoreTtsClip();

      if (isBreakRef.current || voiceMutedRef.current) {
        isSpeakingRef.current = false;
        setIsSpeaking(false);
        controllerRef.current?.notifyTeacherSpeakingEnd();
        return;
      }

      hasSpokenGreetingRef.current = true;

      const clean = text.replace(/\s+/g, ' ').trim();
      if (!clean) {
        isSpeakingRef.current = false;
        setIsSpeaking(false);
        controllerRef.current?.notifyTeacherSpeakingEnd();
        return;
      }

      soniaSpeechStartedAtRef.current = Date.now();
      soniaCurrentTextRef.current = clean;
      isSpeakingRef.current = true;

      controllerRef.current?.notifyTeacherSpeakingStart();

      if (backendTtsAvailableRef.current) {
        const abort = new AbortController();
        ttsAbortRef.current = abort;
        setIsSpeaking(true);

        void (async () => {
          const clip = await requestKoreTts(clean, abort.signal, undefined, teacherPersona);
          if (seq !== speakSeqRef.current || abort.signal.aborted || isBreakRef.current || voiceMutedRef.current) {
            return;
          }
          if (!clip) {
            isSpeakingRef.current = false;
            setIsSpeaking(false);
            controllerRef.current?.notifyTeacherSpeakingEnd();
            return;
          }
          activeTtsClipRef.current = playBase64AudioClip(clip.audioBase64, clip.mimeType, {
            onStart: () => {
              if (seq === speakSeqRef.current) {
                isSpeakingRef.current = true;
                setIsSpeaking(true);
              }
            },
            onEnd: () => {
              activeTtsClipRef.current = null;
              soniaSpeechFinishedAtRef.current = Date.now();
              if (seq === speakSeqRef.current) {
                isSpeakingRef.current = false;
                setIsSpeaking(false);
              }
              controllerRef.current?.notifyTeacherSpeakingEnd();
            },
            onError: () => {
              activeTtsClipRef.current = null;
              soniaSpeechFinishedAtRef.current = Date.now();
              isSpeakingRef.current = false;
              setIsSpeaking(false);
              controllerRef.current?.notifyTeacherSpeakingEnd();
            },
          });
        })();
        return;
      }

      isSpeakingRef.current = false;
      setIsSpeaking(false);
      controllerRef.current?.notifyTeacherSpeakingEnd();
    },
    [stopKoreTtsClip, teacherPersona]
  );

  // Start local hands-free continuous SpeechRecognition (used in 'local' and 'tts' modes)
  const ensureHandsFreeController = useCallback(() => {
    if (controllerRef.current) {
      if (!isBreakRef.current) controllerRef.current.start();
      return;
    }
    if (!recognitionCtor) {
      setCallStatus('unsupported');
      setVoiceNotice('المتصفح مش بيدعم السماع التلقائي — تقدر تكتب سؤالك مباشرة في المربع.');
      setHighlightInput(true);
      return;
    }
    const controller = createHandsFreeVoiceController({
      createRecognition: () => new recognitionCtor(),
      onTranscript: (finalText) => {
        const now = Date.now();
        const startAt = soniaSpeechStartedAtRef.current;
        const finishedAt = soniaSpeechFinishedAtRef.current;
        const currentText = soniaCurrentTextRef.current;
        const cleaned = finalText.trim();

        if (cleaned.length < 2) {
          return;
        }

        // Ignore self-echo of Sonia's own voice while speaking or right after she stopped
        if (
          (isSpeakingRef.current || now - finishedAt < 1400) &&
          currentText &&
          isLikelySoniaEcho(cleaned, currentText)
        ) {
          return;
        }
        if (isSpeakingRef.current && now - startAt < 350 && cleaned.length < 6) {
          return;
        }

        setVoiceNotice('');
        setMicFailure(null);
        setHighlightInput(false);
        interruptSoniaImmediately('voice');
        handleStudentTurnRef.current(cleaned, 'voice');
      },
      onInterim: (text) => {
        setInterimText(text);
        const trimmed = text.trim();
        if (!trimmed || !isSpeakingRef.current) return;
        const now = Date.now();
        const startAt = soniaSpeechStartedAtRef.current;
        const currentText = soniaCurrentTextRef.current;
        const hasMeaningfulWords = trimmed.length >= 4 || trimmed.split(/\s+/).length >= 2;
        if (!hasMeaningfulWords) return;
        if (now - startAt < 350 && trimmed.length < 6) return;
        if (currentText && isLikelySoniaEcho(trimmed, currentText)) return;

        // Instant mid-sentence barge-in as soon as real student speech begins
        interruptSoniaImmediately('voice');
      },
      onStatusChange: (status) => {
        if (voiceModeRef.current !== 'live') setCallStatus(status);
      },
      onPermissionDenied: (errorCode) => {
        void (async () => {
          const info = await buildMicFailureInfo({
            name: errorCode || 'not-allowed',
            message: 'SpeechRecognition permission rejected',
          });
          if (!mountedRef.current) return;
          setMicFailure(info);
          setVoiceNotice(info.shortMessage);
          setHighlightInput(true);
          window.setTimeout(() => inputRef.current?.focus(), 100);
        })();
      },
      restartDelayMs: 350,
      afterSpeakDelayMs: 250,
    });
    controllerRef.current = controller;
    if (!isBreakRef.current) {
      controller.start();
    }
  }, [interruptSoniaImmediately, recognitionCtor]);

  const stopHandsFreeController = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.stop();
      controllerRef.current = null;
    }
    setInterimText('');
  }, []);

  const appendLiveTranscript = useCallback(
    (sender: 'student' | 'sonia', chunk: string) => {
      const piece = chunk.replace(/\s+/g, ' ');
      if (!piece.trim()) return;
      if (sender === 'student') {
        setInterimText('');
      }
      setChatLog((prev) => {
        // Replace initial placeholder bubble when Live WS emits Sonia's actual first spoken words
        const cleanedPrev =
          sender === 'sonia' && prev.length === 1 && prev[0].id.startsWith('init_')
            ? []
            : prev;
        const last = cleanedPrev[cleanedPrev.length - 1];
        if (last && last.sender === sender && last.streaming) {
          // Guard against exact duplicate chunk echo
          if (last.text.trim() && last.text.trim().endsWith(piece.trim()) && piece.trim().length > 8) {
            return cleanedPrev;
          }
          const next = cleanedPrev.slice(0, -1);
          next.push({
            ...last,
            text: `${last.text}${last.text.endsWith(' ') || piece.startsWith(' ') ? '' : ' '}${piece}`.trim(),
          });
          return next;
        }
        return [
          ...cleanedPrev.slice(-14),
          {
            id: `${sender}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            sender,
            text: piece.trim(),
            via: sender === 'student' ? 'voice' : 'text',
            streaming: true,
          },
        ];
      });
    },
    []
  );

  // sealLiveTranscripts moved above interruptSoniaImmediately

  const scheduleLivePcmChunk = useCallback((base64Pcm: string) => {
    if (voiceMutedRef.current || isBreakRef.current) return;
    try {
      const ctx = getOrCreateOutputAudioContext();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const samples = pcm16Base64ToFloat32(base64Pcm);
      if (!samples.length) return;
      const buf = ctx.createBuffer(1, samples.length, 24000);
      buf.getChannelData(0).set(samples);

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);

      const startAt = Math.max(ctx.currentTime + 0.02, liveNextPlayTimeRef.current);
      liveNextPlayTimeRef.current = startAt + buf.duration;

      if (liveResumeMicTimerRef.current !== null) {
        window.clearTimeout(liveResumeMicTimerRef.current);
        liveResumeMicTimerRef.current = null;
      }

      liveActiveSourcesRef.current.add(src);
      liveSpeakingRef.current = true;
      isSpeakingRef.current = true;
      setIsSpeaking(true);
      setCallStatus('speaking');

      src.onended = () => {
        liveActiveSourcesRef.current.delete(src);
        try {
          src.disconnect();
        } catch {}
        if (liveActiveSourcesRef.current.size === 0 && liveTurnCompleteRef.current) {
          liveResumeMicTimerRef.current = window.setTimeout(() => {
            liveResumeMicTimerRef.current = null;
            if (liveActiveSourcesRef.current.size === 0) {
              liveSpeakingRef.current = false;
              isSpeakingRef.current = false;
              soniaSpeechFinishedAtRef.current = Date.now();
              setIsSpeaking(false);
              if (voiceModeRef.current === 'live' && !isBreakRef.current) {
                setCallStatus(liveMicStreamRef.current ? 'listening' : 'denied');
              }
            }
          }, 180);
        }
      };

      src.start(startAt);
    } catch {
      // Ignore individual playback decode failures
    }
  }, []);

  const consumeGestureMicResult = useCallback(async (): Promise<MicAcquireResult> => {
    const existing = liveMicStreamRef.current;
    if (existing && existing.getAudioTracks().some((t) => t.readyState === 'live')) {
      return { stream: existing, error: null };
    }
    const pending = micAcquirePromiseRef?.current;
    if (pending) {
      if (micAcquirePromiseRef) micAcquirePromiseRef.current = null;
      return await pending;
    }
    return await requestMicStreamOnGesture();
  }, [micAcquirePromiseRef]);

  const startLiveMicCapture = useCallback(async () => {
    try {
      const result = await consumeGestureMicResult();
      if (!mountedRef.current) {
        if (result.stream && result.stream !== liveMicStreamRef.current) {
          stopMediaStreamSafely(result.stream);
        }
        return;
      }
      if (!result.stream) {
        const info =
          result.error ||
          (await buildMicFailureInfo({ name: 'NotAllowedError', message: 'No mic stream returned' }));
        setCallStatus('denied');
        setMicFailure(info);
        setVoiceNotice(info.shortMessage);
        setHighlightInput(true);
        return;
      }
      if (voiceModeRef.current !== 'live') {
        liveMicStreamRef.current = result.stream;
        return;
      }

      const stream = result.stream;
      liveMicStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      liveMicCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      liveMicNodeRef.current = processor;

      processor.onaudioprocess = (ev) => {
        // FULL-DUPLEX: Keep mic streaming continuously EVEN while Sonia is speaking!
        // Local RMS+peak VAD gives instant 0ms browser audio cut-off on clear human speech
        // without triggering from speaker echo or soft ambient noise.
        if (
          voiceModeRef.current !== 'live' ||
          !liveConnectedRef.current ||
          isBreakRef.current
        ) {
          return;
        }
        const raw = ev.inputBuffer.getChannelData(0);

        // Instant client-side Barge-in VAD while Sonia is speaking
        let sumSq = 0;
        let peak = 0;
        for (let i = 0; i < raw.length; i++) {
          const v = raw[i];
          const av = v < 0 ? -v : v;
          if (av > peak) peak = av;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, raw.length));

        if (liveSpeakingRef.current || liveActiveSourcesRef.current.size > 0 || isSpeakingRef.current) {
          const threshold = Math.max(0.052, vadNoiseFloorRef.current * 3.0);
          if (rms > threshold && peak > 0.13) {
            vadSpeechFramesRef.current += 1;
            if (vadSpeechFramesRef.current >= 3) {
              vadSpeechFramesRef.current = 0;
              interruptSoniaImmediately('voice');
            }
          } else {
            vadSpeechFramesRef.current = Math.max(0, vadSpeechFramesRef.current - 1);
          }
        } else {
          vadSpeechFramesRef.current = 0;
          if (rms < 0.035) {
            const nextFloor = vadNoiseFloorRef.current * 0.94 + rms * 0.06;
            vadNoiseFloorRef.current = Math.max(0.006, Math.min(0.025, nextFloor));
          }
        }

        const down = downsampleTo16k(raw, ctx.sampleRate);
        const data = float32ToPcm16Base64(down);
        const ws = liveWsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'audio', data }));
          } catch {}
          return;
        }
        const fbLive = fbLiveSessionRef.current;
        if (fbLive) {
          fbLive.sendAudioPcm16(data);
        }
      };

      source.connect(processor);
      // Connect to a silent gain node so onaudioprocess fires without echoing mic to speakers
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      if (!liveSpeakingRef.current && !isBreakRef.current) {
        setCallStatus('listening');
      }
      setMicFailure(null);
      setVoiceNotice('');
      setHighlightInput(false);
    } catch (err) {
      const info = await buildMicFailureInfo(err);
      setCallStatus('denied');
      setMicFailure(info);
      setVoiceNotice(info.shortMessage);
      setHighlightInput(true);
    }
  }, [consumeGestureMicResult, interruptSoniaImmediately]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const scheduleReconnect = useCallback(
    (delayMs = 6000) => {
      if (!mountedRef.current || isBreakRef.current || liveConnectedRef.current || reconnectingRef.current) {
        return;
      }
      clearReconnectTimer();
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        if (!mountedRef.current || isBreakRef.current || liveConnectedRef.current) return;
        resetSoniaHealthCache();
        startDualModeRef.current(true);
      }, delayMs);
    },
    [clearReconnectTimer]
  );

  const triggerReconnectNow = useCallback(() => {
    clearReconnectTimer();
    resetSoniaHealthCache();
    teardownLiveSession();
    liveConnectedRef.current = false;
    liveActiveRef.current = false;
    didFallbackRef.current = false;
    startDualModeRef.current(true);
  }, [clearReconnectTimer, teardownLiveSession]);

  const fallbackFromLive = useCallback(
    (greetingText?: string, reasonText?: string) => {
      if (didFallbackRef.current) return;
      didFallbackRef.current = true;
      liveActiveRef.current = false;
      teardownLiveSession();
      // Release raw MediaStream so SpeechRecognition can take exclusive ownership of mic
      releaseAllMicTracks();
      const nextMode: VoiceMode = backendTtsAvailableRef.current ? 'tts' : 'local';
      voiceModeRef.current = nextMode;
      if (backendTtsAvailableRef.current) {
        setVoiceDiagnostic('نسخة Kore رقم 2 | المسار النشط: توليد صوت Kore الطبيعي ✅');
      } else {
        setVoiceDiagnostic(
          `نسخة Kore رقم 2 | خطأ: ${reasonText || 'تعذر الاتصال بخادم الصوت الطبيعي'} — جاري إعادة المحاولة...`
        );
        scheduleReconnect(6000);
      }
      ensureHandsFreeController();
      // Never repeat greeting if Live or TTS already spoke it
      if (greetingText && !liveGreetingReceivedRef.current && !hasSpokenGreetingRef.current && backendTtsAvailableRef.current) {
        speakArabic(greetingText);
      }
    },
    [ensureHandsFreeController, releaseAllMicTracks, scheduleReconnect, speakArabic, teardownLiveSession]
  );

  // Build & save real Lesson Report into Firestore + localStorage for Parent
  const saveLessonReportNow = useCallback(
    async (force = false) => {
      if (!onSaveSessionReport) return;
      if (!force && savedReportForSessionRef.current) return;
      const durationSeconds = Math.max(1, Math.round((Date.now() - sessionStartRef.current) / 1000));
      const questions = questionsAskedRef.current.slice(0, 20);
      if (!force && questions.length === 0 && durationSeconds < 8) return;

      savedReportForSessionRef.current = true;
      const weakPoints = Array.from(new Set(weakPointsRef.current)).slice(0, 10);
      if (weakPoints.length === 0 && subjectId === student.weakSubject) {
        weakPoints.push(`مادة ${subject.name} محددة كمادة تحتاج تركيز إضافي في حساب الطالب.`);
      }

      const summaryText =
        questions.length > 0
          ? `حضر ${student.name} حصة ${subject.name} (${board.title}) وطرح ${questions.length} سؤال/مداخلة.`
          : `تصفّح ${student.name} حصة ${subject.name} (${board.title}) لمدة ${durationSeconds} ثانية.`;

      await onSaveSessionReport({
        reportType: 'lesson',
        studentName: student.name,
        subjectId,
        lessonTitle: board.title || `حصة ${subject.name}`,
        durationSeconds,
        questionsCount: questions.length,
        questionsSummary: questions,
        scorePercent: null,
        weakPoints,
        summaryText,
        parentEmail: (student.parentEmail || '').trim(),
      });
    },
    [board.title, onSaveSessionReport, student.name, student.parentEmail, student.weakSubject, subject.name, subjectId]
  );

  const handleLeaveClass = async () => {
    stopSpeech();
    stopHandsFreeController();
    teardownLiveSession();
    releaseAllMicTracks();
    await saveLessonReportNow(false);
    onBack();
  };

  const handleManualSaveReport = async () => {
    await saveLessonReportNow(true);
    setReportSavedBanner(
      student.parentEmailConfirmed && student.parentEmail
        ? `تم حفظ تقرير الحصة وإعداده لإرساله إلى ${student.parentEmail}`
        : 'تم حفظ تقرير الحصة في صفحة التقارير ✅'
    );
    window.setTimeout(() => setReportSavedBanner(''), 3500);
  };

  // Auto-detect server.ts (natural Kore voice) on mount & whenever subject changes.
  // On static Firebase Hosting Spark (HTML rewrite), fails silently with ZERO errors and runs locally!
  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    stopSpeech();
    teardownLiveSession();
    liveGreetingReceivedRef.current = false;
    liveActiveRef.current = false;
    didFallbackRef.current = false;
    hasSpokenGreetingRef.current = false;

    const fresh = buildInitialLocalLesson({
      studentName: student.name,
      subjectId,
      curriculumFiles: curriculumFilesRef.current,
    });
    sessionStartRef.current = Date.now();
    questionsAskedRef.current = [];
    weakPointsRef.current = [];
    savedReportForSessionRef.current = false;
    setBoard(fresh.board);
    setChatLog([{ id: `init_${Date.now()}`, sender: 'sonia', text: fresh.spokenText, via: 'text' }]);
    setPageCursor(fresh.nextCursor || 0);
    setRevealedCount(fresh.board.bullets.length);
    setActiveLineIndex(0);
    setActiveWordIndex(0);

    const startDualMode = async (isReconnect = false) => {
      if (reconnectingRef.current || cancelled || !mountedRef.current) return;
      reconnectingRef.current = true;
      clearReconnectTimer();

      if (isReconnect) {
        didFallbackRef.current = false;
        teardownLiveSession();
      }

      try {
        const backendUrl = resolveBackendBaseUrl();
        setVoiceDiagnostic('نسخة Kore رقم 2 | جاري إيقاظ خادم الصوت المجاني...');
        const health = await probeSoniaBackend(backendUrl, 8000, 8, (attempt, max) => {
          if (!cancelled && mountedRef.current) {
            setVoiceDiagnostic(`نسخة Kore رقم 2 | جاري إيقاظ خادم الصوت (${attempt}/${max})...`);
          }
        });
        if (cancelled || !mountedRef.current) return;

        backendTtsAvailableRef.current = health.available && health.geminiConfigured;

        // Request mic right away when entering Classroom so the student can speak immediately
        void startLiveMicCapture();

        // Shared full-duplex live handlers (used by both server.ts WS & Firebase AI Logic)
        const sendContextUpdate = (lessonTitle: string, contextText: string) => {
          if (liveWsRef.current?.readyState === WebSocket.OPEN) {
            try {
              liveWsRef.current.send(
                JSON.stringify({ type: 'lesson_context', lessonTitle, contextText })
              );
            } catch {}
          } else if (fbLiveSessionRef.current) {
            fbLiveSessionRef.current.updateContext(contextText);
          }
        };

        const handleLiveConnected = () => {
          clearReconnectTimer();
          liveConnectedRef.current = true;
          liveActiveRef.current = true;
          voiceModeRef.current = 'live';
          stopHandsFreeController();
          stopKoreTtsClip();
          stopBrowserTts();
          void startLiveMicCapture();
        };

        const handleLiveInputTranscript = (text: string) => {
          bargeInIgnoreTurnUntilRef.current = 0;
          if (liveSpeakingRef.current || liveActiveSourcesRef.current.size > 0 || isSpeakingRef.current) {
            interruptSoniaImmediately('server');
          } else {
            sealLiveTranscripts('sonia');
          }
          appendLiveTranscript('student', text);
        };

        const handleLiveOutputTranscript = (text: string) => {
          if (bargeInIgnoreTurnUntilRef.current > Date.now()) {
            return;
          }
          liveGreetingReceivedRef.current = true;
          hasSpokenGreetingRef.current = true;
          liveTurnCompleteRef.current = false;
          sealLiveTranscripts('student');
          appendLiveTranscript('sonia', text);
        };

        const handleLiveAudio = (base64Pcm: string) => {
          if (bargeInIgnoreTurnUntilRef.current > Date.now()) {
            return;
          }
          liveGreetingReceivedRef.current = true;
          hasSpokenGreetingRef.current = true;
          liveTurnCompleteRef.current = false;
          scheduleLivePcmChunk(base64Pcm);
        };

        const handleLiveSwitchLesson = (
          args: { lessonTitle?: string; bullets?: string[]; reason?: string },
          matchedExcerpt: string | null
        ) => {
          const requestedLesson = String(args.lessonTitle || '').trim();
          const excerpt = (matchedExcerpt || '').trim();
          const localMatch = generateLocalTutorReply({
            studentName: student.name,
            subjectId,
            userText: requestedLesson,
            curriculumFiles: curriculumFilesRef.current,
            currentCursor: 0,
            currentBoard: boardRef.current,
          });
          const argBullets = Array.isArray(args.bullets)
            ? args.bullets.map((b) => String(b || '').trim()).filter(Boolean)
            : [];
          const bulletsToShow =
            argBullets.length > 0
              ? argBullets
              : excerpt
                ? splitPageIntoLines(excerpt, 5)
                : localMatch.board.bullets;
          setBoard({
            title: requestedLesson || localMatch.board.title,
            subtitle: `${subject.name} • انتقال صوتي مباشر مع الأستاذة سونيا`,
            bullets: bulletsToShow.length > 0 ? bulletsToShow : [`بدء نقاش درس: ${requestedLesson}`],
            sourceNote: excerpt
              ? `${subject.name} • من الملفات المفهرسة`
              : localMatch.board.sourceNote || `${subject.name} • نقاش مباشر`,
            inCurriculum: Boolean(excerpt || localMatch.board.inCurriculum),
          });
          setRevealedCount(Math.max(1, bulletsToShow.length));
          setActiveLineIndex(0);
          setActiveWordIndex(0);
          if (localMatch.board.inCurriculum) {
            sendContextUpdate(requestedLesson, localMatch.board.bullets.join('\n'));
          }
        };

        const handleLiveBoardUpdate = (args: { title?: string; bullets?: string[]; sourceNote?: string }) => {
          const nextBullets = Array.isArray(args.bullets)
            ? args.bullets.map((b) => String(b || '').trim()).filter(Boolean)
            : [];
          if (nextBullets.length > 0 || args.title) {
            setBoard((prev) => ({
              title: String(args.title || prev.title),
              subtitle: `${subject.name} • حصة مباشرة مع الأستاذة سونيا`,
              bullets: nextBullets.length > 0 ? nextBullets : prev.bullets,
              sourceNote: String(args.sourceNote || prev.sourceNote || `${subject.name} • مباشر`),
              inCurriculum: true,
            }));
            setRevealedCount(Math.max(1, nextBullets.length));
            setActiveLineIndex(0);
            setActiveWordIndex(0);
          }
        };

        const handleLiveInterrupted = () => {
          interruptSoniaImmediately('server');
        };

        const handleLiveTurnComplete = () => {
          bargeInIgnoreTurnUntilRef.current = 0;
          liveTurnCompleteRef.current = true;
          sealLiveTranscripts();
          if (liveActiveSourcesRef.current.size === 0) {
            liveSpeakingRef.current = false;
            isSpeakingRef.current = false;
            soniaSpeechFinishedAtRef.current = Date.now();
            setIsSpeaking(false);
            if (voiceModeRef.current === 'live' && !isBreakRef.current) {
              setCallStatus(liveMicStreamRef.current ? 'listening' : 'denied');
            }
          }
        };

        // TIER 1: Shared Server / server.ts WebSocket (WSS /api/live-sonia)
        if (health.available && health.liveConfigured && !isBreakRef.current && typeof WebSocket !== 'undefined') {
          setVoiceDiagnostic('نسخة Kore رقم 2 | جاري فتح المكالمة المباشرة مع الأستاذة سونيا...');
          try {
            const wsUrl = resolveLiveWsUrl(subjectId, student.name || 'البطل', {
              persona: teacherPersona,
              grade: student.grade,
            });

            const ws = new WebSocket(wsUrl);
            liveWsRef.current = ws;

            const connectWatchdog = window.setTimeout(() => {
              if (!cancelled && !liveConnectedRef.current) {
                setVoiceDiagnostic('نسخة Kore رقم 2 | تأخر الرد المباشر — جاري التحويل لصوت Kore...');
                fallbackFromLive(fresh.spokenText, 'انتهت مهلة فتح المكالمة المباشرة');
              }
            }, 8000);

            ws.onopen = () => {
              if (cancelled || !mountedRef.current) {
                ws.close();
                return;
              }
              setVoiceDiagnostic('نسخة Kore رقم 2 | متصل بخادم الصوت الطبيعي Kore (مباشر) ✅');
              const ctxText = buildCurriculumContext(curriculumFilesRef.current, subjectId);
              try {
                const subCorrections = ownerCorrections
                  .filter((c) => c.subjectId === subjectId)
                  .slice(0, 8)
                  .map((c) => `بدلاً من «${c.wrongStatement}» قُل: «${c.correctedStatement}»`);
                const subMistakes = dueMistakes
                  .filter((m) => m.subjectId === subjectId)
                  .slice(0, 5)
                  .map((m) => `${m.lessonTitle}: ${m.reason}`);
                ws.send(
                  JSON.stringify({
                    type: 'init',
                    curriculumContext: ctxText,
                    teacherPersona,
                    studentGrade: student.grade,
                    explanationStyle,
                    roleplayMode,
                    challengeLevel,
                    ownerCorrections: subCorrections,
                    recentMistakes: subMistakes,
                  })
                );
              } catch {}
            };

            ws.onmessage = (ev) => {
              if (cancelled || !mountedRef.current) return;
              try {
                const msg = JSON.parse(String(ev.data || '{}'));
                if (msg.type === 'status' && msg.status === 'connected') {
                  window.clearTimeout(connectWatchdog);
                  setVoiceDiagnostic('نسخة Kore رقم 2 | متصل بخادم الصوت الطبيعي Kore (مباشر) ✅');
                  handleLiveConnected();
                  return;
                }
                if (msg.type === 'input_transcript' && msg.text) {
                  handleLiveInputTranscript(String(msg.text));
                  return;
                }
                if (msg.type === 'output_transcript' && msg.text) {
                  handleLiveOutputTranscript(String(msg.text));
                  return;
                }
                if (msg.type === 'audio' && msg.data) {
                  handleLiveAudio(String(msg.data));
                  return;
                }
                if (msg.type === 'switch_lesson' && msg.args) {
                  handleLiveSwitchLesson(msg.args, typeof msg.matchedExcerpt === 'string' ? msg.matchedExcerpt : null);
                  return;
                }
                if (msg.type === 'board_update' && msg.args) {
                  handleLiveBoardUpdate(msg.args);
                  return;
                }
                if (msg.type === 'interrupted') {
                  handleLiveInterrupted();
                  return;
                }
                if (msg.type === 'turn_complete') {
                  handleLiveTurnComplete();
                  return;
                }
                if (msg.type === 'error' || msg.type === 'disconnected') {
                  window.clearTimeout(connectWatchdog);
                  const errMsg = msg.message || 'انقطع الخط';
                  setVoiceDiagnostic(`نسخة Kore رقم 2 | انقطع الخط (${errMsg}).`);
                  fallbackFromLive(fresh.spokenText, errMsg);
                }
              } catch {
                // Ignore malformed message
              }
            };

            ws.onerror = () => {
              window.clearTimeout(connectWatchdog);
              setVoiceDiagnostic('نسخة Kore رقم 2 | تعذر فتح الخط الصوتي المباشر WSS.');
              if (!cancelled) fallbackFromLive(fresh.spokenText, 'تعذر فتح اتصال WSS المباشر');
            };

            ws.onclose = (ev) => {
              window.clearTimeout(connectWatchdog);
              if (!cancelled && voiceModeRef.current === 'live') {
                const closeErr = `انقطع الخط الصوتي (${ev.code || 'إغلاق'})`;
                setVoiceDiagnostic(`نسخة Kore رقم 2 | ${closeErr} — جاري إعادة الاتصال...`);
                liveConnectedRef.current = false;
                scheduleReconnect(3500);
              }
            };
            return;
          } catch {
            fallbackFromLive(fresh.spokenText, 'فشل بدء اتصال WebSocket');
            return;
          }
        }

        // TIER 2: Direct Firebase AI Logic fallback when Shared Backend HTTP is unreachable
        let fbFailureReason = '';
        if (!health.available && !isOffline && !isBreakRef.current) {
          setVoiceDiagnostic('نسخة Kore رقم 2 | جاري التحقق من App Check...');
          try {
            const appCheckStatus = await checkAppCheckTokenStatus();
            if (!cancelled && mountedRef.current) {
              setVoiceDiagnostic(`نسخة Kore رقم 2 | ${appCheckStatus}`);
            }
          } catch (appCheckErr: any) {
            fbFailureReason = `App Check: ${appCheckErr?.message || appCheckErr}`;
          }

          setVoiceDiagnostic('نسخة Kore رقم 2 | جاري الاتصال بـ Firebase AI Logic...');
          try {
            const ctxText = buildCurriculumContext(curriculumFilesRef.current, subjectId);
            const sessionHandle = await connectFirebaseLiveSonia({
              subjectName: subject.name,
              studentName: student.name || 'البطل',
              curriculumContext: ctxText,
              onConnected: () => {
                if (!cancelled && mountedRef.current) {
                  setVoiceDiagnostic('نسخة Kore رقم 2 | متصل بـ Firebase AI Logic (صوت Kore الطبيعي) ✅');
                  handleLiveConnected();
                }
              },
              onInputTranscript: (t) => {
                if (!cancelled && mountedRef.current) handleLiveInputTranscript(t);
              },
              onOutputTranscript: (t) => {
                if (!cancelled && mountedRef.current) handleLiveOutputTranscript(t);
              },
              onAudioPcm: (b64) => {
                if (!cancelled && mountedRef.current) handleLiveAudio(b64);
              },
              onBoardUpdate: (args) => {
                if (!cancelled && mountedRef.current) handleLiveBoardUpdate(args);
              },
              onSwitchLesson: (args, excerpt) => {
                if (!cancelled && mountedRef.current) handleLiveSwitchLesson(args, excerpt);
              },
              onInterrupted: () => {
                if (!cancelled && mountedRef.current) handleLiveInterrupted();
              },
              onTurnComplete: () => {
                if (!cancelled && mountedRef.current) handleLiveTurnComplete();
              },
              onError: (code, msg, needsConsoleEnable) => {
                if (cancelled || !mountedRef.current) return;
                const fullErr = `نسخة Kore رقم 2 | خطأ Firebase (${code}): ${msg || 'غير معروف'}`;
                setVoiceDiagnostic(fullErr);
                if (needsConsoleEnable && isOwner) {
                  setVoiceNotice(
                    'لتشغيل صوت كوري الطبيعي على رابط Firebase: فعّلي AI Logic أو انشري السيرفر من زر Publish.'
                  );
                }
                teardownLiveSession();
                scheduleReconnect(8000);
              },
              onClose: () => {
                if (!cancelled && mountedRef.current && voiceModeRef.current === 'live') {
                  setVoiceDiagnostic('نسخة Kore رقم 2 | انقطع اتصال Firebase AI Logic — جاري إعادة الاتصال...');
                  teardownLiveSession();
                  scheduleReconnect(5000);
                }
              },
            });
            if (cancelled || !mountedRef.current) {
              sessionHandle.close();
              return;
            }
            fbLiveSessionRef.current = sessionHandle;
            return;
          } catch (err: unknown) {
            const errObj = err as { code?: string; message?: string } | null;
            const raw = String(errObj?.message || err || '');
            fbFailureReason = raw || 'خطأ غير معروف';
            if (
              isOwner &&
              (raw.toLowerCase().includes('permission denied') ||
                raw.toLowerCase().includes('firebasevertexai') ||
                raw.toLowerCase().includes('app check'))
            ) {
              setVoiceNotice(
                'لتشغيل صوت كوري الطبيعي على رابط Firebase: فعّلي AI Logic في Console أو انشري سيرفر المشاركة.'
              );
            }
            teardownLiveSession();
          }
        }

        // Check gesture-acquired mic result before enabling speech recognition
        let localMicFailed = false;
        const micRes = await consumeGestureMicResult();
        if (cancelled || !mountedRef.current) {
          if (micRes.stream) stopMediaStreamSafely(micRes.stream);
          return;
        }
        if (micRes.stream) {
          stopMediaStreamSafely(micRes.stream);
          liveMicStreamRef.current = null;
        } else if (micRes.error) {
          localMicFailed = true;
          setCallStatus('denied');
          setMicFailure(micRes.error);
          setVoiceNotice(micRes.error.shortMessage);
          setHighlightInput(true);
        }

        // TIER 3: Direct POST /api/sonia-tts fallback (Kore voice) or Honest Error + Auto Reconnect
        if (!health.available || !health.geminiConfigured) {
          voiceModeRef.current = 'local';
          const serverErr = health.errorReason || 'الخادم غير متصل';
          const fbPart = fbFailureReason ? ` | Firebase: ${fbFailureReason}` : '';
          setVoiceDiagnostic(
            `نسخة Kore رقم 2 | خطأ السيرفر: ${serverErr}${fbPart} — جاري إعادة الاتصال...`
          );
          if (!localMicFailed) ensureHandsFreeController();
          scheduleReconnect(6500);
          return;
        }

        voiceModeRef.current = 'tts';
        setVoiceDiagnostic('نسخة Kore رقم 2 | متصل بصوت Kore الطبيعي (وضع الجمل) ✅');
        if (!localMicFailed) ensureHandsFreeController();
        if (!isBreakRef.current && !isReconnect) {
          speakArabic(fresh.spokenText);
        }
      } finally {
        reconnectingRef.current = false;
      }
    };

    startDualModeRef.current = startDualMode;
    void startDualMode(false);

    return () => {
      cancelled = true;
      mountedRef.current = false;
      clearReconnectTimer();
      stopSpeech();
      stopHandsFreeController();
      teardownLiveSession();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subjectId]);

  // Release hardware microphone tracks strictly when leaving/unmounting Classroom
  useEffect(() => {
    return () => {
      releaseAllMicTracks();
    };
  }, [releaseAllMicTracks]);

  // Progressive line/word highlight while Sonia is speaking
  useEffect(() => {
    if (!isSpeaking || isBreak) return;
    const lines = board.bullets;
    if (!lines.length) return;
    const safeLineIdx = Math.min(activeLineIndex, lines.length - 1);
    const words = splitWords(lines[safeLineIdx] || '');
    const currentWord = words[activeWordIndex] || '';
    const delayMs = Math.max(220, Math.min(460, 165 + currentWord.length * 34));

    const timer = window.setTimeout(() => {
      if (activeWordIndex + 1 < words.length) {
        setActiveWordIndex((w) => w + 1);
      } else if (safeLineIdx + 1 < lines.length) {
        const nextIdx = safeLineIdx + 1;
        setActiveLineIndex(nextIdx);
        setRevealedCount((c) => Math.max(c, nextIdx + 1));
        setActiveWordIndex(0);
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [isSpeaking, isBreak, board.bullets, activeLineIndex, activeWordIndex]);

  useEffect(() => {
    lineRefs.current[activeLineIndex]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [activeLineIndex, revealedCount]);

  // Load selected page from Offline In-Subject Search directly onto the Smart Whiteboard & speak it
  useEffect(() => {
    if (!initialLessonPage) return;
    const targetSubject = getSubjectById(initialLessonPage.subjectId);
    const bullets = splitPageIntoLines(initialLessonPage.pageText, 6);
    const safeBullets =
      bullets.length > 0 ? bullets : [`${initialLessonPage.lesson} — ${initialLessonPage.pageLabel}`];

    setShowOfflineSearch(false);
    setBoard({
      title: initialLessonPage.lesson,
      subtitle: `${targetSubject.name} • ${initialLessonPage.fileTitle} • ${initialLessonPage.pageLabel}`,
      bullets: safeBullets,
      sourceNote: `${initialLessonPage.unit} — ${initialLessonPage.pageLabel}`,
      inCurriculum: true,
    });
    setRevealedCount(safeBullets.length);
    setActiveLineIndex(0);
    setActiveWordIndex(0);

    const speech = `يلا نفتح سوا ${initialLessonPage.lesson}، ${initialLessonPage.pageLabel} من ${initialLessonPage.fileTitle}. ${safeBullets.slice(0, 3).join('. ')}`;

    const explainPrompt = `اشرحي للطالب الآن من كتابه: ${initialLessonPage.lesson} (${initialLessonPage.pageLabel}) — المحتوى:\n${safeBullets.join('\n')}`;
    if (voiceModeRef.current === 'live' && liveWsRef.current?.readyState === WebSocket.OPEN) {
      try {
        liveWsRef.current.send(JSON.stringify({ type: 'text', text: explainPrompt }));
      } catch {
        speakArabic(speech);
      }
    } else if (voiceModeRef.current === 'live' && fbLiveSessionRef.current) {
      fbLiveSessionRef.current.sendText(explainPrompt);
    } else {
      setChatLog((prev) => [
        ...prev.slice(-10),
        { id: `s_${Date.now()}`, sender: 'sonia', text: speech, via: 'text' },
      ]);
      speakArabic(speech);
    }
    onClearInitialLessonPage?.();
  }, [initialLessonPage, onClearInitialLessonPage, speakArabic]);

  // Core School Repair: Start full Sonia-led lesson from indexed book pages
  const startConductorLesson = useCallback(
    async (file: CurriculumFileRecord, lessonTitle: string) => {
      stopSpeech();
      void unlockAudioPlayback();
      setConductorPhase('loading_plan');
      setLastEval(null);
      setPointIndex(0);
      setPointAttempt(1);
      setAssessmentIndex(0);
      setConductorScores([]);
      setConductorStrengths([]);
      setConductorWeaknesses([]);
      activeBookFileRef.current = file;

      let pages: IndexedBookPage[] = [];
      if (onLoadIndexedPages) {
        pages = await onLoadIndexedPages(file.id);
      }
      if (pages.length === 0) {
        // Fallback to local contentText chunks if book wasn't OCR-indexed yet
        const chunks = splitFileIntoPages(file);
        pages = chunks.map((ch) => ({
          fileId: file.id,
          filePageNumber: ch.pageNumber,
          printedPageNumber: String(ch.pageNumber),
          unitTitle: ch.unit || file.unit || '',
          lessonTitle: ch.lesson || file.lesson || file.title,
          isCoverOrToc: false,
          bodyText: ch.rawText || '',
          summaryPoints: (ch.rawText || '')
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l.length >= 16)
            .slice(0, 5),
          questions: [],
        }));
      }
      activeBookPagesRef.current = pages;

      const matched = findMatchingPagesForLesson(pages, lessonTitle);
      if (matched.length === 0) {
        if (file.driveFileId && file.indexStatus !== 'ready') {
          onPrioritizeIndexBook?.(file);
        }
        const msg =
          file.indexStatus === 'indexing' || file.indexStatus === 'paused' || file.indexStatus === 'unindexed'
            ? `الكتاب «${file.title}» لسه بيتفهرس — وصلنا لصفحة ${file.indexedPagesCount || 0} من ${file.totalPagesCount || '?'}. قدّمت الكتاب في الأولوية وهيكمل فهرسة صفحات درس «${lessonTitle}» الأول في الخلفية!`
            : `الدرس «${lessonTitle}» مش موجود في الصفحات المفهرسة من «${file.title}» دلوقتي — ومش هألّف كلام مش من الكتاب. جرّب تختار درس تاني أو كمّل فهرسة الكتاب.`;
        setConductorPhase('idle');
        setChatLog((prev) => [
          ...prev.slice(-12),
          { id: `miss_${Date.now()}`, sender: 'sonia', text: msg, via: 'text' },
        ]);
        speakArabic(msg);
        return;
      }

      const planKey = makeLessonPlanKey(file.id, lessonTitle);
      let plan = loadCachedLessonPlan(planKey);
      if (!plan) {
        const activeSlice = matched.slice(0, 6);
        let serverPlan: ActiveLessonPlan | null = null;
        if (!isOffline) {
          const subCorrections = ownerCorrections
            .filter((c) => c.subjectId === subjectId)
            .slice(0, 8)
            .map((c) => `بدلاً من «${c.wrongStatement}» قُل: «${c.correctedStatement}»`);
          const res = await requestSoniaLessonPlan({
            subjectId,
            fileTitle: file.title,
            lessonTitle,
            teacherPersona: teacherPersona === 'mister' ? 'mister' : 'sonia',
            pages: activeSlice.map((p) => ({
              filePageNumber: p.filePageNumber,
              printedPageNumber: p.printedPageNumber,
              bodyText: p.bodyText,
              questions: p.questions,
            })),
            ownerCorrections: subCorrections,
          });
          if (res?.quota) onQuotaChange?.(res.quota);
          if (res?.ok && res.points && res.points.length > 0) {
            const pageNumbers = activeSlice.map((p) =>
              p.printedPageNumber && p.printedPageNumber !== 'unknown'
                ? p.printedPageNumber
                : String(p.filePageNumber)
            );
            serverPlan = {
              planKey,
              fileId: file.id,
              fileTitle: file.title,
              lessonTitle,
              subjectId,
              sourceSummary: `${file.title} — ص ${pageNumbers[0]}${pageNumbers.length > 1 ? ` إلى ص ${pageNumbers[pageNumbers.length - 1]}` : ''}`,
              pageNumbers,
              points: res.points.map((pt, idx) => ({
                index: idx,
                title: pt.title,
                pageNumber: pt.pageNumber || pageNumbers[0] || '1',
                sourceLabel: `${file.title} — ص ${pt.pageNumber || pageNumbers[0] || '1'}`,
                explanation: pt.explanation,
                checkQuestion: pt.checkQuestion,
                expectedAnswer: pt.expectedAnswer,
                hint: pt.hint || 'جاوب بكلامك البسيط.',
              })),
              assessmentQuestions: (res.assessmentQuestions || []).map((q, idx) => ({
                id: `srvq_${idx}`,
                numberLabel: q.numberLabel || `سؤال ${idx + 1}`,
                sourcePage: q.sourcePage || pageNumbers[0] || '1',
                sourceLabel: `${file.title} — ص ${q.sourcePage || pageNumbers[0] || '1'}`,
                difficulty: q.difficulty || 'medium',
                question: q.question,
                options: q.options || [],
                expectedAnswer: q.expectedAnswer || '',
                hint: q.hint || '',
              })),
              finalSummaryPrompt:
                res.finalSummaryPrompt ||
                `وصلنا لآخر درس «${lessonTitle}»! لخّصلي بصوتك أو كتابة أهم 3 حاجات فهمتها.`,
              createdAt: new Date().toISOString(),
            };
          }
        }
        plan =
          serverPlan ||
          buildLocalLessonPlan({
            file,
            lessonTitle,
            lessonPages: matched.slice(0, 8),
          });
        saveCachedLessonPlan(plan);
      }

      if (!mountedRef.current) return;
      const firstPt = plan.points[0];
      setActivePlan(plan);
      setPointIndex(0);
      setPointAttempt(1);
      setAssessmentIndex(0);
      setConductorPhase('awaiting_point_answer');
      lastTeacherAskAtRef.current = Date.now();

      setBoard({
        title: plan.lessonTitle,
        subtitle: `${subject.name} • ${personaCfg.displayName} • نقطة 1 من ${plan.points.length}`,
        bullets: plan.points.map((p) => `${p.title} (ص ${p.pageNumber})`),
        trickQuestion: firstPt.checkQuestion,
        sourceNote: firstPt.sourceLabel,
        sourceFile: file.title,
        sourcePage: `ص ${firstPt.pageNumber}`,
        inCurriculum: true,
        explanationStyle,
        roleplayMode,
        challengeLevel,
      });
      setRevealedCount(plan.points.length);
      setActiveLineIndex(0);
      setActiveWordIndex(0);

      const opening = `${firstPt.explanation}\n\n${firstPt.checkQuestion}`;
      setChatLog((prev) => [
        ...prev.slice(-12),
        { id: `cond_${Date.now()}`, sender: 'sonia', text: opening, via: 'text' },
      ]);
      onLogUtterance?.({
        subjectId,
        lessonTitle: plan.lessonTitle,
        studentMessage: `ابدأ درس ${plan.lessonTitle}`,
        soniaReply: opening,
        explanationStyle,
        sourceNote: firstPt.sourceLabel,
      });
      speakArabic(opening);
    },
    [
      challengeLevel,
      explanationStyle,
      isOffline,
      onLoadIndexedPages,
      onLogUtterance,
      onQuotaChange,
      ownerCorrections,
      personaCfg.displayName,
      roleplayMode,
      speakArabic,
      stopSpeech,
      subject.name,
      subjectId,
      teacherPersona,
    ]
  );

  const repeatCurrentConductorPrompt = useCallback(() => {
    if (!activePlan) return;
    let promptText = '';
    if (conductorPhase === 'awaiting_assessment_answer') {
      const q = activePlan.assessmentQuestions[assessmentIndex];
      if (q) promptText = `نكمل التقييم (${q.numberLabel} — ${q.sourceLabel}): ${q.question}`;
    } else if (conductorPhase === 'awaiting_student_summary') {
      promptText = activePlan.finalSummaryPrompt;
    } else if (activePlan.points[pointIndex]) {
      const pt = activePlan.points[pointIndex];
      promptText = `نرجع لخطتنا — ${pt.sourceLabel}: ${pt.checkQuestion}`;
    }
    if (promptText) {
      setChatLog((prev) => [
        ...prev.slice(-12),
        { id: `rep_${Date.now()}`, sender: 'sonia', text: promptText, via: 'text' },
      ]);
      speakArabic(promptText);
    }
  }, [activePlan, assessmentIndex, conductorPhase, pointIndex, speakArabic]);

  const handleStudentTurn = useCallback(
    (text: string, via: 'voice' | 'text' = 'text') => {
      const cleaned = text.trim();
      if (!cleaned) return;

      bargeInIgnoreTurnUntilRef.current = 0;
      stopSpeech();
      void unlockAudioPlayback();
      setIsBreak(false);
      controllerRef.current?.setBreak(false);
      setQuestionInput('');
      setHighlightInput(false);
      questionsAskedRef.current.push(cleaned);

      // Phase 2 safety boundary: detect child distress/risk (teacher only, NOT doctor)
      const safety = detectChildDistressOrRisk(cleaned);
      if (safety.triggered) {
        setChatLog((prev) => [
          ...prev.slice(-14),
          { id: `st_${Date.now()}`, sender: 'student', text: cleaned, via },
          { id: `safe_${Date.now() + 1}`, sender: 'sonia', text: safety.calmResponse, via: 'text' },
        ]);
        speakArabic(safety.calmResponse);
        void onTriggerSafetyAlert?.({
          studentName: student.name,
          subjectId,
          studentMessage: cleaned.slice(0, 600),
          calmResponse: safety.calmResponse,
          parentEmail: student.parentEmail || '',
          parentNotified: Boolean(student.parentEmail),
        });
        return;
      }

      // Core School Repair (A): Explicit page number request -> return ALL numbered questions from that page!
      const requestedPage = parseRequestedPageNumber(cleaned);
      if (requestedPage) {
        void (async () => {
          let bookFile = activeBookFileRef.current;
          let bookPages = activeBookPagesRef.current;
          if (bookPages.length === 0) {
            const candidate =
              subjectFilesForConductor.find((f) => (f.indexedPagesCount || 0) > 0) ||
              subjectFilesForConductor[0] ||
              null;
            if (candidate) {
              bookFile = candidate;
              activeBookFileRef.current = candidate;
              if (onLoadIndexedPages) {
                bookPages = await onLoadIndexedPages(candidate.id);
                activeBookPagesRef.current = bookPages;
              }
            }
          }
          setChatLog((prev) => [
            ...prev.slice(-12),
            { id: `st_${Date.now()}`, sender: 'student', text: cleaned, via },
          ]);
          const foundPage = findIndexedPageByNumber(bookPages, requestedPage);
          if (!foundPage) {
            const honestMsg =
              bookFile && (bookFile.indexStatus === 'indexing' || bookFile.indexStatus === 'paused')
                ? `صفحة ${requestedPage} لسه ما اتفهرستش في «${bookFile.title}» — وصلنا لصفحة ${bookFile.indexedPagesCount || 0} من ${bookFile.totalPagesCount || '?'}.`
                : `صفحة ${requestedPage} مش متاحة في الصفحات المفهرسة دلوقتي${bookFile ? ` لكتاب «${bookFile.title}»` : ''} — ومش هألّف أسئلة من عندي!`;
            setChatLog((prev) => [
              ...prev.slice(-12),
              { id: `pgmiss_${Date.now()}`, sender: 'sonia', text: honestMsg, via: 'text' },
            ]);
            speakArabic(honestMsg);
            return;
          }
          const formatted = formatPageQuestionsReply(foundPage, bookFile?.title || subject.name);
          setBoard({
            title: foundPage.lessonTitle || `صفحة ${requestedPage}`,
            subtitle: `${subject.name} • ${bookFile?.title || ''} • ص ${requestedPage}`,
            bullets: formatted.bullets,
            sourceNote: `${bookFile?.title || subject.name} — ص ${requestedPage}`,
            sourcePage: `ص ${requestedPage}`,
            inCurriculum: true,
            explanationStyle,
            roleplayMode,
            challengeLevel,
          });
          setRevealedCount(formatted.bullets.length);
          setChatLog((prev) => [
            ...prev.slice(-12),
            { id: `pgok_${Date.now()}`, sender: 'sonia', text: formatted.reply, via: 'text' },
          ]);
          speakArabic(formatted.reply);
        })();
        return;
      }

      // Core School Repair (B): Active Sonia-led lesson conductor evaluation & routing loop!
      if (
        activePlan &&
        (conductorPhase === 'awaiting_point_answer' ||
          conductorPhase === 'awaiting_reteach_answer' ||
          conductorPhase === 'awaiting_assessment_answer' ||
          conductorPhase === 'awaiting_student_summary')
      ) {
        if (conductorBusyRef.current) return;
        conductorBusyRef.current = true;
        setChatLog((prev) => [
          ...prev.slice(-12),
          { id: `st_${Date.now()}`, sender: 'student', text: cleaned, via },
        ]);

        void (async () => {
          try {
            // Final student summary phase -> save full report & complete lesson
            if (conductorPhase === 'awaiting_student_summary') {
              const avgScore =
                conductorScores.length > 0
                  ? Math.round(
                      conductorScores.reduce((a, b) => a + b, 0) / conductorScores.length
                    )
                  : 80;
              const strengths = [...conductorStrengths];
              const weaknesses = [...conductorWeaknesses];
              const closing = `عاش يا بطل! تلخيصك ممتاز — درجتك الكاملة في درس «${activePlan.lessonTitle}» هي ${avgScore}%. حفظتلك التقرير الكامل بنقط القوة والضعف في حسابك، وتقدر تبدأ الدرس اللي بعده دلوقتي!`;
              setConductorPhase('completed');
              setChatLog((prev) => [
                ...prev.slice(-12),
                { id: `done_${Date.now()}`, sender: 'sonia', text: closing, via: 'text' },
              ]);
              speakArabic(closing);

              const durationSeconds = Math.max(
                10,
                Math.round((Date.now() - sessionStartRef.current) / 1000)
              );
              await onSaveSessionReport?.({
                reportType: 'lesson',
                studentName: student.name,
                subjectId,
                lessonTitle: activePlan.lessonTitle,
                durationSeconds,
                questionsCount: conductorScores.length + 1,
                questionsSummary: [
                  `نقط القوة: ${strengths.slice(0, 4).join('، ') || 'تفاعل جيد'}`,
                  `تلخيص الطالب: ${cleaned.slice(0, 140)}`,
                ],
                scorePercent: avgScore,
                weakPoints: weaknesses.slice(0, 6),
                summaryText: `تم شرح درس «${activePlan.lessonTitle}» كاملاً من ${activePlan.sourceSummary} بدرجة ${avgScore}%.`,
                parentEmail: student.parentEmail || '',
              });
              await onSaveLessonMastery?.({
                lessonKey: `${subjectId}_${activePlan.planKey}`.slice(0, 80),
                subjectId,
                term: activeBookFileRef.current?.term || 'term1',
                unit: activeBookFileRef.current?.unit || '',
                lessonTitle: activePlan.lessonTitle,
                points: activePlan.points.map((p) => p.title),
                mastered: avgScore >= 75,
                quizScorePercent: avgScore,
                studentSummary: cleaned.slice(0, 400),
                summaryFeedback: closing,
                updatedAt: new Date().toISOString(),
              });
              return;
            }

            const isAssessment = conductorPhase === 'awaiting_assessment_answer';
            const activePt = activePlan.points[pointIndex];
            const activeQ = activePlan.assessmentQuestions[assessmentIndex];
            const evalTitle = isAssessment ? activeQ.numberLabel : activePt.title;
            const evalSource = isAssessment ? activeQ.sourceLabel : activePt.sourceLabel;
            const evalQuestion = isAssessment ? activeQ.question : activePt.checkQuestion;
            const evalExpected = isAssessment ? activeQ.expectedAnswer : activePt.expectedAnswer;

            let ev: LessonAnswerEvaluation | null = null;
            if (!isOffline) {
              const res = await requestSoniaEvaluateAnswer({
                subjectId,
                teacherPersona: teacherPersona === 'mister' ? 'mister' : 'sonia',
                pointTitle: evalTitle,
                sourceLabel: evalSource,
                question: evalQuestion,
                expectedAnswer: evalExpected,
                studentAnswer: cleaned,
                currentStyle: explanationStyle,
                attempt: pointAttempt,
              });
              if (res?.quota) onQuotaChange?.(res.quota);
              if (res?.ok && res.evaluation) {
                ev = {
                  ...res.evaluation,
                  nextExplanationStyle:
                    (res.evaluation.nextExplanationStyle as ExplanationStyle) ||
                    nextDifferentExplanationStyle(explanationStyle),
                };
              }
            }
            if (!ev) {
              ev = evaluateLocalAnswer({
                studentAnswer: cleaned,
                expectedAnswer: evalExpected,
                currentStyle: explanationStyle,
                attempt: pointAttempt,
                pointTitle: evalTitle,
                sourceLabel: evalSource,
              });
            }

            if (!mountedRef.current) return;
            setLastEval(ev);
            setCognitiveScores({
              memory: ev.memoryScore,
              understanding: ev.understandingScore,
              intelligence: ev.intelligenceScore,
            });
            setConductorScores((prev) => [...prev, ev!.score]);

            if (ev.verdict === 'correct') {
              setConductorStrengths((prev) =>
                prev.includes(evalTitle) ? prev : [...prev, evalTitle]
              );
            } else {
              setConductorWeaknesses((prev) =>
                prev.includes(evalTitle) ? prev : [...prev, evalTitle]
              );
              await onAddMistake?.({
                subjectId,
                lessonTitle: activePlan.lessonTitle,
                questionText: evalQuestion,
                studentAnswer: cleaned,
                correctAnswer: evalExpected,
                reason: ev.reasonArabic,
              });
            }

            // Re-teach weak point in a DIFFERENT style before advancing!
            if (
              !isAssessment &&
              ev.decision === 'reteach_different_style' &&
              pointAttempt < 2
            ) {
              const altStyle =
                ev.nextExplanationStyle || nextDifferentExplanationStyle(explanationStyle);
              setExplanationStyle(altStyle);
              setPointAttempt((n) => n + 1);
              setConductorPhase('awaiting_reteach_answer');
              const reteachText =
                ev.reteachReply ||
                `${ev.reasonArabic}\n\nهعيدلك «${activePt.title}» بأسلوب تاني (${evalSource}): ${activePt.explanation}\n\n${activePt.checkQuestion}`;
              setChatLog((prev) => [
                ...prev.slice(-12),
                { id: `rt_${Date.now()}`, sender: 'sonia', text: reteachText, via: 'text' },
              ]);
              speakArabic(reteachText);
              return;
            }

            // Advance!
            let reply = '';
            if (!isAssessment) {
              const nextIdx = pointIndex + 1;
              if (nextIdx < activePlan.points.length) {
                const nextPt = activePlan.points[nextIdx];
                setPointIndex(nextIdx);
                setPointAttempt(1);
                setActiveLineIndex(nextIdx);
                setConductorPhase('awaiting_point_answer');
                reply = `${ev.reasonArabic}\n\nتمام، نروح للنقطة ${nextIdx + 1} من ${activePlan.points.length} (${nextPt.sourceLabel}):\n${nextPt.explanation}\n\n${nextPt.checkQuestion}`;
              } else if (activePlan.assessmentQuestions.length > 0) {
                const firstQ = activePlan.assessmentQuestions[0];
                setAssessmentIndex(0);
                setPointAttempt(1);
                setConductorPhase('awaiting_assessment_answer');
                reply = `${ev.reasonArabic}\n\nخلصنا شرح كل نقط الدرس! يلا بقى التقييم المتدرج من أسئلة الكتاب (${firstQ.numberLabel} — ${firstQ.sourceLabel}):\n${firstQ.question}`;
              } else {
                setConductorPhase('awaiting_student_summary');
                reply = `${ev.reasonArabic}\n\n${activePlan.finalSummaryPrompt}`;
              }
            } else {
              const nextQIdx = assessmentIndex + 1;
              if (nextQIdx < activePlan.assessmentQuestions.length) {
                const nextQ = activePlan.assessmentQuestions[nextQIdx];
                setAssessmentIndex(nextQIdx);
                setPointAttempt(1);
                reply = `${ev.reasonArabic}\n\nالسؤال اللي بعده (${nextQ.numberLabel} — ${nextQ.sourceLabel}):\n${nextQ.question}`;
              } else {
                setConductorPhase('awaiting_student_summary');
                reply = `${ev.reasonArabic}\n\nممتاز خلصت التقييم كله! ${activePlan.finalSummaryPrompt}`;
              }
            }

            lastTeacherAskAtRef.current = Date.now();
            setChatLog((prev) => [
              ...prev.slice(-12),
              { id: `adv_${Date.now()}`, sender: 'sonia', text: reply, via: 'text' },
            ]);
            onLogUtterance?.({
              subjectId,
              lessonTitle: activePlan.lessonTitle,
              studentMessage: cleaned,
              soniaReply: reply,
              explanationStyle,
              sourceNote: evalSource,
            });
            speakArabic(reply);
          } finally {
            conductorBusyRef.current = false;
          }
        })();
        return;
      }

      // Phase 2 local cognitive measurement (memory / understanding / intelligence)
      const responseSeconds = Math.max(1, Math.round((Date.now() - lastTeacherAskAtRef.current) / 1000));
      const cog = evaluateLocalCognitiveTurn({
        studentMessage: cleaned,
        targetLine: boardRef.current.bullets[activeLineIndex] || boardRef.current.title || '',
        responseSeconds,
        currentScores: cognitiveScores,
      });
      setCognitiveScores(cog.scores);
      setCognitiveHint(cog.hint);
      const nextStyle = cog.shouldSwitchStyle
        ? nextDifferentExplanationStyle(explanationStyle)
        : explanationStyle;
      const nextLevel = stepChallengeLevel(challengeLevel, cog.recommendedStep);
      if (cog.shouldSwitchStyle) setExplanationStyle(nextStyle);
      if (cog.recommendedStep !== 'keep') setChallengeLevel(nextLevel);
      lastTeacherAskAtRef.current = Date.now();

      // In live Kore mode (server WS or Firebase AI Logic), stop Sonia immediately and send message straight to her!
      if (
        voiceModeRef.current === 'live' &&
        (liveWsRef.current?.readyState === WebSocket.OPEN || fbLiveSessionRef.current)
      ) {
        interruptSoniaImmediately('server');
        setChatLog((prev) => [
          ...prev.slice(-14),
          { id: `st_${Date.now()}`, sender: 'student', text: cleaned, via },
        ]);
        if (liveWsRef.current?.readyState === WebSocket.OPEN) {
          try {
            liveWsRef.current.send(JSON.stringify({ type: 'text', text: cleaned }));
            return;
          } catch {
            fallbackFromLive(undefined, 'انقطع إرسال الرسالة عبر WSS');
          }
        } else if (fbLiveSessionRef.current) {
          fbLiveSessionRef.current.sendText(cleaned);
          return;
        }
      }

      setChatLog((prev) => [
        ...prev.slice(-12),
        { id: `st_${Date.now()}`, sender: 'student', text: cleaned, via },
      ]);

      const runLocalStyledFallback = (notice?: string) => {
        const local = buildStyledLocalExplanation({
          studentName: student.name || 'البطل',
          subjectId,
          style: nextStyle,
          roleplayMode,
          challengeLevel: nextLevel,
          personaId: teacherPersona,
          grade: student.grade,
          curriculumFiles: curriculumFilesRef.current,
          lessonTitle: boardRef.current.title,
          ownerCorrections,
        });
        setChatLog((prev) => [
          ...prev.slice(-12),
          { id: `loc_${Date.now() + 1}`, sender: 'sonia', text: local.reply, via: 'text' },
        ]);
        setBoard({
          title: boardRef.current.title || subject.name,
          subtitle: `${subject.name} • ${personaCfg.displayName}${notice ? ` (${notice})` : ''}`,
          bullets: local.bullets,
          trickQuestion: local.trickQuestion,
          sourceNote: local.sourceNote,
          inCurriculum: local.inCurriculum,
          explanationStyle: nextStyle,
          roleplayMode,
          challengeLevel: nextLevel,
        });
        setRevealedCount(local.bullets.length);
        onLogUtterance?.({
          subjectId,
          lessonTitle: boardRef.current.title || subject.name,
          studentMessage: cleaned,
          soniaReply: local.reply,
          explanationStyle: nextStyle,
          sourceNote: local.sourceNote,
        });
        speakArabic(local.reply);
      };

      // If HTTP backend (/api/sonia-chat + /api/sonia-tts) is available even if WSS dropped, reply with real Kore/Charon voice
      if (backendTtsAvailableRef.current && !isOffline) {
        const ctxText = buildCurriculumContext(curriculumFilesRef.current, subjectId);
        const subCorrections = ownerCorrections
          .filter((c) => c.subjectId === subjectId)
          .slice(0, 8)
          .map((c) => `بدلاً من «${c.wrongStatement}» قُل: «${c.correctedStatement}»`);
        const subMistakes = dueMistakes
          .filter((m) => m.subjectId === subjectId)
          .slice(0, 5)
          .map((m) => `${m.lessonTitle}: ${m.reason}`);

        void (async () => {
          const chatReply = await requestSoniaChat({
            message: cleaned,
            subjectId,
            studentName: student.name || 'البطل',
            curriculumContext: ctxText,
            teacherPersona,
            studentGrade: student.grade,
            explanationStyle: nextStyle,
            roleplayMode,
            challengeLevel: nextLevel,
            pausedPoint: boardRef.current.bullets[activeLineIndex] || '',
            ownerCorrections: subCorrections,
            recentMistakes: subMistakes,
          });
          if (!mountedRef.current) return;
          if (chatReply?.quota) onQuotaChange?.(chatReply.quota);

          if (chatReply?.fallbackRequired) {
            runLocalStyledFallback('وضع المكتبة المحلية بعد نفاد الحصة');
            return;
          }
          if (!chatReply?.reply) {
            backendTtsAvailableRef.current = false;
            runLocalStyledFallback('وضع المكتبة المحلية');
            triggerReconnectNow();
            return;
          }
          if (typeof chatReply.memoryScore === 'number' && typeof chatReply.understandingScore === 'number' && typeof chatReply.intelligenceScore === 'number') {
            setCognitiveScores({
              memory: chatReply.memoryScore,
              understanding: chatReply.understandingScore,
              intelligence: chatReply.intelligenceScore,
            });
          }
          if (chatReply.cognitiveHint) setCognitiveHint(chatReply.cognitiveHint);

          setChatLog((prev) => [
            ...prev.slice(-12),
            { id: `so_${Date.now() + 1}`, sender: 'sonia', text: chatReply.reply, via: 'text' },
          ]);
          setBoard({
            title: chatReply.boardTitle || boardRef.current.title,
            subtitle: `${subject.name} • ${personaCfg.displayName}`,
            bullets:
              Array.isArray(chatReply.boardBullets) && chatReply.boardBullets.length > 0
                ? chatReply.boardBullets
                : boardRef.current.bullets,
            trickQuestion: chatReply.boardTrickQuestion || boardRef.current.trickQuestion,
            sourceNote: chatReply.sourceNote || boardRef.current.sourceNote,
            inCurriculum: Boolean(chatReply.inCurriculum),
            explanationStyle: nextStyle,
            roleplayMode,
            challengeLevel: nextLevel,
          });
          setRevealedCount(
            Array.isArray(chatReply.boardBullets) && chatReply.boardBullets.length > 0
              ? chatReply.boardBullets.length
              : boardRef.current.bullets.length
          );
          setActiveLineIndex(0);
          setActiveWordIndex(0);
          onLogUtterance?.({
            subjectId,
            lessonTitle: chatReply.boardTitle || boardRef.current.title || subject.name,
            studentMessage: cleaned,
            soniaReply: chatReply.reply,
            explanationStyle: nextStyle,
            sourceNote: chatReply.sourceNote || boardRef.current.sourceNote,
          });
          speakArabic(chatReply.reply);
          if (!liveConnectedRef.current) {
            scheduleReconnect(5000);
          }
        })();
        return;
      }

      // Offline or voice server temporarily unreachable: teach strictly from uploaded library locally
      runLocalStyledFallback(isOffline ? 'بدون إنترنت' : 'مكتبة محلية');
      if (!isOffline) triggerReconnectNow();
    },
    [
      activeLineIndex,
      challengeLevel,
      cognitiveScores,
      dueMistakes,
      explanationStyle,
      fallbackFromLive,
      interruptSoniaImmediately,
      isOffline,
      onLogUtterance,
      onQuotaChange,
      onTriggerSafetyAlert,
      ownerCorrections,
      personaCfg.displayName,
      roleplayMode,
      scheduleReconnect,
      speakArabic,
      stopSpeech,
      student.grade,
      student.name,
      student.parentEmail,
      subject.name,
      subjectId,
      teacherPersona,
      triggerReconnectNow,
      activePlan,
      assessmentIndex,
      conductorPhase,
      conductorScores,
      conductorStrengths,
      conductorWeaknesses,
      onAddMistake,
      onLoadIndexedPages,
      onSaveLessonMastery,
      onSaveSessionReport,
      pointAttempt,
      pointIndex,
      subjectFilesForConductor,
    ]
  );

  const handleTapSoniaPortrait = useCallback(() => {
    void unlockAudioPlayback();
    if (
      isSpeakingRef.current ||
      liveSpeakingRef.current ||
      liveActiveSourcesRef.current.size > 0 ||
      activeTtsClipRef.current
    ) {
      interruptSoniaImmediately('tap');
    }
  }, [interruptSoniaImmediately]);

  useEffect(() => {
    handleStudentTurnRef.current = handleStudentTurn;
  }, [handleStudentTurn]);

  const toggleVoiceMute = () => {
    if (voiceMuted) {
      setVoiceMuted(false);
      voiceMutedRef.current = false;
      void unlockAudioPlayback();
      if (voiceModeRef.current !== 'live') {
        const lastSonia = [...chatLog].reverse().find((m) => m.sender === 'sonia');
        if (lastSonia) speakArabic(lastSonia.text);
      }
    } else {
      setVoiceMuted(true);
      voiceMutedRef.current = true;
      stopSpeech();
    }
  };

  const toggleBreak = () => {
    setIsBreak((prev) => {
      const next = !prev;
      controllerRef.current?.setBreak(next);
      if (next) {
        stopSpeech();
      } else if (voiceModeRef.current === 'live' && liveConnectedRef.current) {
        setCallStatus(liveMicStreamRef.current ? 'listening' : 'denied');
      }
      return next;
    });
  };

  const statusLabel = isBreak
    ? 'استراحة'
    : isSpeaking || callStatus === 'speaking'
      ? 'بتكلم'
      : callStatus === 'listening'
        ? 'بسمعك'
        : callStatus === 'denied'
          ? 'اكتب سؤالك'
          : isOffline
            ? 'بدون نت'
            : 'بسمعك...';

  const eqHeights = [0.35, 0.78, 1.0, 0.68, 0.45];

  return (
    <div
      className="h-[100dvh] w-full max-w-5xl mx-auto navy-diamond-bg flex flex-col overflow-hidden text-white select-none relative"
      dir="rtl"
    >
      {/* ALL NAVIGATION ICONS IN TOP BAR — ZERO BUTTONS BELOW THE STAGE */}
      <header className="shrink-0 px-2.5 pt-2.5 pb-2 flex items-center justify-between gap-1 z-20 relative border-b border-[#e0b94b]/20 mb-1.5">
        <button
          type="button"
          onClick={handleLeaveClass}
          className="luxury-top-pill flex items-center gap-1 rounded-full border-[1.8px] border-[#e6c257] px-2.5 sm:px-3.5 py-1.5 text-[11px] font-black text-[#fbf0be] hover:brightness-110 cursor-pointer shrink-0 transition"
        >
          <ArrowRight className="w-3.5 h-3.5" />
          <span>رجوع</span>
        </button>

        {/* Minimal hands-free status indicator ONLY (no talk/mic button!) */}
        <div className="flex flex-col items-center gap-0.5">
          <div
            aria-live="polite"
            className={`luxury-top-pill flex items-center gap-1.5 rounded-full px-2.5 sm:px-3 py-1.5 text-[10px] font-extrabold border shrink-0 ${
              isBreak
                ? 'border-amber-300/80 text-amber-100'
                : isSpeaking || callStatus === 'speaking'
                  ? 'border-[#f3d77c] text-[#fbf0be]'
                  : callStatus === 'denied'
                    ? 'border-rose-300/80 text-rose-100'
                    : 'border-emerald-300/80 text-emerald-100'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isBreak
                  ? 'bg-amber-300'
                  : isSpeaking || callStatus === 'speaking'
                    ? 'bg-[#f3d77c] shadow-[0_0_8px_rgba(243,215,124,0.95)]'
                    : callStatus === 'denied'
                      ? 'bg-rose-400'
                      : 'bg-emerald-400 animate-pulse'
              }`}
            />
            <span className="whitespace-nowrap">{statusLabel}</span>
            <span className="flex items-end gap-[2px] h-2.5" aria-hidden="true">
              {eqHeights.map((h, i) => (
                <span
                  key={i}
                  className={`w-[2px] rounded-full transition-all duration-150 ${
                    isSpeaking ? 'bg-[#f3d77c]' : callStatus === 'listening' ? 'bg-emerald-300/80' : 'bg-white/35'
                  }`}
                  style={{
                    height: isSpeaking ? `${Math.round(h * 100)}%` : callStatus === 'listening' ? '55%' : '30%',
                  }}
                />
              ))}
            </span>
          </div>
          {voiceDiagnostic && (
            <button
              type="button"
              onClick={() => {
                void unlockAudioPlayback();
                triggerReconnectNow();
              }}
              title="اضغط لإعادة فحص وإيقاظ خادم الصوت"
              className="text-[8.5px] font-bold text-[#f3d77c]/90 px-2 py-0.5 rounded bg-[#040e1f]/80 border border-[#e0b94b]/30 truncate max-w-[260px] sm:max-w-sm cursor-pointer hover:border-[#f3d77c]"
            >
              {voiceDiagnostic}
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenAccount}
          className="luxury-top-pill flex flex-col items-center justify-center rounded-2xl border-[1.5px] border-[#e6c257]/90 px-2 sm:px-2.5 py-1 text-[8.5px] sm:text-[9.5px] font-extrabold text-[#fbf0be] hover:brightness-110 cursor-pointer shrink-0 leading-tight transition"
        >
          <UserCircle2 className="w-3.5 h-3.5 mb-0.5 text-[#f3d77c]" />
          <span>حسابي</span>
        </button>

        <button
          type="button"
          onClick={onInstallPWA}
          className="luxury-top-pill flex flex-col items-center justify-center rounded-2xl border-[1.5px] border-[#e6c257]/90 px-2 sm:px-2.5 py-1 text-[8.5px] sm:text-[9.5px] font-extrabold text-[#fbf0be] hover:brightness-110 cursor-pointer shrink-0 leading-tight transition"
        >
          <Download className="w-3.5 h-3.5 mb-0.5 text-[#f3d77c]" />
          <span className="whitespace-nowrap">{isInstalled ? 'مُثبّت' : 'تنزيل التطبيق'}</span>
        </button>

        <button
          type="button"
          onClick={toggleBreak}
          aria-label="استراحة"
          title="استراحة"
          className={`w-8 h-8 rounded-full border-[1.5px] flex items-center justify-center cursor-pointer transition shadow shrink-0 ${
            isBreak
              ? 'bg-gradient-to-b from-[#f5df8b] to-[#c89b3c] text-[#081834] border-[#fff2be]'
              : 'luxury-top-pill text-white/95 border-[#e6c257]/55 hover:border-[#f3d77c]'
          }`}
        >
          <Coffee className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setShowOfflineSearch(true)}
          aria-label="بحث بدون نت"
          title="بحث جوه المادة بدون نت"
          className="luxury-top-pill w-8 h-8 rounded-full border-[1.5px] border-[#e6c257]/75 flex items-center justify-center text-[#fbf0be] hover:border-[#f3d77c] cursor-pointer shrink-0 transition"
        >
          <Search className="w-3.5 h-3.5" />
        </button>

        {isOwner && (
          <button
            type="button"
            onClick={onOpenOffice}
            aria-label="مكتب المعلمة"
            title="مكتب المعلمة"
            className="luxury-top-pill w-8 h-8 rounded-full border-[1.5px] border-[#e6c257]/55 flex items-center justify-center text-white/95 hover:border-[#f3d77c] cursor-pointer shrink-0 transition"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>
        )}
      </header>

      {/* FULL-HEIGHT SPLIT STAGE */}
      <main className="flex-1 flex flex-row items-stretch gap-2.5 px-2.5 pb-3 min-h-0">
        {/* RIGHT: 100% STATIC Portrait of Ustadha Sonia (tap while speaking to stop immediately) */}
        <section
          onClick={handleTapSoniaPortrait}
          className="w-[34%] max-w-[260px] shrink-0 gold-frame-outer p-[3px] rounded-[26px] flex flex-col min-h-0 cursor-pointer"
        >
          <div className="relative flex-1 rounded-[23px] overflow-hidden bg-[#0c2246]">
            <CornerFiligree pos="tl" light />
            <CornerFiligree pos="tr" light />
            <img
              src="/images/sonia-classroom-v3.jpg"
              alt="الأستاذة سونيا"
              className="w-full h-full object-cover object-top"
            />
            <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-[#051126] via-[#051126]/86 to-transparent pt-9 pb-3 px-2 text-center">
              <div className="gold-divider mb-1.5 mx-auto w-14" />
              <p className="text-[12px] sm:text-[14px] font-black text-[#fbf0be] leading-tight drop-shadow">
                الأستاذة سونيا
              </p>
              <p className="text-[8.5px] sm:text-[10px] font-bold text-[#e6c257]/90 mt-0.5 truncate">
                {statusLabel}
              </p>
            </div>
          </div>
        </section>

        {/* LEFT: Smart Whiteboard + Hands-Free Voice Conversation + Optional Text Fallback */}
        <section className="flex-1 min-w-0 gold-frame-outer p-[3px] rounded-[26px] flex flex-col min-h-0">
          <div className="relative flex-1 rounded-[23px] ivory-parchment-board text-[#0c2246] px-3 py-2.5 sm:px-4 sm:py-3 flex flex-col min-h-0 overflow-hidden">
            <CornerFiligree pos="tl" />
            <CornerFiligree pos="tr" />
            <CornerFiligree pos="bl" />
            <CornerFiligree pos="br" />

            {/* Board Header */}
            <div className="pb-1.5 mb-1.5 shrink-0 text-right flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[9.5px] sm:text-[11px] font-extrabold text-[#1c417a] truncate">
                  {board.subtitle}
                </p>
                <h2 className="font-serif text-[16px] sm:text-[22px] font-bold text-[#091d3f] leading-snug mt-0.5 truncate">
                  {board.title}
                </h2>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowLessonTools(true)}
                  title="أدوات الشرح والمكتبة"
                  aria-label="أدوات الشرح"
                  className="h-8 rounded-full border border-[#d4af37]/80 bg-[#fff8e6] text-[#0c2246] px-2 text-[9.5px] font-black flex items-center gap-1 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#9b6e19]" />
                  <span className="hidden sm:inline">أدوات الشرح</span>
                </button>
                <button
                  type="button"
                  onClick={handleManualSaveReport}
                  title="حفظ تقرير الحصة لولي الأمر"
                  aria-label="حفظ تقرير الحصة"
                  className="h-8 rounded-full border border-[#057a55]/60 bg-emerald-50 text-[#057a55] px-2 text-[9.5px] font-black flex items-center gap-1 cursor-pointer"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">تقرير</span>
                </button>
                <button
                  type="button"
                  onClick={toggleVoiceMute}
                  aria-label={voiceMuted ? 'تشغيل صوت الأستاذة سونيا' : 'كتم صوت الأستاذة سونيا'}
                  className="w-8 h-8 rounded-full border border-[#d4af37]/80 bg-white/85 text-[#0c2246] flex items-center justify-center cursor-pointer"
                >
                  {voiceMuted ? (
                    <VolumeX className="w-4 h-4 text-slate-500" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-[#9b6e19]" />
                  )}
                </button>
              </div>
            </div>
            <div className="gold-divider mb-1.5 shrink-0" />

            {reportSavedBanner && (
              <div className="shrink-0 mb-1.5 rounded-xl bg-emerald-50 border border-emerald-300 px-2.5 py-1 text-[10px] font-bold text-emerald-900 flex items-center justify-between gap-2">
                <span className="truncate">{reportSavedBanner}</span>
                {onOpenReports && (
                  <button
                    type="button"
                    onClick={onOpenReports}
                    className="shrink-0 underline font-black cursor-pointer"
                  >
                    عرض
                  </button>
                )}
              </div>
            )}

            {breakReminderShown && (
              <div className="shrink-0 mb-1.5 rounded-xl bg-sky-50 border border-sky-300 px-2.5 py-1 text-[10px] font-bold text-sky-900 flex items-center justify-between gap-2">
                <span>عدّت {student.dailySessionMinutes || 15} دقيقة تركيز — خد راحة 3 دقايق واشرب مية!</span>
                <button
                  type="button"
                  onClick={() => setBreakReminderShown(false)}
                  className="shrink-0 underline font-black cursor-pointer"
                >
                  تمام
                </button>
              </div>
            )}

            {!resumeDismissed && savedResume && savedResume.lessonTitle && savedResume.lessonTitle !== board.title && (
              <div className="shrink-0 mb-1.5 rounded-xl bg-amber-50 border border-amber-300 px-2.5 py-1 text-[10px] font-bold text-amber-900 flex items-center justify-between gap-2">
                <span className="truncate">كمّل من آخر نقطة وقفت عندها: {savedResume.lessonTitle}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setExplanationStyle(savedResume.explanationStyle);
                      setRoleplayMode(savedResume.roleplayMode);
                      setChallengeLevel(savedResume.challengeLevel);
                      setResumeDismissed(true);
                      handleStudentTurn(`كمّل معايا درس ${savedResume.lessonTitle} من حيث وقفنا`, 'text');
                    }}
                    className="underline font-black cursor-pointer"
                  >
                    استكمال
                  </button>
                  <button
                    type="button"
                    onClick={() => setResumeDismissed(true)}
                    className="opacity-70 cursor-pointer"
                  >
                    تجاهل
                  </button>
                </div>
              </div>
            )}

            {/* Core School Repair: Sonia-led Lesson Conductor Panel */}
            <LessonConductorPanel
              subjectFiles={subjectFilesForConductor}
              phase={conductorPhase}
              plan={activePlan}
              pointIndex={pointIndex}
              assessmentIndex={assessmentIndex}
              lastEval={lastEval}
              sessionScore={
                conductorScores.length > 0
                  ? Math.round(
                      conductorScores.reduce((a, b) => a + b, 0) / conductorScores.length
                    )
                  : null
              }
              strengths={conductorStrengths}
              weaknesses={conductorWeaknesses}
              personaShortName={personaCfg.shortName}
              onStartLesson={(file, lessonTitle) => {
                void startConductorLesson(file, lessonTitle);
              }}
              onPickOption={(optionText) => handleStudentTurn(optionText, 'text')}
              onNextLesson={(fileId, nextLessonTitle) => {
                const nextFile =
                  subjectFilesForConductor.find((f) => f.id === fileId) ||
                  activeBookFileRef.current;
                if (nextFile) void startConductorLesson(nextFile, nextLessonTitle);
              }}
              onRepeatCurrentPrompt={repeatCurrentConductorPrompt}
              onExitConductor={() => {
                setConductorPhase('idle');
                setActivePlan(null);
                setLastEval(null);
              }}
            />

            {/* Whiteboard Lines + Live Hands-Free Conversation Thread */}
            <div className="flex-1 overflow-y-auto space-y-2 min-h-0 no-scrollbar pb-1.5">
              {/* Lesson Lines */}
              <div className="space-y-1.5">
                {board.bullets.slice(0, revealedCount).map((line, idx) => {
                  const isActive = idx === activeLineIndex;
                  const isDone = idx < activeLineIndex;
                  const words = splitWords(line);

                  return (
                    <div
                      key={`${board.title}-${idx}`}
                      ref={(el) => {
                        lineRefs.current[idx] = el;
                      }}
                      className={`chalk-line rounded-xl px-2.5 py-1.5 transition-all duration-300 flex items-start gap-1.5 ${
                        isActive
                          ? 'bg-[#fef3c7]/85 border-r-[3.5px] border-[#d4af37] shadow-sm'
                          : isDone
                            ? 'opacity-60'
                            : 'opacity-95'
                      }`}
                    >
                      <span
                        className={`shrink-0 text-[13px] sm:text-[16px] font-black mt-0.5 min-w-[18px] flex items-center justify-center ${
                          isActive ? 'text-[#c28e1e]' : isDone ? 'text-emerald-700' : 'text-[#c89b3c]'
                        }`}
                      >
                        {isDone ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : `${idx + 1}.`}
                      </span>
                      <p
                        className={`text-[12.5px] sm:text-[15.5px] leading-[1.5] flex flex-wrap gap-x-1 ${
                          isActive ? 'font-black text-[#081b3b]' : 'font-bold text-[#1c355e]'
                        }`}
                      >
                        {words.map((word, wIdx) => (
                          <span
                            key={`${idx}-${wIdx}`}
                            className={
                              isActive && wIdx === activeWordIndex && isSpeaking
                                ? 'bg-[#f5d36b]/85 rounded px-0.5 underline decoration-[#b87b08]'
                                : ''
                            }
                          >
                            {word}
                          </span>
                        ))}
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Live Conversation Log (Student voice/text + Sonia replies) */}
              <div className="pt-1.5 border-t border-[#d4af37]/35 space-y-1.5">
                {chatLog.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-xl px-2.5 py-1.5 text-[11px] sm:text-[12px] leading-snug ${
                      msg.sender === 'student'
                        ? 'bg-emerald-50 border border-emerald-200 text-emerald-950 font-black mr-4'
                        : 'bg-white/90 border border-[#d4af37]/45 text-[#0c2246] font-bold ml-4'
                    }`}
                  >
                    <span className="text-[9.5px] font-extrabold opacity-70 block mb-0.5">
                      {msg.sender === 'student'
                        ? `${student.name} ${msg.via === 'voice' ? '(بالصوت)' : '(كتابة)'}`
                        : 'الأستاذة سونيا'}
                    </span>
                    {msg.text}
                  </div>
                ))}
                {interimText && (
                  <div className="rounded-xl px-2.5 py-1 text-[10.5px] font-bold bg-emerald-50/70 border border-dashed border-emerald-300 text-emerald-900 mr-4">
                    بسمعك: {interimText}...
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
            </div>

            {/* Footer inside Whiteboard: Optional Text Fallback ONLY (ZERO Mic Button!) */}
            <div className="shrink-0 pt-1.5 mt-1 border-t border-[#d4af37]/55 space-y-1 text-right">
              <div className="flex items-center justify-between gap-2 text-[9.5px] font-extrabold text-[#8f6314]">
                <span className="truncate flex items-center gap-1">
                  {isOffline && <WifiOff className="w-3 h-3 text-amber-700 shrink-0" />}
                  <span>{board.sourceNote || `${subject.name} • من المتصفح`}</span>
                </span>
                <span className="shrink-0 text-[#057a55]">حكومي عربي</span>
              </div>

              {voiceNotice && (
                <div className="text-[9.5px] font-bold text-amber-950 bg-amber-50 border border-amber-300 rounded-xl px-2.5 py-1.5 space-y-1">
                  <p className="leading-snug">{voiceNotice}</p>
                  {micFailure && (
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[8.5px] font-extrabold text-amber-800/90" dir="ltr">
                        code={micFailure.code} • perm={micFailure.permissionState} • iframe={String(micFailure.inIframe)} • policy={String(micFailure.policyAllowsMic)}
                      </span>
                      {(micFailure.blockedByFrame || inIframe) && fullPageUrl && (
                        <a
                          href={fullPageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-full bg-[#0d254c] border border-[#e6c257] text-[#fbf0be] px-2.5 py-0.5 text-[9.5px] font-black hover:brightness-110 transition"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>افتح الحصة في صفحة كاملة</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleStudentTurn(questionInput, 'text');
                }}
                className="flex items-center gap-1.5 pt-0.5"
              >
                <input
                  ref={inputRef}
                  type="text"
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  placeholder="اتكلم مباشرة أو اكتب سؤالك هنا اختيارياً..."
                  aria-label="اكتب سؤالك للأستاذة سونيا اختيارياً"
                  className={`flex-1 min-w-0 rounded-full border-[1.8px] bg-white px-3 py-1.5 text-[11.5px] font-bold text-[#0c2246] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#d4af37] ${
                    highlightInput ? 'border-amber-500 ring-2 ring-amber-300' : 'border-[#d4af37]/80'
                  }`}
                />

                <button
                  type="submit"
                  aria-label="إرسال السؤال"
                  className="shrink-0 w-9 h-9 rounded-full bg-gradient-to-b from-[#173c77] to-[#0c2246] border-[1.5px] border-[#e6c257] text-[#fbf0be] flex items-center justify-center cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </div>
        </section>
      </main>

      {showOfflineSearch && (
        <div
          className="fixed inset-0 z-50 bg-[#051126]/85 backdrop-blur-sm flex items-start justify-center p-3 pt-10 overflow-y-auto"
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="بحث جوه المادة بدون نت"
        >
          <div className="w-full max-w-lg pb-6">
            <OfflineSubjectSearch
              compact
              files={curriculumFiles}
              initialSubjectId={subjectId}
              onClose={() => setShowOfflineSearch(false)}
              onExplainPage={(lesson) => {
                setShowOfflineSearch(false);
                onExplainPage?.(lesson);
              }}
              onGoToLibrary={() => {
                setShowOfflineSearch(false);
                onOpenOffice();
              }}
            />
          </div>
        </div>
      )}
      {showLessonTools && (
        <LessonControlsDrawer
          open={showLessonTools}
          onClose={() => setShowLessonTools(false)}
          subjectId={subjectId}
          curriculumFiles={curriculumFiles}
          teacherPersona={teacherPersona}
          explanationStyle={explanationStyle}
          roleplayMode={roleplayMode}
          challengeLevel={challengeLevel}
          cognitiveScores={cognitiveScores}
          cognitiveHint={cognitiveHint}
          lessonTitle={board.title}
          lessonMapPoints={board.bullets}
          sourceNote={board.sourceNote || ''}
          quotaStatus={quotaStatus}
          isOffline={isOffline}
          onSelectLibraryLesson={(lessonTitle, sourceFileTitle, pageLabel, pageText) => {
            const lines = splitPageIntoLines(pageText).slice(0, 6);
            setBoard({
              title: lessonTitle,
              subtitle: `${subject.name} • ${personaCfg.displayName}`,
              bullets: lines.length > 0 ? lines : [pageText.slice(0, 140)],
              sourceNote: `من ${sourceFileTitle} — ${pageLabel}`,
              sourceFile: sourceFileTitle,
              sourcePage: pageLabel,
              inCurriculum: true,
              explanationStyle,
              roleplayMode,
              challengeLevel,
            });
            setRevealedCount(Math.max(1, lines.length));
            setActiveLineIndex(0);
            setActiveWordIndex(0);
            setShowLessonTools(false);
            handleStudentTurn(`اشرحلي درس ${lessonTitle} من ${sourceFileTitle} (${pageLabel})`, 'text');
          }}
          onChangeStyle={(st) => setExplanationStyle(st)}
          onChangeRoleplay={(rm) => setRoleplayMode(rm)}
          onChangeChallengeLevel={(lv) => setChallengeLevel(lv)}
          onRequestExplainNow={() => {
            handleStudentTurn(
              `اشرحلي «${board.title}» بأسلوب جديد واختم بسؤال بالملاوعة على مستوى التحدي الحالي`,
              'text'
            );
          }}
          onSaveSummaryMastery={async (item) => {
            await onSaveLessonMastery?.(item);
            if (!item.mastered && onAddMistake) {
              await onAddMistake({
                subjectId: item.subjectId,
                lessonTitle: item.lessonTitle,
                questionText: `لخّص درس «${item.lessonTitle}» بكلامك`,
                studentAnswer: (item.studentSummary || '').slice(0, 180),
                correctAnswer: item.points.slice(0, 2).join(' — '),
                reason: item.summaryFeedback || 'توجد نقاط ناقصة في التلخيص',
              });
            }
          }}
        />
      )}
    </div>
  );
};
