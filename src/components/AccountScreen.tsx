import React, { useState } from 'react';
import {
  ArrowRight,
  Bell,
  Settings,
  Pencil,
  User,
  Cake,
  GraduationCap,
  School,
  CheckCircle2,
  Heart,
  Target,
  TrendingUp,
  Trophy,
  Star,
  ChevronLeft,
  X,
  Download,
  BookOpen,
  Mail,
  Award,
  Flame,
  Sparkles,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import { isValidEmailFormat } from '../lib/reportUtils';
import {
  BADGE_DEFINITIONS,
  getSkillLevelLabelArabic,
} from '../lib/adaptiveEngine';
import {
  StudentProfile,
  SubjectId,
  SubjectProgress,
  QuizAttempt,
  AnswerRecord,
  SkillMastery,
  CurriculumFileRecord,
  MistakeNotebookEntry,
  PlacementTestResult,
  DictationEntry,
  SafetyAlertEntry,
  DailyChallengeState,
} from '../types';
import { GOVERNMENT_SUBJECTS, getSubjectById } from '../data/curriculumData';
import { PersonaSelectorCard, StudentPhase2Dashboard } from './Phase2LearningHub';

interface AccountScreenProps {
  student: StudentProfile;
  progress: Record<SubjectId, SubjectProgress>;
  quizzes: QuizAttempt[];
  answers?: AnswerRecord[];
  skills?: SkillMastery[];
  pendingSyncCount?: number;
  onSyncNow?: () => Promise<void>;
  onBack: () => void;
  onOpenOffice: () => void;
  onUpdateProfile: (updates: Partial<StudentProfile>) => Promise<void>;
  onOpenSubject: (subjectId: SubjectId) => void;
  onStartEvaluation: () => void;
  onOpenDownloads: () => void;
  isFirebaseUser: boolean;
  isOwner?: boolean;
  curriculumFiles?: CurriculumFileRecord[];
  mistakes?: MistakeNotebookEntry[];
  placements?: PlacementTestResult[];
  dictations?: DictationEntry[];
  safetyAlerts?: SafetyAlertEntry[];
  dailyChallenge?: DailyChallengeState | null;
  onUpdateMistake?: (updated: MistakeNotebookEntry) => Promise<void> | void;
  onAddMistake?: (entry: {
    subjectId: SubjectId;
    lessonTitle: string;
    questionText: string;
    studentAnswer: string;
    correctAnswer: string;
    reason: string;
  }) => Promise<void> | void;
  onSavePlacement?: (result: PlacementTestResult) => Promise<void> | void;
  onSaveDictation?: (entry: DictationEntry) => Promise<void> | void;
  onSaveDailyChallenge?: (state: DailyChallengeState) => void;
  onAwardBonus?: (stars: number, points: number) => Promise<void> | void;
}

export const AccountScreen: React.FC<AccountScreenProps> = ({
  student,
  progress,
  quizzes,
  answers = [],
  skills = [],
  pendingSyncCount = 0,
  onSyncNow,
  onBack,
  onOpenOffice,
  onUpdateProfile,
  onOpenSubject,
  onStartEvaluation,
  onOpenDownloads,
  isFirebaseUser,
  isOwner = false,
  curriculumFiles = [],
  mistakes = [],
  placements = [],
  dictations = [],
  safetyAlerts = [],
  dailyChallenge = null,
  onUpdateMistake = () => {},
  onAddMistake = () => {},
  onSavePlacement = () => {},
  onSaveDictation = () => {},
  onSaveDailyChallenge = () => {},
  onAwardBonus = () => {},
}) => {
  const [showAllSubjects, setShowAllSubjects] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [parentEmailInput, setParentEmailInput] = useState(student.parentEmail || '');
  const [parentEmailConfirmed, setParentEmailConfirmed] = useState(Boolean(student.parentEmailConfirmed));
  const [parentEmailSaving, setParentEmailSaving] = useState(false);
  const [parentEmailMsg, setParentEmailMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [form, setForm] = useState({
    name: student.name,
    age: String(student.age || 14),
    schoolName: student.schoolName || '',
    governorate: student.governorate || '',
    favoriteSubject: student.favoriteSubject,
    weakSubject: student.weakSubject,
  });

  const handleSaveParentEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = parentEmailInput.trim().toLowerCase();
    if (!isValidEmailFormat(trimmed)) {
      setParentEmailMsg({ type: 'err', text: 'اكتب بريد إلكتروني صحيح لولي الأمر (مثال: parent@gmail.com).' });
      return;
    }
    if (!parentEmailConfirmed) {
      setParentEmailMsg({ type: 'err', text: 'علّم على مربع التأكيد لحفظ بريد ولي الأمر وإعداد التقارير عليه.' });
      return;
    }
    setParentEmailSaving(true);
    setParentEmailMsg(null);
    try {
      await onUpdateProfile({
        parentEmail: trimmed,
        parentEmailConfirmed: true,
      });
      setParentEmailMsg({
        type: 'ok',
        text: isFirebaseUser
          ? `تم تأكيد وحفظ بريد ولي الأمر (${trimmed}) في Firestore بنجاح ✅`
          : `تم تأكيد وحفظ بريد ولي الأمر (${trimmed}) محلياً (سجّل دخول بـ Google لمزامنته في Firestore).`,
      });
    } catch (err: any) {
      setParentEmailMsg({ type: 'err', text: err?.message || 'تعذر حفظ بريد ولي الأمر' });
    } finally {
      setParentEmailSaving(false);
    }
  };

  const favSub = getSubjectById(student.favoriteSubject);
  const weakSub = getSubjectById(student.weakSubject);

  const avgScore =
    quizzes.length > 0
      ? Math.round(quizzes.reduce((sum, q) => sum + q.scorePercent, 0) / quizzes.length)
      : null;

  const filledStars = avgScore === null ? 0 : Math.min(5, Math.max(1, Math.round(avgScore / 20)));
  const visibleSubjects = showAllSubjects ? GOVERNMENT_SUBJECTS : GOVERNMENT_SUBJECTS.slice(0, 4);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      await onUpdateProfile({
        name: form.name.trim(),
        age: Math.max(6, Math.min(25, Number(form.age) || 14)),
        schoolName: form.schoolName.trim(),
        governorate: form.governorate.trim(),
        favoriteSubject: form.favoriteSubject,
        weakSubject: form.weakSubject,
      });
      setSaveNote(isFirebaseUser ? 'تم الحفظ في Firebase بنجاح' : 'تم الحفظ على الجهاز بنجاح');
      setEditing(false);
      setTimeout(() => setSaveNote(null), 2500);
    } finally {
      setSaving(false);
    }
  };

  const openEditor = () => {
    setForm({
      name: student.name,
      age: String(student.age || 14),
      schoolName: student.schoolName || '',
      governorate: student.governorate || '',
      favoriteSubject: student.favoriteSubject,
      weakSubject: student.weakSubject,
    });
    setEditing(true);
  };

  return (
    <div className="min-h-[100dvh] w-full max-w-md mx-auto ivory-pattern-bg pb-24 shadow-2xl overflow-x-hidden" dir="rtl">
      {/* Navy Curved Top Header */}
      <header className="navy-diamond-bg px-3 pt-3 pb-8 rounded-b-[28px] border-b-[3px] border-[#d4af37] relative">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-1.5 rounded-full border border-[#e0b94b] bg-[#081834]/80 px-3.5 py-1.5 text-xs font-extrabold text-[#f3d77c] hover:bg-[#133368] transition cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            <span>رجوع</span>
          </button>

          <div className="w-11 h-12 rounded-xl overflow-hidden border border-[#e0b94b]/60 shadow">
            <img src="/images/sonia-logo.png" alt="المدرسة سونيا" className="w-full h-full object-cover" />
          </div>

          <div className="flex items-center gap-1.5">
            {isOwner && (
              <button
                type="button"
                onClick={onOpenOffice}
                aria-label="مكتب المعلمة والإعدادات"
                className="w-9 h-9 rounded-full border border-[#e0b94b]/70 bg-[#081834]/80 flex items-center justify-center text-[#f3d77c] hover:bg-[#133368] transition cursor-pointer"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setSaveNote('لا توجد تنبيهات جديدة حالياً')}
              aria-label="التنبيهات"
              className="w-9 h-9 rounded-full border border-[#e0b94b]/70 bg-[#081834]/80 flex items-center justify-center text-[#f3d77c] hover:bg-[#133368] transition cursor-pointer"
            >
              <Bell className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="px-3 -mt-6 space-y-3 relative z-10">
        {saveNote && (
          <div className="bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-xl px-3 py-2 text-xs font-bold flex items-center gap-2 shadow-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{saveNote}</span>
          </div>
        )}

        {/* Hero Student Card with New Circular Sonia Portrait */}
        <section className="luxury-card rounded-3xl p-3.5 flex items-center gap-3">
          <div className="gold-frame-outer p-[3px] rounded-full shrink-0">
            <div className="w-[74px] h-[74px] rounded-full overflow-hidden bg-[#0d254c]">
              <img
                src="/images/sonia-portrait-v3.jpg"
                alt="الأستاذة سونيا"
                className="w-full h-full object-cover object-top"
              />
            </div>
          </div>

          <div className="flex-1 min-w-0 space-y-1">
            <p className="text-[11px] font-bold text-[#a87c24]">أهلاً ببطلنا الصغير ✨</p>
            <h2 className="text-[17px] font-black text-[#0d254c] truncate">{student.name}</h2>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#e0b94b] text-[#0d254c] px-2.5 py-0.5 text-[10px] font-extrabold">
                ✓ عام دراسي {student.academicYear}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#0d254c] text-white px-2.5 py-0.5 text-[10px] font-bold">
                <GraduationCap className="w-3 h-3 text-[#f3d77c]" />
                {student.grade}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={openEditor}
            className="shrink-0 bg-white border border-[#c89b3c]/70 rounded-2xl px-2.5 py-2 flex flex-col items-center gap-0.5 text-[11px] font-bold text-[#0d254c] hover:bg-[#fdf6de] shadow-sm cursor-pointer"
          >
            <Pencil className="w-4 h-4 text-[#a87c24]" />
            <span>تعديل</span>
          </button>
        </section>

        {/* Student Details Card */}
        <section className="luxury-card rounded-3xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-full bg-[#fdf4d7] border border-[#e0b94b] flex items-center justify-center text-[#0d254c]">
                <User className="w-4 h-4" />
              </span>
              <h3 className="text-[15px] font-black text-[#0d254c]">بيانات الطالب</h3>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold border ${
                student.savedInFirebase && isFirebaseUser
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {student.savedInFirebase && isFirebaseUser ? 'محفوظ على Firebase' : 'محفوظ على الجهاز'}
            </span>
          </div>

          <div className="space-y-2">
            <div className="bg-[#fdf9ec] border border-[#eadbb0] rounded-2xl px-3 py-2 flex items-center gap-3">
              <span className="w-9 h-9 rounded-full bg-[#f6e8b8] flex items-center justify-center text-[#8f671a] shrink-0">
                <User className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-[10px] font-bold text-slate-500">اسم الطالب</p>
                <p className="text-sm font-black text-[#0d254c] truncate">{student.name}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="bg-[#fdf9ec] border border-[#eadbb0] rounded-2xl px-3 py-2 flex items-center gap-2">
                <span className="w-8 h-8 rounded-full bg-[#f6e8b8] flex items-center justify-center text-[#8f671a] shrink-0">
                  <Cake className="w-4 h-4" />
                </span>
                <div>
                  <p className="text-[10px] font-bold text-slate-500">السن</p>
                  <p className="text-xs font-black text-[#0d254c]">{student.age} سنوات</p>
                </div>
              </div>
              <div className="bg-[#fdf9ec] border border-[#eadbb0] rounded-2xl px-3 py-2 flex items-center gap-2 min-w-0">
                <span className="w-8 h-8 rounded-full bg-[#f6e8b8] flex items-center justify-center text-[#8f671a] shrink-0">
                  <School className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold text-slate-500">المدرسة</p>
                  <p className="text-xs font-black text-[#0d254c] truncate">
                    {student.schoolName || 'أضف اسم المدرسة'}
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-[#fdf9ec] border border-[#eadbb0] rounded-2xl px-3 py-2 flex items-center gap-3">
              <span className="w-9 h-9 rounded-full bg-[#f6e8b8] flex items-center justify-center text-[#8f671a] shrink-0">
                <GraduationCap className="w-4 h-4" />
              </span>
              <div>
                <p className="text-[10px] font-bold text-slate-500">الصف الدراسي</p>
                <p className="text-sm font-black text-[#0d254c]">{student.grade}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Parent Email Card with Confirmation & Firestore Save */}
        <section className="luxury-card rounded-3xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-full bg-[#fdf4d7] border border-[#e0b94b] flex items-center justify-center text-[#0d254c]">
                <Mail className="w-4 h-4" />
              </span>
              <h3 className="text-[14px] font-black text-[#0d254c]">إيميل ولي الأمر للتقارير</h3>
            </div>
            {student.parentEmailConfirmed && student.parentEmail && (
              <span className="rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 px-2 py-0.5 text-[9.5px] font-black">
                مؤكد ✓
              </span>
            )}
          </div>

          <form onSubmit={handleSaveParentEmail} className="space-y-2">
            <input
              type="email"
              dir="ltr"
              value={parentEmailInput}
              onChange={(e) => {
                setParentEmailInput(e.target.value);
                setParentEmailMsg(null);
              }}
              placeholder="parent@gmail.com"
              aria-label="بريد ولي الأمر"
              className="w-full rounded-xl border border-[#d4af37]/80 bg-white px-3 py-2 text-xs font-bold text-[#0c2246] focus:outline-none focus:ring-2 focus:ring-[#d4af37] text-left"
            />

            <label className="flex items-start gap-2 text-[10.5px] font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={parentEmailConfirmed}
                onChange={(e) => setParentEmailConfirmed(e.target.checked)}
                className="mt-0.5 accent-[#057a55]"
              />
              <span>أؤكد أن هذا البريد خاص بولي الأمر لاستلام ومتابعة تقارير الحصص والاختبارات.</span>
            </label>

            {parentEmailMsg && (
              <p
                className={`rounded-xl px-2.5 py-1.5 text-[10.5px] font-bold border ${
                  parentEmailMsg.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                {parentEmailMsg.text}
              </p>
            )}

            <button
              type="submit"
              disabled={parentEmailSaving}
              className="w-full rounded-xl bg-[#0c2246] border border-[#e6c257] text-[#fbf0be] py-2 text-xs font-black cursor-pointer disabled:opacity-60"
            >
              {parentEmailSaving ? 'جاري الحفظ...' : 'تأكيد وحفظ إيميل ولي الأمر في Firestore'}
            </button>
          </form>
        </section>

        {/* Education Type Card — STRICTLY Government Arabic ONLY */}
        <section className="luxury-card rounded-3xl p-3.5 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-black text-[#0d254c]">نوع التعليم</h3>
            <p className="text-[10.5px] font-semibold text-slate-500">يحدد المواد الدراسية تلقائياً</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0d254c] border-2 border-[#e0b94b] px-4 py-1.5 text-xs font-black text-white shadow">
            <CheckCircle2 className="w-4 h-4 text-[#f3d77c]" />
            حكومي عربي
          </span>
        </section>

        {/* Favorite Subject Card */}
        <section className="bg-white/95 border border-[#e0b94b]/40 rounded-3xl p-3.5 shadow-sm space-y-2">
          <div className="flex items-center gap-1.5">
            <Heart className="w-4 h-4 text-emerald-600 fill-emerald-600" />
            <h3 className="text-[14px] font-black text-[#0d254c]">المادة اللي بيحبها</h3>
          </div>
          <button
            type="button"
            onClick={openEditor}
            className="w-full bg-emerald-50 border border-emerald-200 rounded-2xl px-3.5 py-2.5 flex items-center justify-between cursor-pointer hover:bg-emerald-100/70 transition"
          >
            <div className="text-right">
              <p className="text-sm font-black text-emerald-800">{favSub.name}</p>
              <p className="text-[11px] font-semibold text-emerald-700">ممتاز فيها</p>
            </div>
            <Star className="w-5 h-5 text-emerald-600 fill-emerald-600" />
          </button>
        </section>

        {/* Weak Subject Card */}
        <section className="bg-white/95 border border-[#e0b94b]/40 rounded-3xl p-3.5 shadow-sm space-y-2">
          <div className="flex items-center gap-1.5">
            <Target className="w-4 h-4 text-[#d9531e]" />
            <h3 className="text-[14px] font-black text-[#0d254c]">المادة الضعيف فيها</h3>
          </div>
          <button
            type="button"
            onClick={openEditor}
            className="w-full bg-orange-50 border border-orange-200 rounded-2xl px-3.5 py-2.5 flex items-center justify-between cursor-pointer hover:bg-orange-100/70 transition"
          >
            <div className="text-right">
              <p className="text-sm font-black text-[#b54708]">{weakSub.name}</p>
              <p className="text-[11px] font-semibold text-[#c45b16]">بنشتغل عليها معاً</p>
            </div>
            <TrendingUp className="w-5 h-5 text-[#d9531e]" />
          </button>
        </section>

        {/* Student Offline Downloads & Owner Teacher Office Shortcut */}
        <section className="space-y-2">
          <button
            type="button"
            onClick={onOpenDownloads}
            className="w-full navy-diamond-bg border-2 border-[#e0b94b] rounded-3xl p-3.5 text-right flex items-center justify-between gap-3 shadow-md cursor-pointer hover:brightness-105 transition"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-10 h-10 rounded-2xl bg-[#f3d77c]/20 border border-[#e0b94b] flex items-center justify-center text-[#f3d77c] shrink-0">
                <Download className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <p className="text-[13.5px] font-black text-[#fbf0be] truncate">
                  موادي وتحميلها بدون نت
                </p>
                <p className="text-[10.5px] font-bold text-white/80 truncate">
                  اختر مادتك أو الترم وحمّلها على التليفون والتابلت
                </p>
              </div>
            </div>
            <ChevronLeft className="w-5 h-5 text-[#f3d77c] shrink-0" />
          </button>

          {isOwner && (
            <button
              type="button"
              onClick={onOpenOffice}
              className="w-full bg-[#057a55] border-2 border-[#e0b94b] rounded-3xl p-3 text-right flex items-center justify-between gap-3 shadow cursor-pointer hover:brightness-105 transition"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-2xl bg-white/15 flex items-center justify-center text-[#f3d77c] shrink-0">
                  <BookOpen className="w-4.5 h-4.5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-black text-white truncate">
                    مكتب المعلمة — تحميل الكل (المالك فقط)
                  </p>
                  <p className="text-[10px] font-semibold text-emerald-100 truncate">
                    رفع وفهرسة منهج تانية إعدادي 2026/2027 على Firebase
                  </p>
                </div>
              </div>
              <ChevronLeft className="w-5 h-5 text-[#f3d77c] shrink-0" />
            </button>
          )}
        </section>

        {/* Progress per Subject — Starts honestly at 0% until real tests! */}
        <section className="luxury-card rounded-3xl p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-[#0d254c]" />
              <h3 className="text-[14px] font-black text-[#0d254c]">وقفنا فين في كل مادة</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowAllSubjects((v) => !v)}
              className="text-[11px] font-extrabold text-[#a87c24] flex items-center gap-0.5 cursor-pointer"
            >
              <span>{showAllSubjects ? 'إخفاء' : `عرض الكل (${GOVERNMENT_SUBJECTS.length})`}</span>
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-3">
            {visibleSubjects.map((sub) => {
              const p = progress[sub.id] || {
                subjectId: sub.id,
                percent: 0,
                lastTopic: 'اضغط لبدء الشرح مع الأستاذة سونيا',
                lessonsCompleted: 0,
              };
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => onOpenSubject(sub.id)}
                  className="w-full flex items-center gap-2.5 text-right cursor-pointer group"
                >
                  <span
                    className={`w-9 h-9 rounded-full ${sub.badgeBg} text-white font-black text-sm flex items-center justify-center shrink-0 shadow-sm`}
                  >
                    {sub.shortGlyph}
                  </span>
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-[#0d254c] group-hover:text-[#0b5ec9] truncate">
                        {sub.name}
                      </span>
                      <span className="text-[11px] font-black text-[#0d254c]">{p.percent}%</span>
                    </div>
                    <p className="text-[10.5px] font-semibold text-slate-500 truncate">{p.lastTopic}</p>
                    <div className="h-2 w-full bg-[#efe7cf] rounded-full overflow-hidden">
                      <div
                        className={`h-full ${sub.badgeBg} transition-all duration-500`}
                        style={{ width: `${p.percent}%` }}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Skills Mastery (0-100), Badges, Points & Offline Sync Dashboard */}
        <section className="luxury-card rounded-3xl p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Award className="w-4 h-4 text-[#a87c24]" />
              <h3 className="text-[14px] font-black text-[#0d254c]">ملف التقدم والمهارات والشارات</h3>
            </div>
            <div className="flex items-center gap-1.5">
              {pendingSyncCount > 0 ? (
                <button
                  type="button"
                  onClick={() => onSyncNow && onSyncNow()}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 text-amber-900 px-2 py-0.5 text-[9.5px] font-black cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>مزامنة ({pendingSyncCount})</span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 px-2 py-0.5 text-[9.5px] font-black">
                  {isFirebaseUser ? 'متزامن ✓' : (
                    <>
                      <WifiOff className="w-3 h-3" />
                      <span>IndexedDB</span>
                    </>
                  )}
                </span>
              )}
            </div>
          </div>

          {/* Points & Mastery Summary */}
          <div className="grid grid-cols-4 gap-1.5 text-center">
            <div className="rounded-xl bg-[#0d254c] text-[#f3d77c] p-2">
              <p className="text-[9px] font-bold opacity-85">النقاط</p>
              <p className="text-sm font-black">{student.totalPoints || 0}</p>
            </div>
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2">
              <p className="text-[9px] font-bold text-emerald-700">قوي</p>
              <p className="text-sm font-black text-emerald-800">
                {skills.filter((s) => s.level === 'strong').length}
              </p>
            </div>
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-2">
              <p className="text-[9px] font-bold text-amber-700">متوسط</p>
              <p className="text-sm font-black text-amber-800">
                {skills.filter((s) => s.level === 'medium').length}
              </p>
            </div>
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-2">
              <p className="text-[9px] font-bold text-rose-700">ضعيف</p>
              <p className="text-sm font-black text-rose-800">
                {skills.filter((s) => s.level === 'weak').length}
              </p>
            </div>
          </div>

          {/* Badges Grid */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-black text-[#0d254c]">
              الشارات ({(student.earnedBadges || []).length} من {BADGE_DEFINITIONS.length})
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {BADGE_DEFINITIONS.map((badge) => {
                const unlocked = (student.earnedBadges || []).includes(badge.id);
                const IconComp =
                  badge.icon === 'star'
                    ? Star
                    : badge.icon === 'trophy'
                      ? Trophy
                      : badge.icon === 'flame'
                        ? Flame
                        : badge.icon === 'target'
                          ? Target
                          : badge.icon === 'sparkles'
                            ? Sparkles
                            : Award;
                return (
                  <div
                    key={badge.id}
                    title={badge.description}
                    className={`rounded-2xl border p-2 text-center space-y-1 ${
                      unlocked
                        ? 'bg-[#fdf4d7] border-[#d4af37] text-[#0d254c]'
                        : 'bg-slate-50 border-slate-200 text-slate-400 opacity-70'
                    }`}
                  >
                    <IconComp
                      className={`w-4 h-4 mx-auto ${unlocked ? 'text-[#a87c24] fill-[#e0b94b]/40' : 'text-slate-400'}`}
                    />
                    <p className="text-[9.5px] font-black leading-tight">{badge.title}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Detailed Skill Mastery List (weakest first!) */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-black text-[#0d254c]">مستوى المهارات (من 0 إلى 100)</p>
            {skills.length === 0 ? (
              <p className="text-[10.5px] font-semibold text-slate-500 bg-slate-50 rounded-xl p-2.5 text-center">
                ابدأ أول اختبار تكيفي ليُحسب مستواك في كل مهارة تلقائياً (قوي / متوسط / ضعيف).
              </p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto pl-1">
                {[...skills]
                  .sort((a, b) => a.masteryPercent - b.masteryPercent)
                  .slice(0, 8)
                  .map((sk) => {
                    const barColor =
                      sk.level === 'strong'
                        ? 'bg-emerald-600'
                        : sk.level === 'medium'
                          ? 'bg-amber-500'
                          : 'bg-rose-500';
                    const badgeStyle =
                      sk.level === 'strong'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : sk.level === 'medium'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-rose-50 text-rose-700 border-rose-200';
                    return (
                      <div key={sk.skillKey} className="rounded-xl bg-[#fdf9ec] border border-[#eadbb0] p-2 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] font-black text-[#0d254c] truncate">
                            {getSubjectById(sk.subjectId).name} · {sk.skillLabel}
                          </span>
                          <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-black ${badgeStyle}`}>
                            {getSkillLevelLabelArabic(sk.level)} ({sk.masteryPercent}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-[#efe7cf] rounded-full overflow-hidden">
                          <div className={`h-full ${barColor}`} style={{ width: `${sk.masteryPercent}%` }} />
                        </div>
                        <p className="text-[9px] font-semibold text-slate-500">
                          {sk.term === 'term2' ? 'ترم 2' : 'ترم 1'} · محاولات: {sk.attemptsCount} · صح: {sk.correctCount} · مراجعة قادمة: {new Date(sk.nextReviewAt).toLocaleDateString('ar-EG')}
                        </p>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>

          {/* Recent Answers Preview */}
          {answers.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <p className="text-[11px] font-black text-[#0d254c]">
                آخر الإجابات المسجلة ({answers.length})
              </p>
              <div className="space-y-1 max-h-36 overflow-y-auto pl-1">
                {answers.slice(0, 5).map((ans) => (
                  <div
                    key={ans.id}
                    className="rounded-xl bg-white border border-slate-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10px]"
                  >
                    <div className="min-w-0">
                      <p className="font-black text-[#0d254c] truncate">
                        {getSubjectById(ans.subjectId).name} — {ans.lesson}
                      </p>
                      <p className="text-[9px] font-semibold text-slate-500">
                        {ans.term === 'term2' ? 'ترم 2' : 'ترم 1'} · محاولة {ans.attempts} · {ans.durationSeconds}ث
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-black ${
                        ans.outcome === 'correct'
                          ? 'bg-emerald-100 text-emerald-800'
                          : ans.outcome === 'partial'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {ans.outcome === 'correct' ? 'كاملة ✓' : ans.outcome === 'partial' ? 'متوسطة' : 'غلط'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Grades & Evaluation Summary Cards — ZERO fake scores! */}
        <section className="grid grid-cols-2 gap-2.5">
          <div className="navy-diamond-bg border-2 border-[#e0b94b]/70 rounded-3xl p-4 text-center text-white shadow-md flex flex-col items-center justify-center gap-1.5 min-h-[138px]">
            <div className="flex items-center gap-1 text-[#f3d77c] text-xs font-extrabold">
              <Trophy className="w-4 h-4" />
              <span>درجاته</span>
            </div>
            <div className="text-2xl font-black text-[#f3d77c]">
              {avgScore === null ? '—' : `${avgScore}%`}
            </div>
            <p className="text-[11px] font-bold text-white/85">
              {avgScore === null ? 'لا توجد درجات بعد' : `${quizzes.length} اختبار مكتمل`}
            </p>
            <p className="text-[10.5px] font-bold text-[#f3d77c] flex items-center gap-1">
              <Star className="w-3 h-3 fill-[#f3d77c]" />
              {student.totalStars || 0} نجمة
            </p>
          </div>

          <button
            type="button"
            onClick={onStartEvaluation}
            className="bg-white border border-[#e0b94b]/60 rounded-3xl p-4 text-center shadow-sm flex flex-col items-center justify-center gap-1.5 min-h-[138px] cursor-pointer hover:bg-[#fdf9ec] transition"
          >
            <h4 className="text-xs font-black text-[#0d254c]">تقييمه</h4>
            <div className="flex items-center gap-0.5">
              {[1, 2, 3, 4, 5].map((i) => (
                <Star
                  key={i}
                  className={`w-4 h-4 ${
                    i <= filledStars ? 'text-[#e0b94b] fill-[#e0b94b]' : 'text-slate-300'
                  }`}
                />
              ))}
            </div>
            <p className="text-sm font-black text-[#0d254c]">
              {avgScore === null ? 'ابدأ التقييم' : avgScore >= 85 ? 'ممتاز' : avgScore >= 70 ? 'جيد جداً' : 'يحتاج تقوية'}
            </p>
            <p className="text-[10px] font-semibold text-slate-500 leading-snug">
              {avgScore === null
                ? 'أجب على أول سؤال مع الأستاذة سونيا ليظهر تقييمك الحقيقي'
                : 'اضغط لخوض اختبار جديد وتحديث تقييمك'}
            </p>
          </button>
        </section>

        {/* Phase 2: Persona Selector (Sonia / Mister) & Student Learning Hub */}
        <PersonaSelectorCard student={student} onUpdateProfile={onUpdateProfile} />

        <StudentPhase2Dashboard
          student={student}
          curriculumFiles={curriculumFiles}
          mistakes={mistakes}
          placements={placements}
          dictations={dictations}
          safetyAlerts={safetyAlerts}
          dailyChallenge={dailyChallenge}
          onUpdateMistake={onUpdateMistake}
          onAddMistake={onAddMistake}
          onSavePlacement={onSavePlacement}
          onSaveDictation={onSaveDictation}
          onSaveDailyChallenge={onSaveDailyChallenge}
          onAwardBonus={onAwardBonus}
          onOpenSubject={onOpenSubject}
        />
      </main>

      {/* Edit Profile Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-[#081834]/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-sm bg-[#fdfaf0] border-2 border-[#e0b94b] rounded-3xl p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-[#0d254c]">تعديل بيانات الطالب</h3>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="p-1.5 rounded-full bg-slate-200 text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="block text-[11px] font-bold text-[#0d254c]">
                اسم الطالب
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#c89b3c]/60 bg-white px-3 py-2 text-xs font-bold text-[#0d254c]"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[11px] font-bold text-[#0d254c]">
                  السن
                  <input
                    type="number"
                    min={6}
                    max={25}
                    value={form.age}
                    onChange={(e) => setForm({ ...form, age: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-[#c89b3c]/60 bg-white px-3 py-2 text-xs font-bold text-[#0d254c]"
                  />
                </label>
                <label className="block text-[11px] font-bold text-[#0d254c]">
                  المحافظة
                  <input
                    type="text"
                    value={form.governorate}
                    onChange={(e) => setForm({ ...form, governorate: e.target.value })}
                    placeholder="مثال: القاهرة"
                    className="mt-1 w-full rounded-xl border border-[#c89b3c]/60 bg-white px-3 py-2 text-xs font-bold text-[#0d254c]"
                  />
                </label>
              </div>

              <label className="block text-[11px] font-bold text-[#0d254c]">
                اسم المدرسة
                <input
                  type="text"
                  value={form.schoolName}
                  onChange={(e) => setForm({ ...form, schoolName: e.target.value })}
                  placeholder="مثال: مدرسة النور الإعدادية"
                  className="mt-1 w-full rounded-xl border border-[#c89b3c]/60 bg-white px-3 py-2 text-xs font-bold text-[#0d254c]"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[11px] font-bold text-[#0d254c]">
                  المادة المفضلة
                  <select
                    value={form.favoriteSubject}
                    onChange={(e) => setForm({ ...form, favoriteSubject: e.target.value as SubjectId })}
                    className="mt-1 w-full rounded-xl border border-[#c89b3c]/60 bg-white px-2 py-2 text-xs font-bold text-[#0d254c]"
                  >
                    {GOVERNMENT_SUBJECTS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-[11px] font-bold text-[#0d254c]">
                  مادة تحتاج تقوية
                  <select
                    value={form.weakSubject}
                    onChange={(e) => setForm({ ...form, weakSubject: e.target.value as SubjectId })}
                    className="mt-1 w-full rounded-xl border border-[#c89b3c]/60 bg-white px-2 py-2 text-xs font-bold text-[#0d254c]"
                  >
                    {GOVERNMENT_SUBJECTS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="flex-1 rounded-xl border border-slate-300 bg-white py-2 text-xs font-bold text-slate-700 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-xl bg-[#0d254c] border border-[#e0b94b] py-2 text-xs font-black text-[#f3d77c] cursor-pointer disabled:opacity-60"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ البيانات'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
