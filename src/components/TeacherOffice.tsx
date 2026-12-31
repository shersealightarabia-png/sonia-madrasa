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
} from '../types';
import {
  GOVERNMENT_SUBJECTS,
  MARKET_SERIES,
  FILE_TYPES,
  CURRICULUM_PLAN_SLOTS,
  CurriculumPlanSlot,
  PRONUNCIATION_SENTENCES,
  getSubjectById,
} from '../data/curriculumData';
import { BatchCurriculumDownloader, AddCurriculumFileResult } from './BatchCurriculumDownloader';
import { OfflineSubjectSearch } from './OfflineSubjectSearch';

interface TeacherOfficeProps {
  initialTab: OfficeTab;
  student: StudentProfile;
  selectedSubjectId: SubjectId;
  curriculumFiles: CurriculumFileRecord[];
  quizzes: QuizAttempt[];
  homework: HomeworkItem[];
  pronunciationLogs: PronunciationLog[];
  isFirebaseUser: boolean;
  isOwner?: boolean;
  onClose: () => void;
  onBack: () => void;
  onSelectSubject: (id: SubjectId, enterClass?: boolean) => void;
  onUpdateSecondStudent: (name: string) => Promise<void>;
  onAddCurriculumFile: (
    data: Omit<CurriculumFileRecord, 'id' | 'ownerId' | 'createdAt' | 'downloadUrl' | 'storagePath' | 'savedInFirebase'>,
    rawFile: File | null
  ) => Promise<AddCurriculumFileResult | void>;
  onDeleteCurriculumFile: (file: CurriculumFileRecord) => Promise<void>;
  onSaveQuizAttempt: (attempt: Omit<QuizAttempt, 'id' | 'createdAt'>) => Promise<void>;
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
  isFirebaseUser,
  isOwner = false,
  onClose,
  onBack,
  onSelectSubject,
  onUpdateSecondStudent,
  onAddCurriculumFile,
  onDeleteCurriculumFile,
  onSaveQuizAttempt,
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

  // Exam state
  const [examCount, setExamCount] = useState<number>(5);
  const [examLoading, setExamLoading] = useState(false);
  const [examError, setExamError] = useState<string | null>(null);
  const [examTitle, setExamTitle] = useState('');
  const [examQuestions, setExamQuestions] = useState<QuizQuestion[]>([]);
  const [examAnswers, setExamAnswers] = useState<Record<number, number>>({});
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
    setExamAnswers({});

    const subFiles = curriculumFiles.filter((f) => f.subjectId === selectedSubjectId);
    const context = subFiles.map((f) => `[${f.title}]\n${f.contentText}`).join('\n\n').trim();

    if (context.length < 25) {
      setExamError(
        `لا توجد ملفات مفهرسة بها نص لمادة ${currentSubject.name} بعد. اذهب إلى تبويب «المكتبة» وارفع أو الصق نص الدرس أولاً لإنشاء امتحان حقيقي بدون اختراع.`
      );
      return;
    }

    setExamLoading(true);
    try {
      const resp = await fetch('/api/sonia-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectId: selectedSubjectId,
          count: examCount,
          curriculumContext: context,
          quizType: 'timed',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setExamError(`[${data.code || resp.status}] ${data.error || 'فشل إنشاء الامتحان'}`);
        return;
      }
      setExamTitle(data.title || `امتحان ${currentSubject.name}`);
      setExamQuestions(Array.isArray(data.questions) ? data.questions : []);
      setExamStartedAt(Date.now());
      setExamSeconds(0);
    } catch (err: any) {
      setExamError(err?.message || 'تعذر الاتصال بالخادم');
    } finally {
      setExamLoading(false);
    }
  };

  const handleSubmitExam = async () => {
    if (examQuestions.length === 0) return;
    let correct = 0;
    const skillStats = {
      intelligence: { total: 0, ok: 0 },
      memory: { total: 0, ok: 0 },
      focus: { total: 0, ok: 0 },
    };

    examQuestions.forEach((q, idx) => {
      const s = skillStats[q.skill] || skillStats.intelligence;
      s.total += 1;
      if (examAnswers[idx] === q.correctIndex) {
        correct += 1;
        s.ok += 1;
      }
    });

    const scorePercent = Math.round((correct / examQuestions.length) * 100);
    const attempt: Omit<QuizAttempt, 'id' | 'createdAt'> = {
      subjectId: selectedSubjectId,
      title: examTitle,
      totalQuestions: examQuestions.length,
      correctCount: correct,
      scorePercent,
      intelligenceScore: skillStats.intelligence.total
        ? Math.round((skillStats.intelligence.ok / skillStats.intelligence.total) * 100)
        : scorePercent,
      memoryScore: skillStats.memory.total
        ? Math.round((skillStats.memory.ok / skillStats.memory.total) * 100)
        : scorePercent,
      focusScore: skillStats.focus.total
        ? Math.round((skillStats.focus.ok / skillStats.focus.total) * 100)
        : scorePercent,
      durationSeconds: examSeconds,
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
        const resp = await fetch('/api/sonia-pronunciation', {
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
                  const found = curriculumFiles.some(
                    (f) => f.subjectId === slot.subjectId && f.term === slot.term && f.fileType === slot.fileType
                  );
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
                        <span className="font-bold truncate">{slot.label}</span>
                      </div>
                      {!found && (
                        <button
                          type="button"
                          onClick={() => {
                            setLibSubject(slot.subjectId);
                            setLibTerm(slot.term);
                            setLibType(slot.fileType);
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
                  onChange={(e) => setLibType(e.target.value as CurriculumFileType)}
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

              {examQuestions.length > 0 && !examResult && (
                <div className="space-y-3 pt-2">
                  <h3 className="text-sm font-black text-[#057a55]">{examTitle}</h3>
                  {examQuestions.map((q, qIdx) => (
                    <div key={qIdx} className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                      <p className="text-xs font-black text-[#0d254c]">
                        {qIdx + 1}. {q.question}
                      </p>
                      <div className="space-y-1.5">
                        {q.options.map((opt, oIdx) => (
                          <button
                            key={oIdx}
                            type="button"
                            onClick={() => setExamAnswers((p) => ({ ...p, [qIdx]: oIdx }))}
                            className={`w-full text-right rounded-xl border px-3 py-2 text-xs font-bold cursor-pointer transition ${
                              examAnswers[qIdx] === oIdx
                                ? 'bg-[#057a55] text-white border-[#046c4e]'
                                : 'bg-white text-[#0d254c] border-slate-200'
                            }`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={Object.keys(examAnswers).length < examQuestions.length}
                    onClick={handleSubmitExam}
                    className="w-full rounded-2xl bg-[#0d254c] border-2 border-[#e0b94b] text-[#f3d77c] py-3 text-sm font-black cursor-pointer disabled:opacity-50"
                  >
                    تسليم الامتحان وحساب الدرجة الحقيقية
                  </button>
                </div>
              )}

              {examResult && (
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-center space-y-2">
                  <p className="text-3xl font-black text-[#057a55]">{examResult.scorePercent}%</p>
                  <p className="text-xs font-bold text-[#0d254c]">
                    أجبت صحيحاً على {examResult.correctCount} من {examResult.totalQuestions} أسئلة في{' '}
                    {examResult.durationSeconds} ثانية
                  </p>
                  <div className="grid grid-cols-3 gap-1.5 pt-2">
                    <div className="bg-white rounded-xl p-2 border border-emerald-200">
                      <p className="text-[10px] font-bold text-slate-500">الذكاء</p>
                      <p className="text-xs font-black text-[#0d254c]">{examResult.intelligenceScore}%</p>
                    </div>
                    <div className="bg-white rounded-xl p-2 border border-emerald-200">
                      <p className="text-[10px] font-bold text-slate-500">الحفظ</p>
                      <p className="text-xs font-black text-[#0d254c]">{examResult.memoryScore}%</p>
                    </div>
                    <div className="bg-white rounded-xl p-2 border border-emerald-200">
                      <p className="text-[10px] font-bold text-slate-500">التركيز</p>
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
                    امتحان جديد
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

        {/* TAB 6: التقارير (تقرير ولي الأمر الحقيقي — صفر أرقام وهمية) */}
        {activeTab === 'reports' && (
          <section className="space-y-3">
            <div className="navy-diamond-bg border-2 border-[#e0b94b] rounded-3xl p-4 text-white text-center space-y-1.5">
              <h2 className="text-[15px] font-black text-[#f3d77c]">تقرير ولي الأمر الشامل</h2>
              <p className="text-xs font-semibold text-white/85">
                {student.name} · {student.grade} · حكومي عربي
              </p>
              <p className="text-3xl font-black text-[#f3d77c] pt-1">
                {realAvg === null ? '0 اختبار' : `${realAvg}%`}
              </p>
              <p className="text-[10.5px] text-white/80">
                {realAvg === null
                  ? 'لا توجد نسب أو درجات حتى يجتاز الطالب أول اختبار حقيقي'
                  : `متوسط ${quizzes.length} اختبار حقيقي مكتمل`}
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

            <div className="rounded-3xl border border-slate-200 bg-white p-3.5 space-y-2">
              <h3 className="text-sm font-black text-[#0d254c]">سجل الاختبارات الحقيقية</h3>
              {quizzes.length === 0 ? (
                <p className="text-xs font-semibold text-slate-500 text-center py-4">
                  لا توجد محاولات اختبار حتى الآن.
                </p>
              ) : (
                quizzes.map((q) => (
                  <div
                    key={q.id}
                    className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between text-xs"
                  >
                    <div>
                      <p className="font-black text-[#0d254c]">{getSubjectById(q.subjectId).name}</p>
                      <p className="text-[10px] text-slate-500">
                        {q.correctCount}/{q.totalQuestions} صحيح
                      </p>
                    </div>
                    <span className="font-black text-[#057a55]">{q.scorePercent}%</span>
                  </div>
                ))
              )}
            </div>

            {pronunciationLogs.length > 0 && (
              <div className="rounded-3xl border border-slate-200 bg-white p-3.5 space-y-2">
                <h3 className="text-sm font-black text-[#0d254c]">سجل تدريبات النطق والقراءة</h3>
                {pronunciationLogs.slice(0, 5).map((log) => (
                  <div key={log.id} className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
                    <div className="flex justify-between font-black text-[#0d254c]">
                      <span className="truncate max-w-[200px]">{log.targetSentence}</span>
                      <span className="text-[#057a55]">{log.accuracyPercent}%</span>
                    </div>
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
