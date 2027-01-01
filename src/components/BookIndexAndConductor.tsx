import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Loader2,
  PauseCircle,
  Play,
  RefreshCw,
  Sparkles,
  Target,
  Trophy,
  XCircle,
} from 'lucide-react';
import {
  ActiveLessonPlan,
  ConductorPhase,
  CurriculumFileRecord,
  LessonAnswerEvaluation,
} from '../types';

// ---------------------------------------------------------------------------
// 1. Owner Library Book Indexing Status Row (inside TeacherOffice book card)
// ---------------------------------------------------------------------------

export const BookIndexStatusRow: React.FC<{
  file: CurriculumFileRecord;
  isActiveIndexing: boolean;
  liveProgressText?: string;
  onStartIndex: (file: CurriculumFileRecord) => void;
  onPauseIndex: (fileId: string) => void;
}> = ({ file, isActiveIndexing, liveProgressText, onStartIndex, onPauseIndex }) => {
  const status = isActiveIndexing ? 'indexing' : file.indexStatus || 'unindexed';
  const indexed = file.indexedPagesCount || 0;
  const total = file.totalPagesCount || 0;
  const lessonsCount = (file.indexLessons || []).length;
  const missingNums = file.missingPageNumbers || [];
  const missingCount = file.missingPagesCount ?? missingNums.length;
  const isPartial = status === 'partial' || (status === 'ready' && missingCount > 0);
  const pct = total > 0 ? Math.min(100, Math.round((indexed / total) * 100)) : 0;

  return (
    <div className="mt-1.5 rounded-xl border border-[#e3d2af] bg-[#fffaf0] p-2 text-[10.5px] space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-1.5 font-extrabold text-[#0d254c]">
          {status === 'ready' && !isPartial ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          ) : isPartial ? (
            <PauseCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          ) : status === 'indexing' ? (
            <Loader2 className="w-3.5 h-3.5 text-[#b98924] animate-spin shrink-0" />
          ) : status === 'paused' ? (
            <PauseCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          ) : (
            <BookOpen className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          <span className="truncate">
            {isPartial
              ? `جاهز ناقص ${missingCount} صفحة (${indexed}/${total || indexed} · ${lessonsCount} درس)`
              : status === 'ready'
                ? `جاهز لسونيا بالكامل ✓ (${indexed} صفحة · ${lessonsCount} درس)`
                : status === 'indexing'
                  ? liveProgressText || `جاري الفهرسة: ص ${indexed} من ${total || '...'}`
                  : status === 'paused'
                    ? `متوقف عند ص ${indexed} من ${total || '?'} (${lessonsCount} درس)${
                        missingCount > 0 ? ` · ناقص ${missingCount}` : ''
                      }`
                    : status === 'error'
                      ? file.indexError || 'فشلت الفهرسة — اضغط إعادة'
                      : 'غير مفهرس صفحة صفحة بعد (اضغط لتعرفه سونيا كله)'}
          </span>
        </div>

        {status === 'indexing' ? (
          <button
            type="button"
            onClick={() => onPauseIndex(file.id)}
            className="shrink-0 rounded-lg border border-amber-400 bg-amber-100 px-2 py-1 text-[10px] font-black text-amber-950 cursor-pointer"
          >
            إيقاف مؤقت
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onStartIndex(file)}
            className={`shrink-0 rounded-lg px-2 py-1 text-[10px] font-black flex items-center gap-1 cursor-pointer ${
              isPartial
                ? 'border border-amber-400 bg-amber-100 text-amber-950'
                : status === 'ready'
                  ? 'border border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'bg-[#0d254c] text-[#f5b82e]'
            }`}
          >
            {isPartial ? (
              <>
                <RefreshCw className="w-3 h-3" />
                <span>إعادة قراءة الناقص ({missingCount})</span>
              </>
            ) : status === 'ready' ? (
              <>
                <RefreshCw className="w-3 h-3" />
                <span>إعادة فهرسة</span>
              </>
            ) : status === 'paused' ? (
              <>
                <Play className="w-3 h-3" />
                <span>استكمال ص {indexed + 1}</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3 h-3" />
                <span>فهرسة صفحة صفحة</span>
              </>
            )}
          </button>
        )}
      </div>

      {missingCount > 0 && missingNums.length > 0 && (
        <p className="text-[9.5px] font-bold text-amber-900 bg-amber-50/90 border border-amber-200 rounded-lg px-2 py-1">
          صفحات ناقصة قراءة: ص {missingNums.slice(0, 15).join('، ')}
          {missingNums.length > 15 ? ` ... (+${missingNums.length - 15})` : ''}
        </p>
      )}

      {(status === 'indexing' || (status === 'paused' && total > 0)) && total > 0 && (
        <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
          <div
            className="h-full rounded-full bg-[#d99714] transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. Sonia-Led Lesson Conductor Card (inside Classroom Whiteboard)
// ---------------------------------------------------------------------------

export const LessonConductorPanel: React.FC<{
  subjectFiles: CurriculumFileRecord[];
  phase: ConductorPhase;
  plan: ActiveLessonPlan | null;
  pointIndex: number;
  assessmentIndex: number;
  lastEval: LessonAnswerEvaluation | null;
  sessionScore: number | null;
  strengths: string[];
  weaknesses: string[];
  personaShortName: string;
  onStartLesson: (file: CurriculumFileRecord, lessonTitle: string) => void;
  onPickOption: (optionText: string) => void;
  onNextLesson: (fileId: string, nextLessonTitle: string) => void;
  onRepeatCurrentPrompt: () => void;
  onExitConductor: () => void;
}> = ({
  subjectFiles,
  phase,
  plan,
  pointIndex,
  assessmentIndex,
  lastEval,
  sessionScore,
  strengths,
  weaknesses,
  personaShortName,
  onStartLesson,
  onPickOption,
  onNextLesson,
  onRepeatCurrentPrompt,
  onExitConductor,
}) => {
  const [pickerOpen, setPickerOpen] = useState(phase === 'idle');
  const [showHint, setShowHint] = useState(false);

  const booksWithLessons = useMemo(() => {
    return subjectFiles.map((f) => {
      const lessons =
        f.indexLessons && f.indexLessons.length > 0
          ? f.indexLessons
          : f.lesson
            ? [f.lesson]
            : [f.title];
      return { file: f, lessons };
    });
  }, [subjectFiles]);

  const nextLessonInfo = useMemo(() => {
    if (!plan) return null;
    const match = booksWithLessons.find((b) => b.file.id === plan.fileId);
    if (!match) return null;
    const curIdx = match.lessons.findIndex((l) => l === plan.lessonTitle);
    if (curIdx >= 0 && curIdx + 1 < match.lessons.length) {
      return { fileId: match.file.id, lessonTitle: match.lessons[curIdx + 1] };
    }
    return null;
  }, [booksWithLessons, plan]);

  if (phase === 'idle') {
    if (subjectFiles.length === 0) return null;
    return (
      <div className="shrink-0 mb-1.5 rounded-2xl border border-[#d4af37]/75 bg-[#0d2546] text-white overflow-hidden">
        <button
          type="button"
          onClick={() => setPickerOpen((v) => !v)}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 text-right cursor-pointer"
        >
          <span className="flex items-center gap-1.5 text-[11px] font-black text-[#f5b82e]">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>ابدأ حصة كاملة تقودها {personaShortName} (شرح + سؤال + تقييم)</span>
          </span>
          {pickerOpen ? <ChevronUp className="w-4 h-4 text-[#f5b82e]" /> : <ChevronDown className="w-4 h-4 text-[#f5b82e]" />}
        </button>

        {pickerOpen && (
          <div className="max-h-36 overflow-y-auto px-2.5 pb-2.5 space-y-1.5 bg-[#081834]/70">
            {booksWithLessons.map(({ file, lessons }) => (
              <div key={file.id} className="rounded-xl border border-white/10 bg-white/5 p-2 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="font-black text-[#fbf0be] truncate">{file.title}</span>
                  <span className="shrink-0 text-[9px] font-bold text-emerald-300">
                    {file.indexStatus === 'ready'
                      ? `مفهرس (${file.indexedPagesCount || 0} ص)`
                      : file.indexStatus === 'indexing' || file.indexStatus === 'paused'
                        ? `وصل ص ${file.indexedPagesCount || 0}/${file.totalPagesCount || '?'}`
                        : 'جزئي / غير مفهرس'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {lessons.slice(0, 12).map((lt) => (
                    <button
                      key={`${file.id}_${lt}`}
                      type="button"
                      onClick={() => {
                        setPickerOpen(false);
                        onStartLesson(file, lt);
                      }}
                      className="rounded-lg bg-[#f5b82e] text-[#0d2546] px-2 py-1 text-[10px] font-black hover:brightness-105 cursor-pointer"
                    >
                      {lt}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (phase === 'loading_plan') {
    return (
      <div className="shrink-0 mb-1.5 rounded-2xl border border-[#d4af37] bg-[#0d2546] px-3 py-2.5 text-[#fbf0be] flex items-center gap-2 text-[11px] font-bold">
        <Loader2 className="w-4 h-4 animate-spin text-[#f5b82e]" />
        <span>جاري تجهيز خطة الدرس الكاملة وأسئلته من الكتاب...</span>
      </div>
    );
  }

  if (!plan) return null;

  const activePoint = plan.points[pointIndex];
  const activeQ = plan.assessmentQuestions[assessmentIndex];
  const difficultyLabel = (d: 'easy' | 'medium' | 'hard') =>
    d === 'easy' ? 'سهل' : d === 'hard' ? 'صعب' : 'متوسط';

  return (
    <div className="shrink-0 mb-1.5 rounded-2xl border-[1.8px] border-[#d4af37] bg-[#0d2546] text-white p-2.5 space-y-2 shadow-sm">
      {/* Header row */}
      <div className="flex items-center justify-between gap-2 text-[10px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Target className="w-3.5 h-3.5 text-[#f5b82e] shrink-0" />
          <span className="font-black text-[#fbf0be] truncate">{plan.lessonTitle}</span>
          <span className="shrink-0 rounded-md bg-white/10 px-1.5 py-0.5 font-bold text-[#f8d77a]">
            {phase === 'awaiting_assessment_answer'
              ? `تقييم ${assessmentIndex + 1}/${plan.assessmentQuestions.length}`
              : phase === 'awaiting_student_summary'
                ? 'تلخيص ختامي'
                : phase === 'completed'
                  ? 'انتهى الدرس ✓'
                  : `نقطة ${Math.min(pointIndex + 1, plan.points.length)}/${plan.points.length}`}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {phase !== 'completed' && (
            <button
              type="button"
              onClick={onRepeatCurrentPrompt}
              className="rounded-lg bg-white/10 px-1.5 py-0.5 text-[9.5px] font-bold text-[#f8d77a] cursor-pointer"
            >
              كمّل الخطة
            </button>
          )}
          <button
            type="button"
            onClick={onExitConductor}
            className="text-[9.5px] font-bold text-white/70 hover:text-white cursor-pointer"
          >
            خروج
          </button>
        </div>
      </div>

      {/* Progress dots */}
      <div className="flex gap-1">
        {plan.points.map((_, i) => (
          <div
            key={i}
            className={`h-1.5 flex-1 rounded-full ${
              phase === 'awaiting_assessment_answer' ||
              phase === 'awaiting_student_summary' ||
              phase === 'completed' ||
              i < pointIndex
                ? 'bg-emerald-400'
                : i === pointIndex
                  ? 'bg-[#f5b82e]'
                  : 'bg-white/20'
            }`}
          />
        ))}
      </div>

      {/* Latest evaluation feedback strip */}
      {lastEval && (
        <div
          className={`rounded-xl px-2.5 py-1.5 text-[10.5px] leading-snug space-y-0.5 ${
            lastEval.verdict === 'correct'
              ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-100'
              : lastEval.verdict === 'partial'
                ? 'bg-amber-500/20 border border-amber-400/50 text-amber-100'
                : 'bg-rose-500/20 border border-rose-400/50 text-rose-100'
          }`}
        >
          <div className="flex items-center justify-between font-black">
            <span className="flex items-center gap-1">
              {lastEval.verdict === 'correct' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-rose-300" />
              )}
              {lastEval.verdict === 'correct' ? 'صح!' : lastEval.verdict === 'partial' ? 'نص صح!' : 'لسه محتاجة تثبيت'} · {lastEval.score}%
            </span>
            <span className="text-[9.5px] opacity-90">
              ذكاء {lastEval.intelligenceScore} · فهم {lastEval.understandingScore} · حفظ {lastEval.memoryScore}
            </span>
          </div>
          <p className="font-semibold">{lastEval.reasonArabic}</p>
        </div>
      )}

      {/* Active step body */}
      {(phase === 'awaiting_point_answer' || phase === 'awaiting_reteach_answer') && activePoint && (
        <div className="space-y-1 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-black text-[#f5b82e] truncate">
              {activePoint.sourceLabel}
            </span>
            <button
              type="button"
              onClick={() => setShowHint((v) => !v)}
              className="flex items-center gap-0.5 text-[9.5px] text-white/80 underline cursor-pointer shrink-0"
            >
              <HelpCircle className="w-3 h-3" />
              تلميح
            </button>
          </div>
          <p className="font-bold text-white leading-snug">{activePoint.checkQuestion}</p>
          {showHint && <p className="text-[10px] text-[#f8d77a]">تلميح: {activePoint.hint}</p>}
        </div>
      )}

      {phase === 'awaiting_assessment_answer' && activeQ && (
        <div className="space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="font-black text-[#f5b82e]">
              {activeQ.numberLabel} · {activeQ.sourceLabel}
            </span>
            <span className="rounded-md bg-[#f5b82e]/20 px-1.5 py-0.5 font-bold text-[#f8d77a]">
              {difficultyLabel(activeQ.difficulty)}
            </span>
          </div>
          <p className="font-bold text-white leading-snug">{activeQ.question}</p>
          {activeQ.options && activeQ.options.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-0.5">
              {activeQ.options.map((opt, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onPickOption(opt)}
                  className="rounded-lg border border-[#e6c257]/60 bg-white/10 hover:bg-[#f5b82e] hover:text-[#0d2546] px-2 py-1 text-right text-[10.5px] font-bold transition cursor-pointer"
                >
                  {opt}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {phase === 'awaiting_student_summary' && (
        <p className="text-[11px] font-bold text-[#fbf0be] leading-snug">
          {plan.finalSummaryPrompt} (جاوب بالصوت أو الكتابة بالأسفل)
        </p>
      )}

      {phase === 'completed' && (
        <div className="space-y-1.5 text-[10.5px]">
          <div className="flex items-center gap-1.5 font-black text-emerald-300">
            <Trophy className="w-4 h-4" />
            <span>درجة الحصة الكاملة: {sessionScore ?? 100}% — التقرير اتحفظ في حسابك!</span>
          </div>
          {strengths.length > 0 && (
            <p className="text-emerald-100">نقط القوة: {strengths.slice(0, 3).join('، ')}</p>
          )}
          {weaknesses.length > 0 && (
            <p className="text-amber-200">للمراجعة (بدفتر الغلطات): {weaknesses.slice(0, 3).join('، ')}</p>
          )}
          {nextLessonInfo && (
            <button
              type="button"
              onClick={() => onNextLesson(nextLessonInfo.fileId, nextLessonInfo.lessonTitle)}
              className="mt-1 inline-flex items-center gap-1 rounded-xl bg-[#f5b82e] text-[#0d2546] px-3 py-1.5 text-[11px] font-black cursor-pointer"
            >
              <span>ابدأ الدرس اللي بعده: {nextLessonInfo.lessonTitle}</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
