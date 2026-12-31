import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowRight,
  UserCircle2,
  Download,
  Coffee,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Mic,
  MicOff,
  Send,
  Check,
  Search,
  WifiOff,
} from 'lucide-react';
import {
  StudentProfile,
  SubjectId,
  CurriculumFileRecord,
  WhiteboardState,
  LessonPageContext,
} from '../types';
import { getSubjectById } from '../data/curriculumData';
import { OfflineSubjectSearch } from './OfflineSubjectSearch';
import {
  buildInitialLocalLesson,
  generateLocalTutorReply,
  splitPageIntoLines,
} from '../lib/localTutorEngine';

interface ClassroomProps {
  student: StudentProfile;
  subjectId: SubjectId;
  curriculumFiles: CurriculumFileRecord[];
  initialLessonPage?: LessonPageContext | null;
  onClearInitialLessonPage?: () => void;
  onExplainPage?: (lesson: LessonPageContext) => void;
  onBack: () => void;
  onOpenAccount: () => void;
  onOpenOffice: () => void;
  onInstallPWA: () => void;
  isInstalled: boolean;
  isOwner?: boolean;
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

function pickArabicVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  return (
    voices.find((v) => /ar-EG/i.test(v.lang)) ||
    voices.find((v) => /^ar\b/i.test(v.lang)) ||
    voices.find((v) => /arabic|عربي/i.test(v.name)) ||
    null
  );
}

export const Classroom: React.FC<ClassroomProps> = ({
  student,
  subjectId,
  curriculumFiles,
  initialLessonPage,
  onClearInitialLessonPage,
  onExplainPage,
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

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [isBreak, setIsBreak] = useState(false);
  const [showOfflineSearch, setShowOfflineSearch] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string>('');
  const [questionInput, setQuestionInput] = useState('');
  const [studentHeard, setStudentHeard] = useState('');
  const [liveCaption, setLiveCaption] = useState(initialLesson.spokenText);
  const [pageCursor, setPageCursor] = useState(0);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' && navigator.onLine === false
  );

  const [board, setBoard] = useState<WhiteboardState>(initialLesson.board);
  const [revealedCount, setRevealedCount] = useState(initialLesson.board.bullets.length);
  const [activeLineIndex, setActiveLineIndex] = useState(0);
  const [activeWordIndex, setActiveWordIndex] = useState(0);

  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const recognitionRef = useRef<any>(null);
  const isBreakRef = useRef(false);
  const voiceMutedRef = useRef(false);

  const ttsSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  const recognitionCtor =
    typeof window !== 'undefined'
      ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
      : null;

  useEffect(() => {
    isBreakRef.current = isBreak;
  }, [isBreak]);

  useEffect(() => {
    voiceMutedRef.current = voiceMuted;
  }, [voiceMuted]);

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

  const stopSpeech = useCallback(() => {
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
    setIsSpeaking(false);
  }, []);

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop?.();
    } catch {}
    recognitionRef.current = null;
    setIsListening(false);
  }, []);

  const speakArabic = useCallback(
    (text: string) => {
      if (isBreakRef.current || voiceMutedRef.current) return;
      if (!ttsSupported) {
        setVoiceNotice('صوت المتصفح غير مدعوم على هذا الجهاز — الرد مكتوب أمامك على السبورة.');
        return;
      }

      try {
        window.speechSynthesis.cancel();
        const clean = text.replace(/\s+/g, ' ').trim();
        if (!clean) return;

        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = 'ar-EG';
        utterance.rate = 0.94;
        utterance.pitch = 1.04;
        const arVoice = pickArabicVoice();
        if (arVoice) {
          utterance.voice = arVoice;
        }

        utterance.onstart = () => {
          setIsSpeaking(true);
          setVoiceNotice('');
        };
        utterance.onend = () => {
          setIsSpeaking(false);
        };
        utterance.onerror = (ev) => {
          setIsSpeaking(false);
          if (ev.error !== 'interrupted' && ev.error !== 'canceled') {
            setVoiceNotice('تعذر تشغيل الصوت تلقائياً — اضغط أيقونة السماعة أو اقرأ الرد المكتوب.');
          }
        };

        window.speechSynthesis.speak(utterance);
      } catch {
        setIsSpeaking(false);
        setVoiceNotice('الصوت غير متاح الآن — الرد المكتوب شغال.');
      }
    },
    [ttsSupported]
  );

  // Reset board cleanly whenever subject changes (ZERO WebSocket / ZERO connecting!)
  useEffect(() => {
    stopSpeech();
    stopListening();
    const fresh = buildInitialLocalLesson({
      studentName: student.name,
      subjectId,
      curriculumFiles,
    });
    setBoard(fresh.board);
    setLiveCaption(fresh.spokenText);
    setPageCursor(fresh.nextCursor || 0);
    setRevealedCount(fresh.board.bullets.length);
    setActiveLineIndex(0);
    setActiveWordIndex(0);
    setStudentHeard('');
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

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopSpeech();
      stopListening();
    };
  }, [stopSpeech, stopListening]);

  // Load selected page from Offline In-Subject Search directly onto the Smart Whiteboard & speak it
  useEffect(() => {
    if (!initialLessonPage) return;
    const targetSubject = getSubjectById(initialLessonPage.subjectId);
    const bullets = splitPageIntoLines(initialLessonPage.pageText, 7);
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

    const speech = `بنفتح الآن ${initialLessonPage.lesson}، ${initialLessonPage.pageLabel} من ${initialLessonPage.fileTitle}. ${safeBullets.slice(0, 4).join('. ')}`;
    setLiveCaption(speech);
    speakArabic(speech);
    onClearInitialLessonPage?.();
  }, [initialLessonPage, onClearInitialLessonPage, speakArabic]);

  const handleStudentTurn = useCallback(
    (text: string) => {
      const cleaned = text.trim();
      if (!cleaned) return;

      stopSpeech();
      setIsBreak(false);
      setStudentHeard(cleaned);
      setQuestionInput('');

      const reply = generateLocalTutorReply({
        studentName: student.name,
        subjectId,
        userText: cleaned,
        curriculumFiles,
        currentCursor: pageCursor,
        currentBoard: board,
      });

      setBoard(reply.board);
      setRevealedCount(reply.board.bullets.length);
      setActiveLineIndex(0);
      setActiveWordIndex(0);
      setLiveCaption(reply.spokenText);
      if (typeof reply.nextCursor === 'number') setPageCursor(reply.nextCursor);

      speakArabic(reply.spokenText);
    },
    [board, curriculumFiles, pageCursor, speakArabic, stopSpeech, student.name, subjectId]
  );

  const handleToggleMic = () => {
    if (isListening) {
      stopListening();
      return;
    }

    if (!recognitionCtor) {
      setVoiceNotice('التعرف على الصوت غير مدعوم في هذا المتصفح — اكتب سؤالك في المربع بالأسفل.');
      return;
    }

    stopSpeech();
    setVoiceNotice('');

    try {
      const rec = new recognitionCtor();
      rec.lang = 'ar-EG';
      rec.continuous = false;
      rec.interimResults = false;
      rec.maxAlternatives = 1;

      rec.onstart = () => setIsListening(true);
      rec.onresult = (event: any) => {
        const transcript = event?.results?.[0]?.[0]?.transcript || '';
        setIsListening(false);
        if (transcript.trim()) {
          handleStudentTurn(transcript);
        }
      };
      rec.onerror = (ev: any) => {
        setIsListening(false);
        if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
          setVoiceNotice('اسمح بإذن الميكروفون أو اكتب سؤالك مباشرة في مربع الكتابة.');
        } else if (ev?.error !== 'aborted') {
          setVoiceNotice('لم ألتقط الصوت بوضوح — جرّب مرة أخرى أو اكتب سؤالك.');
        }
      };
      rec.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      setIsListening(false);
      setVoiceNotice('تعذر فتح الميكروفون على هذا الجهاز — اكتب سؤالك في المربع.');
    }
  };

  const toggleVoiceMute = () => {
    if (voiceMuted) {
      setVoiceMuted(false);
      voiceMutedRef.current = false;
      speakArabic(liveCaption);
    } else {
      setVoiceMuted(true);
      voiceMutedRef.current = true;
      stopSpeech();
    }
  };

  const toggleBreak = () => {
    setIsBreak((prev) => {
      const next = !prev;
      if (next) {
        stopSpeech();
        stopListening();
        setLiveCaption('استراحة قصيرة — اضغط الكوب أو اكتب سؤالك لمتابعة الحصة.');
      } else {
        setLiveCaption('عدنا للحصة! اكتب سؤالك أو اضغط الميكروفون أو زر «كملي».');
      }
      return next;
    });
  };

  const eqHeights = [0.35, 0.78, 1.0, 0.68, 0.45];

  return (
    <div
      className="h-[100dvh] w-full max-w-5xl mx-auto navy-diamond-bg flex flex-col overflow-hidden text-white select-none relative"
      dir="rtl"
    >
      {/* ALL ICONS IN ONE ROYAL TOP BAR — ZERO BUTTONS BELOW THE STAGE */}
      <header className="shrink-0 px-2.5 pt-2.5 pb-2 flex items-center justify-between gap-1 z-20 relative border-b border-[#e0b94b]/20 mb-1.5">
        {/* رجوع */}
        <button
          type="button"
          onClick={onBack}
          className="luxury-top-pill flex items-center gap-1 rounded-full border-[1.8px] border-[#e6c257] px-2.5 sm:px-3.5 py-1.5 text-[11px] font-black text-[#fbf0be] hover:brightness-110 cursor-pointer shrink-0 transition"
        >
          <ArrowRight className="w-3.5 h-3.5" />
          <span>رجوع</span>
        </button>

        {/* حالة الحصة المحلية (لا تعلق أبداً على جاري الاتصال!) */}
        <div
          className={`luxury-top-pill flex items-center gap-1.5 rounded-full px-2 sm:px-3 py-1.5 text-[10px] font-extrabold border shrink-0 ${
            isBreak
              ? 'border-amber-300/80 text-amber-100'
              : 'border-[#e6c257]/70 text-white'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isBreak
                ? 'bg-amber-300'
                : isSpeaking
                ? 'bg-[#f3d77c] shadow-[0_0_8px_rgba(243,215,124,0.95)]'
                : isListening
                ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.95)]'
                : 'bg-emerald-400'
            }`}
          />
          <span className="whitespace-nowrap">
            {isBreak
              ? 'استراحة'
              : isSpeaking
              ? 'تشرح الآن'
              : isListening
              ? 'تسمعك'
              : isOffline
              ? 'بدون نت'
              : 'جاهز'}
          </span>
          <span className="flex items-end gap-[2px] h-2.5" aria-hidden="true">
            {eqHeights.map((h, i) => (
              <span
                key={i}
                className={`w-[2px] rounded-full transition-all duration-150 ${
                  isSpeaking ? 'bg-[#f3d77c]' : 'bg-white/35'
                }`}
                style={{
                  height: isSpeaking ? `${Math.round(h * 100)}%` : '30%',
                }}
              />
            ))}
          </span>
        </div>

        {/* حسابي */}
        <button
          type="button"
          onClick={onOpenAccount}
          className="luxury-top-pill flex flex-col items-center justify-center rounded-2xl border-[1.5px] border-[#e6c257]/90 px-2 sm:px-2.5 py-1 text-[8.5px] sm:text-[9.5px] font-extrabold text-[#fbf0be] hover:brightness-110 cursor-pointer shrink-0 leading-tight transition"
        >
          <UserCircle2 className="w-3.5 h-3.5 mb-0.5 text-[#f3d77c]" />
          <span>حسابي</span>
        </button>

        {/* تنزيل التطبيق */}
        <button
          type="button"
          onClick={onInstallPWA}
          className="luxury-top-pill flex flex-col items-center justify-center rounded-2xl border-[1.5px] border-[#e6c257]/90 px-2 sm:px-2.5 py-1 text-[8.5px] sm:text-[9.5px] font-extrabold text-[#fbf0be] hover:brightness-110 cursor-pointer shrink-0 leading-tight transition"
        >
          <Download className="w-3.5 h-3.5 mb-0.5 text-[#f3d77c]" />
          <span className="whitespace-nowrap">{isInstalled ? 'مُثبّت' : 'تنزيل التطبيق'}</span>
        </button>

        {/* استراحة */}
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

        {/* بحث بدون نت */}
        <button
          type="button"
          onClick={() => setShowOfflineSearch(true)}
          aria-label="بحث بدون نت"
          title="بحث جوه المادة بدون نت"
          className="luxury-top-pill w-8 h-8 rounded-full border-[1.5px] border-[#e6c257]/75 flex items-center justify-center text-[#fbf0be] hover:border-[#f3d77c] hover:text-[#f3d77c] cursor-pointer shrink-0 transition"
        >
          <Search className="w-3.5 h-3.5" />
        </button>

        {/* مكتب المعلمة — يظهر للمالك فقط */}
        {isOwner && (
          <button
            type="button"
            onClick={onOpenOffice}
            aria-label="مكتب المعلمة"
            title="مكتب المعلمة"
            className="luxury-top-pill w-8 h-8 rounded-full border-[1.5px] border-[#e6c257]/55 flex items-center justify-center text-white/95 hover:border-[#f3d77c] hover:text-[#f3d77c] cursor-pointer shrink-0 transition"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>
        )}
      </header>

      {/* FULL-HEIGHT SPLIT STAGE (ZERO BOTTOM FOOTER BELOW STAGE): RIGHT Static Sonia | LEFT Smart Whiteboard */}
      <main className="flex-1 flex flex-row items-stretch gap-2.5 px-2.5 pb-3 min-h-0">
        {/* RIGHT (~35%): 100% STATIC Royal Portrait of Ustadha Sonia with NEW Face */}
        <section className="w-[36%] sm:w-[34%] max-w-[270px] shrink-0 gold-frame-outer p-[3px] rounded-[26px] flex flex-col min-h-0">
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
                {isSpeaking
                  ? 'تشرح الآن بصوتها'
                  : isListening
                  ? 'تسمعك الآن...'
                  : isOffline
                  ? 'جاهزة بدون نت'
                  : 'جاهزة للشرح معاك'}
              </p>
            </div>
          </div>
        </section>

        {/* LEFT (~65%): Smart Whiteboard + Browser Voice / SpeechRecognition / Instant Text Reply */}
        <section className="flex-1 min-w-0 gold-frame-outer p-[3px] rounded-[26px] flex flex-col min-h-0">
          <div className="relative flex-1 rounded-[23px] ivory-parchment-board text-[#0c2246] px-3 py-2.5 sm:px-5 sm:py-3.5 flex flex-col min-h-0 overflow-hidden">
            <CornerFiligree pos="tl" />
            <CornerFiligree pos="tr" />
            <CornerFiligree pos="bl" />
            <CornerFiligree pos="br" />

            {/* Board Header */}
            <div className="pb-1.5 mb-2 shrink-0 text-right flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] sm:text-[12px] font-extrabold text-[#1c417a] truncate">
                  {board.subtitle}
                </p>
                <h2 className="font-serif text-[17px] sm:text-[24px] font-bold text-[#091d3f] leading-snug mt-0.5 truncate">
                  {board.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={toggleVoiceMute}
                aria-label={voiceMuted ? 'تشغيل صوت المعلمة' : 'كتم أو إعادة صوت المعلمة'}
                title={voiceMuted ? 'تشغيل صوت المعلمة' : 'كتم الصوت'}
                className="shrink-0 w-8 h-8 rounded-full border border-[#d4af37]/80 bg-white/85 text-[#0c2246] flex items-center justify-center cursor-pointer"
              >
                {voiceMuted ? <VolumeX className="w-4 h-4 text-slate-500" /> : <Volume2 className="w-4 h-4 text-[#9b6e19]" />}
              </button>
            </div>
            <div className="gold-divider mb-2 shrink-0" />

            {/* Numbered Lines */}
            <div className="flex-1 overflow-y-auto space-y-2 min-h-0 no-scrollbar pb-1.5">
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
                    className={`chalk-line rounded-2xl px-2.5 py-1.5 sm:px-3.5 sm:py-2 transition-all duration-300 flex items-start gap-2 ${
                      isActive
                        ? 'bg-[#fef3c7]/85 border-r-[4px] border-[#d4af37] shadow-sm opacity-100'
                        : isDone
                        ? 'bg-transparent opacity-60'
                        : 'opacity-95'
                    }`}
                  >
                    <span
                      className={`shrink-0 text-[14px] sm:text-[18px] font-black leading-tight mt-0.5 min-w-[20px] flex items-center justify-center ${
                        isActive ? 'text-[#c28e1e]' : isDone ? 'text-emerald-700' : 'text-[#c89b3c]'
                      }`}
                    >
                      {isDone ? <Check className="w-4 h-4 stroke-[3]" /> : `${idx + 1}.`}
                    </span>

                    <p
                      className={`text-[13px] sm:text-[17px] leading-[1.55] flex flex-wrap gap-x-1 ${
                        isActive ? 'font-black text-[#081b3b]' : 'font-extrabold text-[#1c355e]'
                      }`}
                    >
                      {words.map((word, wIdx) => {
                        const isWordActive = isActive && wIdx === activeWordIndex && isSpeaking;
                        return (
                          <span
                            key={`${idx}-${wIdx}`}
                            className={`rounded px-0.5 transition-colors duration-100 ${
                              isWordActive
                                ? 'bg-[#f5d36b]/85 text-[#06132b] underline decoration-[#b87b08] decoration-2 underline-offset-4'
                                : ''
                            }`}
                          >
                            {word}
                          </span>
                        );
                      })}
                    </p>
                  </div>
                );
              })}

              {board.trickQuestion && (
                <div className="chalk-line mt-1 rounded-2xl bg-amber-100/90 border-[1.5px] border-[#d4af37] p-2 text-[11.5px] sm:text-[14px] font-black text-[#0d254c]">
                  {board.trickQuestion}
                </div>
              )}
            </div>

            {/* Interactive Caption + Local Text & SpeechRecognition Inside Whiteboard */}
            <div className="shrink-0 pt-2 mt-1 border-t border-[#d4af37]/55 space-y-1.5 text-right">
              <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold text-[#8f6314]">
                <span className="truncate flex items-center gap-1">
                  {isOffline && <WifiOff className="w-3 h-3 text-amber-700 shrink-0" />}
                  <span>
                    {board.sourceNote || `${subject.name} • من المتصفح مباشرة`}
                  </span>
                </span>
                <span className="shrink-0 text-[#057a55]">حكومي عربي</span>
              </div>

              {liveCaption && (
                <p className="text-[10.5px] sm:text-[11.5px] font-bold text-[#243b61] leading-snug line-clamp-2">
                  {liveCaption}
                </p>
              )}

              {studentHeard && (
                <p className="text-[9.5px] font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-0.5 truncate">
                  سؤالك: {studentHeard}
                </p>
              )}

              {voiceNotice && (
                <p className="text-[9.5px] font-bold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5 truncate">
                  {voiceNotice}
                </p>
              )}

              {/* Instant Local Input + Optional Arabic SpeechRecognition */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleStudentTurn(questionInput);
                }}
                className="flex items-center gap-1.5 pt-0.5"
              >
                <button
                  type="button"
                  onClick={handleToggleMic}
                  aria-label={isListening ? 'إيقاف الميكروفون' : 'تحدث بالمايك بالعربي'}
                  title={isListening ? 'إيقاف' : 'تحدث بالعربي'}
                  className={`shrink-0 w-9 h-9 rounded-full border-[1.5px] flex items-center justify-center cursor-pointer transition ${
                    isListening
                      ? 'bg-red-600 border-red-300 text-white animate-pulse'
                      : 'bg-[#0c2246] border-[#e6c257] text-[#fbf0be]'
                  }`}
                >
                  {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>

                <input
                  type="text"
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  placeholder="اسأل أو اكتب: كملي / المد / سؤال..."
                  aria-label="اكتب سؤالك للمعلمة سونيا"
                  className="flex-1 min-w-0 rounded-full border-[1.5px] border-[#d4af37]/80 bg-white px-3 py-1.5 text-[11.5px] font-bold text-[#0c2246] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#d4af37]"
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

      {/* Offline In-Subject Search Modal Overlay */}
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
