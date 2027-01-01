import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Brain,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  FileText,
  Lock,
  Mic,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Target,
  Trash2,
  Unlock,
  UserCheck,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import {
  ChallengeLevel,
  CognitiveScores,
  CurriculumFileRecord,
  DailyChallengeState,
  DictationEntry,
  ExplanationStyle,
  LessonMasteryItem,
  MistakeNotebookEntry,
  OwnerCorrection,
  PlacementTestResult,
  QuotaStatus,
  RoleplayMode,
  SafetyAlertEntry,
  SoniaUtteranceLog,
  StudentProfile,
  SubjectId,
  TeacherPersonaId,
} from '../types';
import { GOVERNMENT_SUBJECTS, getSubjectById } from '../data/curriculumData';
import { splitFileIntoPages } from '../lib/arabicSearch';
import { requestSoniaPlacement, requestSoniaSummarize } from '../lib/koreVoiceClient';
import {
  CHALLENGE_LADDER,
  EXPLANATION_STYLES,
  ROLEPLAY_MODES,
  buildDailyChallenge,
  buildDailyStudyPlan,
  evaluateDictationLocally,
  getDueMistakes,
  getTeacherPersonaConfig,
  getTodayDateKey,
} from '../lib/soniaTeachingEngine';

// ---------------------------------------------------------------------------
// 1. Guardian Consent Gate (Mandatory before student starts)
// ---------------------------------------------------------------------------

export const ParentConsentGate: React.FC<{
  studentName: string;
  parentEmail?: string;
  consentVersion?: string;
  changeNote?: string | null;
  onAccept: (payload: { studentAccepted: boolean; parentAccepted: boolean }) => Promise<{ ok: boolean; error?: string }>;
}> = ({ studentName, parentEmail, consentVersion = 'v1', changeNote, onAccept }) => {
  const [checkedStudent, setCheckedStudent] = useState(false);
  const [checkedParent, setCheckedParent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const canProceed = checkedStudent && checkedParent && !saving;

  const handleConfirm = async () => {
    if (!canProceed) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await onAccept({ studentAccepted: true, parentAccepted: true });
      if (!res.ok) {
        setSaveError(res.error || 'تعذر حفظ الموافقة على السحابة — تم حفظها محلياً على جهازك ولن تتكرر.');
      }
    } catch (err: any) {
      setSaveError(err?.message || 'حدث خطأ أثناء حفظ الموافقة.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-[#08172d]/85 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border-2 border-[#f5b82e]/70 bg-[#fffaf0] text-[#0d2546] shadow-2xl">
        <div className="flex items-center gap-3 bg-[#0d2546] px-5 py-4 text-white">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#f5b82e]/20 text-[#f5b82e]">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-base font-extrabold">موافقة الطالب وولي الأمر (مرة واحدة)</h2>
            <p className="text-[11px] text-[#f8d77a]">
              {studentName || 'الطالب'} · نسخة النص: {consentVersion}
            </p>
          </div>
        </div>

        <div className="space-y-3 p-5 text-xs leading-6">
          {changeNote && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-[11px] font-bold text-amber-950">
              {changeNote}
            </div>
          )}

          <p className="font-semibold text-[#16345c]">
            تُسجّل هذه الموافقة مرة واحدة فقط وتُحفظ في حساب الطالب وعلى الجهاز، ولن تظهر مرة أخرى:
          </p>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-[#d9c8a3] bg-white p-3">
            <input
              type="checkbox"
              checked={checkedStudent}
              onChange={(e) => setCheckedStudent(e.target.checked)}
              className="mt-1 h-4 w-4 accent-[#0d2546]"
            />
            <span>
              <strong>موافقة الطالب:</strong> أوافق على التعلم مع الأستاذة سونيا / مستر كريم
              باحترام، وأفهم أنها معلمة دراسية فقط لحفظ خصوصيتي ودرجاتي.
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-[#d9c8a3] bg-white p-3">
            <input
              type="checkbox"
              checked={checkedParent}
              onChange={(e) => setCheckedParent(e.target.checked)}
              className="mt-1 h-4 w-4 accent-[#0d2546]"
            />
            <span>
              <strong>موافقة ولي الأمر:</strong> أوافق إن صوت الطالب وكتاباته ودرجاته تكون خاصة
              بالطالب وولي الأمر{parentEmail ? ` (${parentEmail})` : ''} وإدارة المنصة فقط، وأن
              سونيا معلم دراسي فقط وليست طبيباً أو أخصائياً نفسياً.
            </span>
          </label>

          {saveError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-800">
              {saveError}
            </div>
          )}

          <button
            type="button"
            disabled={!canProceed}
            onClick={() => void handleConfirm()}
            className={`mt-2 w-full rounded-2xl py-3 text-sm font-extrabold transition ${
              canProceed
                ? 'bg-[#0d2546] text-[#f5b82e] shadow-md hover:bg-[#16345c]'
                : 'cursor-not-allowed bg-slate-200 text-slate-400'
            }`}
          >
            {saving ? 'جاري حفظ الموافقة...' : 'موافق — احفظ وابدأ الحصة'}
          </button>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. Persona Selector Card (الأستاذة سونيا / مستر كريم + lock/unlock)
// ---------------------------------------------------------------------------

export const PersonaSelectorCard: React.FC<{
  student: StudentProfile;
  onUpdateProfile: (updates: Partial<StudentProfile>) => Promise<void>;
}> = ({ student, onUpdateProfile }) => {
  const activePersona: TeacherPersonaId = student.teacherPersona || 'sonia';
  const locked = Boolean(student.personaLocked);
  const [busy, setBusy] = useState(false);

  const soniaCfg = getTeacherPersonaConfig('sonia', student.grade);
  const misterCfg = getTeacherPersonaConfig('mister', student.grade);
  const activeCfg = activePersona === 'mister' ? misterCfg : soniaCfg;

  const selectPersona = async (persona: TeacherPersonaId) => {
    if (locked || busy || persona === activePersona) return;
    setBusy(true);
    try {
      await onUpdateProfile({ teacherPersona: persona });
    } finally {
      setBusy(false);
    }
  };

  const toggleLock = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onUpdateProfile({
        teacherPersona: activePersona,
        personaLocked: !locked,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-3xl border border-[#e3d2af] bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <UserCheck className="h-5 w-5 text-[#0d2546]" />
          <div>
            <h3 className="text-sm font-extrabold text-[#0d2546]">اختيار المعلم والشخصية الصوتية</h3>
            <p className="text-[11px] text-slate-500">{activeCfg.stageToneLabel}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void toggleLock()}
          disabled={busy}
          className={`flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition ${
            locked
              ? 'bg-[#0d2546] text-[#f5b82e]'
              : 'border border-[#d9c8a3] bg-[#fffaf0] text-[#0d2546]'
          }`}
        >
          {locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          {locked ? 'مثبّت' : 'تثبيت الاختيار'}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          disabled={locked || busy}
          onClick={() => void selectPersona('sonia')}
          className={`flex flex-col items-center gap-2 rounded-2xl border-2 p-3 text-center transition ${
            activePersona === 'sonia'
              ? 'border-[#f5b82e] bg-[#fff8e6]'
              : 'border-slate-200 bg-slate-50 hover:border-slate-300'
          } ${locked && activePersona !== 'sonia' ? 'opacity-50' : ''}`}
        >
          <img
            src="/images/sonia-portrait-v3.jpg"
            alt="الأستاذة سونيا"
            className="h-14 w-14 rounded-full border-2 border-[#f5b82e] object-cover object-top"
          />
          <div>
            <div className="text-xs font-extrabold text-[#0d2546]">الأستاذة سونيا</div>
            <div className="text-[10px] text-slate-500">صوت أنثوي دافئ · هزار لطيف</div>
          </div>
        </button>

        <button
          type="button"
          disabled={locked || busy}
          onClick={() => void selectPersona('mister')}
          className={`flex flex-col items-center gap-2 rounded-2xl border-2 p-3 text-center transition ${
            activePersona === 'mister'
              ? 'border-[#f5b82e] bg-[#fff8e6]'
              : 'border-slate-200 bg-slate-50 hover:border-slate-300'
          } ${locked && activePersona !== 'mister' ? 'opacity-50' : ''}`}
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-[#0d2546] bg-[#0d2546] text-[#f5b82e]">
            <BookOpen className="h-7 w-7" />
          </div>
          <div>
            <div className="text-xs font-extrabold text-[#0d2546]">مستر كريم</div>
            <div className="text-[10px] text-slate-500">صوت رجالي حازم وودود · تحدي</div>
          </div>
        </button>
      </div>

      <p className="mt-2.5 rounded-xl bg-[#f7f2e7] px-3 py-2 text-[11px] leading-5 text-[#16345c]">
        «{activeCfg.greetingStyle}» — عامية مصرية قريبة والمصطلحات العلمية بالفصحى الصح، ومن غير
        إنجليزي على الفاضي إلا في حصة الإنجليزي.
      </p>
    </section>
  );
};

// ---------------------------------------------------------------------------
// 3. Classroom Lesson Controls Drawer
// ---------------------------------------------------------------------------

export const LessonControlsDrawer: React.FC<{
  open: boolean;
  onClose: () => void;
  subjectId: SubjectId;
  curriculumFiles: CurriculumFileRecord[];
  teacherPersona: TeacherPersonaId;
  explanationStyle: ExplanationStyle;
  roleplayMode: RoleplayMode;
  challengeLevel: ChallengeLevel;
  cognitiveScores: CognitiveScores;
  cognitiveHint: string;
  lessonTitle: string;
  lessonMapPoints: string[];
  sourceNote: string;
  quotaStatus: QuotaStatus | null;
  isOffline: boolean;
  onSelectLibraryLesson: (lessonTitle: string, sourceFileTitle: string, pageLabel: string, pageText: string) => void;
  onChangeStyle: (style: ExplanationStyle) => void;
  onChangeRoleplay: (mode: RoleplayMode) => void;
  onChangeChallengeLevel: (level: ChallengeLevel) => void;
  onRequestExplainNow: () => void;
  onSaveSummaryMastery: (item: LessonMasteryItem) => Promise<void> | void;
}> = ({
  open,
  onClose,
  subjectId,
  curriculumFiles,
  teacherPersona,
  explanationStyle,
  roleplayMode,
  challengeLevel,
  cognitiveScores,
  cognitiveHint,
  lessonTitle,
  lessonMapPoints,
  sourceNote,
  quotaStatus,
  isOffline,
  onSelectLibraryLesson,
  onChangeStyle,
  onChangeRoleplay,
  onChangeChallengeLevel,
  onRequestExplainNow,
  onSaveSummaryMastery,
}) => {
  const [summaryText, setSummaryText] = useState('');
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryResult, setSummaryResult] = useState<{
    masteryPercent: number;
    feedback: string;
    missingPoints: string[];
  } | null>(null);

  const subject = getSubjectById(subjectId);

  const libraryLessons = useMemo(() => {
    const subFiles = curriculumFiles.filter(
      (f) => f.subjectId === subjectId && !f.needsReview
    );
    const items: Array<{
      key: string;
      lessonTitle: string;
      fileTitle: string;
      pageLabel: string;
      pageText: string;
    }> = [];
    for (const file of subFiles) {
      const pages = splitFileIntoPages(file);
      if (pages.length === 0) {
        items.push({
          key: `${file.id}_0`,
          lessonTitle: file.lesson || file.title,
          fileTitle: file.title,
          pageLabel: file.pageRange || 'ص 1',
          pageText: file.contentText || file.title,
        });
      } else {
        for (const p of pages.slice(0, 6)) {
          items.push({
            key: `${file.id}_${p.pageNumber}`,
            lessonTitle: p.lesson || file.title,
            fileTitle: p.fileTitle,
            pageLabel: p.pageLabel,
            pageText: p.rawText,
          });
        }
      }
    }
    return items.slice(0, 20);
  }, [curriculumFiles, subjectId]);

  if (!open) return null;

  const handleEvaluateSummary = async () => {
    const trimmed = summaryText.trim();
    if (!trimmed || summaryLoading) return;
    setSummaryLoading(true);
    setSummaryResult(null);

    const sourceText = lessonMapPoints.join('\n') || sourceNote || lessonTitle;
    try {
      const res = !isOffline
        ? await requestSoniaSummarize({
            lessonTitle: lessonTitle || subject.name,
            sourceText,
            studentSummary: trimmed,
            teacherPersona,
          })
        : null;

      let masteryPercent = 65;
      let feedback = '';
      let missingPoints: string[] = [];

      if (res?.ok && typeof res.masteryPercent === 'number') {
        masteryPercent = res.masteryPercent;
        feedback = res.feedback || 'ملخص جميل يا بطل!';
        missingPoints = res.missingPoints || [];
      } else {
        const keywords = lessonMapPoints
          .flatMap((pt) => pt.split(/\s+/))
          .filter((w) => w.length >= 4)
          .slice(0, 12);
        const hits = keywords.filter((kw) => trimmed.includes(kw));
        masteryPercent =
          keywords.length > 0
            ? Math.min(98, Math.max(35, Math.round((hits.length / Math.max(3, keywords.length / 2)) * 100)))
            : trimmed.length >= 25
              ? 78
              : 45;
        missingPoints = lessonMapPoints.filter((pt) => !pt.split(/\s+/).some((w) => w.length >= 4 && trimmed.includes(w))).slice(0, 3);
        feedback =
          masteryPercent >= 75
            ? 'تلخيص ممتاز يثبت إنك فاهم الدرس بكلامك!'
            : 'بداية حلوة — راجع النقط اللي تحت وضيفها في ملخصك.';
      }

      setSummaryResult({ masteryPercent, feedback, missingPoints });

      const cleanKey = `${subjectId}_${(lessonTitle || 'lesson').replace(/[^a-zA-Z0-9\u0600-\u06FF]+/g, '_').slice(0, 40)}`;
      const safeKey = `lm_${cleanKey.replace(/[^\w]/g, '_')}_${Date.now().toString(36).slice(-4)}`;

      await onSaveSummaryMastery({
        lessonKey: safeKey,
        subjectId,
        term: 'term1',
        unit: subject.term1Units[0] || 'الوحدة الأولى',
        lessonTitle: lessonTitle || subject.name,
        points: lessonMapPoints.slice(0, 12),
        mastered: masteryPercent >= 75,
        quizScorePercent: masteryPercent,
        studentSummary: trimmed.slice(0, 800),
        summaryFeedback: feedback.slice(0, 500),
        updatedAt: new Date().toISOString(),
      });
    } finally {
      setSummaryLoading(false);
    }
  };

  const showFallbackNotice = isOffline || (quotaStatus && quotaStatus.level !== 'ok');

  return (
    <div dir="rtl" className="fixed inset-0 z-[110] flex justify-start bg-[#08172d]/60 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-sm flex-col bg-[#fffaf0] text-[#0d2546] shadow-2xl">
        <div className="flex items-center justify-between bg-[#0d2546] px-4 py-3 text-white">
          <div>
            <h3 className="text-sm font-extrabold">أدوات الشرح والتعلّم</h3>
            <p className="text-[11px] text-[#f8d77a]">{subject.name} · من المكتبة فقط</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-white/10 p-1.5 text-white hover:bg-white/20"
            aria-label="إغلاق أدوات الشرح"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {showFallbackNotice && (
            <div className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-900">
              {isOffline ? (
                <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              )}
              <span>
                {isOffline
                  ? 'الإنترنت مفصول — الشرح شغّال محلياً من المكتبة المحفوظة والأسئلة الجاهزة.'
                  : quotaStatus?.messageArabic || 'اقتربنا من حد الاستخدام اليومي — سيتم الاعتماد على المكتبة المحلية تلقائياً عند الحاجة.'}
              </span>
            </div>
          )}

          {/* Library lesson picker */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-extrabold text-[#0d2546]">
              <BookOpen className="h-4 w-4 text-[#d99714]" />
              <span>اختر درس من المكتبة المرفوعة</span>
            </div>
            {libraryLessons.length === 0 ? (
              <div className="rounded-xl border border-dashed border-amber-400 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                لا توجد ملفات مفهرسة لـ {subject.name} بعد. لن يخترع المعلم منهجاً خارج المكتبة.
              </div>
            ) : (
              <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-2xl border border-[#e3d2af] bg-white p-2">
                {libraryLessons.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() =>
                      onSelectLibraryLesson(item.lessonTitle, item.fileTitle, item.pageLabel, item.pageText)
                    }
                    className="w-full rounded-xl border border-slate-100 bg-[#fffaf0] px-2.5 py-2 text-right transition hover:border-[#f5b82e]"
                  >
                    <div className="truncate font-bold text-[#0d2546]">{item.lessonTitle}</div>
                    <div className="truncate text-[10px] text-slate-500">
                      {item.fileTitle} · {item.pageLabel}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 5 Explanation styles */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-extrabold text-[#0d2546]">
              <Sparkles className="h-4 w-4 text-[#d99714]" />
              <span>طريقة الشرح (5 أساليب)</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {EXPLANATION_STYLES.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => onChangeStyle(st.id)}
                  className={`rounded-xl border px-2.5 py-2 text-right transition ${
                    explanationStyle === st.id
                      ? 'border-[#0d2546] bg-[#0d2546] text-[#f5b82e]'
                      : 'border-[#e3d2af] bg-white text-[#0d2546] hover:border-[#f5b82e]'
                  }`}
                >
                  <div className="font-bold">{st.label}</div>
                  <div
                    className={`text-[10px] ${
                      explanationStyle === st.id ? 'text-white/80' : 'text-slate-500'
                    }`}
                  >
                    {st.shortDesc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* 3 Roleplay modes */}
          <div className="space-y-1.5">
            <div className="font-extrabold text-[#0d2546]">وضع التمثيل والمناظرة</div>
            <div className="grid grid-cols-2 gap-1.5">
              {ROLEPLAY_MODES.map((rm) => (
                <button
                  key={rm.id}
                  type="button"
                  onClick={() => onChangeRoleplay(rm.id)}
                  className={`rounded-xl border px-2 py-1.5 text-right text-[11px] font-bold transition ${
                    roleplayMode === rm.id
                      ? 'border-[#d99714] bg-[#fff4d6] text-[#0d2546]'
                      : 'border-[#e3d2af] bg-white text-slate-600'
                  }`}
                >
                  {rm.label}
                </button>
              ))}
            </div>
          </div>

          {/* Challenge ladder */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-extrabold text-[#0d2546]">
              <Zap className="h-4 w-4 text-[#d99714]" />
              <span>سلم التحدي والملاوعة</span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {CHALLENGE_LADDER.map((cl) => (
                <button
                  key={cl.id}
                  type="button"
                  onClick={() => onChangeChallengeLevel(cl.id)}
                  className={`rounded-xl border py-1.5 text-[10px] font-extrabold transition ${
                    challengeLevel === cl.id
                      ? 'border-[#0d2546] bg-[#f5b82e] text-[#0d2546]'
                      : 'border-[#e3d2af] bg-white text-slate-600'
                  }`}
                >
                  {cl.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                onRequestExplainNow();
                onClose();
              }}
              className="w-full rounded-xl bg-[#0d2546] py-2 text-xs font-extrabold text-[#f5b82e] hover:bg-[#16345c]"
            >
              اشرح بهذا الأسلوب الآن
            </button>
          </div>

          {/* 3-dimension cognitive meter */}
          <div className="space-y-2 rounded-2xl border border-[#e3d2af] bg-white p-3">
            <div className="flex items-center gap-1.5 font-extrabold text-[#0d2546]">
              <Brain className="h-4 w-4 text-[#0b5ec9]" />
              <span>قياس الأبعاد الثلاثة (لك وحدك)</span>
            </div>
            {[
              { label: 'الفهم', value: cognitiveScores.understanding, color: 'bg-emerald-500' },
              { label: 'الذكاء', value: cognitiveScores.intelligence, color: 'bg-[#0b5ec9]' },
              { label: 'الحفظ', value: cognitiveScores.memory, color: 'bg-amber-500' },
            ].map((m) => (
              <div key={m.label} className="space-y-0.5">
                <div className="flex justify-between text-[11px] font-bold">
                  <span>{m.label}</span>
                  <span>{m.value}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                  <div className={`h-full rounded-full ${m.color}`} style={{ width: `${m.value}%` }} />
                </div>
              </div>
            ))}
            {cognitiveHint && (
              <p className="rounded-lg bg-[#fff8e6] px-2 py-1.5 text-[11px] text-[#7c5600]">
                {cognitiveHint}
              </p>
            )}
          </div>

          {/* Lesson map + post-lesson summary */}
          <div className="space-y-2 rounded-2xl border border-[#e3d2af] bg-white p-3">
            <div className="flex items-center gap-1.5 font-extrabold text-[#0d2546]">
              <Target className="h-4 w-4 text-[#d99714]" />
              <span>خريطة الدرس وتلخيصك</span>
            </div>
            {lessonMapPoints.length > 0 && (
              <ul className="list-disc space-y-1 pr-4 text-[11px] text-slate-700">
                {lessonMapPoints.slice(0, 5).map((pt, i) => (
                  <li key={i}>{pt}</li>
                ))}
              </ul>
            )}
            <textarea
              value={summaryText}
              onChange={(e) => setSummaryText(e.target.value)}
              rows={3}
              placeholder="لخّص الدرس بكلامك هنا عشان نقولك إيه اللي فهمته وإيه اللي ناقص..."
              className="w-full rounded-xl border border-[#d9c8a3] bg-[#fffaf0] p-2 text-xs outline-none focus:border-[#0d2546]"
            />
            <button
              type="button"
              disabled={!summaryText.trim() || summaryLoading}
              onClick={() => void handleEvaluateSummary()}
              className="w-full rounded-xl bg-[#f5b82e] py-2 text-xs font-extrabold text-[#0d2546] disabled:opacity-50"
            >
              {summaryLoading ? 'جاري مراجعة ملخصك...' : 'قيّم ملخصي وثبّت الدرس'}
            </button>
            {summaryResult && (
              <div className="space-y-1 rounded-xl bg-emerald-50 p-2.5 text-[11px] text-emerald-900">
                <div className="font-extrabold">درجة إتقان التلخيص: {summaryResult.masteryPercent}%</div>
                <p>{summaryResult.feedback}</p>
                {summaryResult.missingPoints.length > 0 && (
                  <ul className="list-disc pr-4 text-amber-800">
                    {summaryResult.missingPoints.map((mp, idx) => (
                      <li key={idx}>نقطة ناقصة: {mp}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 4. Student Phase 2 Dashboard (inside AccountScreen)
// ---------------------------------------------------------------------------

interface PlacementQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  skill: 'memory' | 'understanding' | 'intelligence';
}

export const StudentPhase2Dashboard: React.FC<{
  student: StudentProfile;
  curriculumFiles: CurriculumFileRecord[];
  mistakes: MistakeNotebookEntry[];
  placements: PlacementTestResult[];
  dictations: DictationEntry[];
  safetyAlerts: SafetyAlertEntry[];
  dailyChallenge: DailyChallengeState | null;
  onUpdateMistake: (updated: MistakeNotebookEntry) => Promise<void> | void;
  onAddMistake: (entry: {
    subjectId: SubjectId;
    lessonTitle: string;
    questionText: string;
    studentAnswer: string;
    correctAnswer: string;
    reason: string;
  }) => Promise<void> | void;
  onSavePlacement: (result: PlacementTestResult) => Promise<void> | void;
  onSaveDictation: (entry: DictationEntry) => Promise<void> | void;
  onSaveDailyChallenge: (state: DailyChallengeState) => void;
  onAwardBonus: (stars: number, points: number) => Promise<void> | void;
  onOpenSubject: (subjectId: SubjectId) => void;
}> = ({
  student,
  curriculumFiles,
  mistakes,
  placements,
  dictations,
  safetyAlerts,
  dailyChallenge,
  onUpdateMistake,
  onAddMistake,
  onSavePlacement,
  onSaveDictation,
  onSaveDailyChallenge,
  onAwardBonus,
  onOpenSubject,
}) => {
  const [activeTab, setActiveTab] = useState<'plan' | 'mistakes' | 'dictation' | 'challenge' | 'placement'>('plan');

  // Mistake review state
  const [preExamMode, setPreExamMode] = useState(false);
  const dueMistakes = useMemo(() => getDueMistakes(mistakes), [mistakes]);
  const reviewList = preExamMode ? mistakes.filter((m) => m.stage !== 'mastered') : dueMistakes;

  // Dictation state
  const [dictSubject, setDictSubject] = useState<SubjectId>('arabic');
  const [dictTarget, setDictTarget] = useState('العلم نور يبني العقول ويحمي الأوطان بالعمل والاجتهاد');
  const [dictWritten, setDictWritten] = useState('');
  const [dictResult, setDictResult] = useState<DictationEntry | null>(dictations[0] || null);

  // Daily challenge state
  const todayKey = getTodayDateKey();
  const activeChallenge = useMemo(() => {
    if (dailyChallenge && dailyChallenge.dateKey === todayKey) return dailyChallenge;
    return buildDailyChallenge({
      subjectId: student.weakSubject || 'arabic',
      curriculumFiles,
      dateKey: todayKey,
    });
  }, [dailyChallenge, todayKey, student.weakSubject, curriculumFiles]);

  // Placement test state
  const [placeSubject, setPlaceSubject] = useState<SubjectId>(student.weakSubject || 'arabic');
  const [placeLoading, setPlaceLoading] = useState(false);
  const [placeQuestions, setPlaceQuestions] = useState<PlacementQuestion[]>([]);
  const [placeAnswers, setPlaceAnswers] = useState<Record<number, number>>({});
  const [placeDone, setPlaceDone] = useState<PlacementTestResult | null>(null);

  const studyPlan = useMemo(
    () =>
      buildDailyStudyPlan({
        weakSubject: student.weakSubject || 'arabic',
        favoriteSubject: student.favoriteSubject || 'science',
        dueMistakes,
        placements,
      }),
    [student.weakSubject, student.favoriteSubject, dueMistakes, placements]
  );

  const loadSentenceFromLibrary = () => {
    const subFiles = curriculumFiles.filter((f) => f.subjectId === dictSubject && !f.needsReview);
    const pages = subFiles.flatMap((f) => splitFileIntoPages(f));
    const line = pages
      .flatMap((p) => p.rawText.split('\n'))
      .map((l) => l.trim())
      .find((l) => l.length >= 25 && l.length <= 100);
    if (line) {
      setDictTarget(line);
      setDictWritten('');
      setDictResult(null);
    }
  };

  const handleCheckDictation = async () => {
    if (!dictWritten.trim()) return;
    const entry = evaluateDictationLocally({
      subjectId: dictSubject,
      targetText: dictTarget,
      writtenText: dictWritten,
    });
    setDictResult(entry);
    await onSaveDictation(entry);
    if (entry.accuracyPercent < 90 && entry.mistakes.length > 0) {
      await onAddMistake({
        subjectId: dictSubject,
        lessonTitle: 'تدريب إملاء',
        questionText: `اكتب الجملة بشكل صحيح: «${dictTarget.slice(0, 70)}»`,
        studentAnswer: dictWritten.slice(0, 120),
        correctAnswer: dictTarget.slice(0, 120),
        reason: entry.mistakes[0],
      });
    } else if (entry.accuracyPercent >= 90) {
      await onAwardBonus(1, 15);
    }
  };

  const handleAnswerChallenge = async (optionIdx: number) => {
    if (activeChallenge.completed) return;
    const isCorrect = optionIdx === activeChallenge.correctIndex;
    const updated: DailyChallengeState = {
      ...activeChallenge,
      completed: true,
      selectedIndex: optionIdx,
      earnedStars: isCorrect ? 2 : 0,
      earnedPoints: isCorrect ? 25 : 5,
    };
    onSaveDailyChallenge(updated);
    await onAwardBonus(updated.earnedStars, updated.earnedPoints);
    if (!isCorrect) {
      await onAddMistake({
        subjectId: activeChallenge.subjectId,
        lessonTitle: 'تحدي الذكاء اليومي',
        questionText: activeChallenge.question,
        studentAnswer: activeChallenge.options[optionIdx] || '',
        correctAnswer: activeChallenge.options[activeChallenge.correctIndex] || '',
        reason: activeChallenge.explanation,
      });
    }
  };

  const startPlacementTest = async () => {
    setPlaceLoading(true);
    setPlaceDone(null);
    setPlaceAnswers({});
    const subFiles = curriculumFiles.filter((f) => f.subjectId === placeSubject && !f.needsReview);
    const context = subFiles
      .map((f) => `${f.title}: ${(f.contentText || '').slice(0, 600)}`)
      .join('\n')
      .slice(0, 2200);

    try {
      const api = await requestSoniaPlacement({ subjectId: placeSubject, curriculumContext: context });
      if (api?.ok && api.questions && api.questions.length > 0) {
        setPlaceQuestions(api.questions);
      } else {
        // Offline / fallback 3-dimension diagnostic derived from subject curriculum
        const subName = getSubjectById(placeSubject).name;
        const unit = getSubjectById(placeSubject).term1Units[0] || 'الوحدة الأولى';
        setPlaceQuestions([
          {
            question: `في مادة ${subName}: ما أفضل خطوة لفهم «${unit}» من البداية؟`,
            options: [
              'فهم الفكرة الرئيسية ثم التطبيق بمثال من حياتي',
              'حفظ الكلمات فقط من غير ما أعرف معناها',
              'القفز على الامتحان النهائي فوراً',
              'تجاهل الأمثلة والاعتماد على التخمين',
            ],
            correctIndex: 0,
            explanation: 'الفهم ثم التطبيق هو الأساس في قياس المستوى.',
            skill: 'understanding',
          },
          {
            question: `تذكّر: أي جزء من منهج ${subName} محتاج مراجعة أسبوعية؟`,
            options: [
              'القواعد والغلطات المسجلة في دفتر الغلطات',
              'الدروس اللي حفظتها مرة واحدة وخلاص',
              'صفحة الغلاف فقط',
              'لا يحتاج مراجعة',
            ],
            correctIndex: 0,
            explanation: 'المراجعة المتباعدة يوم 1 ويوم 7 تثبت المعلومة في الذاكرة.',
            skill: 'memory',
          },
          {
            question: `سؤال ذكاء (${subName}): لو قابلت سؤالاً صعباً في ${unit} بصيغة جديدة، تعمل إيه؟`,
            options: [
              'أقسمه لخطوات صغيرة وأربطه بالقاعدة اللي فهمتها',
              'أسيبه فاضي فوراً',
              'أختار أطول إجابة عشوائياً',
              'أحفظ رقم الإجابة من غير فهم',
            ],
            correctIndex: 0,
            explanation: 'التحليل وربط الفكرة هو مقياس الذكاء الحقيقي.',
            skill: 'intelligence',
          },
        ]);
      }
    } finally {
      setPlaceLoading(false);
    }
  };

  const finishPlacementTest = async () => {
    if (placeQuestions.length === 0) return;
    let memOk = 0;
    let memAll = 0;
    let undOk = 0;
    let undAll = 0;
    let intOk = 0;
    let intAll = 0;
    let totalOk = 0;

    placeQuestions.forEach((q, idx) => {
      const ok = placeAnswers[idx] === q.correctIndex;
      if (ok) totalOk += 1;
      if (q.skill === 'memory') {
        memAll += 1;
        if (ok) memOk += 1;
      } else if (q.skill === 'intelligence') {
        intAll += 1;
        if (ok) intOk += 1;
      } else {
        undAll += 1;
        if (ok) undOk += 1;
      }
    });

    const scorePercent = Math.round((totalOk / placeQuestions.length) * 100);
    const memoryScore = memAll > 0 ? Math.round((memOk / memAll) * 100) : scorePercent;
    const understandingScore = undAll > 0 ? Math.round((undOk / undAll) * 100) : scorePercent;
    const intelligenceScore = intAll > 0 ? Math.round((intOk / intAll) * 100) : scorePercent;
    const level: PlacementTestResult['level'] =
      scorePercent >= 80 ? 'advanced' : scorePercent >= 50 ? 'on_track' : 'foundation';
    const summary =
      level === 'advanced'
        ? 'مستوى ممتاز — جاهز لأسئلة التحدي والذكاء «عدّيني!»'
        : level === 'on_track'
          ? 'مستوى جيد جداً — نركز على تثبيت الفهم بالتمارين'
          : 'بداية هادية — هنبدأ معاك من الأساس خطوة بخطوة';

    const result: PlacementTestResult = {
      subjectId: placeSubject,
      level,
      scorePercent,
      memoryScore,
      understandingScore,
      intelligenceScore,
      summary,
      completedAt: new Date().toISOString(),
    };
    setPlaceDone(result);
    await onSavePlacement(result);
  };

  return (
    <section className="space-y-3 rounded-3xl border border-[#e3d2af] bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-extrabold text-[#0d2546]">مساحة التعلّم الذكية</h3>
          <p className="text-[11px] text-slate-500">مقارنتك بنفسك فقط — خطوة بخطوة وبلا ضغط</p>
        </div>
        {dueMistakes.length > 0 && (
          <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
            {dueMistakes.length} غلطة للمراجعة
          </span>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {[
          { id: 'plan', label: 'خطة اليوم', icon: Calendar },
          { id: 'mistakes', label: 'دفتر الغلطات', icon: RotateCcw },
          { id: 'dictation', label: 'الإملاء', icon: Edit3 },
          { id: 'challenge', label: 'تحدي الذكاء', icon: Award },
          { id: 'placement', label: 'تحديد المستوى', icon: Brain },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as typeof activeTab)}
              className={`flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition ${
                active
                  ? 'bg-[#0d2546] text-[#f5b82e]'
                  : 'border border-[#e3d2af] bg-[#fffaf0] text-[#0d2546]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Parent Safety Alerts */}
      {safetyAlerts.length > 0 && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
          <div className="mb-1 flex items-center gap-1.5 font-extrabold">
            <AlertTriangle className="h-4 w-4" />
            <span>تنبيه هادئ لولي الأمر ({safetyAlerts.length})</span>
          </div>
          <p className="text-[11px] leading-5">{safetyAlerts[0].calmResponse}</p>
        </div>
      )}

      {/* TAB: Daily Plan */}
      {activeTab === 'plan' && (
        <div className="space-y-2">
          {studyPlan.map((block, idx) => (
            <div
              key={idx}
              className="flex items-start justify-between gap-2 rounded-2xl border border-[#e3d2af] bg-[#fffaf0] p-3"
            >
              <div className="space-y-1 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-[#0d2546]">{block.dayLabel}</span>
                  <span className="rounded-md bg-[#0d2546]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#0d2546]">
                    {block.subjectName}
                  </span>
                </div>
                <p className="font-semibold text-[#16345c]">{block.focusTitle}</p>
                <p className="flex items-center gap-1 text-[10px] text-slate-600">
                  <Clock className="h-3 w-3" />
                  {block.durationMinutes} د مذاكرة + {block.breakMinutes} د راحة · {block.tip}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenSubject(block.subjectId)}
                className="shrink-0 rounded-xl bg-[#0d2546] px-2.5 py-1.5 text-[11px] font-bold text-[#f5b82e]"
              >
                ابدأ
              </button>
            </div>
          ))}
        </div>
      )}

      {/* TAB: Mistake Notebook */}
      {activeTab === 'mistakes' && (
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] text-slate-600">
              كل غلطة تتراجع بعد يوم ثم بعد 7 أيام لحد ما تثبت لوحدها.
            </p>
            <button
              type="button"
              onClick={() => setPreExamMode((v) => !v)}
              className={`shrink-0 rounded-xl px-2.5 py-1 text-[11px] font-bold ${
                preExamMode ? 'bg-[#f5b82e] text-[#0d2546]' : 'border border-[#d9c8a3] bg-[#fffaf0]'
              }`}
            >
              {preExamMode ? 'مراجعة قبل الامتحان' : 'المستحق اليوم'}
            </button>
          </div>
          {reviewList.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-emerald-300 bg-emerald-50 p-4 text-center text-xs text-emerald-900">
              <CheckCircle2 className="mx-auto mb-1 h-5 w-5 text-emerald-600" />
              مفيش غلطات مستحقة دلوقتي — برافو عليك!
            </div>
          ) : (
            <div className="space-y-2">
              {reviewList.slice(0, 8).map((mk) => (
                <div key={mk.id} className="space-y-1.5 rounded-2xl border border-[#e3d2af] bg-[#fffaf0] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-[#0d2546]">
                      {getSubjectById(mk.subjectId).name} · {mk.lessonTitle}
                    </span>
                    <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                      {mk.stage === 'day1' ? 'مراجعة يوم 1' : 'مراجعة يوم 7'}
                    </span>
                  </div>
                  <p className="font-semibold text-slate-800">{mk.questionText}</p>
                  <p className="text-[11px] text-emerald-700">الإجابة الصح: {mk.correctAnswer}</p>
                  <p className="text-[10px] text-slate-500">السبب: {mk.reason}</p>
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const nextStage = mk.stage === 'day1' ? 'day7' : 'mastered';
                        const days = nextStage === 'day7' ? 7 : 30;
                        void onUpdateMistake({
                          ...mk,
                          stage: nextStage,
                          reviewCount: mk.reviewCount + 1,
                          nextReviewAt: new Date(Date.now() + days * 86400000).toISOString(),
                        });
                      }}
                      className="flex-1 rounded-xl bg-emerald-600 py-1.5 text-[11px] font-bold text-white"
                    >
                      فهمتها وصح ✅
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void onUpdateMistake({
                          ...mk,
                          stage: 'day1',
                          reviewCount: mk.reviewCount + 1,
                          nextReviewAt: new Date(Date.now() + 86400000).toISOString(),
                        })
                      }
                      className="flex-1 rounded-xl border border-rose-300 bg-white py-1.5 text-[11px] font-bold text-rose-700"
                    >
                      لسه — أراجعها بكرة
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: Instant Dictation */}
      {activeTab === 'dictation' && (
        <div className="space-y-2.5 text-xs">
          <div className="flex gap-2">
            <select
              value={dictSubject}
              onChange={(e) => setDictSubject(e.target.value as SubjectId)}
              className="flex-1 rounded-xl border border-[#d9c8a3] bg-[#fffaf0] px-2.5 py-2 font-bold"
            >
              {GOVERNMENT_SUBJECTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={loadSentenceFromLibrary}
              className="rounded-xl border border-[#0d2546] bg-white px-2.5 py-2 text-[11px] font-bold text-[#0d2546]"
            >
              جملة من الكتاب
            </button>
          </div>
          <div className="rounded-xl bg-[#0d2546] p-3 text-white">
            <div className="mb-1 text-[10px] text-[#f8d77a]">الجملة المطلوبة (اقرأها أو اسمعها ثم اكتبها):</div>
            <p className="font-bold leading-6">{dictTarget}</p>
          </div>
          <textarea
            value={dictWritten}
            onChange={(e) => setDictWritten(e.target.value)}
            rows={2}
            placeholder="اكتب الجملة هنا لتصحيح الإملاء والهمزات فوراً..."
            className="w-full rounded-xl border border-[#d9c8a3] bg-[#fffaf0] p-2.5 outline-none focus:border-[#0d2546]"
          />
          <button
            type="button"
            onClick={() => void handleCheckDictation()}
            className="w-full rounded-xl bg-[#f5b82e] py-2 font-extrabold text-[#0d2546]"
          >
            صحّح الإملاء فوراً
          </button>
          {dictResult && (
            <div className="space-y-1 rounded-2xl border border-[#e3d2af] bg-[#fffaf0] p-3 text-[11px]">
              <div className="font-extrabold text-[#0d2546]">الدقة: {dictResult.accuracyPercent}%</div>
              <p className="text-slate-700">{dictResult.feedback}</p>
              {dictResult.mistakes.length > 0 && (
                <ul className="list-disc pr-4 text-rose-700">
                  {dictResult.mistakes.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB: Daily Genius Challenge */}
      {activeTab === 'challenge' && (
        <div className="space-y-2.5 rounded-2xl border border-[#f5b82e]/70 bg-[#fffaf0] p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-extrabold text-[#0d2546]">تحدي الذكاء اليومي</span>
            <span className="flex items-center gap-1 text-[11px] font-bold text-amber-700">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" /> +2 نجمة / 25 نقطة
            </span>
          </div>
          <p className="text-[10px] text-slate-500">{activeChallenge.sourceNote}</p>
          <p className="font-bold leading-6 text-[#16345c]">{activeChallenge.question}</p>
          <div className="space-y-1.5">
            {activeChallenge.options.map((opt, idx) => {
              const selected = activeChallenge.selectedIndex === idx;
              const isCorrect = idx === activeChallenge.correctIndex;
              let cls = 'border-[#e3d2af] bg-white text-[#0d2546]';
              if (activeChallenge.completed) {
                if (isCorrect) cls = 'border-emerald-500 bg-emerald-50 text-emerald-900';
                else if (selected) cls = 'border-rose-400 bg-rose-50 text-rose-900';
              }
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={activeChallenge.completed}
                  onClick={() => void handleAnswerChallenge(idx)}
                  className={`w-full rounded-xl border px-3 py-2 text-right font-semibold transition ${cls}`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
          {activeChallenge.completed && (
            <div className="rounded-xl bg-[#0d2546] p-2.5 text-[11px] text-[#f8d77a]">
              {activeChallenge.explanation}
            </div>
          )}
        </div>
      )}

      {/* TAB: Placement Test */}
      {activeTab === 'placement' && (
        <div className="space-y-2.5 text-xs">
          <div className="flex gap-2">
            <select
              value={placeSubject}
              onChange={(e) => setPlaceSubject(e.target.value as SubjectId)}
              className="flex-1 rounded-xl border border-[#d9c8a3] bg-[#fffaf0] px-2.5 py-2 font-bold"
            >
              {GOVERNMENT_SUBJECTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={placeLoading}
              onClick={() => void startPlacementTest()}
              className="rounded-xl bg-[#0d2546] px-3 py-2 font-bold text-[#f5b82e] disabled:opacity-50"
            >
              {placeLoading ? 'جاري التحضير...' : 'ابدأ الاختبار'}
            </button>
          </div>

          {placeDone && (
            <div className="space-y-1.5 rounded-2xl border border-emerald-300 bg-emerald-50 p-3 text-emerald-950">
              <div className="font-extrabold">
                نتيجة {getSubjectById(placeDone.subjectId).name}: {placeDone.scorePercent}%
              </div>
              <p className="text-[11px]">{placeDone.summary}</p>
              <div className="flex gap-2 text-[10px] font-bold">
                <span>فهم: {placeDone.understandingScore}%</span>
                <span>ذكاء: {placeDone.intelligenceScore}%</span>
                <span>حفظ: {placeDone.memoryScore}%</span>
              </div>
            </div>
          )}

          {placeQuestions.length > 0 && !placeDone && (
            <div className="space-y-3">
              {placeQuestions.map((q, qIdx) => (
                <div key={qIdx} className="space-y-1.5 rounded-2xl border border-[#e3d2af] bg-[#fffaf0] p-3">
                  <p className="font-bold text-[#0d2546]">
                    {qIdx + 1}. {q.question}
                  </p>
                  <div className="space-y-1">
                    {q.options.map((opt, oIdx) => (
                      <button
                        key={oIdx}
                        type="button"
                        onClick={() => setPlaceAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))}
                        className={`w-full rounded-xl border px-2.5 py-1.5 text-right text-[11px] font-semibold ${
                          placeAnswers[qIdx] === oIdx
                            ? 'border-[#0d2546] bg-[#0d2546] text-[#f5b82e]'
                            : 'border-slate-200 bg-white text-slate-700'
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
                disabled={Object.keys(placeAnswers).length < placeQuestions.length}
                onClick={() => void finishPlacementTest()}
                className="w-full rounded-xl bg-[#f5b82e] py-2 font-extrabold text-[#0d2546] disabled:opacity-50"
              >
                اعتماد نتيجة تحديد المستوى
              </button>
            </div>
          )}

          {placements.length > 0 && (
            <div className="space-y-1 pt-1">
              <div className="text-[11px] font-bold text-slate-500">نتائجك السابقة:</div>
              {placements.slice(0, 4).map((p) => (
                <div
                  key={p.subjectId}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px]"
                >
                  <span className="font-bold text-[#0d2546]">{getSubjectById(p.subjectId).name}</span>
                  <span>
                    {p.scorePercent}% · {p.level === 'advanced' ? 'متقدم' : p.level === 'on_track' ? 'متوسط جيد' : 'تأسيس'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

// ---------------------------------------------------------------------------
// 5. Owner Review & Permanent Corrections Panel (inside TeacherOffice)
// ---------------------------------------------------------------------------

export const OwnerCorrectionsPanel: React.FC<{
  utterances: SoniaUtteranceLog[];
  corrections: OwnerCorrection[];
  safetyAlerts: SafetyAlertEntry[];
  quotaStatus: QuotaStatus | null;
  onAddCorrection: (input: {
    subjectId: SubjectId;
    lessonTitle: string;
    wrongStatement: string;
    correctedStatement: string;
    note?: string;
  }) => Promise<void> | void;
  onDeleteCorrection: (id: string) => Promise<void> | void;
}> = ({
  utterances,
  corrections,
  safetyAlerts,
  quotaStatus,
  onAddCorrection,
  onDeleteCorrection,
}) => {
  const [subjectId, setSubjectId] = useState<SubjectId>('arabic');
  const [lessonTitle, setLessonTitle] = useState('');
  const [wrongStatement, setWrongStatement] = useState('');
  const [correctedStatement, setCorrectedStatement] = useState('');
  const [saving, setSaving] = useState(false);

  const prefillFromLog = (log: SoniaUtteranceLog) => {
    setSubjectId(log.subjectId);
    setLessonTitle(log.lessonTitle);
    setWrongStatement(log.soniaReply.slice(0, 260));
    setCorrectedStatement('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wrongStatement.trim() || !correctedStatement.trim() || saving) return;
    setSaving(true);
    try {
      await onAddCorrection({
        subjectId,
        lessonTitle: lessonTitle.trim() || 'مراجعة عامة',
        wrongStatement: wrongStatement.trim(),
        correctedStatement: correctedStatement.trim(),
      });
      setWrongStatement('');
      setCorrectedStatement('');
      setLessonTitle('');
    } finally {
      setSaving(false);
    }
  };

  const callsUsed = quotaStatus?.callsUsed ?? 0;
  const dailyLimit = quotaStatus?.dailyLimit ?? 800;
  const pct = dailyLimit > 0 ? Math.min(100, Math.round((callsUsed / dailyLimit) * 100)) : 0;

  return (
    <div dir="rtl" className="space-y-4 rounded-3xl border border-[#e3d2af] bg-white p-4 text-xs shadow-sm">
      <div className="flex items-center gap-2">
        <FileText className="h-5 w-5 text-[#0d2546]" />
        <div>
          <h3 className="text-sm font-extrabold text-[#0d2546]">مراجعة كلام سونيا وحصة الاستخدام اليومية</h3>
          <p className="text-[11px] text-slate-500">للمالك فقط — أي تصحيح هنا يُحفظ للأبد ولا يتكرر الغلط</p>
        </div>
      </div>

      {/* Gemini Daily Quota Bar */}
      <div className="space-y-1.5 rounded-2xl border border-[#e3d2af] bg-[#fffaf0] p-3">
        <div className="flex items-center justify-between font-bold">
          <span>حصة Gemini اليومية ({quotaStatus?.dateKey || getTodayDateKey()})</span>
          <span>
            {callsUsed} / {dailyLimit}
          </span>
        </div>
        <div className="h-2.5 overflow-hidden rounded-full bg-slate-200">
          <div
            className={`h-full rounded-full transition-all ${
              quotaStatus?.level === 'exhausted'
                ? 'bg-rose-500'
                : quotaStatus?.level === 'near_limit'
                  ? 'bg-amber-500'
                  : 'bg-emerald-500'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="text-[11px] text-slate-600">
          {quotaStatus?.level === 'exhausted'
            ? 'انتهت الحصة اليومية — التطبيق حوّل تلقائياً على المكتبة المحلية والأسئلة المحفوظة.'
            : quotaStatus?.level === 'near_limit'
              ? 'تنبيه: اقتربنا من الحد اليومي — سيتم التحويل تلقائياً على المكتبة المحلية عند النفاد.'
              : 'الحصة ممتازة والذكاء الاصطناعي يعمل بشكل طبيعي.'}
        </p>
      </div>

      {/* Add permanent correction form */}
      <form onSubmit={(e) => void handleSave(e)} className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3">
        <div className="font-extrabold text-[#0d2546]">إضافة تصليح دائم للمعلم</div>
        <div className="grid grid-cols-2 gap-2">
          <select
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value as SubjectId)}
            className="rounded-xl border border-[#d9c8a3] bg-white px-2.5 py-2 font-bold"
          >
            {GOVERNMENT_SUBJECTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <input
            value={lessonTitle}
            onChange={(e) => setLessonTitle(e.target.value)}
            placeholder="اسم الدرس"
            className="rounded-xl border border-[#d9c8a3] bg-white px-2.5 py-2"
          />
        </div>
        <textarea
          value={wrongStatement}
          onChange={(e) => setWrongStatement(e.target.value)}
          rows={2}
          placeholder="العبارة الغلط التي قالتها سونيا..."
          className="w-full rounded-xl border border-[#d9c8a3] bg-white p-2"
        />
        <textarea
          value={correctedStatement}
          onChange={(e) => setCorrectedStatement(e.target.value)}
          rows={2}
          placeholder="الصياغة الصح المعتمدة (ستُحقن في كل حصة قادمة)..."
          className="w-full rounded-xl border border-[#d9c8a3] bg-white p-2"
        />
        <button
          type="submit"
          disabled={saving || !wrongStatement.trim() || !correctedStatement.trim()}
          className="w-full rounded-xl bg-[#0d2546] py-2 font-extrabold text-[#f5b82e] disabled:opacity-50"
        >
          {saving ? 'جاري الحفظ...' : 'حفظ التصليح للأبد'}
        </button>
      </form>

      {/* Recent utterances to review */}
      {utterances.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1 font-extrabold text-[#0d2546]">
            <Mic className="h-3.5 w-3.5" />
            <span>آخر ردود سونيا (اضغط تصليح لو فيها غلطة)</span>
          </div>
          <div className="max-h-48 space-y-1.5 overflow-y-auto">
            {utterances.slice(0, 12).map((u) => (
              <div key={u.id} className="rounded-xl border border-[#e3d2af] bg-[#fffaf0] p-2.5">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-[#0d2546]">
                    {getSubjectById(u.subjectId).name} · {u.lessonTitle}
                  </span>
                  <button
                    type="button"
                    onClick={() => prefillFromLog(u)}
                    className="rounded-lg bg-[#0d2546] px-2 py-0.5 text-[10px] font-bold text-[#f5b82e]"
                  >
                    تصليح
                  </button>
                </div>
                <p className="line-clamp-2 text-[11px] text-slate-700">{u.soniaReply}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Saved permanent corrections */}
      {corrections.length > 0 && (
        <div className="space-y-1.5">
          <div className="font-extrabold text-[#0d2546]">التصليحات المحفوظة ({corrections.length})</div>
          {corrections.map((c) => (
            <div key={c.id} className="flex items-start justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5">
              <div className="space-y-0.5 text-[11px]">
                <div className="font-bold text-emerald-950">
                  {getSubjectById(c.subjectId).name} · {c.lessonTitle}
                </div>
                <div className="text-rose-700 line-through">{c.wrongStatement}</div>
                <div className="font-semibold text-emerald-800">{c.correctedStatement}</div>
              </div>
              <button
                type="button"
                onClick={() => void onDeleteCorrection(c.id)}
                className="rounded-lg p-1 text-rose-600 hover:bg-rose-100"
                aria-label="حذف التصليح"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Safety alerts for owner */}
      {safetyAlerts.length > 0 && (
        <div className="space-y-1.5 rounded-2xl border border-rose-200 bg-rose-50 p-3">
          <div className="font-extrabold text-rose-900">تنبيهات الأمان المسجّلة ({safetyAlerts.length})</div>
          {safetyAlerts.slice(0, 5).map((sa) => (
            <div key={sa.id} className="rounded-xl bg-white p-2 text-[11px] text-rose-900">
              <div className="font-bold">{sa.studentName} · {new Date(sa.createdAt).toLocaleString('ar-EG')}</div>
              <div className="text-slate-600">{sa.studentMessage}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
