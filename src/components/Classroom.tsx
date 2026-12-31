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
  Settings,
  X,
  Play,
  AlertCircle,
} from 'lucide-react';
import {
  StudentProfile,
  SubjectId,
  CurriculumFileRecord,
  WhiteboardState,
  LessonPageContext,
  SessionReport,
} from '../types';
import { getSubjectById } from '../data/curriculumData';
import { OfflineSubjectSearch } from './OfflineSubjectSearch';
import {
  buildInitialLocalLesson,
  generateLocalTutorReply,
  splitPageIntoLines,
} from '../lib/localTutorEngine';
import {
  EGYPTIAN_VOICE_INSTALL_STEPS,
  PREFERRED_VOICE_STORAGE_KEY,
  listArabicVoices,
  pickBestArabicVoice,
} from '../lib/egyptianVoice';
import { CallStatus, createHandsFreeVoiceController } from '../lib/handsFreeVoice';

interface ClassroomProps {
  student: StudentProfile;
  subjectId: SubjectId;
  curriculumFiles: CurriculumFileRecord[];
  initialLessonPage?: LessonPageContext | null;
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
}

interface ChatMessage {
  id: string;
  sender: 'student' | 'sonia';
  text: string;
  via?: 'voice' | 'text';
}

function splitWords(line: string): string[] {
  return line.trim().split(/\s+/).filter(Boolean);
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
}) => {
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

  const ttsSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  // Available TTS voices (loaded via getVoices + onvoiceschanged)
  const [allVoices, setAllVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [preferredVoiceURI, setPreferredVoiceURI] = useState<string>(() => {
    try {
      return localStorage.getItem(PREFERRED_VOICE_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);

  const arabicVoices = useMemo(() => listArabicVoices(allVoices), [allVoices]);
  const selectedVoiceInfo = useMemo(
    () => pickBestArabicVoice(allVoices, preferredVoiceURI || null),
    [allVoices, preferredVoiceURI]
  );
  const hasAnyEgyptianVoice = useMemo(
    () => pickBestArabicVoice(allVoices, null).isEgyptian,
    [allVoices]
  );

  // Hands-free call state (NO mic button!)
  const [callStatus, setCallStatus] = useState<CallStatus>(
    recognitionCtor ? 'starting' : 'unsupported'
  );
  const [interimText, setInterimText] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [isBreak, setIsBreak] = useState(false);
  const [showOfflineSearch, setShowOfflineSearch] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string>(
    recognitionCtor
      ? ''
      : 'المتصفح مش بيدعم السماع التلقائي — تقدر تكتب سؤالك مباشرة في المربع.'
  );
  const [highlightInput, setHighlightInput] = useState(!recognitionCtor);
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
  const [pageCursor, setPageCursor] = useState(0);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' && navigator.onLine === false
  );

  const [board, setBoard] = useState<WhiteboardState>(initialLesson.board);
  const [revealedCount, setRevealedCount] = useState(initialLesson.board.bullets.length);
  const [activeLineIndex, setActiveLineIndex] = useState(0);
  const [activeWordIndex, setActiveWordIndex] = useState(0);

  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const controllerRef = useRef<ReturnType<typeof createHandsFreeVoiceController> | null>(null);
  const isBreakRef = useRef(false);
  const voiceMutedRef = useRef(false);
  const selectedVoiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const handleStudentTurnRef = useRef<(text: string, via?: 'voice' | 'text') => void>(() => {});

  // Real session tracking for automatic Parent Lesson Report
  const sessionStartRef = useRef<number>(Date.now());
  const questionsAskedRef = useRef<string[]>([]);
  const weakPointsRef = useRef<string[]>([]);
  const savedReportForSessionRef = useRef<boolean>(false);

  useEffect(() => {
    isBreakRef.current = isBreak;
  }, [isBreak]);

  useEffect(() => {
    voiceMutedRef.current = voiceMuted;
  }, [voiceMuted]);

  useEffect(() => {
    selectedVoiceRef.current = selectedVoiceInfo.voice;
  }, [selectedVoiceInfo.voice]);

  // Discover all installed voices via getVoices() + onvoiceschanged
  useEffect(() => {
    if (!ttsSupported) return;
    const refreshVoices = () => {
      try {
        const list = window.speechSynthesis.getVoices() || [];
        setAllVoices([...list]);
      } catch {}
    };
    refreshVoices();
    const synth = window.speechSynthesis;
    if ('onvoiceschanged' in synth) {
      synth.addEventListener('voiceschanged', refreshVoices);
    }
    const retry1 = window.setTimeout(refreshVoices, 400);
    const retry2 = window.setTimeout(refreshVoices, 1400);
    return () => {
      if ('onvoiceschanged' in synth) {
        synth.removeEventListener('voiceschanged', refreshVoices);
      }
      window.clearTimeout(retry1);
      window.clearTimeout(retry2);
    };
  }, [ttsSupported]);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [chatLog, interimText]);

  const stopSpeech = useCallback(() => {
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
    setIsSpeaking(false);
    controllerRef.current?.notifyTeacherSpeakingEnd();
  }, []);

  const speakArabic = useCallback(
    (text: string, overrideVoice?: SpeechSynthesisVoice | null) => {
      if (isBreakRef.current || voiceMutedRef.current) {
        controllerRef.current?.notifyTeacherSpeakingEnd();
        return;
      }
      if (!ttsSupported) {
        setVoiceNotice('صوت المتصفح غير مدعوم على الجهاز ده — الرد مكتوب قدامك.');
        controllerRef.current?.notifyTeacherSpeakingEnd();
        return;
      }

      const clean = text.replace(/\s+/g, ' ').trim();
      if (!clean) {
        controllerRef.current?.notifyTeacherSpeakingEnd();
        return;
      }

      // Immediately pause continuous listening BEFORE Sonia speaks so she NEVER hears herself!
      controllerRef.current?.notifyTeacherSpeakingStart();

      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(clean);
        const chosen = overrideVoice !== undefined ? overrideVoice : selectedVoiceRef.current;
        if (chosen) {
          utterance.voice = chosen;
          utterance.lang = chosen.lang || 'ar-EG';
        } else {
          utterance.lang = 'ar-EG';
        }
        // Natural warm Egyptian teacher cadence
        utterance.rate = 0.96;
        utterance.pitch = 1.02;

        let settled = false;
        const finishSpeaking = () => {
          if (settled) return;
          settled = true;
          setIsSpeaking(false);
          // Automatically resume continuous listening right after Sonia finishes!
          controllerRef.current?.notifyTeacherSpeakingEnd();
        };

        utterance.onstart = () => setIsSpeaking(true);
        utterance.onend = finishSpeaking;
        utterance.onerror = (ev) => {
          if (ev.error !== 'interrupted' && ev.error !== 'canceled') {
            setVoiceNotice('الصوت مشتغلش تلقائي — تقدر تضغط «اسمعي الصوت» من إعدادات الصوت أو تقرأ الرد.');
          }
          finishSpeaking();
        };

        setIsSpeaking(true);
        window.speechSynthesis.speak(utterance);

        // Safety watchdog in case a mobile browser swallows onend
        const estMs = Math.max(4000, Math.min(28000, clean.length * 105 + 2500));
        window.setTimeout(() => {
          if (!settled && !window.speechSynthesis.speaking) {
            finishSpeaking();
          }
        }, estMs);
      } catch {
        setIsSpeaking(false);
        setVoiceNotice('الصوت مش متاح دلوقتي — الرد المكتوب ظاهر قدامك.');
        controllerRef.current?.notifyTeacherSpeakingEnd();
      }
    },
    [ttsSupported]
  );

  // Start hands-free continuous listening automatically when Classroom opens (NO talk button!)
  useEffect(() => {
    const controller = createHandsFreeVoiceController({
      createRecognition: recognitionCtor ? () => new recognitionCtor() : null,
      onTranscript: (finalText) => {
        setVoiceNotice('');
        setHighlightInput(false);
        handleStudentTurnRef.current(finalText, 'voice');
      },
      onInterim: (text) => setInterimText(text),
      onStatusChange: (status) => setCallStatus(status),
      onPermissionDenied: () => {
        setVoiceNotice('إذن الميكروفون مرفوض — اسمح به من المتصفح أو اكتب سؤالك في المربع بالأسفل.');
        setHighlightInput(true);
        window.setTimeout(() => inputRef.current?.focus(), 100);
      },
      restartDelayMs: 450,
      afterSpeakDelayMs: 380,
    });
    controllerRef.current = controller;
    controller.start();

    return () => {
      controller.stop();
      controllerRef.current = null;
      try {
        window.speechSynthesis?.cancel();
      } catch {}
    };
  }, [recognitionCtor]);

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
    controllerRef.current?.stop();
    try {
      window.speechSynthesis?.cancel();
    } catch {}
    setIsSpeaking(false);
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

  // Reset board cleanly whenever subject changes
  useEffect(() => {
    try {
      window.speechSynthesis?.cancel();
    } catch {}
    setIsSpeaking(false);
    const fresh = buildInitialLocalLesson({
      studentName: student.name,
      subjectId,
      curriculumFiles,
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
    controllerRef.current?.notifyTeacherSpeakingEnd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subjectId]);

  // Progressive line/word highlight while speechSynthesis is speaking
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
    setChatLog((prev) => [
      ...prev.slice(-10),
      { id: `s_${Date.now()}`, sender: 'sonia', text: speech, via: 'text' },
    ]);
    speakArabic(speech);
    onClearInitialLessonPage?.();
  }, [initialLessonPage, onClearInitialLessonPage, speakArabic]);

  const handleStudentTurn = useCallback(
    (text: string, via: 'voice' | 'text' = 'text') => {
      const cleaned = text.trim();
      if (!cleaned) return;

      setIsBreak(false);
      controllerRef.current?.setBreak(false);
      setQuestionInput('');
      setHighlightInput(false);
      questionsAskedRef.current.push(cleaned);

      const reply = generateLocalTutorReply({
        studentName: student.name,
        subjectId,
        userText: cleaned,
        curriculumFiles,
        currentCursor: pageCursor,
        currentBoard: board,
      });

      if (!reply.board.inCurriculum && !/(اهلا|سلام|شكرا)/.test(cleaned)) {
        weakPointsRef.current.push(`موضوع يحتاج مراجعة أو ملف: ${cleaned.slice(0, 60)}`);
      }

      setChatLog((prev) => [
        ...prev.slice(-12),
        { id: `st_${Date.now()}`, sender: 'student', text: cleaned, via },
        { id: `so_${Date.now() + 1}`, sender: 'sonia', text: reply.spokenText, via: 'text' },
      ]);

      setBoard(reply.board);
      setRevealedCount(reply.board.bullets.length);
      setActiveLineIndex(0);
      setActiveWordIndex(0);
      if (typeof reply.nextCursor === 'number') setPageCursor(reply.nextCursor);

      speakArabic(reply.spokenText);
    },
    [board, curriculumFiles, pageCursor, speakArabic, student.name, subjectId]
  );

  useEffect(() => {
    handleStudentTurnRef.current = handleStudentTurn;
  }, [handleStudentTurn]);

  const handleSelectVoice = (voiceURI: string) => {
    setPreferredVoiceURI(voiceURI);
    try {
      if (voiceURI) localStorage.setItem(PREFERRED_VOICE_STORAGE_KEY, voiceURI);
      else localStorage.removeItem(PREFERRED_VOICE_STORAGE_KEY);
    } catch {}
  };

  const handleTestVoice = () => {
    const sample = 'أهلاً بيك يا بطل! أنا الأستاذة سونيا، جاهزة أشرحلك المنهج ببساطة وبالعامية المصرية.';
    const pick = pickBestArabicVoice(allVoices, preferredVoiceURI || null);
    speakArabic(sample, pick.voice);
  };

  const toggleVoiceMute = () => {
    if (voiceMuted) {
      setVoiceMuted(false);
      voiceMutedRef.current = false;
      const lastSonia = [...chatLog].reverse().find((m) => m.sender === 'sonia');
      if (lastSonia) speakArabic(lastSonia.text);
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
        try {
          window.speechSynthesis?.cancel();
        } catch {}
        setIsSpeaking(false);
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
        {/* RIGHT: 100% STATIC Portrait of Ustadha Sonia */}
        <section className="w-[34%] max-w-[260px] shrink-0 gold-frame-outer p-[3px] rounded-[26px] flex flex-col min-h-0">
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
                  onClick={() => setShowVoiceSettings(true)}
                  title="إعدادات صوت المعلمة"
                  aria-label="إعدادات صوت المعلمة"
                  className="w-8 h-8 rounded-full border border-[#d4af37]/80 bg-white/85 text-[#0c2246] flex items-center justify-center cursor-pointer"
                >
                  <Settings className="w-4 h-4 text-[#0c2246]" />
                </button>
                <button
                  type="button"
                  onClick={toggleVoiceMute}
                  aria-label={voiceMuted ? 'تشغيل صوت المعلمة' : 'كتم صوت المعلمة'}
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

            {/* Honest non-Egyptian voice hint bar if applicable */}
            {!hasAnyEgyptianVoice && allVoices.length > 0 && (
              <button
                type="button"
                onClick={() => setShowVoiceSettings(true)}
                className="shrink-0 mb-1.5 rounded-xl bg-amber-50 border border-amber-300 px-2.5 py-1 text-[9.5px] font-bold text-amber-950 flex items-center justify-between gap-2 text-right cursor-pointer"
              >
                <span className="truncate">
                  الصوت الحالي: {selectedVoiceInfo.displayLabel} (ليس مصرياً)
                </span>
                <span className="shrink-0 underline font-black">تنزيل مصري</span>
              </button>
            )}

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
                <span className="shrink-0 text-[#057a55]">
                  {selectedVoiceInfo.isEgyptian ? 'صوت مصري ✓' : selectedVoiceInfo.voice ? 'صوت بديل' : 'حكومي عربي'}
                </span>
              </div>

              {voiceNotice && (
                <p className="text-[9.5px] font-bold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5 truncate">
                  {voiceNotice}
                </p>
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
                  aria-label="اكتب سؤالك للمعلمة سونيا اختيارياً"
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

      {/* Classroom Voice Settings Dialog (Egyptian Voice Selector + Honest Label + Test + Mobile Install Guide) */}
      {showVoiceSettings && (
        <div
          className="fixed inset-0 z-50 bg-[#051126]/85 backdrop-blur-sm flex items-center justify-center p-4"
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="إعدادات صوت المعلمة"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#fdfaf0] border-2 border-[#e0b94b] text-[#0c2246] p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-full bg-[#0c2246] text-[#f3d77c] flex items-center justify-center">
                  <Volume2 className="w-4 h-4" />
                </span>
                <h3 className="text-sm font-black">إعدادات صوت الأستاذة سونيا</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowVoiceSettings(false)}
                aria-label="إغلاق إعدادات الصوت"
                className="p-1.5 rounded-full bg-slate-200 text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Honest Current Active Voice Box */}
            <div
              className={`rounded-2xl border p-3 text-xs space-y-1 ${
                selectedVoiceInfo.isEgyptian
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                  : 'bg-amber-50 border-amber-300 text-amber-950'
              }`}
            >
              <p className="font-black">
                {selectedVoiceInfo.isEgyptian
                  ? 'الصوت المختار فعلياً (مصري ✅):'
                  : 'الصوت المختار فعلياً (مش مصري):'}
              </p>
              <p className="font-bold text-[11px] break-words">{selectedVoiceInfo.displayLabel}</p>
              {selectedVoiceInfo.warningArabic && (
                <p className="text-[10.5px] font-semibold flex items-start gap-1.5 pt-1">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{selectedVoiceInfo.warningArabic}</span>
                </p>
              )}
            </div>

            {/* Dropdown of ALL available Arabic voices on this device */}
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-[#0c2246]">
                اختر صوت المعلمة من الأصوات العربية المتاحة ({arabicVoices.length})
                <select
                  value={preferredVoiceURI || selectedVoiceInfo.voice?.voiceURI || ''}
                  onChange={(e) => handleSelectVoice(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[#d4af37] bg-white px-3 py-2 text-xs font-bold text-[#0c2246]"
                >
                  {arabicVoices.length === 0 ? (
                    <option value="">لا توجد أصوات عربية متاحة على هذا الجهاز</option>
                  ) : (
                    arabicVoices.map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name} — {v.lang}
                      </option>
                    ))
                  )}
                </select>
              </label>

              <button
                type="button"
                onClick={handleTestVoice}
                className="w-full rounded-xl bg-[#057a55] hover:bg-[#046c4e] text-white py-2.5 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-white" />
                <span>اسمعي الصوت للتجربة</span>
              </button>
            </div>

            {/* Clear Egyptian Voice Installation Guide if missing */}
            {!hasAnyEgyptianVoice && (
              <div className="rounded-2xl bg-white border border-slate-200 p-3 space-y-1.5">
                <p className="text-[11px] font-black text-[#0c2246]">
                  خطوات تنزيل صوت عربي مصري (ar-EG) على الموبايل:
                </p>
                <ol className="list-decimal pr-4 text-[10.5px] font-semibold text-slate-700 space-y-1 leading-relaxed">
                  {EGYPTIAN_VOICE_INSTALL_STEPS.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </div>
      )}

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
    </div>
  );
};
