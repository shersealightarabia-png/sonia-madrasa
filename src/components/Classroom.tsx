import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowRight,
  UserCircle2,
  Download,
  Coffee,
  SlidersHorizontal,
  AlertTriangle,
  Volume2,
  Check,
  Search,
} from 'lucide-react';
import {
  StudentProfile,
  SubjectId,
  CurriculumFileRecord,
  WhiteboardState,
  LessonPageContext,
} from '../types';
import { getSubjectById } from '../data/curriculumData';
import {
  getOrCreateOutputAudioContext,
  unlockAudioPlayback,
} from '../lib/audioUnlock';
import { OfflineSubjectSearch } from './OfflineSubjectSearch';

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

type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'error';

function floatTo16BitPCMBase64(float32: Float32Array): string {
  const buf = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64PCMToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(Math.floor(len / 2));
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return samples;
}

function computeRMS(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  const step = Math.max(1, Math.floor(samples.length / 256));
  let count = 0;
  for (let i = 0; i < samples.length; i += step) {
    sum += samples[i] * samples[i];
    count++;
  }
  return Math.min(1, Math.sqrt(sum / count) * 4.5);
}

function splitWords(line: string): string[] {
  return line.trim().split(/\s+/).filter(Boolean);
}

function splitPageTextIntoBoardLines(text: string): string[] {
  const cleaned = (text || '')
    .replace(/\r/g, '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const lines: string[] = [];
  for (const block of cleaned) {
    if (block.length <= 120) {
      lines.push(block);
    } else {
      const parts = block
        .split(/(?<=[.؟!؛])\s+/)
        .map((p) => p.trim())
        .filter(Boolean);
      for (const p of parts) {
        if (p.length <= 140) {
          lines.push(p);
        } else {
          const words = p.split(/\s+/);
          for (let i = 0; i < words.length; i += 14) {
            lines.push(words.slice(i, i + 14).join(' '));
          }
        }
      }
    }
    if (lines.length >= 8) break;
  }
  return lines.slice(0, 8);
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
  onBack,
  onOpenAccount,
  onOpenOffice,
  onInstallPWA,
  isInstalled,
  isOwner = false,
}) => {
  const subject = getSubjectById(subjectId);
  const subjectFiles = curriculumFiles.filter((f) => f.subjectId === subjectId);
  const curriculumContext = subjectFiles
    .map(
      (f) =>
        `[ملف: ${f.title} | السلسلة: ${f.series} | الترم: ${f.term === 'term1' ? 'الأول' : 'الثاني'} | الوحدة: ${
          f.unit || '-'
        } | الدرس: ${f.lesson || '-'} | الصفحات: ${f.pageRange || '-'}]\n${f.contentText || ''}`
    )
    .join('\n\n');

  const [connState, setConnState] = useState<ConnectionState>('connecting');
  const [errorInfo, setErrorInfo] = useState<{ message: string; code: string } | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [isBreak, setIsBreak] = useState(false);
  const [showOfflineSearch, setShowOfflineSearch] = useState(false);
  const [liveCaption, setLiveCaption] = useState<string>('');
  const [studentHeard, setStudentHeard] = useState<string>('');

  const [board, setBoard] = useState<WhiteboardState>({
    title: `مراجعة منهج ${subject.name}`,
    subtitle: `${subject.name} • استكمال المنهج والمراجعة`,
    bullets: [
      `أهلاً بك يا ${student.name} في حصتنا.`,
      'منور يا بطل الصف الثاني الإعدادي.',
      subjectFiles.length > 0
        ? `تم تحميل ${subjectFiles.length} ملف مفهرس من المكتبة.`
        : 'ارفع ملفات المادة من المكتبة للشرح منها بدقة.',
      'قولي بقى، تحب نبدأ بانهي درس النهارده؟',
    ],
    sourceNote:
      subjectFiles.length > 0
        ? `المصادر المتاحة: ${subjectFiles.map((f) => f.title).slice(0, 2).join('، ')}`
        : 'لا توجد ملفات مرفوعة لهذه المادة حالياً',
    inCurriculum: subjectFiles.length > 0,
  });

  // Progressive synchronized reveal state
  const [revealedCount, setRevealedCount] = useState(1);
  const [activeLineIndex, setActiveLineIndex] = useState(0);
  const [activeWordIndex, setActiveWordIndex] = useState(0);
  const [pausedMarker, setPausedMarker] = useState<{ lineIndex: number; title: string } | null>(null);

  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);

  // Audio / WS refs
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);
  const isBreakRef = useRef<boolean>(false);
  const curriculumContextRef = useRef<string>(curriculumContext);
  const speakingTimerRef = useRef<number | null>(null);
  const wasInterruptedRef = useRef<boolean>(false);
  const boardRef = useRef(board);

  useEffect(() => {
    isBreakRef.current = isBreak;
  }, [isBreak]);

  useEffect(() => {
    boardRef.current = board;
  }, [board]);

  useEffect(() => {
    curriculumContextRef.current = curriculumContext;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'init', curriculumContext }));
    }
  }, [curriculumContext]);

  // Progressive line-by-line & word-by-word reveal paced with live speaking voice
  useEffect(() => {
    if (!isSpeaking || isBreak) return;
    const lines = board.bullets;
    if (!lines.length) return;

    const safeLineIdx = Math.min(activeLineIndex, lines.length - 1);
    const words = splitWords(lines[safeLineIdx] || '');
    const currentWord = words[activeWordIndex] || '';
    const delayMs = Math.max(250, Math.min(480, 175 + currentWord.length * 36));

    const timer = window.setTimeout(() => {
      if (activeWordIndex + 1 < words.length) {
        setActiveWordIndex((w) => w + 1);
      } else {
        const finishedText = lines[safeLineIdx] || '';
        const isQuestionLine = finishedText.includes('؟') || finishedText.includes('?');
        if (safeLineIdx + 1 < lines.length) {
          const nextIdx = safeLineIdx + 1;
          setActiveLineIndex(nextIdx);
          setRevealedCount((c) => Math.max(c, nextIdx + 1));
          setActiveWordIndex(0);
          if (isQuestionLine) setIsListening(true);
        } else if (isQuestionLine) {
          setIsListening(true);
        }
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [isSpeaking, isBreak, board.bullets, activeLineIndex, activeWordIndex]);

  useEffect(() => {
    lineRefs.current[activeLineIndex]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [activeLineIndex, revealedCount]);

  // Unlock AudioContext on user gesture for mobile autoplay rules
  const checkAudioState = useCallback(async () => {
    const ok = await unlockAudioPlayback();
    setAudioBlocked(!ok);
    return ok;
  }, []);

  useEffect(() => {
    checkAudioState();
    const onGesture = () => {
      unlockAudioPlayback().then((ok) => {
        if (ok) setAudioBlocked(false);
      });
    };
    window.addEventListener('pointerdown', onGesture, { passive: true });
    window.addEventListener('touchstart', onGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('touchstart', onGesture);
    };
  }, [checkAudioState]);

  const stopQueuedAudio = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {}
    }
    activeSourcesRef.current = [];
    try {
      const ctx = getOrCreateOutputAudioContext();
      nextStartTimeRef.current = ctx.currentTime;
    } catch {}
    setIsSpeaking(false);
    setVoiceLevel(0);
  }, []);

  const applyBoardUpdate = useCallback(
    (next: WhiteboardState, resumeSameLine = false) => {
      setBoard(next);
      if (resumeSameLine && pausedMarker && pausedMarker.title === next.title) {
        setActiveLineIndex(Math.min(pausedMarker.lineIndex, Math.max(0, next.bullets.length - 1)));
        setRevealedCount((c) => Math.max(c, pausedMarker.lineIndex + 1));
        setActiveWordIndex(0);
        setPausedMarker(null);
      } else {
        setRevealedCount(next.bullets.length > 0 ? 1 : 0);
        setActiveLineIndex(0);
        setActiveWordIndex(0);
      }
      setIsListening(false);
    },
    [pausedMarker]
  );

  const playAudioChunk = useCallback((base64: string) => {
    if (isBreakRef.current) return;
    try {
      const ctx = getOrCreateOutputAudioContext();
      if (ctx.state === 'suspended') {
        setAudioBlocked(true);
        ctx
          .resume()
          .then(() => {
            if (ctx.state === 'running') setAudioBlocked(false);
          })
          .catch(() => {});
      } else {
        setAudioBlocked(false);
      }

      const samples = base64PCMToFloat32(base64);
      setVoiceLevel(computeRMS(samples));

      const buffer = ctx.createBuffer(1, samples.length, 24000);
      buffer.getChannelData(0).set(samples);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);

      const startAt = Math.max(ctx.currentTime + 0.02, nextStartTimeRef.current);
      src.start(startAt);
      nextStartTimeRef.current = startAt + buffer.duration;
      activeSourcesRef.current.push(src);

      src.onended = () => {
        activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== src);
        if (activeSourcesRef.current.length === 0) {
          setIsSpeaking(false);
          setVoiceLevel(0);
          setIsListening(true);
        }
      };

      setIsSpeaking(true);
      setIsListening(false);
      if (speakingTimerRef.current) window.clearTimeout(speakingTimerRef.current);
      speakingTimerRef.current = window.setTimeout(() => {
        if (activeSourcesRef.current.length === 0) {
          setIsSpeaking(false);
          setVoiceLevel(0);
          setIsListening(true);
        }
      }, Math.ceil(buffer.duration * 1000) + 450);
    } catch (e) {
      console.error('Audio playback error:', e);
    }
  }, []);

  const cleanupMedia = useCallback(() => {
    try {
      processorRef.current?.disconnect();
    } catch {}
    processorRef.current = null;
    try {
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    mediaStreamRef.current = null;
    try {
      inputAudioCtxRef.current?.close();
    } catch {}
    inputAudioCtxRef.current = null;
  }, []);

  const startOpenMicrophone = useCallback(async () => {
    if (mediaStreamRef.current) return true;
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorInfo({
          message: 'المتصفح لا يدعم فتح الميكروفون مباشرة.',
          code: 'MIC_UNSUPPORTED',
        });
        return false;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (unmountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }
      mediaStreamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const inputCtx = new AudioCtx({ sampleRate: 16000 });
      inputAudioCtxRef.current = inputCtx;

      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      source.connect(processor);
      processor.connect(inputCtx.destination);

      processor.onaudioprocess = (e) => {
        if (isBreakRef.current) return;
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const data = e.inputBuffer.getChannelData(0);
        const base64 = floatTo16BitPCMBase64(data);
        ws.send(JSON.stringify({ type: 'audio', data: base64 }));
      };
      return true;
    } catch (err: any) {
      setErrorInfo({
        message: err?.message || 'اسمح بإذن الميكروفون لتفعيل الخط المفتوح المباشر.',
        code: err?.name || 'MIC_PERMISSION_ERROR',
      });
      return false;
    }
  }, []);

  const connectWebSocket = useCallback(() => {
    if (unmountedRef.current) return;
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams({
        subjectId,
        studentName: student.name,
        secondStudentName: student.secondStudentName || '',
      });
      const ws = new WebSocket(`${proto}//${window.location.host}/api/live-sonia?${params.toString()}`);
      wsRef.current = ws;
      setConnState(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');

      ws.onopen = async () => {
        if (unmountedRef.current) {
          ws.close();
          return;
        }
        reconnectAttemptRef.current = 0;
        ws.send(JSON.stringify({ type: 'init', curriculumContext: curriculumContextRef.current }));
        const micOk = await startOpenMicrophone();
        if (micOk) {
          setErrorInfo(null);
        }
        setConnState('connected');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'status' && msg.status === 'connected') {
            setConnState('connected');
            return;
          }
          if (msg.type === 'audio' && msg.data) {
            playAudioChunk(msg.data);
            return;
          }
          if (msg.type === 'interrupted') {
            wasInterruptedRef.current = true;
            setPausedMarker({
              lineIndex: activeLineIndex,
              title: boardRef.current.title,
            });
            stopQueuedAudio();
            setIsListening(true);
            setLiveCaption('سمعاك يا بطل... اتفضل اسأل، وهكمل من نفس السطر.');
            return;
          }
          if (msg.type === 'input_transcript' && msg.text) {
            setStudentHeard(msg.text);
            return;
          }
          if (msg.type === 'output_transcript' && msg.text) {
            setLiveCaption((prev) => (prev.length > 260 ? msg.text : `${prev} ${msg.text}`.trim()));
            return;
          }
          if (msg.type === 'board_update' && msg.args) {
            const bullets = Array.isArray(msg.args.bullets) ? msg.args.bullets.filter(Boolean) : boardRef.current.bullets;
            applyBoardUpdate(
              {
                title: msg.args.title || boardRef.current.title,
                subtitle: `${subject.name} • استكمال المنهج والمراجعة`,
                bullets,
                sourceNote: msg.args.sourceNote || boardRef.current.sourceNote,
                inCurriculum: true,
              },
              wasInterruptedRef.current
            );
            wasInterruptedRef.current = false;
            return;
          }
          if (msg.type === 'error') {
            setErrorInfo({
              message: msg.message || 'خطأ في الاتصال بالخادم الصوتي',
              code: String(msg.code || 'LIVE_ERROR'),
            });
            setConnState('error');
            return;
          }
          if (msg.type === 'disconnected') {
            setErrorInfo({
              message: msg.reason || 'انقطع الخط الصوتي مع الخادم.',
              code: `WS_${msg.code || 1006}`,
            });
            setConnState('reconnecting');
          }
        } catch {}
      };

      ws.onerror = () => {
        if (!unmountedRef.current) {
          setErrorInfo({
            message: 'تعذر الوصول إلى خادم المكالمة الصوتية المباشرة.',
            code: 'WS_NETWORK_ERROR',
          });
          setConnState('reconnecting');
        }
      };

      ws.onclose = (ev) => {
        if (unmountedRef.current) return;
        stopQueuedAudio();
        if (ev.code !== 1000) {
          setErrorInfo((prev) =>
            prev || {
              message: ev.reason || 'انقطع الاتصال المباشر — جاري إعادة الاتصال تلقائياً.',
              code: `CLOSE_${ev.code || 1006}`,
            }
          );
          setConnState('reconnecting');
          reconnectAttemptRef.current += 1;
          const delay = Math.min(8000, 1200 * Math.pow(1.6, Math.min(reconnectAttemptRef.current, 4)));
          reconnectTimerRef.current = window.setTimeout(() => {
            connectWebSocket();
          }, delay);
        }
      };
    } catch (e: any) {
      setErrorInfo({
        message: e?.message || 'فشل فتح WebSocket',
        code: 'WS_INIT_FAILED',
      });
      setConnState('reconnecting');
    }
  }, [
    activeLineIndex,
    applyBoardUpdate,
    playAudioChunk,
    startOpenMicrophone,
    stopQueuedAudio,
    student.name,
    student.secondStudentName,
    subject.name,
    subjectId,
  ]);

  useEffect(() => {
    unmountedRef.current = false;
    connectWebSocket();
    return () => {
      unmountedRef.current = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (speakingTimerRef.current) window.clearTimeout(speakingTimerRef.current);
      stopQueuedAudio();
      cleanupMedia();
      try {
        wsRef.current?.close(1000, 'Leaving classroom');
      } catch {}
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subjectId]);

  // Load selected page from Offline In-Subject Search directly onto the Smart Whiteboard
  useEffect(() => {
    if (!initialLessonPage) return;
    const targetSubject = getSubjectById(initialLessonPage.subjectId);
    const pageLines = splitPageTextIntoBoardLines(initialLessonPage.pageText);
    const bullets =
      pageLines.length > 0
        ? pageLines
        : [`${initialLessonPage.lesson} — ${initialLessonPage.pageLabel}`];

    setShowOfflineSearch(false);
    applyBoardUpdate({
      title: initialLessonPage.lesson,
      subtitle: `${targetSubject.name} • ${initialLessonPage.fileTitle} • ${initialLessonPage.pageLabel}`,
      bullets,
      sourceNote: `${initialLessonPage.unit} — ${initialLessonPage.pageLabel}`,
      inCurriculum: true,
    });

    const wsOpen = wsRef.current && wsRef.current.readyState === WebSocket.OPEN;
    const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;

    if (wsOpen && !isOfflineNow) {
      setLiveCaption(
        `تم فتح ${initialLessonPage.pageLabel} من «${initialLessonPage.fileTitle}» — الأستاذة سونيا تشرحها الآن.`
      );
      wsRef.current?.send(
        JSON.stringify({
          type: 'text',
          text: `اشرحي لي بالتفصيل باللهجة المصرية البسيطة الصفحة التالية من منهج ${targetSubject.name} (${initialLessonPage.fileTitle} - ${initialLessonPage.unit} - ${initialLessonPage.lesson} - ${initialLessonPage.pageLabel})${
            initialLessonPage.query ? ` مع التركيز على كلمة «${initialLessonPage.query}»` : ''
          }:\n\n${initialLessonPage.pageText}`,
        })
      );
    } else {
      // Offline / disconnected: show the entire page text immediately so student can read it without internet
      setRevealedCount(bullets.length);
      setActiveLineIndex(0);
      setActiveWordIndex(0);
      setLiveCaption(
        `معروض بدون إنترنت: ${initialLessonPage.fileTitle} (${initialLessonPage.pageLabel}). عند عودة الاتصال ستشرحها الأستاذة سونيا بصوتها.`
      );
    }

    onClearInitialLessonPage?.();
  }, [initialLessonPage, applyBoardUpdate, onClearInitialLessonPage]);

  const handleEnableSoundTap = async () => {
    const ok = await unlockAudioPlayback();
    setAudioBlocked(!ok);
    if (ok && wsRef.current && wsRef.current.readyState === WebSocket.OPEN && !isSpeaking) {
      wsRef.current.send(
        JSON.stringify({
          type: 'text',
          text: `أهلاً يا أستاذة سونيا! انا ${student.name} وجاهز أسمع صوتك الآن.`,
        })
      );
    }
  };

  const toggleBreak = () => {
    setIsBreak((prev) => {
      const next = !prev;
      if (next) {
        stopQueuedAudio();
        setIsListening(false);
        setLiveCaption('استراحة قصيرة — اضغط الكوب لمتابعة الحصة مع الأستاذة سونيا.');
      } else {
        setLiveCaption('عدنا للحصة! الخط مفتوح ونكمل من نفس السطر.');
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
      {/* ALL ICONS IN ONE ROYAL TOP BAR — ZERO ICONS OR BUTTONS AT THE BOTTOM */}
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

        {/* مباشر */}
        <div
          className={`luxury-top-pill flex items-center gap-1.5 rounded-full px-2 sm:px-3 py-1.5 text-[10px] font-extrabold border shrink-0 ${
            connState === 'connected'
              ? 'border-[#e6c257]/70 text-white'
              : connState === 'connecting'
              ? 'border-[#e6c257]/70 text-[#f3d77c]'
              : 'border-red-400/80 text-red-200'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              connState === 'connected'
                ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.95)]'
                : connState === 'connecting'
                ? 'bg-[#e6c257]'
                : 'bg-red-400'
            }`}
          />
          <span className="whitespace-nowrap">
            {connState === 'connected'
              ? 'مباشر'
              : connState === 'connecting'
              ? 'اتصال'
              : 'إعادة اتصال'}
          </span>
          <span className="flex items-end gap-[2px] h-2.5" aria-hidden="true">
            {eqHeights.map((h, i) => (
              <span
                key={i}
                className={`w-[2px] rounded-full transition-all duration-75 ${
                  isSpeaking ? 'bg-[#f3d77c]' : 'bg-white/35'
                }`}
                style={{
                  height: isSpeaking
                    ? `${Math.max(25, Math.round(h * (0.35 + voiceLevel * 0.9) * 100))}%`
                    : '30%',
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

      {/* Autoplay Audio Unlock Prompt — ONLY shows when mobile browser suspends audio */}
      {audioBlocked && (
        <div className="shrink-0 mx-2 mb-1.5 z-20">
          <button
            type="button"
            onClick={handleEnableSoundTap}
            className="w-full rounded-xl bg-gradient-to-r from-[#e0b94b] via-[#f3d77c] to-[#d4af37] text-[#0d254c] py-2 px-3 text-[11.5px] font-black flex items-center justify-center gap-1.5 shadow cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
            <span>اضغط هنا لتفعيل صوت الأستاذة سونيا المباشر</span>
          </button>
        </div>
      )}

      {/* Honest Error Strip */}
      {errorInfo && (
        <div className="shrink-0 mx-2 mb-1.5 rounded-xl border border-amber-400/75 bg-red-950/90 px-2.5 py-1.5 text-[10px] font-bold text-amber-100 flex items-center justify-between gap-2 z-20">
          <div className="flex items-center gap-1 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span className="truncate">
              [{errorInfo.code}] {errorInfo.message}
            </span>
          </div>
          <button
            type="button"
            onClick={() => connectWebSocket()}
            className="shrink-0 rounded-lg bg-amber-400/20 border border-amber-300/60 px-2 py-0.5 text-[9.5px] text-amber-200 cursor-pointer"
          >
            إعادة
          </button>
        </div>
      )}

      {/* FULL-HEIGHT SPLIT STAGE (NO BOTTOM FOOTER / NO BOTTOM BUTTONS): RIGHT Static Sonia | LEFT Smart Whiteboard */}
      <main className="flex-1 flex flex-row items-stretch gap-2.5 px-2.5 pb-3 min-h-0">
        {/* RIGHT (~35%): 100% STATIC Royal Portrait of Ustadha Sonia with NEW Face — Zero motion, zero stick */}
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
                  ? 'تشرح الآن'
                  : isListening
                  ? 'الخط مفتوح — تحدث'
                  : connState === 'connected'
                  ? 'جاهزة معاك'
                  : 'جاري الاتصال...'}
              </p>
            </div>
          </div>
        </section>

        {/* LEFT (~65%): Museum-Grade Large Smart Whiteboard — Progressive Numbered Lines */}
        <section className="flex-1 min-w-0 gold-frame-outer p-[3px] rounded-[26px] flex flex-col min-h-0">
          <div className="relative flex-1 rounded-[23px] ivory-parchment-board text-[#0c2246] px-3.5 py-3 sm:px-5 sm:py-4 flex flex-col min-h-0 overflow-hidden">
            <CornerFiligree pos="tl" />
            <CornerFiligree pos="tr" />
            <CornerFiligree pos="bl" />
            <CornerFiligree pos="br" />

            {/* Board Header */}
            <div className="pb-2 mb-2.5 shrink-0 text-right">
              <p className="text-[10px] sm:text-[12px] font-extrabold text-[#1c417a] truncate">
                {board.subtitle}
              </p>
              <h2 className="font-serif text-[19px] sm:text-[26px] font-bold text-[#091d3f] leading-snug mt-0.5 truncate">
                {board.title}
              </h2>
              <div className="gold-divider mt-2" />
            </div>

            {/* Numbered Lines appearing strictly line-by-line with voice */}
            <div className="flex-1 overflow-y-auto space-y-2.5 min-h-0 no-scrollbar pb-2">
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
                    className={`chalk-line rounded-2xl px-2.5 py-2 sm:px-3.5 sm:py-2.5 transition-all duration-300 flex items-start gap-2 ${
                      isActive
                        ? 'bg-[#fef3c7]/85 border-r-[4px] border-[#d4af37] shadow-sm opacity-100'
                        : isDone
                        ? 'bg-transparent opacity-55'
                        : 'opacity-90'
                    }`}
                  >
                    <span
                      className={`shrink-0 text-[15px] sm:text-[19px] font-black leading-tight mt-0.5 min-w-[20px] flex items-center justify-center ${
                        isActive ? 'text-[#c28e1e]' : isDone ? 'text-emerald-700' : 'text-[#c89b3c]'
                      }`}
                    >
                      {isDone ? <Check className="w-4 h-4 stroke-[3]" /> : `${idx + 1}.`}
                    </span>

                    <p
                      className={`text-[14px] sm:text-[19px] leading-[1.55] flex flex-wrap gap-x-1 ${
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

              {board.trickQuestion && revealedCount >= board.bullets.length && (
                <div className="chalk-line mt-2 rounded-2xl bg-amber-100/90 border-[1.5px] border-[#d4af37] p-2.5 text-[12px] sm:text-[15px] font-black text-[#0d254c]">
                  {board.trickQuestion}
                </div>
              )}
            </div>

            {/* Footer inside Whiteboard ONLY — Zero buttons! */}
            <div className="shrink-0 pt-2 mt-1 border-t border-[#d4af37]/55 space-y-1 text-right">
              <p className="text-[11px] sm:text-[13px] font-black text-[#9a6e14] flex items-center justify-between gap-2">
                <span className="truncate">
                  {isListening
                    ? 'سمعاك الآن... تحدث في أي وقت'
                    : pausedMarker
                    ? 'متوقفة عند سؤالك — هكمل من نفس السطر'
                    : 'مستعدون لبداية رحلة التفوق؟'}
                </span>
                <span className="shrink-0 text-[9.5px] font-extrabold text-[#057a55]">حكومي عربي</span>
              </p>

              {liveCaption && (
                <p className="text-[10.5px] sm:text-[12px] font-bold text-[#2f4569] leading-snug line-clamp-3">
                  {liveCaption}
                </p>
              )}

              {studentHeard && (
                <p className="text-[9.5px] font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-0.5 truncate">
                  سمعتك: {studentHeard}
                </p>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* Offline In-Subject Search Modal Overlay (triggered from TOP BAR Search icon) */}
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
