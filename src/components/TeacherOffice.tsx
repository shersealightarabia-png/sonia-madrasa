import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowRight,
  X,
  Users,
  BookOpen,
  Upload,
  Mic,
  ClipboardList,
  Award,
  Settings,
  Plus,
  CheckCircle2,
  Clock,
  FileText,
  Trash2,
  Download,
  AlertCircle,
  Brain,
  Eye,
  BookmarkCheck,
  LogOut,
  Play,
  Search,
  Mail,
  Copy,
} from 'lucide-react';
import {
  OfficeTab,
  StudentProfile,
  SubjectId,
  CurriculumFileRecord,
  CurriculumFileType,
  LessonPageContext,
  QuizAttempt,
  QuizQuestion,
  HomeworkItem,
  PronunciationLog,
  SessionReport,
  SkillMastery,
  AnswerRecord,
  AnswerOutcome,
} from '../types';
import {
  GOVERNMENT_SUBJECTS,
  MARKET_SERIES,
  FILE_TYPES,
  CURRICULUM_PLAN_SLOTS,
  CurriculumPlanSlot,
  PRONUNCIATION_SENTENCES,
  COMMERCIAL_SERIES_SET,
  getSubjectById,
  isSlotFulfilled,
} from '../data/curriculumData';
import { BatchCurriculumDownloader, AddCurriculumFileResult } from './BatchCurriculumDownloader';
import { OfflineSubjectSearch } from './OfflineSubjectSearch';
import {
  buildParentMailtoUrl,
  buildReportPlainText,
  formatDurationArabic,
} from '../lib/reportUtils';
import { resolveBackendBaseUrl } from '../lib/koreVoiceClient';
import {
  buildAdaptiveQuestions,
  computePointsForOutcome,
  computeScoreForOutcome,
  computeStarsFromPercent,
  makeSkillKey,
  normalizePhrasingKey,
  pickEncouragementFeedback,
} from '../lib/adaptiveEngine';

interface TeacherOfficeProps {
  initialTab: OfficeTab;
  student: StudentProfile;
  selectedSubjectId: SubjectId;
  curriculumFiles: CurriculumFileRecord[];
  quizzes: QuizAttempt[];
  homework: HomeworkItem[];
  pronunciationLogs: PronunciationLog[];
  sessionReports: SessionReport[];
  parentInboxReports?: SessionReport[];
  skills?: SkillMastery[];
  isFirebaseUser: boolean;
  isOwner?: boolean;
  onClose: () => void;
  onBack: () => void;
  onSelectSubject: (id: SubjectId, enterClass?: boolean) => void;
  onUpdateSecondStudent: (name: string) => Promise<void>;
  onAddCurriculumFile: (
    data: Omit<CurriculumFileRecord, 'id' | 'ownerId' | 'createdAt' | 'downloadUrl' | 'storagePath' | 'savedInFirebase'>,
    rawFile: File | null,
    fallbackDownloadUrl?: string
  ) => Promise<AddCurriculumFileResult | void>;
  onDeleteCurriculumFile: (file: CurriculumFileRecord) => Promise<void>;
  onSaveQuizAttempt: (attempt: Omit<QuizAttempt, 'id' | 'createdAt'>) => Promise<void>;
  onRecordAnswer?: (answer: Omit<AnswerRecord, 'id' | 'createdAt' | 'syncedToFirestore'>) => Promise<SkillMastery>;
  onAddHomework: (item: Omit<HomeworkItem, 'id' | 'createdAt'>) => Promise<void>;
  onToggleHomework: (id: string, completed: boolean, answer?: string) => Promise<void>;
  onSavePronunciationLog: (log: Omit<PronunciationLog, 'id' | 'createdAt'>) => Promise<void>;
  onInstallPWA: () => void;
  onSignOut: () => Promise<void>;
  onExplainPage: (lesson: LessonPageContext) => void;
}

const OFFICE_TABS: { id: OfficeTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'subjects', label: 'المواد والتحدي', icon: Users },
  { id: 'plan', label: 'منهج 2 إعدادي', icon: BookOpen },
  { id: 'library', label: 'المكتبة', icon: Upload },
  { id: 'search', label: 'بحث بدون نت', icon: Search },
  { id: 'exam', label: 'امتحان ونطق', icon: Mic },
  { id: 'homework', label: 'الواجبات', icon: ClipboardList },
  { id: 'reports', label: 'التقارير', icon: Award },
  { id: 'settings', label: 'الإعدادات', icon: Settings },
];

export const TeacherOffice: React.FC<TeacherOfficeProps> = ({
  initialTab,
  student,
  selectedSubjectId,
  curriculumFiles,
  quizzes,
  homework,
  pronunciationLogs,
  sessionReports,
  parentInboxReports = [],
  skills = [],
  isFirebaseUser,
  isOwner = false,
  onClose,
  onBack,
  onSelectSubject,
  onUpdateSecondStudent,
  onAddCurriculumFile,
  onDeleteCurriculumFile,
  onSaveQuizAttempt,
  onRecordAnswer,
  onAddHomework,
  onToggleHomework,
  onSavePronunciationLog,
  onInstallPWA,
  onSignOut,
  onExplainPage,
}) => {
  const visibleTabs = isOwner
    ? OFFICE_TABS
    : OFFICE_TABS.filter((t) => t.id !== 'plan' && t.id !== 'library');
  const sanitizeTab = (tab: OfficeTab): OfficeTab =>
    !isOwner && (tab === 'plan' || tab === 'library') ? 'subjects' : tab;

  const [activeTab, setActiveTab] = useState<OfficeTab>(() => sanitizeTab(initialTab));
  const currentSubject = getSubjectById(selectedSubjectId);

  useEffect(() => {
    setActiveTab(sanitizeTab(initialTab));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab, isOwner]);

  // Challenge / Second Student state
  const [addingSecond, setAddingSecond] = useState(false);
  const [secondNameInput, setSecondNameInput] = useState(student.secondStudentName || '');

  // Library Upload state
  const [libTitle, setLibTitle] = useState('');
  const [libSubject, setLibSubject] = useState<SubjectId>(selectedSubjectId);
  const [libType, setLibType] = useState<CurriculumFileType>('مذكرة شرح');
  const [libTerm, setLibTerm] = useState<'term1' | 'term2'>('term1');
  const [libSeries, setLibSeries] = useState<string>('كتاب الوزارة');
  const [libUnit, setLibUnit] = useState('');
  const [libLesson, setLibLesson] = useState('');
  const [libPages, setLibPages] = useState('');
  const [libText, setLibText] = useState('');
  const [libFile, setLibFile] = useState<File | null>(null);
  const [libSaving, setLibSaving] = useState(false);
  const [libMessage, setLibMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Adaptive Exam state
  const [examCount, setExamCount] = useState<number>(5);
  const [examLoading, setExamLoading] = useState(false);
  const [examError, setExamError] = useState<string | null>(null);
  const [examTitle, setExamTitle] = useState('');
  const [examQuestions, setExamQuestions] = useState<QuizQuestion[]>([]);
  const [examReasons, setExamReasons] = useState<Array<{ skillLabel: string; reason: string }>>([]);
  const [examStepIdx, setExamStepIdx] = useState(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [questionAttempts, setQuestionAttempts] = useState<Record<number, number>>({});
  const [questionScores, setQuestionScores] = useState<Record<number, number>>({});
  const [questionOutcomes, setQuestionOutcomes] = useState<Record<number, AnswerOutcome>>({});
  const [questionPointsEarned, setQuestionPointsEarned] = useState<number>(0);
  const [questionStartedAt, setQuestionStartedAt] = useState<number>(Date.now());
  const [activeFeedback, setActiveFeedback] = useState<{
    outcome: AnswerOutcome;
    slogan: string;
    message: string;
    extra: string;
    points: number;
    allowRetry: boolean;
  } | null>(null);
  const [examStartedAt, setExamStartedAt] = useState<number | null>(null);
  const [examSeconds, setExamSeconds] = useState(0);
  const [examResult, setExamResult] = useState<Omit<QuizAttempt, 'id' | 'createdAt'> | null>(null);

  // Pronunciation state
  const [sentenceIdx, setSentenceIdx] = useState(0);
  const [listening, setListening] = useState(false);
  const [pronError, setPronError] = useState<string | null>(null);
  const [pronFeedback, setPronFeedback] = useState<{
    spokenText: string;
    accuracyPercent: number;
    feedback: string;
  } | null>(null);
  const recognitionRef = useRef<any>(null);

  // Homework state
  const [hwTitle, setHwTitle] = useState('');
  const [hwInstructions, setHwInstructions] = useState('');
  const [hwSubject, setHwSubject] = useState<SubjectId>(selectedSubjectId);
  const [copiedReportId, setCopiedReportId] = useState<string | null>(null);

  // Exam Timer
  useEffect(() => {
    if (!examStartedAt || examResult) return;
    const id = window.setInterval(() => {
      setExamSeconds(Math.floor((Date.now() - examStartedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [examStartedAt, examResult]);

  // Curriculum real stats
  const indexedSubjectIds = new Set(curriculumFiles.map((f) => f.subjectId));
  const term1Count = curriculumFiles.filter((f) => f.term === 'term1').length;
  const term2Count = curriculumFiles.filter((f) => f.term === 'term2').length;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setLibFile(file);
    if (file && !libTitle) {
      setLibTitle(file.name.replace(/\.[^.]+$/, ''));
    }
    if (file && (file.type.startsWith('text/') || /\.(txt|md)$/i.test(file.name))) {
      try {
        const text = await file.text();
        setLibText(text.slice(0, 150000));
      } catch {}
    }
  };

  const handleSaveFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!libTitle.trim()) {
      setLibMessage({ type: 'err', text: 'اكتب اسم الكتاب أو المذكرة أولاً' });
      return;
    }
    setLibSaving(true);
    setLibMessage(null);
    try {
      const res = await onAddCurriculumFile(
        {
          title: libTitle.trim(),
          subjectId: libSubject,
          term: libTerm,
          unit: libUnit.trim() || 'الوحدة الأولى',
          lesson: libLesson.trim() || 'الدرس الأول',
          pageRange: libPages.trim() || '-',
          fileType: libType,
          series: libSeries,
          contentText: libText.trim(),
          fileName: libFile?.name || `${libTitle.trim()}.txt`,
          fileSize: libFile ? `${(libFile.size / (1024 * 1024)).toFixed(2)} MB` : `${Math.max(1, Math.round(libText.length / 1024))} KB`,
        },
        libFile
      );
      setLibTitle('');
      setLibUnit('');
      setLibLesson('');
      setLibPages('');
      setLibText('');
      setLibFile(null);
      setLibMessage({
        type: 'ok',
        text: res?.storageNote
          ? `تم حفظ الفهرس في Firestore مجاناً ✅ — ${res.storageNote}`
          : isFirebaseUser
          ? 'تم رفع وفهرسة الملف في Firebase بنجاح ✅'
          : 'تم حفظ وفهرسة الملف محلياً (سجّل بـ Google لمزامنته على Firebase)',
      });
    } catch (err: any) {
      setLibMessage({ type: 'err', text: err?.message || 'حدث خطأ أثناء رفع الملف' });
    } finally {
      setLibSaving(false);
    }
  };

  const handleStartExam = async () => {
    setExamError(null);
    setExamResult(null);
    setExamQuestions([]);
    setExamReasons([]);
    setExamStepIdx(0);
    setSelectedOption(null);
    setQuestionAttempts({});
    setQuestionScores({});
    setQuestionOutcomes({});
    setQuestionPointsEarned(0);
    setActiveFeedback(null);

    const subFiles = curriculumFiles.filter((f) => f.subjectId === selectedSubjectId);
    const context = subFiles.map((f) => `[${f.title}]\n${f.contentText}`).join('\n\n').trim();

    if (context.length < 25) {
      setExamError(
        `لا توجد ملفات مفهرسة بها نص لمادة ${currentSubject.name} بعد. حمّل المادة أو ارفع نص الدرس أولاً لإنشاء اختبار تكيفي من المنهج.`
      );
      return;
    }

    setExamLoading(true);
    try {
      const adaptiveQuiz = buildAdaptiveQuestions({
        subjectId: selectedSubjectId,
        curriculumFiles,
        skills,
        count: examCount,
      });
      if (!adaptiveQuiz || adaptiveQuiz.questions.length === 0) {
        setExamError(
          `لا توجد صفحات مفهرسة كافية لمادة ${currentSubject.name} لإنشاء اختبار الآن.`
        );
        return;
      }
      setExamTitle(adaptiveQuiz.title);
      setExamQuestions(adaptiveQuiz.questions);
      setExamReasons(adaptiveQuiz.prioritizedSkills);
      const now = Date.now();
      setExamStartedAt(now);
      setQuestionStartedAt(now);
      setExamSeconds(0);
    } catch (err: any) {
      setExamError(err?.message || 'تعذر إنشاء الاختبار التكيفي');
    } finally {
      setExamLoading(false);
    }
  };

  const handleCheckCurrentAnswer = async () => {
    const q = examQuestions[examStepIdx];
    if (!q || selectedOption === null) return;

    const attempts = (questionAttempts[examStepIdx] || 0) + 1;
    const elapsedSec = Math.max(1, Math.round((Date.now() - questionStartedAt) / 1000));

    let outcome: AnswerOutcome = 'wrong';
    if (selectedOption === q.correctIndex) outcome = 'correct';
    else if (q.partialOptionIndex !== undefined && selectedOption === q.partialOptionIndex) {
      outcome = 'partial';
    }

    const pts = computePointsForOutcome(outcome, attempts);
    const qScore = computeScoreForOutcome(outcome, attempts);
    const stars = computeStarsFromPercent(qScore);
    const fb = pickEncouragementFeedback(outcome, {
      seedIndex: examStepIdx + attempts + Date.now() % 5,
      hint: q.hint,
      missingPart: q.missingPart,
      attempts,
    });

    setQuestionAttempts((p) => ({ ...p, [examStepIdx]: attempts }));
    setQuestionScores((p) => ({ ...p, [examStepIdx]: Math.max(p[examStepIdx] ?? 0, qScore) }));
    setQuestionOutcomes((p) => ({ ...p, [examStepIdx]: outcome }));
    setQuestionPointsEarned((p) => p + pts);

    setActiveFeedback({
      outcome,
      slogan: fb.slogan,
      message: fb.message,
      extra: fb.extra,
      points: pts,
      allowRetry: outcome !== 'correct' && attempts < 2,
    });

    if (onRecordAnswer) {
      const term = q.term || 'term1';
      const unit = q.unit || 'الوحدة الأولى';
      const lesson = q.lesson || currentSubject.name;
      const skillLabel = q.skillLabel || lesson;
      const skillKey = q.skillKey || makeSkillKey(selectedSubjectId, term, unit, lesson, skillLabel);
      await onRecordAnswer({
        subjectId: selectedSubjectId,
        term,
        unit,
        lesson,
        skillKey,
        skillLabel,
        questionText: q.question,
        phrasingKey: q.phrasingKey || normalizePhrasingKey(q.question),
        studentAnswer: q.options[selectedOption] || '',
        correctAnswer: q.options[q.correctIndex] || '',
        outcome,
        scoreEarned: qScore,
        pointsEarned: pts,
        starsEarned: stars,
        durationSeconds: elapsedSec,
        attempts,
        hintUsed: attempts > 1 || outcome === 'wrong',
      });
    }
  };

  const handleRetryCurrentQuestion = () => {
    setSelectedOption(null);
    setActiveFeedback(null);
    setQuestionStartedAt(Date.now());
  };

  const handleAdvanceOrFinishExam = async () => {
    if (examStepIdx + 1 < examQuestions.length) {
      setExamStepIdx((i) => i + 1);
      setSelectedOption(null);
      setActiveFeedback(null);
      setQuestionStartedAt(Date.now());
      return;
    }

    // Finish exam & compute final score, stars (1-5), points, and cognitive scores
    const total = examQuestions.length;
    let scoreSum = 0;
    let correctCount = 0;
    const skillStats = {
      intelligence: { total: 0, sum: 0 },
      memory: { total: 0, sum: 0 },
      focus: { total: 0, sum: 0 },
    };

    examQuestions.forEach((q, idx) => {
      const sc = questionScores[idx] ?? 0;
      scoreSum += sc;
      if (questionOutcomes[idx] === 'correct') correctCount += 1;
      const s = skillStats[q.skill] || skillStats.intelligence;
      s.total += 1;
      s.sum += sc;
    });

    const scorePercent = Math.round(scoreSum / total);
    const starsEarned = computeStarsFromPercent(scorePercent);
    const attempt: Omit<QuizAttempt, 'id' | 'createdAt'> = {
      subjectId: selectedSubjectId,
      title: examTitle,
      totalQuestions: total,
      correctCount,
      scorePercent,
      starsEarned,
      pointsEarned: questionPointsEarned,
      intelligenceScore: skillStats.intelligence.total
        ? Math.round(skillStats.intelligence.sum / skillStats.intelligence.total)
        : scorePercent,
      memoryScore: skillStats.memory.total
        ? Math.round(skillStats.memory.sum / skillStats.memory.total)
        : scorePercent,
      focusScore: skillStats.focus.total
        ? Math.round(skillStats.focus.sum / skillStats.focus.total)
        : scorePercent,
      durationSeconds: Math.max(1, examSeconds),
      quizType: 'timed',
    };

    setExamResult(attempt);
    await onSaveQuizAttempt(attempt);
  };

  const handleStartPronunciation = () => {
    setPronError(null);
    setPronFeedback(null);
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setPronError('المتصفح لا يدعم التعرف على الصوت (SpeechRecognition). جرّب Google Chrome على الموبايل.');
      return;
    }

    const rec = new SpeechRec();
    rec.lang = 'ar-EG';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    recognitionRef.current = rec;
    setListening(true);

    rec.onresult = async (ev: any) => {
      const spokenText = ev.results?.[0]?.[0]?.transcript || '';
      setListening(false);
      const target = PRONUNCIATION_SENTENCES[sentenceIdx];
      try {
        const resp = await fetch(`${resolveBackendBaseUrl()}/api/sonia-pronunciation`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetSentence: target, spokenText }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          setPronError(`[${data.code || resp.status}] ${data.error}`);
          return;
        }
        const res = {
          spokenText,
          accuracyPercent: Number(data.accuracyPercent) || 0,
          feedback: data.feedback || '',
        };
        setPronFeedback(res);
        await onSavePronunciationLog({
          targetSentence: target,
          spokenText,
          accuracyPercent: res.accuracyPercent,
          feedback: res.feedback,
        });
      } catch (err: any) {
        setPronError(err?.message || 'تعذر تقييم النطق حالياً');
      }
    };

    rec.onerror = (ev: any) => {
      setListening(false);
      setPronError(`تعذر التقاط الصوت (${ev?.error || 'error'}). تأكد من السماح بالميكروفون.`);
    };

    rec.onend = () => setListening(false);
    rec.start();
  };

  // Real Report Aggregates (NO fake numbers!)
  const realAvg =
    quizzes.length > 0 ? Math.round(quizzes.reduce((s, q) => s + q.scorePercent, 0) / quizzes.length) : null;
  const realIntel =
    quizzes.length > 0 ? Math.round(quizzes.reduce((s, q) => s + q.intelligenceScore, 0) / quizzes.length) : null;
  const realMemory =
    quizzes.length > 0 ? Math.round(quizzes.reduce((s, q) => s + q.memoryScore, 0) / quizzes.length) : null;
  const realFocus =
    quizzes.length > 0 ? Math.round(quizzes.reduce((s, q) => s + q.focusScore, 0) / quizzes.length) : null;

  return (
    <div className="min-h-[100dvh] w-full max-w-md mx-auto bg-white flex flex-col shadow-2xl overflow-x-hidden" dir="rtl">
      {/* Navy Diamond Header — Exact Match */}
      <header className="navy-diamond-bg px-3 py-3 border-b-2 border-[#d4af37] shrink-0">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-1 rounded-full border border-[#e0b94b] bg-[#081834]/85 px-3 py-1.5 text-xs font-extrabold text-[#f3d77c] cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            <span>رجوع</span>
          </button>

          <div className="flex-1 text-center min-w-0">
            <h1 className="text-[16px] font-black text-[#f3d77c] leading-tight">
              {isOwner ? 'مكتب المعلمة سونيا' : 'اختباراتي وتقاريري'}
            </h1>
            <p className="text-[10.5px] font-semibold text-white/80 truncate">
              {student.name} · {student.grade} · {student.schoolName || 'حكومي عربي'}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Scrollable Emerald Pill Tabs Bar */}
      <nav className="shrink-0 bg-white border-b border-slate-200 px-2 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold transition cursor-pointer ${
                isActive
                  ? 'bg-[#057a55] text-white shadow-sm'
                  : 'bg-slate-50 text-[#0d254c] hover:bg-slate-100 border border-slate-200/80'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span className="whitespace-nowrap">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Tab Body */}
      <main className="flex-1 overflow-y-auto p-3.5 space-y-4 bg-[#fcfcfa] pb-24">
        {/* TAB 1: المواد والتحدي */}
        {activeTab === 'subjects' && (
          <>
            <section className="space-y-2.5">
              <h2 className="text-[15px] font-black text-[#0d254c]">تبديل المادة في نفس الحصة</h2>
              <div className="grid grid-cols-2 gap-2.5">
                {GOVERNMENT_SUBJECTS.map((sub) => {
                  const isSelected = sub.id === selectedSubjectId;
                  const isWeak = sub.id === student.weakSubject;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => onSelectSubject(sub.id, true)}
                      className={`rounded-2xl px-3 py-3.5 text-center border transition cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                        isSelected
                          ? 'bg-[#057a55] text-white border-[#046c4e] shadow-md'
                          : 'bg-white text-[#0d254c] border-slate-200 hover:border-[#057a55]/60'
                      }`}
                    >
                      <span className="text-[13px] font-black">{sub.name}</span>
                      {isWeak && (
                        <span
                          className={`text-[9.5px] font-bold ${
                            isSelected ? 'text-amber-200' : 'text-[#c45b16]'
                          }`}
                        >
                          مادة تحتاج تقوية
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            <hr className="border-slate-200" />

            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-black text-[#0d254c]">وضع التلميذين والتحدي</h2>
                <button
                  type="button"
                  onClick={() => setAddingSecond((v) => !v)}
                  className="text-xs font-extrabold text-[#057a55] flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة طالب ثانٍ</span>
                </button>
              </div>

              {addingSecond && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await onUpdateSecondStudent(secondNameInput.trim());
                    setAddingSecond(false);
                  }}
                  className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-2xl p-2.5"
                >
                  <input
                    type="text"
                    value={secondNameInput}
                    onChange={(e) => setSecondNameInput(e.target.value)}
                    placeholder="اكتب اسم الطالب الثاني..."
                    className="flex-1 bg-white border border-emerald-300 rounded-xl px-2.5 py-1.5 text-xs font-bold text-[#0d254c]"
                  />
                  <button
                    type="submit"
                    className="bg-[#057a55] text-white rounded-xl px-3 py-1.5 text-xs font-black cursor-pointer"
                  >
                    حفظ
                  </button>
                </form>
              )}

              <div className="rounded-2xl border-2 border-[#057a55]/45 bg-emerald-50/70 px-3.5 py-3 flex items-center justify-between">
                <div>
                  <p className="text-sm font-black text-[#0d254c]">{student.name}</p>
                  <p className="text-[11px] font-semibold text-slate-600">
                    {student.grade} · {student.totalStars || 0} نجمة
                  </p>
                </div>
                <span className="text-xs font-black text-[#057a55]">نشط</span>
              </div>

              {student.secondStudentName && (
                <div className="rounded-2xl border border-[#e0b94b] bg-[#fdf9ec] px-3.5 py-3 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-black text-[#0d254c]">{student.secondStudentName}</p>
                    <p className="text-[11px] font-semibold text-slate-600">
                      {student.grade} · {student.secondStudentStars || 0} نجمة
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateSecondStudent('')}
                    className="text-[11px] font-bold text-red-600 cursor-pointer"
                  >
                    إزالة
                  </button>
                </div>
              )}
            </section>
          </>
        )}

        {/* TAB 2: منهج 2 إعدادي (خطة الرفع والفهرسة) */}
        {/* TAB 2: خطة رفع وفهرسة المنهج (OWNER ONLY) */}
        {isOwner && activeTab === 'plan' && (
          <section className="space-y-3">
            <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <h2 className="text-[16px] font-black text-[#0d254c]">
                خطة الصف الثاني الإعدادي (2026/2027)
              </h2>
              <p className="text-xs font-semibold text-slate-600 leading-relaxed">
                مسار الحفظ على Firebase Storage:{' '}
                <code className="bg-slate-100 rounded px-1.5 py-0.5 text-[11px] text-[#0d254c]" dir="ltr">
                  /curriculum/prep_2
                </code>{' '}
                والفهرس على{' '}
                <code className="bg-slate-100 rounded px-1.5 py-0.5 text-[11px] text-[#0d254c]" dir="ltr">
                  curriculum_files
                </code>
                . الأستاذة سونيا تجاوب وتختبر من الملفات المرفوعة والمفهرسة فقط دون اختراع أي معلومة.
              </p>

              <div className="rounded-2xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs font-bold text-[#0d254c] text-center">
                سلاسل السوق المطلوبة: {MARKET_SERIES.slice(1, 8).join(' · ')}
              </div>

              <div className="grid grid-cols-3 gap-2 text-center pt-1">
                <div className="rounded-2xl bg-slate-50 border border-slate-200 py-2">
                  <p className="text-[10px] font-bold text-slate-500">المواد المفهرسة</p>
                  <p className="text-sm font-black text-[#0d254c]">
                    {indexedSubjectIds.size} / {GOVERNMENT_SUBJECTS.length}
                  </p>
                </div>
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 py-2">
                  <p className="text-[10px] font-bold text-emerald-700">ملفات مرفوعة</p>
                  <p className="text-sm font-black text-[#057a55]">
                    {curriculumFiles.length} / {CURRICULUM_PLAN_SLOTS.length}
                  </p>
                </div>
                <div className="rounded-2xl bg-amber-50 border border-amber-200 py-2">
                  <p className="text-[10px] font-bold text-amber-800">جاهز ترم 1 / 2</p>
                  <p className="text-sm font-black text-[#0d254c]">
                    {term1Count} / {term2Count}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveTab('library')}
                className="w-full rounded-2xl bg-[#057a55] hover:bg-[#046c4e] text-white py-2.5 text-xs font-black flex items-center justify-center gap-2 shadow cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                <span>الذهاب لرفع ملف يدوي في المكتبة</span>
              </button>
            </div>

            {/* Single One-Click Automated Download All Pipeline */}
            <BatchCurriculumDownloader
              curriculumFiles={curriculumFiles}
              isFirebaseUser={isFirebaseUser}
              onAddCurriculumFile={onAddCurriculumFile}
              onManualUploadSlot={(slot: CurriculumPlanSlot) => {
                setLibSubject(slot.subjectId);
                setLibTerm(slot.term);
                setLibType(slot.fileType);
                setLibSeries(slot.series);
                setLibUnit(slot.unit);
                setLibLesson(slot.lesson);
                setLibTitle(slot.label);
                setActiveTab('library');
              }}
            />

            {/* Real Checklist: What's uploaded vs Missing */}
            <div className="rounded-3xl border border-slate-200 bg-white p-3.5 shadow-sm space-y-2">
              <h3 className="text-sm font-black text-[#0d254c]">متابعة الملفات (المرفوع والناقص)</h3>
              <div className="space-y-1.5 max-h-[320px] overflow-y-auto pr-0.5">
                {CURRICULUM_PLAN_SLOTS.map((slot) => {
                  const found = isSlotFulfilled(slot, curriculumFiles);
                  const isCommercialManual = COMMERCIAL_SERIES_SET.has(slot.series);
                  return (
                    <div
                      key={slot.id}
                      className={`rounded-xl px-3 py-2 border flex items-center justify-between gap-2 text-xs ${
                        found
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {found ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                        )}
                        <span className="font-bold truncate">
                          {slot.label}
                          {!found && isCommercialManual ? ' (رفع يدوي)' : ''}
                        </span>
                      </div>
                      {!found && (
                        <button
                          type="button"
                          onClick={() => {
                            setLibSubject(slot.subjectId);
                            setLibTerm(slot.term);
                            setLibType(slot.fileType);
                            setLibSeries(slot.series);
                            setLibUnit(slot.unit);
                            setLibLesson(slot.lesson);
                            setLibTitle(slot.label);
                            setActiveTab('library');
                          }}
                          className="shrink-0 text-[10px] font-black text-[#057a55] bg-white border border-[#057a55]/40 rounded-lg px-2 py-0.5 cursor-pointer"
                        >
                          رفع
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* TAB 3: المكتبة (تحميل الكل تلقائياً + رفع كتاب أو ملخص يدوياً) (OWNER ONLY) */}
        {isOwner && activeTab === 'library' && (
          <section className="space-y-3">
            <BatchCurriculumDownloader
              curriculumFiles={curriculumFiles}
              isFirebaseUser={isFirebaseUser}
              onAddCurriculumFile={onAddCurriculumFile}
              onManualUploadSlot={(slot: CurriculumPlanSlot) => {
                setLibSubject(slot.subjectId);
                setLibTerm(slot.term);
                setLibType(slot.fileType);
                setLibSeries(slot.series);
                setLibUnit(slot.unit);
                setLibLesson(slot.lesson);
                setLibTitle(slot.label);
              }}
            />

            <form
              onSubmit={handleSaveFile}
              className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
            >
              <h2 className="text-[16px] font-black text-[#0d254c]">
                رفع كتاب أو ملخص أو مذكرة إلى Firebase Storage
              </h2>

              {libMessage && (
                <div
                  className={`rounded-xl px-3 py-2 text-xs font-bold flex items-center gap-1.5 border ${
                    libMessage.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {libMessage.type === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{libMessage.text}</span>
                </div>
              )}

              <input
                type="text"
                value={libTitle}
                onChange={(e) => setLibTitle(e.target.value)}
                placeholder="اسم الكتاب أو المذكرة (مثال: مذكرة النحو - الفصل الأول)"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-[#0d254c] focus:outline-none focus:ring-2 focus:ring-[#057a55]"
              />

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={libSubject}
                  onChange={(e) => setLibSubject(e.target.value as SubjectId)}
                  className="rounded-xl border border-slate-300 bg-white px-2.5 py-2.5 text-xs font-bold text-[#0d254c]"
                >
                  {GOVERNMENT_SUBJECTS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <select
                  value={libType}
                  onChange={(e) => {
                    const nextType = e.target.value as CurriculumFileType;
                    setLibType(nextType);
                    if (!COMMERCIAL_SERIES_SET.has(libSeries)) {
                      setLibSeries(nextType === 'كتاب الوزارة' ? 'كتاب الوزارة' : 'مذكرات المدرسين');
                    }
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-2.5 py-2.5 text-xs font-bold text-[#0d254c]"
                >
                  {FILE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={libTerm}
                  onChange={(e) => setLibTerm(e.target.value as 'term1' | 'term2')}
                  className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-[#0d254c]"
                >
                  <option value="term1">الترم الأول</option>
                  <option value="term2">الترم الثاني</option>
                </select>
                <select
                  value={libSeries}
                  onChange={(e) => setLibSeries(e.target.value)}
                  className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-[#0d254c]"
                >
                  {MARKET_SERIES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <input
                  type="text"
                  value={libUnit}
                  onChange={(e) => setLibUnit(e.target.value)}
                  placeholder="الوحدة"
                  className="rounded-xl border border-slate-300 px-2.5 py-2 text-[11px] font-bold text-[#0d254c]"
                />
                <input
                  type="text"
                  value={libLesson}
                  onChange={(e) => setLibLesson(e.target.value)}
                  placeholder="الدرس"
                  className="rounded-xl border border-slate-300 px-2.5 py-2 text-[11px] font-bold text-[#0d254c]"
                />
                <input
                  type="text"
                  value={libPages}
                  onChange={(e) => setLibPages(e.target.value)}
                  placeholder="الصفحات"
                  className="rounded-xl border border-slate-300 px-2.5 py-2 text-[11px] font-bold text-[#0d254c]"
                />
              </div>

              <label className="w-full rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 py-3 px-3 flex items-center justify-center gap-2 text-xs font-bold text-slate-700 cursor-pointer hover:border-[#057a55]">
                <Upload className="w-4 h-4 text-[#057a55]" />
                <span className="truncate">
                  {libFile ? libFile.name : 'اختر ملف (PDF / TXT / MD / صورة)'}
                </span>
                <input
                  type="file"
                  accept=".pdf,.txt,.md,image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>

              <textarea
                rows={4}
                value={libText}
                onChange={(e) => setLibText(e.target.value)}
                placeholder="الصق نص الدرس أو الأسئلة من الكتاب/المذكرة هنا عشان سونيا تشرح وتختبر منه فقط (ممنوع الهبد)..."
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-[#0d254c] focus:outline-none focus:ring-2 focus:ring-[#057a55]"
              />

              <button
                type="submit"
                disabled={libSaving}
                className="w-full rounded-2xl bg-[#057a55] hover:bg-[#046c4e] text-white py-3 text-sm font-black shadow cursor-pointer disabled:opacity-60"
              >
                {libSaving ? 'جاري الرفع والفهرسة...' : 'حفظ في المكتبة'}
              </button>
            </form>

            {/* Indexed Files List */}
            <div className="space-y-2">
              <h3 className="text-sm font-black text-[#0d254c]">
                الملفات المفهرسة ({curriculumFiles.length})
              </h3>
              {curriculumFiles.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center text-xs font-bold text-slate-500">
                  لا توجد ملفات مرفوعة بعد. ارفعي أول كتاب أو مذكرة لتبدأ الأستاذة سونيا الشرح منها.
                </div>
              ) : (
                curriculumFiles.map((f) => {
                  const s = getSubjectById(f.subjectId);
                  return (
                    <div
                      key={f.id}
                      className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-black text-[#0d254c] truncate">{f.title}</p>
                          <p className="text-[10.5px] font-semibold text-slate-500">
                            {s.name} · {f.term === 'term1' ? 'ترم أول' : 'ترم ثاني'} · {f.series} · {f.unit}
                          </p>
                        </div>
                        <span className="shrink-0 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 px-2 py-0.5 text-[9.5px] font-bold">
                          {f.savedInFirebase ? 'Firebase' : 'محلي'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[10.5px]">
                        <span className="text-slate-500 flex items-center gap-1">
                          <FileText className="w-3 h-3" />
                          {f.fileSize} · ص {f.pageRange || '-'}
                        </span>
                        <div className="flex items-center gap-2">
                          {f.downloadUrl && f.downloadUrl !== '#' && (
                            <a
                              href={f.downloadUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#057a55] font-bold flex items-center gap-0.5"
                            >
                              <Download className="w-3.5 h-3.5" />
                              تحميل
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteCurriculumFile(f)}
                            className="text-red-600 font-bold flex items-center gap-0.5 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            حذف
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* TAB 3B: بحث جوه المادة بدون نت (النوع التاني) */}
        {activeTab === 'search' && (
          <section className="space-y-3">
            <OfflineSubjectSearch
              files={curriculumFiles}
              initialSubjectId={selectedSubjectId}
              onExplainPage={onExplainPage}
              onGoToLibrary={() => setActiveTab('library')}
            />
          </section>
        )}

        {/* TAB 4: امتحان ونطق */}
        {activeTab === 'exam' && (
          <section className="space-y-4">
            {/* Timed Real Exam */}
            <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-black text-[#0d254c]">امتحان حقيقي بوقت</h2>
                {examStartedAt && !examResult && (
                  <span className="rounded-full bg-[#0d254c] text-[#f3d77c] px-2.5 py-0.5 text-xs font-black">
                    {Math.floor(examSeconds / 60)}:{String(examSeconds % 60).padStart(2, '0')}
                  </span>
                )}
              </div>
              <p className="text-xs font-semibold text-slate-600 leading-relaxed">
                امتحان حقيقي بوقت في مادة <strong>{currentSubject.name}</strong> يُنشأ مباشرة من الكتب
                والمذكرات المحفوظة في مكتبة Firebase.
              </p>

              {examError && (
                <div className="rounded-xl bg-amber-50 border border-amber-300 text-amber-900 p-2.5 text-xs font-bold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{examError}</span>
                </div>
              )}

              {examQuestions.length === 0 && !examResult && (
                <>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-xs font-black text-[#0d254c]">عدد الأسئلة:</span>
                    <div className="flex items-center gap-1.5">
                      {[3, 5, 8, 10].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setExamCount(n)}
                          className={`w-9 h-9 rounded-xl text-xs font-black transition cursor-pointer ${
                            examCount === n
                              ? 'bg-[#057a55] text-white shadow'
                              : 'bg-slate-100 text-[#0d254c] hover:bg-slate-200'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={examLoading}
                    onClick={handleStartExam}
                    className="w-full rounded-2xl bg-[#057a55] hover:bg-[#046c4e] text-white py-3 text-sm font-black shadow cursor-pointer disabled:opacity-60"
                  >
                    {examLoading ? 'جاري إعداد الأسئلة من الملفات...' : 'ابدأ الامتحان الآن'}
                  </button>
                </>
              )}

              {examQuestions.length > 0 && !examResult && (() => {
                const q = examQuestions[examStepIdx];
                const reasonObj = examReasons[examStepIdx];
                const reasonLabel =
                  reasonObj?.reason === 'weak'
                    ? 'أولوية: مهارة تحتاج تقوية'
                    : reasonObj?.reason === 'due_review'
                      ? 'مراجعة للتثبيت'
                      : reasonObj?.reason === 'medium'
                        ? 'رفع مهارة متوسطة'
                        : reasonObj?.reason === 'strong'
                          ? 'تثبيت مهارة قوية'
                          : 'مهارة جديدة';

                return (
                  <div className="space-y-3 pt-2">
                    <div className="flex items-center justify-between gap-2 text-[10.5px] font-black">
                      <span className="text-[#057a55]">
                        سؤال {examStepIdx + 1} من {examQuestions.length}
                      </span>
                      <span className="rounded-full bg-[#fdf4d7] border border-[#e0b94b] text-[#0d254c] px-2.5 py-0.5">
                        {reasonLabel}
                      </span>
                    </div>

                    <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#057a55] transition-all"
                        style={{ width: `${Math.round(((examStepIdx + 1) / examQuestions.length) * 100)}%` }}
                      />
                    </div>

                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                      <p className="text-[10.5px] font-bold text-[#a87c24]">
                        المهارة: {q.skillLabel || q.lesson || currentSubject.name}
                      </p>
                      <p className="text-xs font-black text-[#0d254c] leading-relaxed">{q.question}</p>
                      <div className="space-y-1.5">
                        {q.options.map((opt, oIdx) => {
                          const isSelected = selectedOption === oIdx;
                          const lockStyles = activeFeedback
                            ? oIdx === q.correctIndex && activeFeedback.outcome === 'correct'
                              ? 'bg-emerald-600 text-white border-emerald-700'
                              : isSelected && activeFeedback.outcome === 'partial'
                                ? 'bg-amber-500 text-white border-amber-600'
                                : isSelected && activeFeedback.outcome === 'wrong'
                                  ? 'bg-rose-100 text-rose-900 border-rose-400'
                                  : 'bg-white text-slate-600 border-slate-200 opacity-80'
                            : isSelected
                              ? 'bg-[#057a55] text-white border-[#046c4e]'
                              : 'bg-white text-[#0d254c] border-slate-200';
                          return (
                            <button
                              key={oIdx}
                              type="button"
                              disabled={Boolean(activeFeedback)}
                              onClick={() => setSelectedOption(oIdx)}
                              className={`w-full text-right rounded-xl border px-3 py-2 text-xs font-bold cursor-pointer transition disabled:cursor-default ${lockStyles}`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {!activeFeedback ? (
                      <button
                        type="button"
                        disabled={selectedOption === null}
                        onClick={handleCheckCurrentAnswer}
                        className="w-full rounded-2xl bg-[#0d254c] border-2 border-[#e0b94b] text-[#f3d77c] py-3 text-sm font-black cursor-pointer disabled:opacity-50"
                      >
                        تأكيد الإجابة
                      </button>
                    ) : (
                      <div
                        className={`rounded-2xl border p-3.5 space-y-2 ${
                          activeFeedback.outcome === 'correct'
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                            : activeFeedback.outcome === 'partial'
                              ? 'bg-amber-50 border-amber-300 text-amber-950'
                              : 'bg-sky-50 border-sky-300 text-slate-900'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-black">{activeFeedback.slogan}</p>
                          <span className="rounded-full bg-white border border-current/20 px-2 py-0.5 text-[10px] font-black shrink-0">
                            +{activeFeedback.points} نقطة
                          </span>
                        </div>
                        <p className="text-[11px] font-bold leading-relaxed">{activeFeedback.message}</p>
                        <p className="rounded-xl bg-white/85 border border-black/10 px-2.5 py-1.5 text-[11px] font-bold">
                          {activeFeedback.extra}
                        </p>
                        <div className="flex gap-2 pt-1">
                          {activeFeedback.allowRetry && (
                            <button
                              type="button"
                              onClick={handleRetryCurrentQuestion}
                              className="flex-1 rounded-xl bg-white border-2 border-[#e0b94b] text-[#0d254c] py-2 text-xs font-black cursor-pointer"
                            >
                              فرصة تانية 🔄
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={handleAdvanceOrFinishExam}
                            className="flex-1 rounded-xl bg-[#057a55] text-white py-2 text-xs font-black cursor-pointer"
                          >
                            {examStepIdx + 1 < examQuestions.length ? 'السؤال التالي ←' : 'إنهاء وعرض النتيجة'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {examResult && (
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-center space-y-2">
                  <p className="text-3xl font-black text-[#057a55]">{examResult.scorePercent}%</p>
                  <p className="text-lg leading-none">
                    {'⭐'.repeat(examResult.starsEarned ?? computeStarsFromPercent(examResult.scorePercent))}
                    <span className="text-xs font-black text-[#0d254c] mr-1.5">
                      ({examResult.starsEarned ?? computeStarsFromPercent(examResult.scorePercent)} من 5 نجوم)
                    </span>
                  </p>
                  <p className="text-xs font-bold text-[#0d254c]">
                    أجبت إجابة كاملة على {examResult.correctCount} من {examResult.totalQuestions} · +{examResult.pointsEarned || 0} نقطة في {examResult.durationSeconds} ثانية
                  </p>
                  <p className="text-[10.5px] font-bold text-emerald-800">
                    تم حفظ الإجابات وتحديث مستوى المهارات وتقرير ولي الأمر ✅
                  </p>
                  <div className="grid grid-cols-3 gap-1.5 pt-2">
                    <div className="bg-white rounded-xl p-2 border border-emerald-200">
                      <p className="text-[10px] font-bold text-slate-500">الفهم والذكاء</p>
                      <p className="text-xs font-black text-[#0d254c]">{examResult.intelligenceScore}%</p>
                    </div>
                    <div className="bg-white rounded-xl p-2 border border-emerald-200">
                      <p className="text-[10px] font-bold text-slate-500">الحفظ والتذكر</p>
                      <p className="text-xs font-black text-[#0d254c]">{examResult.memoryScore}%</p>
                    </div>
                    <div className="bg-white rounded-xl p-2 border border-emerald-200">
                      <p className="text-[10px] font-bold text-slate-500">الدقة والتركيز</p>
                      <p className="text-xs font-black text-[#0d254c]">{examResult.focusScore}%</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setExamResult(null);
                      setExamQuestions([]);
                    }}
                    className="mt-2 rounded-xl bg-[#057a55] text-white px-4 py-2 text-xs font-black cursor-pointer"
                  >
                    اختبار تكيفي جديد
                  </button>
                </div>
              )}
            </div>

            <hr className="border-slate-200" />

            {/* Reading & Pronunciation Correction */}
            <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-black text-[#0d254c]">تصليح القراءة والنطق</h2>
              </div>

              <div className="flex items-center gap-2">
                {PRONUNCIATION_SENTENCES.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setSentenceIdx(idx);
                      setPronFeedback(null);
                      setPronError(null);
                    }}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold border cursor-pointer ${
                      sentenceIdx === idx
                        ? 'bg-[#0d254c] text-[#f3d77c] border-[#e0b94b]'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    جملة {idx + 1}
                  </button>
                ))}
              </div>

              <div className="rounded-2xl border border-slate-300 bg-[#fdfaf0] p-4 text-center font-serif text-[20px] font-bold text-[#0d254c] leading-relaxed">
                {PRONUNCIATION_SENTENCES[sentenceIdx]}
              </div>

              {pronError && (
                <p className="text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-xl p-2">
                  {pronError}
                </p>
              )}

              {pronFeedback && (
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 space-y-1 text-xs">
                  <p className="font-black text-[#057a55]">دقة النطق: {pronFeedback.accuracyPercent}%</p>
                  <p className="font-bold text-slate-700">سمعت: «{pronFeedback.spokenText}»</p>
                  <p className="font-semibold text-[#0d254c]">{pronFeedback.feedback}</p>
                </div>
              )}

              <button
                type="button"
                onClick={handleStartPronunciation}
                disabled={listening}
                className="w-full rounded-2xl bg-[#0d254c] hover:bg-[#133368] text-white py-3 text-sm font-black flex items-center justify-center gap-2 shadow cursor-pointer disabled:opacity-70"
              >
                <Mic className={`w-4 h-4 ${listening ? 'text-red-400 animate-ping' : ''}`} />
                <span>{listening ? 'جاري الاستماع لقراءتك...' : 'اقرأ الجملة بالميكروفون'}</span>
              </button>
            </div>
          </section>
        )}

        {/* TAB 5: الواجبات */}
        {activeTab === 'homework' && (
          <section className="space-y-3">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!hwTitle.trim()) return;
                await onAddHomework({
                  subjectId: hwSubject,
                  title: hwTitle.trim(),
                  instructions: hwInstructions.trim(),
                  completed: false,
                  studentAnswer: '',
                });
                setHwTitle('');
                setHwInstructions('');
              }}
              className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5"
            >
              <h2 className="text-[15px] font-black text-[#0d254c]">إضافة واجب منزلي جديد</h2>
              <select
                value={hwSubject}
                onChange={(e) => setHwSubject(e.target.value as SubjectId)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-[#0d254c]"
              >
                {GOVERNMENT_SUBJECTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={hwTitle}
                onChange={(e) => setHwTitle(e.target.value)}
                placeholder="عنوان الواجب..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-[#0d254c]"
              />
              <textarea
                rows={2}
                value={hwInstructions}
                onChange={(e) => setHwInstructions(e.target.value)}
                placeholder="التفاصيل أو رقم الصفحة..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-[#0d254c]"
              />
              <button
                type="submit"
                className="w-full rounded-2xl bg-[#057a55] text-white py-2.5 text-xs font-black cursor-pointer"
              >
                حفظ الواجب
              </button>
            </form>

            <div className="space-y-2">
              {homework.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center text-xs font-bold text-slate-500">
                  لا توجد واجبات مسجلة حالياً.
                </div>
              ) : (
                homework.map((hw) => (
                  <div
                    key={hw.id}
                    className={`rounded-2xl border p-3 flex items-start justify-between gap-2 ${
                      hw.completed ? 'bg-emerald-50 border-emerald-200' : 'bg-white border-slate-200'
                    }`}
                  >
                    <div>
                      <p className={`text-xs font-black ${hw.completed ? 'line-through text-emerald-800' : 'text-[#0d254c]'}`}>
                        {hw.title}
                      </p>
                      <p className="text-[10.5px] font-semibold text-slate-500">
                        {getSubjectById(hw.subjectId).name} {hw.instructions ? `· ${hw.instructions}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleHomework(hw.id, !hw.completed)}
                      className={`shrink-0 rounded-xl px-2.5 py-1 text-[10.5px] font-black cursor-pointer ${
                        hw.completed
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 text-[#0d254c] border border-slate-300'
                      }`}
                    >
                      {hw.completed ? 'تم ✓' : 'تحديد كمكتمل'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* TAB 6: تقارير ولي الأمر الشاملة (الحصص + الاختبارات + إرسال إيميل مجاني) */}
        {activeTab === 'reports' && (
          <section className="space-y-3">
            <div className="navy-diamond-bg border-2 border-[#e0b94b] rounded-3xl p-4 text-white text-center space-y-1.5">
              <h2 className="text-[15px] font-black text-[#f3d77c]">تقارير ولي الأمر (الحصص والاختبارات)</h2>
              <p className="text-xs font-semibold text-white/85">
                {student.name} · {student.grade} · حكومي عربي
              </p>
              <p className="text-[11px] font-bold text-[#fbf0be]">
                {student.parentEmailConfirmed && student.parentEmail
                  ? `بريد ولي الأمر المؤكد: ${student.parentEmail}`
                  : 'لم يُؤكَّد بريد ولي الأمر بعد (أضفه من شاشة حسابي)'}
              </p>
              <p className="text-2xl font-black text-[#f3d77c] pt-0.5">
                {realAvg === null ? `${sessionReports.length} تقرير` : `${realAvg}%`}
              </p>
              <p className="text-[10.5px] text-white/80">
                {realAvg === null
                  ? 'كل حصة وكل اختبار يولّد تقريراً تلقائياً ويُحفظ هنا وفي Firestore'
                  : `متوسط ${quizzes.length} اختبار مكتمل · ${sessionReports.length} تقرير محفوظ`}
              </p>
            </div>

            {/* Honest Spark free-plan explanation about automatic email sending */}
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-[11px] font-bold text-amber-950 flex items-start gap-2 leading-snug">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <p>
                <strong>ملاحظة صريحة عن خطة Spark المجانية:</strong> إرسال الإيميل تلقائياً في الخلفية من خادم يحتاج خطة مدفوعة (Blaze / Cloud Functions). البديل المجاني الشغال فعلياً هنا:
                {' '}<strong>(1)</strong> حفظ كل تقرير تلقائياً في Firestore ليراه ولي الأمر فوراً عند تسجيل الدخول ببريده المؤكد،
                {' '}<strong>(2)</strong> زر <strong>«إرسال التقرير بالإيميل»</strong> بالأسفل يفتح بريدك والتقرير جاهز للإرسال بضغطة واحدة مجاناً.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-2xl border border-slate-200 bg-white p-3">
                <Brain className="w-5 h-5 mx-auto text-[#0b5ec9] mb-1" />
                <p className="text-[10px] font-bold text-slate-500">الذكاء</p>
                <p className="text-sm font-black text-[#0d254c]">{realIntel === null ? '—' : `${realIntel}%`}</p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-3">
                <BookmarkCheck className="w-5 h-5 mx-auto text-[#057a55] mb-1" />
                <p className="text-[10px] font-bold text-slate-500">الحفظ</p>
                <p className="text-sm font-black text-[#0d254c]">{realMemory === null ? '—' : `${realMemory}%`}</p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-3">
                <Eye className="w-5 h-5 mx-auto text-[#e06a00] mb-1" />
                <p className="text-[10px] font-bold text-slate-500">التركيز</p>
                <p className="text-sm font-black text-[#0d254c]">{realFocus === null ? '—' : `${realFocus}%`}</p>
              </div>
            </div>

            {/* Complete Lesson & Quiz Reports List */}
            <div className="rounded-3xl border border-slate-200 bg-white p-3.5 space-y-2.5">
              <h3 className="text-sm font-black text-[#0d254c]">
                سجل تقارير الحصص والاختبارات ({sessionReports.length})
              </h3>
              {sessionReports.length === 0 ? (
                <p className="text-xs font-semibold text-slate-500 text-center py-4">
                  لا توجد تقارير بعد — ادخل أي حصة أو اختبار وسيُحفظ التقرير هنا تلقائياً.
                </p>
              ) : (
                sessionReports.map((rep) => {
                  const subName = getSubjectById(rep.subjectId).name;
                  const targetEmail = (student.parentEmail || rep.parentEmail || '').trim();
                  return (
                    <div
                      key={rep.id}
                      className="rounded-2xl border border-[#d4af37]/50 bg-[#fdfaf0] p-3 space-y-2 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 text-[9.5px] font-black mb-1 ${
                              rep.reportType === 'quiz'
                                ? 'bg-[#0c2246] text-[#fbf0be]'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {rep.reportType === 'quiz' ? 'تقرير اختبار' : 'تقرير حصة'}
                          </span>
                          <p className="font-black text-[#0d254c] truncate">
                            {subName} — {rep.lessonTitle}
                          </p>
                          <p className="text-[10px] font-bold text-slate-600">
                            المدة: {formatDurationArabic(rep.durationSeconds)} · الأسئلة: {rep.questionsCount}
                          </p>
                        </div>
                        <div className="text-left shrink-0">
                          <p className="font-black text-[#057a55] text-sm">
                            {rep.scorePercent === null ? 'متابعة' : `${rep.scorePercent}%`}
                          </p>
                          {rep.starsEarned !== undefined && (
                            <p className="text-[10px] leading-tight">
                              {'⭐'.repeat(Math.max(1, Math.min(5, rep.starsEarned)))}
                            </p>
                          )}
                          <p className="text-[9px] text-slate-500">
                            {rep.pointsEarned ? `+${rep.pointsEarned} نقطة · ` : ''}
                            {rep.savedInFirebase ? 'Firestore ✓' : 'محلي'}
                          </p>
                        </div>
                      </div>

                      <p className="text-[11px] font-semibold text-slate-700 leading-snug">
                        {rep.summaryText}
                      </p>

                      {rep.weakPoints.length > 0 && (
                        <div className="rounded-xl bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[10px] font-bold text-amber-950">
                          نقاط الضعف: {rep.weakPoints.join(' • ')}
                        </div>
                      )}

                      <div className="flex items-center gap-2 pt-1">
                        <a
                          href={buildParentMailtoUrl(rep, targetEmail)}
                          className="flex-1 rounded-xl bg-[#0c2246] border border-[#e6c257] text-[#fbf0be] py-2 px-2 text-[10.5px] font-black flex items-center justify-center gap-1"
                        >
                          <Mail className="w-3.5 h-3.5 text-[#f3d77c]" />
                          <span>إرسال التقرير بالإيميل</span>
                        </a>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(buildReportPlainText(rep));
                              setCopiedReportId(rep.id);
                              setTimeout(() => setCopiedReportId(null), 2000);
                            } catch {}
                          }}
                          className="rounded-xl border border-slate-300 bg-white text-[#0c2246] py-2 px-3 text-[10.5px] font-black flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{copiedReportId === rep.id ? 'تم النسخ' : 'نسخ'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Incoming Parent Account Inbox (shown when signed in as a parent email!) */}
            {parentInboxReports.length > 0 && (
              <div className="rounded-3xl border-2 border-[#057a55]/50 bg-emerald-50/70 p-3.5 space-y-2">
                <h3 className="text-sm font-black text-emerald-950">
                  تقارير ابني المرسلة لحساب ولي الأمر ({parentInboxReports.length})
                </h3>
                {parentInboxReports.map((rep) => (
                  <div key={rep.id} className="rounded-xl bg-white border border-emerald-200 p-2.5 text-xs space-y-1">
                    <p className="font-black text-[#0c2246]">
                      {rep.studentName} — {getSubjectById(rep.subjectId).name} ({rep.lessonTitle})
                    </p>
                    <p className="text-[10.5px] font-bold text-slate-600">{rep.summaryText}</p>
                    {rep.scorePercent !== null && (
                      <p className="text-[10.5px] font-black text-emerald-700">الدرجة: {rep.scorePercent}%</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 7: الإعدادات */}
        {activeTab === 'settings' && (
          <section className="space-y-3">
            <div className="rounded-3xl border border-slate-200 bg-white p-4 space-y-3">
              <h2 className="text-[15px] font-black text-[#0d254c]">إعدادات التطبيق والحساب</h2>
              <div className="rounded-2xl bg-[#fdfaf0] border border-[#e0b94b]/60 p-3 text-xs space-y-1">
                <p className="font-black text-[#0d254c]">الطالب: {student.name}</p>
                <p className="font-bold text-slate-600">الصف: {student.grade} — حكومي عربي حصرياً</p>
                <p className="font-bold text-slate-600">العام الدراسي: {student.academicYear}</p>
                <p className="font-bold text-emerald-700">
                  حالة المزامنة: {isFirebaseUser ? 'متصل بـ Firebase Cloud' : 'حفظ محلي على الجهاز'}
                </p>
              </div>

              <button
                type="button"
                onClick={onInstallPWA}
                className="w-full rounded-2xl bg-[#0d254c] border border-[#e0b94b] text-[#f3d77c] py-3 text-xs font-black flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>تنزيل التطبيق على الشاشة الرئيسية (PWA)</span>
              </button>

              <button
                type="button"
                onClick={onSignOut}
                className="w-full rounded-2xl bg-red-50 border border-red-200 text-red-700 py-2.5 text-xs font-black flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج والعودة لصفحة التسجيل</span>
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
