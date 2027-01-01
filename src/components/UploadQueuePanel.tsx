import React, { useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  XCircle,
  RefreshCw,
  FolderOpen,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ChevronDown,
  ChevronUp,
  Trash2,
  Clock,
  BookOpen,
  Check,
  ScanText,
  ExternalLink,
} from 'lucide-react';
import {
  CurriculumFileType,
  EducationGrade,
  EducationStage,
  PendingReviewLibraryItem,
  ResumableUploadStatus,
  SubjectId,
  UploadSessionRecord,
} from '../types';
import {
  ALL_EGYPTIAN_GRADES,
  GOVERNMENT_SUBJECTS,
  LIBRARY_FILE_TYPES,
  MARKET_SERIES,
  getStageForGrade,
  getSubjectById,
  normalizeCanonicalFileType,
} from '../data/curriculumData';
import { formatBytesArabic } from '../lib/googleDriveClient';

export interface ReclassifyPendingResult {
  ok: boolean;
  autoApproved?: boolean;
  messageArabic: string;
}

export interface PendingReviewHandlers {
  pendingReviews?: PendingReviewLibraryItem[];
  onApprovePendingReview?: (
    item: PendingReviewLibraryItem,
    edits?: Partial<PendingReviewLibraryItem>
  ) => Promise<void>;
  onDeletePendingReview?: (item: PendingReviewLibraryItem) => Promise<void>;
  onReclassifyPendingFromDrive?: (
    item: PendingReviewLibraryItem
  ) => Promise<ReclassifyPendingResult>;
}

interface UploadControlsProps extends PendingReviewHandlers {
  sessions: UploadSessionRecord[];
  onPause: (sessionId: string) => void;
  onResume: (sessionId: string) => void;
  onCancel: (sessionId: string) => void;
  onReselectFile: (sessionId: string, file: File) => Promise<{ ok: boolean; error?: string }>;
  onClearFinished: () => void;
  onOpenLibrary?: () => void;
}

const EDUCATION_STAGES: EducationStage[] = [
  'المرحلة الابتدائية',
  'المرحلة الإعدادية',
  'المرحلة الثانوية',
];

function termLabelArabic(term: 'term1' | 'term2' | 'unknown'): string {
  if (term === 'term1') return 'ترم 1';
  if (term === 'term2') return 'ترم 2';
  return 'ترم غير محدد';
}

export const PendingReviewCardEditor: React.FC<{
  item: PendingReviewLibraryItem;
  defaultExpanded?: boolean;
  onApprove?: (
    item: PendingReviewLibraryItem,
    edits?: Partial<PendingReviewLibraryItem>
  ) => Promise<void>;
  onDelete?: (item: PendingReviewLibraryItem) => Promise<void>;
  onReclassifyFromDrive?: (
    item: PendingReviewLibraryItem
  ) => Promise<ReclassifyPendingResult>;
  onRequestDeleteConfirm?: (item: PendingReviewLibraryItem) => void;
}> = ({
  item,
  defaultExpanded = false,
  onApprove,
  onDelete,
  onReclassifyFromDrive,
  onRequestDeleteConfirm,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [stage, setStage] = useState<EducationStage>(item.stage || getStageForGrade(item.grade));
  const [grade, setGrade] = useState<EducationGrade>(item.grade);
  const [subjectId, setSubjectId] = useState<SubjectId>(item.subjectId);
  const [term, setTerm] = useState<'term1' | 'term2' | 'unknown'>(item.term || 'unknown');
  const [fileType, setFileType] = useState<CurriculumFileType>(
    normalizeCanonicalFileType(item.fileType)
  );
  const [series, setSeries] = useState<string>(item.series || 'مذكرات المدرسين');
  const [year, setYear] = useState<string>(item.year || '2026/2027');

  const [busyAction, setBusyAction] = useState<'approve' | 'rescan' | 'delete' | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setStage(item.stage || getStageForGrade(item.grade));
    setGrade(item.grade);
    setSubjectId(item.subjectId);
    setTerm(item.term || 'unknown');
    setFileType(normalizeCanonicalFileType(item.fileType));
    setSeries(item.series || 'مذكرات المدرسين');
    setYear(item.year || '2026/2027');
  }, [
    item.id,
    item.stage,
    item.grade,
    item.subjectId,
    item.term,
    item.fileType,
    item.series,
    item.year,
  ]);

  const seriesOptions: readonly string[] = (
    MARKET_SERIES as readonly string[]
  ).includes(series)
    ? MARKET_SERIES
    : [series, ...MARKET_SERIES];

  const handleConfirmApprove = async () => {
    if (!onApprove) return;
    if (term === 'unknown') {
      setStatusMsg({
        type: 'err',
        text: 'اختاري الترم (الأول أو الثاني) أولاً قبل التأكيد — ممنوع التخمين.',
      });
      return;
    }
    setBusyAction('approve');
    setStatusMsg(null);
    try {
      await onApprove(item, {
        stage,
        grade,
        subjectId,
        subjectName: getSubjectById(subjectId).name,
        term,
        fileType,
        series: series.trim() || 'مذكرات المدرسين',
        year: year.trim() || '2026/2027',
        scopeTag: item.scopeTag === 'غير متوافق' ? 'عام' : item.scopeTag,
      });
      setStatusMsg({
        type: 'ok',
        text: `تم التأكيد ونقل «${item.title}» لمجلد ${grade} في Drive ✓`,
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'err',
        text: err?.message || 'تعذر تأكيد ونقل الملف — تأكدي من اتصال Google Drive.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRescanClick = async () => {
    if (!onReclassifyFromDrive) return;
    setBusyAction('rescan');
    setStatusMsg(null);
    try {
      const res = await onReclassifyFromDrive(item);
      setStatusMsg({
        type: res.ok ? 'ok' : 'err',
        text: res.messageArabic,
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'err',
        text: err?.message || 'تعذر إعادة فحص أول صفحة من Drive.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteClick = async () => {
    if (onRequestDeleteConfirm) {
      onRequestDeleteConfirm(item);
      return;
    }
    if (!onDelete) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    setBusyAction('delete');
    setStatusMsg(null);
    try {
      await onDelete(item);
    } catch (err: any) {
      setStatusMsg({
        type: 'err',
        text: err?.message || 'تعذر حذف الملف.',
      });
      setConfirmingDelete(false);
    } finally {
      setBusyAction(null);
    }
  };

  const missingList =
    Array.isArray(item.missingFields) && item.missingFields.length > 0
      ? item.missingFields
      : item.term === 'unknown'
      ? ['الترم (الأول/الثاني)']
      : [];

  return (
    <div className="rounded-2xl border-2 border-amber-400 bg-amber-50/90 text-[#0c2246] overflow-hidden shadow-xs">
      {/* Clickable collapsed header */}
      <button
        type="button"
        onClick={() => {
          setExpanded((v) => !v);
          setConfirmingDelete(false);
        }}
        className="w-full text-right px-3 py-2.5 flex items-start justify-between gap-2 hover:bg-amber-100/70 transition cursor-pointer"
      >
        <div className="min-w-0 space-y-0.5 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="shrink-0 rounded-md bg-amber-200 border border-amber-400 px-1.5 py-0.5 text-[9px] font-black text-amber-950">
              محتاج تأكيد 🟡
            </span>
            <p className="text-[11.5px] font-black text-[#0c2246] truncate">
              {item.title || item.fileName}
            </p>
          </div>
          <p className="text-[10px] font-bold text-slate-700 leading-snug">
            {item.series} · {normalizeCanonicalFileType(item.fileType)} ·{' '}
            {getSubjectById(item.subjectId).name} · {item.grade} ·{' '}
            <span className={item.term === 'unknown' ? 'text-rose-700 font-black' : ''}>
              {termLabelArabic(item.term)}
            </span>
            {item.fileSize ? ` · ${item.fileSize}` : ''}
          </p>
          <p className="text-[9.5px] font-bold text-amber-950 leading-snug break-words">
            {item.reviewReason}
          </p>
        </div>

        <span className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-white border border-amber-400 px-2 py-1 text-[9.5px] font-black text-amber-950 mt-0.5">
          <span>{expanded ? 'إغلاق' : 'اضغط للتأكيد'}</span>
          {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </span>
      </button>

      {/* Expandable Inline Editor */}
      {expanded && (
        <div className="border-t border-amber-300 bg-white p-3 space-y-2.5 text-[10.5px]">
          {/* Literal read summary from Cover / Page 1 */}
          <div className="rounded-xl border border-sky-200 bg-sky-50/80 p-2.5 space-y-1">
            <p className="text-[10px] font-black text-sky-950">
              اللي اتقرأ من أول صفحة والغلاف:
            </p>
            <p className="text-[10px] font-semibold text-slate-800 leading-relaxed break-words">
              {item.pageOneSummary ||
                'لم يُستخرج نص أو صورة غلاف بعد — يمكنك الضغط على «إعادة فحص أول صفحة من Drive» بالأسفل.'}
            </p>
            {missingList.length > 0 && (
              <p className="text-[10px] font-black text-rose-800 pt-0.5">
                الناقص للتأكيد: {missingList.join('، ')}
              </p>
            )}
            <div className="flex items-center justify-between gap-2 pt-0.5 text-[9.5px] font-bold text-slate-600">
              <span>
                الثقة: {item.confidence}% · النطاق: {item.scopeTag}
                {item.sourceAgreement === 'conflict'
                  ? ' · تعارض بين المصادر'
                  : item.sourceAgreement === 'incomplete'
                  ? ' · بيانات ناقصة'
                  : ''}
              </span>
              {item.downloadUrl && item.downloadUrl !== '#' && (
                <a
                  href={item.downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-sky-800 underline font-black shrink-0"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>معاينة Drive</span>
                </a>
              )}
            </div>
          </div>

          {/* Editable fields */}
          <div className="grid grid-cols-2 gap-1.5">
            <label className="space-y-0.5">
              <span className="text-[9.5px] font-black text-slate-600">المرحلة</span>
              <select
                value={stage}
                onChange={(e) => setStage(e.target.value as EducationStage)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-bold text-[#0c2246]"
              >
                {EDUCATION_STAGES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-0.5">
              <span className="text-[9.5px] font-black text-slate-600">الصف</span>
              <select
                value={grade}
                onChange={(e) => {
                  const g = e.target.value as EducationGrade;
                  setGrade(g);
                  setStage(getStageForGrade(g));
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-bold text-[#0c2246]"
              >
                {ALL_EGYPTIAN_GRADES.map((g) => (
                  <option key={g.grade} value={g.grade}>
                    {g.grade}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-0.5">
              <span className="text-[9.5px] font-black text-slate-600">المادة</span>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value as SubjectId)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-bold text-[#0c2246]"
              >
                {GOVERNMENT_SUBJECTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-0.5">
              <span className="text-[9.5px] font-black text-slate-600">الترم</span>
              <select
                value={term}
                onChange={(e) => setTerm(e.target.value as 'term1' | 'term2' | 'unknown')}
                className={`w-full rounded-lg border px-2 py-1.5 font-bold ${
                  term === 'unknown'
                    ? 'border-rose-400 bg-rose-50 text-rose-900'
                    : 'border-slate-300 bg-white text-[#0c2246]'
                }`}
              >
                <option value="unknown">غير محدد (اختر الترم)</option>
                <option value="term1">الترم الأول</option>
                <option value="term2">الترم الثاني</option>
              </select>
            </label>

            <label className="space-y-0.5">
              <span className="text-[9.5px] font-black text-slate-600">نوع الملف</span>
              <select
                value={fileType}
                onChange={(e) => setFileType(e.target.value as CurriculumFileType)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-bold text-[#0c2246]"
              >
                {LIBRARY_FILE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-0.5">
              <span className="text-[9.5px] font-black text-slate-600">السلسلة</span>
              <select
                value={series}
                onChange={(e) => setSeries(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-bold text-[#0c2246]"
              >
                {seriesOptions.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>

            <label className="col-span-2 space-y-0.5">
              <span className="text-[9.5px] font-black text-slate-600">السنة الدراسية</span>
              <input
                type="text"
                value={year}
                onChange={(e) => setYear(e.target.value)}
                placeholder="2026/2027"
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-bold text-[#0c2246]"
              />
            </label>
          </div>

          {term === 'unknown' && (
            <p className="text-[10px] font-black text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
              اختاري الترم (الأول أو الثاني) أولاً، أو اضغطي «إعادة فحص أول صفحة من Drive» ليقرأه الخادم تلقائياً.
            </p>
          )}

          {statusMsg && (
            <div
              className={`rounded-xl px-2.5 py-1.5 text-[10px] font-bold border break-words ${
                statusMsg.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
              }`}
            >
              {statusMsg.text}
            </div>
          )}

          {/* Action Buttons */}
          <div className="space-y-1.5 pt-0.5">
            {onReclassifyFromDrive && item.driveFileId && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleRescanClick()}
                className="w-full rounded-xl border border-sky-400 bg-sky-50 hover:bg-sky-100 text-sky-950 py-2 px-3 text-[10.5px] font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {busyAction === 'rescan' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ScanText className="w-3.5 h-3.5" />
                )}
                <span>
                  {busyAction === 'rescan'
                    ? 'جاري فحص الغلاف وأول صفحة على الخادم...'
                    : 'إعادة فحص أول صفحة من Drive (الخادم)'}
                </span>
              </button>
            )}

            <div className="flex items-center gap-1.5">
              {onApprove && (
                <button
                  type="button"
                  disabled={busyAction !== null || term === 'unknown'}
                  onClick={() => void handleConfirmApprove()}
                  className="flex-1 rounded-xl bg-[#057a55] hover:bg-[#046c4e] text-white py-2 px-2.5 text-[10.5px] font-black flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {busyAction === 'approve' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>تأكيد وحفظ ونقل لمكانه في Drive</span>
                </button>
              )}

              {(onDelete || onRequestDeleteConfirm) && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleDeleteClick()}
                  className={`shrink-0 rounded-xl border py-2 px-2.5 text-[10.5px] font-black flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                    confirmingDelete
                      ? 'bg-rose-700 border-rose-800 text-white'
                      : 'border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800'
                  }`}
                >
                  {busyAction === 'delete' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>{confirmingDelete ? 'تأكيد الحذف؟' : 'رفض وحذف'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function getStepBadgeInfo(status: ResumableUploadStatus): {
  badge: string;
  cls: string;
} {
  switch (status) {
    case 'queued':
      return { badge: 'في الانتظار', cls: 'bg-slate-100 text-slate-700 border-slate-300' };
    case 'hashing':
      return { badge: 'بيحسب البصمة', cls: 'bg-sky-100 text-sky-900 border-sky-300' };
    case 'classifying':
      return { badge: 'بيصنف', cls: 'bg-indigo-100 text-indigo-900 border-indigo-300' };
    case 'uploading':
      return { badge: 'بيترفع لـ Drive', cls: 'bg-emerald-100 text-emerald-950 border-emerald-300' };
    case 'paused':
      return { badge: 'متوقف مؤقتاً', cls: 'bg-amber-100 text-amber-950 border-amber-300' };
    case 'awaiting_reselect':
      return { badge: 'محتاج إعادة اختيار الملف', cls: 'bg-amber-100 text-amber-950 border-amber-400' };
    case 'saving_card':
      return { badge: 'بيحفظ البطاقة', cls: 'bg-sky-100 text-sky-950 border-sky-300' };
    case 'done':
      return { badge: 'خلص ✅', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' };
    case 'needs_review':
      return { badge: 'محتاج تأكيد 🟡', cls: 'bg-amber-100 text-amber-950 border-amber-300' };
    case 'duplicate':
      return { badge: 'مكرر ⏭️', cls: 'bg-slate-200 text-slate-800 border-slate-300' };
    case 'cancelled':
      return { badge: 'تم الإلغاء ⛔', cls: 'bg-slate-200 text-slate-700 border-slate-300' };
    case 'failed':
      return { badge: 'فشل ❌', cls: 'bg-rose-100 text-rose-900 border-rose-300' };
  }
}

function useLiveStepClock(sessions: UploadSessionRecord[]): number {
  const hasRunning = sessions.some(
    (s) =>
      s.status === 'queued' ||
      s.status === 'hashing' ||
      s.status === 'classifying' ||
      s.status === 'uploading' ||
      s.status === 'saving_card'
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!hasRunning) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasRunning]);
  return nowMs;
}

function formatStepTimeTag(row: UploadSessionRecord, nowMs: number): string {
  const isRunning =
    row.status === 'hashing' ||
    row.status === 'classifying' ||
    row.status === 'uploading' ||
    row.status === 'saving_card';
  if (isRunning) {
    const startIso = row.stepStartedAt || row.updatedAt || row.createdAt;
    const startMs = new Date(startIso).getTime();
    if (Number.isFinite(startMs)) {
      const secs = Math.max(0, Math.floor((nowMs - startMs) / 1000));
      if (secs < 60) return `منذ ${secs}ث`;
      const mins = Math.floor(secs / 60);
      return `منذ ${mins}د ${secs % 60}ث`;
    }
  }
  const refIso = row.completedAt || row.updatedAt || row.createdAt;
  try {
    return new Date(refIso).toLocaleTimeString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function findMatchingPendingReview(
  row: UploadSessionRecord,
  pendingReviews: PendingReviewLibraryItem[]
): PendingReviewLibraryItem | undefined {
  if (pendingReviews.length === 0) return undefined;
  if (row.linkedReviewId) {
    const byId = pendingReviews.find((p) => p.id === row.linkedReviewId);
    if (byId) return byId;
  }
  if (row.fileHash) {
    const byHash = pendingReviews.find((p) => p.fileHash && p.fileHash === row.fileHash);
    if (byHash) return byHash;
  }
  if (row.fileName) {
    const byName = pendingReviews.find((p) => p.fileName && p.fileName === row.fileName);
    if (byName) return byName;
  }
  return undefined;
}

export const UploadSessionListCard: React.FC<UploadControlsProps & { title?: string }> = ({
  sessions,
  onPause,
  onResume,
  onCancel,
  onReselectFile,
  onClearFinished,
  pendingReviews = [],
  onApprovePendingReview,
  onDeletePendingReview,
  onReclassifyPendingFromDrive,
  onOpenLibrary,
  title = 'متابعة الرفع وحفظ الجلسات لحظة بلحظة',
}) => {
  const reselectInputRef = useRef<HTMLInputElement | null>(null);
  const [reselectSessionId, setReselectSessionId] = useState<string | null>(null);
  const [reselectError, setReselectError] = useState<string | null>(null);
  const nowMs = useLiveStepClock(sessions);

  if (sessions.length === 0) return null;

  const doneCount = sessions.filter((s) => s.status === 'done').length;
  const reviewCount = sessions.filter((s) => s.status === 'needs_review').length;
  const dupCount = sessions.filter((s) => s.status === 'duplicate').length;
  const failedCount = sessions.filter((s) => s.status === 'failed' || s.status === 'cancelled').length;
  const activeOrPendingCount = sessions.filter(
    (s) =>
      s.status === 'queued' ||
      s.status === 'hashing' ||
      s.status === 'classifying' ||
      s.status === 'uploading' ||
      s.status === 'saving_card' ||
      s.status === 'paused' ||
      s.status === 'awaiting_reselect'
  ).length;

  const handlePickedReselect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    const targetId = reselectSessionId;
    setReselectSessionId(null);
    if (!picked || !targetId) return;
    setReselectError(null);
    const res = await onReselectFile(targetId, picked);
    if (!res.ok && res.error) {
      setReselectError(res.error);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5 shadow-xs">
      <input
        ref={reselectInputRef}
        type="file"
        accept=".pdf,.txt,.md,application/pdf,text/plain"
        className="hidden"
        onChange={handlePickedReselect}
      />

      <div className="flex items-center justify-between gap-2 text-xs font-black text-[#0c2246]">
        <span>
          {title} ({sessions.length})
        </span>
        {doneCount + reviewCount + dupCount + failedCount > 0 && (
          <button
            type="button"
            onClick={onClearFinished}
            className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-600 hover:text-rose-700 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            <span>مسح المنتهي</span>
          </button>
        )}
      </div>

      {/* Live Counters */}
      <div className="grid grid-cols-5 gap-1 text-center text-[9.5px]">
        <div className="rounded-lg bg-sky-50 border border-sky-200 py-1">
          <p className="font-bold text-sky-800">قيد العمل</p>
          <p className="text-xs font-black text-sky-950">{activeOrPendingCount}</p>
        </div>
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 py-1">
          <p className="font-bold text-emerald-800">اترفع</p>
          <p className="text-xs font-black text-emerald-950">{doneCount}</p>
        </div>
        <div className="rounded-lg bg-amber-50 border border-amber-200 py-1">
          <p className="font-bold text-amber-800">تأكيد</p>
          <p className="text-xs font-black text-amber-950">{reviewCount}</p>
        </div>
        <div className="rounded-lg bg-slate-100 border border-slate-200 py-1">
          <p className="font-bold text-slate-700">مكرر</p>
          <p className="text-xs font-black text-slate-900">{dupCount}</p>
        </div>
        <div className="rounded-lg bg-rose-50 border border-rose-200 py-1">
          <p className="font-bold text-rose-800">فشل/ملغي</p>
          <p className="text-xs font-black text-rose-950">{failedCount}</p>
        </div>
      </div>

      {reselectError && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-2.5 py-2 text-[10.5px] font-bold text-rose-900 flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="break-words">{reselectError}</span>
        </div>
      )}

      <div className="space-y-2 max-h-[380px] overflow-y-auto pr-0.5">
        {sessions.map((row) => {
          // Every yellow needs_review card is directly clickable & editable!
          if (row.status === 'needs_review') {
            const matchedPending = findMatchingPendingReview(row, pendingReviews);
            if (matchedPending && (onApprovePendingReview || onDeletePendingReview || onReclassifyPendingFromDrive)) {
              return (
                <PendingReviewCardEditor
                  key={row.sessionId}
                  item={matchedPending}
                  onApprove={onApprovePendingReview}
                  onDelete={onDeletePendingReview}
                  onReclassifyFromDrive={onReclassifyPendingFromDrive}
                />
              );
            }
          }

          const info = getStepBadgeInfo(row.status);
          const isRunning =
            row.status === 'hashing' ||
            row.status === 'classifying' ||
            row.status === 'uploading' ||
            row.status === 'saving_card';
          const showByteProgress =
            row.status === 'uploading' ||
            row.status === 'paused' ||
            row.status === 'awaiting_reselect';
          const timeTag = formatStepTimeTag(row, nowMs);

          return (
            <div
              key={row.sessionId}
              className={`rounded-xl border px-2.5 py-2 text-[10.5px] space-y-1.5 ${info.cls}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-black text-[#0c2246] truncate">{row.fileName}</p>
                  <p className="text-[9.5px] font-bold text-slate-600">
                    {row.fileSizeLabel}
                    {row.classification
                      ? ` · ${row.classification.subjectName} · ${row.classification.grade} · ${termLabelArabic(
                          row.classification.term
                        )} · ${row.classification.fileType}`
                      : ''}
                  </p>
                </div>
                <span className="shrink-0 rounded-md bg-white/80 border border-current/20 px-1.5 py-0.5 text-[9px] font-black">
                  {info.badge}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="font-bold flex items-center gap-1 min-w-0">
                  {isRunning && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                  <span className="truncate">{row.stepLabel}</span>
                </span>
                <div className="shrink-0 flex items-center gap-1.5">
                  {timeTag && (
                    <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-slate-600">
                      <Clock className="w-2.5 h-2.5" />
                      <span>{timeTag}</span>
                    </span>
                  )}
                  {showByteProgress && (
                    <span className="font-black">
                      {row.percent}% ({formatBytesArabic(row.uploadedBytes)} / {row.fileSizeLabel})
                    </span>
                  )}
                </div>
              </div>

              {showByteProgress && (
                <div className="h-1.5 w-full rounded-full bg-white/90 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      row.status === 'paused' || row.status === 'awaiting_reselect'
                        ? 'bg-amber-500'
                        : 'bg-[#057a55]'
                    }`}
                    style={{ width: `${Math.max(3, Math.min(100, row.percent))}%` }}
                  />
                </div>
              )}

              {row.classificationNotice && (
                <p className="text-[9.5px] font-bold text-amber-900 bg-amber-50/90 border border-amber-200 rounded-lg px-2 py-1 leading-snug">
                  {row.classificationNotice}
                </p>
              )}

              {row.errorReason && (
                <p className="text-[9.5px] font-bold text-rose-900 break-words leading-snug">
                  {row.errorReason}
                </p>
              )}

              {row.status === 'needs_review' && onOpenLibrary && (
                <button
                  type="button"
                  onClick={onOpenLibrary}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-200 border border-amber-400 text-amber-950 px-2.5 py-1 text-[10px] font-black cursor-pointer"
                >
                  <span>فتح للمراجعة والتأكيد في المكتبة</span>
                </button>
              )}

              {/* Per-File Actions */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {(row.status === 'queued' ||
                  row.status === 'hashing' ||
                  row.status === 'classifying' ||
                  row.status === 'uploading') && (
                  <button
                    type="button"
                    onClick={() => onPause(row.sessionId)}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-400 text-amber-950 px-2 py-1 text-[10px] font-black cursor-pointer"
                  >
                    <Pause className="w-3 h-3" />
                    <span>إيقاف مؤقت</span>
                  </button>
                )}

                {row.status === 'paused' && (
                  <button
                    type="button"
                    onClick={() => onResume(row.sessionId)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#057a55] text-white px-2.5 py-1 text-[10px] font-black cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-white" />
                    <span>استئناف{row.uploadedBytes > 0 ? ` من ${row.percent}%` : ''}</span>
                  </button>
                )}

                {row.status === 'failed' && (
                  <button
                    type="button"
                    onClick={() => onResume(row.sessionId)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#057a55] text-white px-2.5 py-1 text-[10px] font-black cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>استئناف / إعادة المحاولة</span>
                  </button>
                )}

                {row.status === 'awaiting_reselect' && (
                  <button
                    type="button"
                    onClick={() => {
                      setReselectError(null);
                      setReselectSessionId(row.sessionId);
                      reselectInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0c2246] text-[#f3d77c] px-2.5 py-1 text-[10px] font-black cursor-pointer"
                  >
                    <FolderOpen className="w-3 h-3" />
                    <span>اختار نفس الملف تاني (إكمال من {row.percent}%)</span>
                  </button>
                )}

                {(row.status === 'queued' ||
                  row.status === 'hashing' ||
                  row.status === 'classifying' ||
                  row.status === 'uploading' ||
                  row.status === 'paused' ||
                  row.status === 'awaiting_reselect' ||
                  row.status === 'failed') && (
                  <button
                    type="button"
                    onClick={() => onCancel(row.sessionId)}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-50 border border-rose-300 text-rose-800 px-2 py-1 text-[10px] font-black cursor-pointer"
                  >
                    <XCircle className="w-3 h-3" />
                    <span>إلغاء</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const StickyUploadStatusBar: React.FC<UploadControlsProps> = ({
  sessions,
  onPause,
  onResume,
  onCancel,
  onReselectFile,
  onClearFinished,
  pendingReviews = [],
  onApprovePendingReview,
  onDeletePendingReview,
  onReclassifyPendingFromDrive,
  onOpenLibrary,
}) => {
  const [expanded, setExpanded] = useState(false);
  const reselectInputRef = useRef<HTMLInputElement | null>(null);
  const [reselectSessionId, setReselectSessionId] = useState<string | null>(null);
  const [reselectErr, setReselectErr] = useState<string | null>(null);
  const nowMs = useLiveStepClock(sessions);

  if (sessions.length === 0) return null;

  const activeSession =
    sessions.find(
      (s) =>
        s.status === 'uploading' ||
        s.status === 'hashing' ||
        s.status === 'classifying' ||
        s.status === 'saving_card'
    ) ||
    sessions.find((s) => s.status === 'awaiting_reselect') ||
    sessions.find((s) => s.status === 'paused' || s.status === 'queued') ||
    sessions[0];

  const activeCount = sessions.filter(
    (s) =>
      s.status === 'queued' ||
      s.status === 'hashing' ||
      s.status === 'classifying' ||
      s.status === 'uploading' ||
      s.status === 'saving_card'
  ).length;
  const waitingCount = sessions.filter(
    (s) => s.status === 'paused' || s.status === 'awaiting_reselect'
  ).length;
  const doneCount = sessions.filter(
    (s) => s.status === 'done' || s.status === 'needs_review'
  ).length;

  const handlePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    const targetId = reselectSessionId;
    setReselectSessionId(null);
    if (!picked || !targetId) return;
    setReselectErr(null);
    const res = await onReselectFile(targetId, picked);
    if (!res.ok && res.error) setReselectErr(res.error);
  };

  const showBytePct =
    activeSession.status === 'uploading' ||
    activeSession.status === 'paused' ||
    activeSession.status === 'awaiting_reselect';
  const timeTag = formatStepTimeTag(activeSession, nowMs);

  return (
    <div className="sticky top-0 z-50 w-full max-w-md mx-auto bg-[#0c2246] text-white border-b-2 border-[#d4af37] px-3 py-2 space-y-1.5 shadow-lg">
      <input
        ref={reselectInputRef}
        type="file"
        accept=".pdf,.txt,.md,application/pdf,text/plain"
        className="hidden"
        onChange={handlePicked}
      />

      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="min-w-0 flex items-center gap-1.5">
          {activeCount > 0 ? (
            <Loader2 className="w-3.5 h-3.5 text-[#f3d77c] animate-spin shrink-0" />
          ) : waitingCount > 0 ? (
            <AlertCircle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
          )}
          <span className="font-black text-[#f3d77c] truncate">
            {activeSession.fileName}
          </span>
          <span className="shrink-0 text-[10px] font-bold text-white/85">
            ({sessions.length} · شغال {activeCount} · خلص {doneCount})
          </span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="shrink-0 inline-flex items-center gap-0.5 rounded-lg bg-white/10 hover:bg-white/20 px-2 py-0.5 text-[10px] font-black text-[#f3d77c] cursor-pointer"
        >
          <span>{expanded ? 'إخفاء' : 'التفاصيل'}</span>
          {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px]">
        <span className="font-bold text-emerald-200 truncate">{activeSession.stepLabel}</span>
        <div className="shrink-0 flex items-center gap-1.5">
          {timeTag && (
            <span className="text-[9.5px] font-bold text-white/75">{timeTag}</span>
          )}
          {showBytePct && (
            <span className="font-black text-[#f3d77c]">{activeSession.percent}%</span>
          )}
        </div>
      </div>

      {showBytePct && (
        <div className="h-1.5 w-full rounded-full bg-white/20 overflow-hidden">
          <div
            className={`h-full transition-all ${
              activeSession.status === 'paused' || activeSession.status === 'awaiting_reselect'
                ? 'bg-amber-400'
                : 'bg-emerald-400'
            }`}
            style={{ width: `${Math.max(3, Math.min(100, activeSession.percent))}%` }}
          />
        </div>
      )}

      {reselectErr && (
        <p className="text-[10px] font-bold text-rose-200">{reselectErr}</p>
      )}

      {!expanded && (
        <div className="flex flex-wrap items-center gap-1.5">
          {(activeSession.status === 'uploading' ||
            activeSession.status === 'hashing' ||
            activeSession.status === 'classifying' ||
            activeSession.status === 'queued') && (
            <button
              type="button"
              onClick={() => onPause(activeSession.sessionId)}
              className="inline-flex items-center gap-1 rounded-md bg-amber-400 text-[#0c2246] px-2 py-0.5 text-[9.5px] font-black cursor-pointer"
            >
              <Pause className="w-2.5 h-2.5" />
              <span>إيقاف مؤقت</span>
            </button>
          )}
          {(activeSession.status === 'paused' || activeSession.status === 'failed') && (
            <button
              type="button"
              onClick={() => onResume(activeSession.sessionId)}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-400 text-[#0c2246] px-2 py-0.5 text-[9.5px] font-black cursor-pointer"
            >
              <Play className="w-2.5 h-2.5 fill-[#0c2246]" />
              <span>استئناف</span>
            </button>
          )}
          {activeSession.status === 'awaiting_reselect' && (
            <button
              type="button"
              onClick={() => {
                setReselectErr(null);
                setReselectSessionId(activeSession.sessionId);
                reselectInputRef.current?.click();
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[#f3d77c] text-[#0c2246] px-2 py-0.5 text-[9.5px] font-black cursor-pointer"
            >
              <FolderOpen className="w-2.5 h-2.5" />
              <span>اختار الملف تاني لإكمال {activeSession.percent}%</span>
            </button>
          )}
          {(activeSession.status === 'uploading' ||
            activeSession.status === 'hashing' ||
            activeSession.status === 'classifying' ||
            activeSession.status === 'queued' ||
            activeSession.status === 'paused' ||
            activeSession.status === 'awaiting_reselect') && (
            <button
              type="button"
              onClick={() => onCancel(activeSession.sessionId)}
              className="inline-flex items-center gap-1 rounded-md bg-rose-500/90 text-white px-2 py-0.5 text-[9.5px] font-black cursor-pointer"
            >
              <XCircle className="w-2.5 h-2.5" />
              <span>إلغاء</span>
            </button>
          )}
          {onOpenLibrary && (
            <button
              type="button"
              onClick={onOpenLibrary}
              className="inline-flex items-center gap-1 rounded-md bg-white/15 hover:bg-white/25 text-[#f3d77c] px-2 py-0.5 text-[9.5px] font-black cursor-pointer"
            >
              <BookOpen className="w-2.5 h-2.5" />
              <span>المكتبة</span>
            </button>
          )}
          {activeCount === 0 && waitingCount === 0 && (
            <button
              type="button"
              onClick={onClearFinished}
              className="inline-flex items-center gap-1 rounded-md bg-white/15 text-white px-2 py-0.5 text-[9.5px] font-bold cursor-pointer"
            >
              <span>إخفاء الشريط</span>
            </button>
          )}
        </div>
      )}

      {expanded && (
        <div className="pt-1 text-[#0c2246]">
          <UploadSessionListCard
            sessions={sessions}
            onPause={onPause}
            onResume={onResume}
            onCancel={onCancel}
            onReselectFile={onReselectFile}
            onClearFinished={onClearFinished}
            pendingReviews={pendingReviews}
            onApprovePendingReview={onApprovePendingReview}
            onDeletePendingReview={onDeletePendingReview}
            onReclassifyPendingFromDrive={onReclassifyPendingFromDrive}
            onOpenLibrary={onOpenLibrary}
            title="كل ملفات الرفع النشطة والمحفوظة"
          />
        </div>
      )}
    </div>
  );
};
