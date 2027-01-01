import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  HardDrive,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  AutoPipelineState,
  CurriculumFileRecord,
  PendingReviewLibraryItem,
  UnifiedEntryStatus,
  UnifiedLibraryCounts,
  UnifiedLibraryEntry,
} from '../types';
import { groupUnifiedLibrary } from '../lib/unifiedLibrary';

interface UnifiedLibraryLedgerProps {
  entries: UnifiedLibraryEntry[];
  counts: UnifiedLibraryCounts;
  pipeline: AutoPipelineState;
  driveConnected: boolean;
  driveConnecting: boolean;
  indexingBooks: Record<string, string>;
  versionStatus: any;
  testingPage: boolean;
  testDiagnosticResult: any;
  onTogglePipelineRunning: () => void;
  onRunTestPageDiagnostic: () => Promise<void>;
  onSaveManualToken?: (token: string) => void;
  onConnectSchoolDrive: () => Promise<unknown>;
  onRunAutoPipelineNow: () => void;
  onDismissNotice: (id: string) => void;
  onStartIndexBook: (file: CurriculumFileRecord) => void;
  onPauseIndexBook: (fileId: string) => void;
  onDeleteFile: (file: CurriculumFileRecord) => void;
  onApproveDecision?: (item: PendingReviewLibraryItem) => void;
  onDeleteDecision?: (item: PendingReviewLibraryItem) => void;
}

const STATUS_FILTERS: Array<{ id: 'all' | UnifiedEntryStatus; label: string }> = [
  { id: 'all', label: 'الكل' },
  { id: 'ready', label: 'جاهز لسونيا' },
  { id: 'preparing', label: 'بيتجهز' },
  { id: 'needs_decision', label: 'محتاج قرار' },
  { id: 'missing_file', label: 'ناقص' },
];

export const UnifiedLibraryLedger: React.FC<UnifiedLibraryLedgerProps> = ({
  entries,
  counts,
  pipeline,
  driveConnected,
  driveConnecting,
  indexingBooks,
  versionStatus,
  testingPage,
  testDiagnosticResult,
  onTogglePipelineRunning,
  onRunTestPageDiagnostic,
  onSaveManualToken,
  onConnectSchoolDrive,
  onRunAutoPipelineNow,
  onDismissNotice,
  onStartIndexBook,
  onPauseIndexBook,
  onDeleteFile,
  onApproveDecision,
  onDeleteDecision,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | UnifiedEntryStatus>('all');
  const [openSubjects, setOpenSubjects] = useState<Record<string, boolean>>({});
  const [showFailures, setShowFailures] = useState(false);
  const [, setNowTick] = useState(0);

  useEffect(() => {
    if (!pipeline.activeIndexProgress) return;
    const timer = window.setInterval(() => setNowTick((t) => t + 1), 1000);
    return () => window.clearInterval(timer);
  }, [Boolean(pipeline.activeIndexProgress)]);

  const filteredEntries = useMemo(() => {
    if (statusFilter === 'all') return entries;
    return entries.filter((e) => e.status === statusFilter);
  }, [entries, statusFilter]);

  const groups = useMemo(() => groupUnifiedLibrary(filteredEntries), [filteredEntries]);
  const decisionEntries = useMemo(
    () => entries.filter((e) => e.status === 'needs_decision'),
    [entries]
  );

  const toggleSubject = (subjectId: string) => {
    setOpenSubjects((prev) => ({
      ...prev,
      [subjectId]: !(prev[subjectId] ?? true),
    }));
  };

  return (
    <div className="space-y-2.5">
      {/* Version Stamp Banner */}
      <div className="rounded-2xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-[11px] font-bold text-emerald-950 flex flex-wrap items-center justify-between gap-2 shadow-xs">
        <div className="flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>ختم النسخة: {versionStatus?.version || 'v2027.01.01-v8'} (تاريخ التعديل: {versionStatus?.lastModified || '06:50'})</span>
        </div>
        <div className="flex items-center gap-2 text-[10px]">
          <span className="bg-emerald-200/60 px-2 py-0.5 rounded font-black">
            Ghostscript: {versionStatus?.tools?.ghostscript ? 'متوفر ✓' : 'غير متوفر'}
          </span>
          <span className="bg-emerald-200/60 px-2 py-0.5 rounded font-black">
            Tesseract: {versionStatus?.tools?.tesseract ? 'متوفر ✓' : 'غير متوفر'}
          </span>
        </div>
      </div>

      {/* Drive Connection Status & Origin Mismatch Helper */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2 shadow-xs text-[11px]">
        <div className="flex items-center justify-between font-black text-[#0d254c]">
          <div className="flex items-center gap-1.5">
            <HardDrive className={`w-4 h-4 ${driveConnected ? 'text-emerald-600' : 'text-amber-600'}`} />
            <span>حالة ربط Google Drive (حساب المدرسة الرسمي: soniaalmodaresa@gmail.com)</span>
          </div>
          <span className={`px-2 py-0.5 rounded text-[10px] font-black ${driveConnected ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900'}`}>
            {driveConnected ? 'مربوط وجاهز ✓' : 'غير مربوط'}
          </span>
        </div>
        {driveConnected ? (
          <p className="text-[10px] text-emerald-800 font-semibold">
            متصل بالحساب: soniaalmodaresa@gmail.com — الخدمة تعمل بكفاءة تامة وتتزامن في الخلفية.
          </p>
        ) : (
          <div className="space-y-2 bg-amber-50 border border-amber-200 p-2.5 rounded-xl text-[10.5px]">
            <p className="text-amber-950 font-bold">
              لتجاوز خطأ Origin Mismatch على Railway بدون تعديل الكونسول، يمكنك ربط الحساب عبر إدخال رمز وصول OAuth (Access Token) مباشرة:
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                id="manual-drive-token-input"
                placeholder="ألصق Google OAuth Access Token هنا..."
                className="flex-1 bg-white border border-amber-300 rounded-lg px-2.5 py-1 text-xs text-slate-900 font-mono"
              />
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById('manual-drive-token-input') as HTMLInputElement;
                  if (el && el.value.trim() && onSaveManualToken) {
                    onSaveManualToken(el.value.trim());
                    el.value = '';
                  }
                }}
                className="rounded-lg bg-[#0d254c] text-[#fbf0be] px-3 py-1 text-[11px] font-black cursor-pointer shrink-0"
              >
                حفظ الرمز المباشر
              </button>
            </div>
            <p className="text-[9.5px] text-amber-900">
              أو أضف نطاق Railway التالي في Firebase Console &gt; Authentication &gt; Authorized domains:<br/>
              <code className="bg-white px-1.5 py-0.5 rounded border border-amber-300 select-all font-mono text-[10px]">
                {typeof window !== 'undefined' ? window.location.host : 'sonia-madrasa-voice-production.up.railway.app'}
              </code>
              <a href="https://console.firebase.google.com" target="_blank" rel="noreferrer" className="underline text-sky-700 mr-2 font-bold">
                فتح Firebase Console ↗
              </a>
            </p>
          </div>
        )}
      </div>

      {/* Test Page Read Card */}
      <div className="rounded-2xl border border-[#d4af37] bg-[#fef9c3] p-3 space-y-2 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[12px] font-black text-[#0d254c]">اختبار قراءة صفحة 25 (ملحق المعاصر)</p>
            <p className="text-[10px] text-slate-700 font-semibold">اختبار مباشر لطبقة النصوص و OCR قبل استئناف الفهرسة العامة.</p>
          </div>
          <button
            type="button"
            disabled={testingPage}
            onClick={() => void onRunTestPageDiagnostic()}
            className="rounded-xl bg-[#0d254c] text-[#fbf0be] px-3 py-1.5 text-[11px] font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs"
          >
            {testingPage ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-[#f5b82e]" />}
            <span>{testingPage ? 'جاري الاختبار...' : 'تشغيل اختبار صفحة 25'}</span>
          </button>
        </div>

        {testDiagnosticResult && (
          <div className={`rounded-xl border p-2.5 text-[10.5px] space-y-1 ${testDiagnosticResult.ok ? 'bg-emerald-50 border-emerald-300 text-emerald-950' : 'bg-rose-50 border-rose-300 text-rose-950'}`}>
            <div className="flex items-center justify-between font-black">
              <span>{testDiagnosticResult.ok ? 'نجح اختبار صفحة 25 بنجاح!' : 'فشل اختبار صفحة 25:'}</span>
              <span>الطريقة: {testDiagnosticResult.methodChosen || 'غير معروف'}</span>
            </div>
            {testDiagnosticResult.ok ? (
              <div className="space-y-1 text-slate-800 font-semibold">
                <p>• حروف طبقة النص المدمج: {testDiagnosticResult.textLayerChars} | حروف المحتوى المستخرج: {testDiagnosticResult.bodyChars}</p>
                <p>• الزمن المستغرق: {Math.round((testDiagnosticResult.timingMs?.total || 0) / 1000)} ثانية</p>
                <p className="text-slate-900 bg-white/80 p-1.5 rounded border border-emerald-200 font-mono text-[10px]">
                  <strong>عينة النص:</strong> {testDiagnosticResult.sampleBody || 'لا توجد عينة'}
                </p>
              </div>
            ) : (
              <p className="text-rose-900 font-bold">{testDiagnosticResult.error || 'خطأ غير معروف في الخادم'}</p>
            )}
          </div>
        )}
      </div>

      {/* 1. Single simple status line for the autonomous pipeline with Pause/Resume */}
      <div className="rounded-2xl border border-[#d4af37]/70 bg-[#0d2546] text-white px-3 py-2.5 space-y-1.5 shadow-xs">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0 font-black text-[#fbf0be]">
            {pipeline.running ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f5b82e] shrink-0" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-[#f5b82e] shrink-0" />
            )}
            <span className="truncate">
              {pipeline.running ? 'الفهرسة التلقائية تعمل' : 'الفهرسة موقوفة مؤقتاً (بانتظار نجاح الاختبار)'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onTogglePipelineRunning}
              className={`rounded-lg px-2.5 py-1 text-[10px] font-black cursor-pointer flex items-center gap-1 ${
                pipeline.running ? 'bg-amber-500 text-slate-950' : 'bg-emerald-500 text-slate-950'
              }`}
            >
              <span>{pipeline.running ? 'إيقاف الفهرسة مؤقتاً' : 'استئناف الفهرسة'}</span>
            </button>
            {!driveConnected && (
              <button
                type="button"
                disabled={driveConnecting}
                onClick={() => void onConnectSchoolDrive()}
                className="rounded-lg bg-[#f5b82e] text-[#0d2546] px-2 py-1 text-[10px] font-black flex items-center gap-1 cursor-pointer disabled:opacity-60"
              >
                <HardDrive className="w-3 h-3" />
                <span>{driveConnecting ? 'جاري الربط...' : 'ربط Drive'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={pipeline.running}
              onClick={onRunAutoPipelineNow}
              title="إعادة تشغيل دورة الفحص التلقائي"
              className="rounded-lg bg-white/10 hover:bg-white/20 text-[#fbf0be] px-2 py-1 text-[10px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${pipeline.running ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
          </div>
        </div>
        <p className="text-[10.5px] text-white/85 font-semibold truncate">{pipeline.detail}</p>
        {pipeline.activeIndexProgress && (() => {
          const ap = pipeline.activeIndexProgress;
          const ageSec = Math.max(0, Math.round((Date.now() - ap.lastProgressAt) / 1000));
          const etaLabel =
            typeof ap.etaSeconds === 'number' && ap.etaSeconds > 0
              ? ap.etaSeconds >= 60
                ? `متبقي ~${Math.ceil(ap.etaSeconds / 60)} د`
                : `متبقي ~${Math.max(1, Math.round(ap.etaSeconds))} ث`
              : '';
          return (
            <div className="rounded-xl bg-white/10 px-2.5 py-1.5 text-[10px] font-bold text-[#fbf0be] space-y-0.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="truncate">
                  {ap.stalled ? 'علقة مؤقتة: ' : ''}
                  {ap.title} — ص {ap.currentPage}
                  {ap.totalPages > 0 ? ` من ${ap.totalPages}` : ''} ({ap.stageLabel})
                </span>
                <span className="shrink-0 text-[#f5b82e]">
                  آخر تقدم: منذ {ageSec} ث
                  {ap.pagesPerMin > 0 ? ` · ${ap.pagesPerMin.toFixed(1)} ص/د` : ''}
                  {etaLabel ? ` · ${etaLabel}` : ''}
                </span>
              </div>
              {((ap.textLayerCount || 0) > 0 ||
                (ap.ocrCount || 0) > 0 ||
                (ap.missingCount || 0) > 0) && (
                <div className="flex flex-wrap items-center gap-2 text-[9.5px] text-white/80">
                  {(ap.textLayerCount || 0) > 0 && <span>نص مدمج: {ap.textLayerCount}</span>}
                  {(ap.ocrCount || 0) > 0 && <span>OCR: {ap.ocrCount}</span>}
                  {(ap.missingCount || 0) > 0 && (
                    <span className="text-amber-300">صفحات ناقصة: {ap.missingCount}</span>
                  )}
                </div>
              )}
            </div>
          );
        })()}
        {pipeline.running && (
          <div className="h-1 rounded-full bg-white/15 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#f5b82e] transition-all"
              style={{ width: `${Math.max(4, Math.min(100, pipeline.progressPercent))}%` }}
            />
          </div>
        )}
        {pipeline.failedItems.length > 0 && (() => {
          const grouped = new Map<string, { title: string; count: number; reason: string }>();
          for (const fi of pipeline.failedItems) {
            const key = fi.title.replace(/\s*\(ص\s*\d+\)/g, '').trim();
            const cur = grouped.get(key) || { title: key, count: 0, reason: fi.reason };
            cur.count += 1;
            grouped.set(key, cur);
          }
          const summaryList = Array.from(grouped.values());
          return (
            <div>
              <button
                type="button"
                onClick={() => setShowFailures((v) => !v)}
                className="text-[10px] font-bold text-amber-300 underline cursor-pointer"
              >
                {summaryList.length} كتاب يحتاج متابعة ({pipeline.failedItems.length} صفحة متعدية — اضغطي لعرض التفاصيل)
              </button>
              {showFailures && (
                <ul className="mt-1 space-y-1 text-[10px] text-amber-100 bg-white/5 rounded-lg p-2 max-h-32 overflow-y-auto">
                  {summaryList.map((g) => (
                    <li key={g.title} className="leading-relaxed">
                      • <strong>{g.title}:</strong> عدد الصفحات الناقصة ({g.count}) — {g.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })()}
      </div>

      {/* Tiny non-blocking notifications when a book becomes ready or missing file found */}
      {pipeline.notices.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {pipeline.notices.slice(0, 4).map((n) => (
            <div
              key={n.id}
              className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[10.5px] font-bold border ${
                n.kind === 'ready'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : n.kind === 'found'
                    ? 'bg-sky-50 border-sky-200 text-sky-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <span>{n.text}</span>
              <button
                type="button"
                aria-label="إغلاق التنبيه"
                onClick={() => onDismissNotice(n.id)}
                className="opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 2. ONE SINGLE unified counter bar (source of truth!) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[14px] font-black text-[#0d254c] flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-[#057a55]" />
            <span>السجل الموحد للمكتبة</span>
          </h2>
          {counts.duplicateMergedCount > 0 && (
            <span className="text-[10px] font-bold text-slate-500">
              تم دمج {counts.duplicateMergedCount} مكرر
            </span>
          )}
        </div>
        <div className="grid grid-cols-5 gap-1.5 text-center">
          <div className="rounded-xl bg-slate-100 py-1.5 px-1">
            <p className="text-[15px] font-black text-[#0d254c]">{counts.existing}</p>
            <p className="text-[9.5px] font-bold text-slate-600">موجود</p>
          </div>
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 py-1.5 px-1">
            <p className="text-[15px] font-black text-emerald-800">{counts.ready}</p>
            <p className="text-[9.5px] font-bold text-emerald-700">جاهز</p>
          </div>
          <div className="rounded-xl bg-sky-50 border border-sky-200 py-1.5 px-1">
            <p className="text-[15px] font-black text-sky-800">{counts.preparing}</p>
            <p className="text-[9.5px] font-bold text-sky-700">بيتجهز</p>
          </div>
          <div className="rounded-xl bg-amber-50 border border-amber-200 py-1.5 px-1">
            <p className="text-[15px] font-black text-amber-800">{counts.needsDecision}</p>
            <p className="text-[9.5px] font-bold text-amber-700">قرار</p>
          </div>
          <div className="rounded-xl bg-rose-50 border border-rose-200 py-1.5 px-1">
            <p className="text-[15px] font-black text-rose-800">{counts.missing}</p>
            <p className="text-[9.5px] font-bold text-rose-700">ناقص</p>
          </div>
        </div>

        {/* Status filter row */}
        <div className="flex flex-wrap gap-1 pt-0.5">
          {STATUS_FILTERS.map((sf) => (
            <button
              key={sf.id}
              type="button"
              onClick={() => setStatusFilter(sf.id)}
              className={`rounded-lg px-2 py-1 text-[10px] font-bold cursor-pointer transition ${
                statusFilter === sf.id
                  ? 'bg-[#0d254c] text-[#fbf0be]'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {sf.label}
            </button>
          ))}
        </div>
      </div>

      {/* 3. Short Owner Decisions List (ONLY real owner decisions: Azhari-only / conflict) */}
      {decisionEntries.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50/80 p-3 space-y-1.5">
          <p className="text-[11.5px] font-black text-amber-950 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>قرارات سريعة للمالك فقط ({decisionEntries.length})</span>
          </p>
          <div className="space-y-1">
            {decisionEntries.map((item) => (
              <div
                key={item.key}
                className="rounded-xl bg-white border border-amber-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10.5px]"
              >
                <div className="min-w-0">
                  <p className="font-black text-[#0d254c] truncate">{item.title}</p>
                  <p className="text-[10px] font-semibold text-amber-800 truncate">
                    {item.reason || item.statusLabel}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {item.pendingReview && onApproveDecision && (
                    <button
                      type="button"
                      onClick={() => onApproveDecision(item.pendingReview!)}
                      className="rounded-lg bg-emerald-600 text-white px-2 py-1 text-[10px] font-black cursor-pointer"
                    >
                      اعتماد
                    </button>
                  )}
                  {item.pendingReview && onDeleteDecision && (
                    <button
                      type="button"
                      onClick={() => onDeleteDecision(item.pendingReview!)}
                      className="rounded-lg bg-rose-100 text-rose-800 px-2 py-1 text-[10px] font-bold cursor-pointer"
                    >
                      حذف
                    </button>
                  )}
                  {item.downloadUrl && item.downloadUrl !== '#' && (
                    <a
                      href={item.downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-700 p-1"
                      title="فتح الملف"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. Clean Tree View: Subject -> Term -> File Type (1 compact row per book) */}
      <div className="space-y-2">
        {groups.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-4 text-center text-xs font-bold text-slate-500">
            لا توجد كتب مطابقة لهذا التصنيف حالياً.
          </div>
        ) : (
          groups.map((grp) => {
            const isOpen = openSubjects[grp.subjectId] ?? true;
            return (
              <div
                key={grp.subjectId}
                className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs"
              >
                <button
                  type="button"
                  onClick={() => toggleSubject(grp.subjectId)}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 bg-slate-50 hover:bg-slate-100 text-right cursor-pointer"
                >
                  <span className="text-xs font-black text-[#0d254c]">{grp.subjectName}</span>
                  <div className="flex items-center gap-2 text-[10px] font-bold">
                    <span className="text-emerald-700">موجود {grp.counts.existing}</span>
                    {grp.counts.ready > 0 && (
                      <span className="text-emerald-800">جاهز {grp.counts.ready}</span>
                    )}
                    {grp.counts.missing > 0 && (
                      <span className="text-rose-700">ناقص {grp.counts.missing}</span>
                    )}
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-500" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="divide-y divide-slate-100 px-2.5 pb-2">
                    {grp.terms.map((tm) => (
                      <div key={tm.term} className="pt-2 space-y-1.5">
                        <p className="text-[10.5px] font-black text-[#1c417a]">{tm.termLabel}</p>
                        {tm.types.map((tp) => (
                          <div key={tp.fileType} className="space-y-1">
                            <p className="text-[10px] font-bold text-slate-500 pr-1">
                              {tp.fileType} ({tp.items.length})
                            </p>
                            {tp.items.map((item) => {
                              const liveIdxText = item.fileId ? indexingBooks[item.fileId] : undefined;
                              const badgeClass =
                                item.status === 'ready'
                                  ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                                  : item.status === 'preparing'
                                    ? 'text-sky-700 bg-sky-50 border-sky-200'
                                    : item.status === 'needs_decision'
                                      ? 'text-amber-800 bg-amber-50 border-amber-200'
                                      : 'text-rose-700 bg-rose-50 border-rose-200';
                              return (
                                <div
                                  key={item.key}
                                  className="rounded-xl border border-slate-100 bg-slate-50/60 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10.5px]"
                                  title={item.reason || item.statusLabel}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                    {item.status === 'ready' && (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    )}
                                    <span className="font-bold text-[#0d254c] truncate">
                                      {item.title}
                                    </span>
                                    <span className="shrink-0 text-[9.5px] text-slate-500">
                                      {item.sizeLabel}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span
                                      className={`rounded-md border px-1.5 py-0.5 text-[9.5px] font-black whitespace-nowrap ${badgeClass}`}
                                    >
                                      {liveIdxText || item.statusLabel}
                                    </span>
                                    {item.fileRecord &&
                                      item.status !== 'missing_file' &&
                                      item.status !== 'needs_decision' &&
                                      (liveIdxText ? (
                                        <button
                                          type="button"
                                          onClick={() => onPauseIndexBook(item.fileRecord!.id)}
                                          className="text-[9.5px] font-bold text-amber-800 cursor-pointer"
                                        >
                                          إيقاف
                                        </button>
                                      ) : item.status !== 'ready' ? (
                                        <button
                                          type="button"
                                          onClick={() => onStartIndexBook(item.fileRecord!)}
                                          className="text-[9.5px] font-bold text-[#0d254c] underline cursor-pointer"
                                        >
                                          {item.fileRecord.indexStatus === 'partial' ||
                                          (item.fileRecord.missingPagesCount || 0) > 0
                                            ? 'إعادة الناقص'
                                            : 'فهرسة'}
                                        </button>
                                      ) : null)}
                                    {item.downloadUrl && item.downloadUrl !== '#' && (
                                      <a
                                        href={item.downloadUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="text-[#057a55]"
                                        title="فتح الملف"
                                      >
                                        <ExternalLink className="w-3 h-3" />
                                      </a>
                                    )}
                                    {item.fileRecord && (
                                      <button
                                        type="button"
                                        onClick={() => onDeleteFile(item.fileRecord!)}
                                        className="text-rose-600 cursor-pointer"
                                        title="حذف البطاقة"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
