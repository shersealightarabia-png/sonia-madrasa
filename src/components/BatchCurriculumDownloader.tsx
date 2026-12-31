import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Download,
  Pause,
  Play,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  SkipForward,
  ExternalLink,
  Upload,
  Trash2,
} from 'lucide-react';
import {
  CurriculumFileRecord,
  CurriculumFileType,
  SubjectId,
} from '../types';
import {
  CURRICULUM_PLAN_SLOTS,
  GOVERNMENT_SUBJECTS,
  CurriculumPlanSlot,
  getSlotDedupeKey,
} from '../data/curriculumData';

const BATCH_STORAGE_KEY = 'sonia_batch_download_v1';

interface BatchSlotResult {
  slotId: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  series: string;
  fileType: CurriculumFileType;
  label: string;
  status: 'downloaded' | 'skipped' | 'missing';
  reason?: string;
  fileName?: string;
  fileSize?: string;
  referenceUrls?: Array<{ url: string; title: string }>;
  updatedAt: string;
}

interface PersistedBatchState {
  results: Record<string, BatchSlotResult>;
  lastIndex: number;
  finishedAt?: string;
}

interface BatchCurriculumDownloaderProps {
  curriculumFiles: CurriculumFileRecord[];
  isFirebaseUser: boolean;
  onAddCurriculumFile: (
    data: Omit<CurriculumFileRecord, 'id' | 'ownerId' | 'createdAt' | 'downloadUrl' | 'storagePath' | 'savedInFirebase'>,
    rawFile: File | null
  ) => Promise<void>;
  onManualUploadSlot: (slot: CurriculumPlanSlot) => void;
}

function base64ToPdfFile(base64: string, fileName: string): File {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], fileName, { type: 'application/pdf' });
}

function loadSavedState(): PersistedBatchState {
  try {
    const raw = localStorage.getItem(BATCH_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as PersistedBatchState;
  } catch {}
  return { results: {}, lastIndex: 0 };
}

export const BatchCurriculumDownloader: React.FC<BatchCurriculumDownloaderProps> = ({
  curriculumFiles,
  isFirebaseUser,
  onAddCurriculumFile,
  onManualUploadSlot,
}) => {
  const [batchState, setBatchState] = useState<PersistedBatchState>(() => loadSavedState());
  const [running, setRunning] = useState(false);
  const [currentLabel, setCurrentLabel] = useState<string>('');
  const [showReportDetails, setShowReportDetails] = useState(true);

  const stopRequestedRef = useRef(false);
  const curriculumFilesRef = useRef(curriculumFiles);

  useEffect(() => {
    curriculumFilesRef.current = curriculumFiles;
  }, [curriculumFiles]);

  useEffect(() => {
    try {
      localStorage.setItem(BATCH_STORAGE_KEY, JSON.stringify(batchState));
    } catch {}
  }, [batchState]);

  useEffect(() => {
    return () => {
      stopRequestedRef.current = true;
    };
  }, []);

  const totalSlots = CURRICULUM_PLAN_SLOTS.length;
  const resultList = Object.values(batchState.results);
  const downloadedCount = resultList.filter((r) => r.status === 'downloaded').length;
  const skippedCount = resultList.filter((r) => r.status === 'skipped').length;
  const missingList = resultList.filter((r) => r.status === 'missing');
  const processedCount = resultList.length;
  const progressPct = totalSlots > 0 ? Math.min(100, Math.round((processedCount / totalSlots) * 100)) : 0;
  const hasResumePoint = processedCount > 0 && processedCount < totalSlots && !running;

  const groupedBySubject = useMemo(() => {
    return GOVERNMENT_SUBJECTS.map((sub) => {
      const uploadedFiles = curriculumFiles.filter((f) => f.subjectId === sub.id);
      const missingItems = missingList.filter((m) => m.subjectId === sub.id);
      const downloadedItems = resultList.filter((r) => r.subjectId === sub.id && r.status === 'downloaded');
      return {
        subject: sub,
        uploadedFiles,
        downloadedItems,
        missingItems,
      };
    });
  }, [curriculumFiles, missingList, resultList]);

  const runQueue = async (slotsToRun: CurriculumPlanSlot[], initialResults: Record<string, BatchSlotResult>) => {
    stopRequestedRef.current = false;
    setRunning(true);
    setShowReportDetails(true);

    const existingKeys = new Set(curriculumFilesRef.current.map((f) => getSlotDedupeKey(f)));
    const nextResults: Record<string, BatchSlotResult> = { ...initialResults };

    for (let i = 0; i < slotsToRun.length; i++) {
      if (stopRequestedRef.current) break;
      const slot = slotsToRun[i];
      const key = getSlotDedupeKey(slot);

      setCurrentLabel(slot.label);

      // Deduplication check: NEVER download/upload a file already indexed
      if (existingKeys.has(key)) {
        nextResults[slot.id] = {
          slotId: slot.id,
          subjectId: slot.subjectId,
          term: slot.term,
          series: slot.series,
          fileType: slot.fileType,
          label: slot.label,
          status: 'skipped',
          reason: 'موجود ومفهرس بالفعل — تم التخطي لمنع التكرار',
          updatedAt: new Date().toISOString(),
        };
        setBatchState({ results: { ...nextResults }, lastIndex: i + 1 });
        continue;
      }

      try {
        const resp = await fetch('/api/curriculum-auto-fetch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subjectId: slot.subjectId,
            term: slot.term,
            fileType: slot.fileType,
            series: slot.series,
            label: slot.label,
          }),
        });
        const data = await resp.json();

        if (data.status === 'downloaded' && data.pdfBase64) {
          const pdfFile = base64ToPdfFile(data.pdfBase64, data.fileName || `${slot.id}.pdf`);
          await onAddCurriculumFile(
            {
              title: slot.label,
              subjectId: slot.subjectId,
              term: slot.term,
              unit: slot.unit,
              lesson: slot.lesson,
              pageRange: 'الكتاب كامل',
              fileType: slot.fileType,
              series: slot.series,
              contentText: `تم تنزيله وفهرسته تلقائياً من: ${data.url || ''}\n${data.sourceTitle || ''}\nالمادة: ${slot.subjectId} | الترم: ${slot.term === 'term1' ? 'الأول' : 'الثاني'} | الوحدة: ${slot.unit}`,
              fileName: data.fileName || `${slot.id}.pdf`,
              fileSize: data.fileSize || '-',
            },
            pdfFile
          );
          existingKeys.add(key);

          nextResults[slot.id] = {
            slotId: slot.id,
            subjectId: slot.subjectId,
            term: slot.term,
            series: slot.series,
            fileType: slot.fileType,
            label: slot.label,
            status: 'downloaded',
            fileName: data.fileName,
            fileSize: data.fileSize,
            referenceUrls: data.referenceUrls || [],
            updatedAt: new Date().toISOString(),
          };
        } else {
          nextResults[slot.id] = {
            slotId: slot.id,
            subjectId: slot.subjectId,
            term: slot.term,
            series: slot.series,
            fileType: slot.fileType,
            label: slot.label,
            status: 'missing',
            reason: data.reason || 'لم يُعثر على رابط PDF مباشر ومفتوح',
            referenceUrls: Array.isArray(data.referenceUrls) ? data.referenceUrls : [],
            updatedAt: new Date().toISOString(),
          };
        }
      } catch (err: any) {
        nextResults[slot.id] = {
          slotId: slot.id,
          subjectId: slot.subjectId,
          term: slot.term,
          series: slot.series,
          fileType: slot.fileType,
          label: slot.label,
          status: 'missing',
          reason: `تعذر التحميل (${err?.message || 'خطأ اتصال'}) — تم تخطيه واستكمال الباقي`,
          updatedAt: new Date().toISOString(),
        };
      }

      setBatchState({ results: { ...nextResults }, lastIndex: i + 1 });
    }

    const stoppedEarly = stopRequestedRef.current;
    setRunning(false);
    setCurrentLabel('');
    if (!stoppedEarly) {
      setBatchState({
        results: { ...nextResults },
        lastIndex: CURRICULUM_PLAN_SLOTS.length,
        finishedAt: new Date().toISOString(),
      });
    }
  };

  const handleDownloadAll = () => {
    const remaining = CURRICULUM_PLAN_SLOTS.filter((slot) => !batchState.results[slot.id]);
    if (remaining.length === 0) {
      // If everything was checked before, re-run only missing slots
      const missingSlots = CURRICULUM_PLAN_SLOTS.filter(
        (slot) => batchState.results[slot.id]?.status === 'missing'
      );
      if (missingSlots.length > 0) {
        runQueue(missingSlots, batchState.results);
      } else {
        runQueue(CURRICULUM_PLAN_SLOTS, {});
      }
      return;
    }
    runQueue(remaining, batchState.results);
  };

  const handleRetryMissing = () => {
    const missingSlots = CURRICULUM_PLAN_SLOTS.filter(
      (slot) => batchState.results[slot.id]?.status === 'missing'
    );
    if (missingSlots.length === 0) return;
    runQueue(missingSlots, batchState.results);
  };

  const handlePause = () => {
    stopRequestedRef.current = true;
    setRunning(false);
    setCurrentLabel('');
  };

  const handleClearReport = () => {
    stopRequestedRef.current = true;
    setRunning(false);
    setCurrentLabel('');
    setBatchState({ results: {}, lastIndex: 0 });
    try {
      localStorage.removeItem(BATCH_STORAGE_KEY);
    } catch {}
  };

  return (
    <div className="luxury-card rounded-3xl p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-black text-[#0c2246]">
            النوع الأول: بحث التحميل على النت — تحميل الكل
          </h3>
          <p className="text-[11px] font-semibold text-slate-600 leading-snug mt-0.5">
            ضغطة واحدة تبحث عن كل الكتب والمذكرات والملخصات وبنوك الأسئلة ونماذج الامتحانات
            للمواد الـ 8 (ترم أول وثاني)، وتفهرس المتاح على{' '}
            {isFirebaseUser ? 'Firebase Storage + Firestore' : 'الجهاز (وسجّل بـ Google للحفظ السحابي)'}{' '}
            بدون تكرار، وتكتب تقرير الناقص بصراحة.
          </p>
        </div>
      </div>

      {/* Primary ONE-CLICK Button Row */}
      <div className="flex flex-wrap items-center gap-2">
        {!running ? (
          <button
            type="button"
            onClick={handleDownloadAll}
            className="flex-1 min-w-[160px] gold-button-navy rounded-2xl py-3 px-4 text-sm font-black text-[#fbf0be] flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition"
          >
            {hasResumePoint ? <Play className="w-4 h-4 fill-[#fbf0be]" /> : <Download className="w-4 h-4" />}
            <span>
              {hasResumePoint
                ? `متابعة التحميل (${processedCount} / ${totalSlots})`
                : 'تحميل الكل'}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handlePause}
            className="flex-1 min-w-[160px] rounded-2xl bg-amber-600 hover:bg-amber-700 text-white py-3 px-4 text-sm font-black flex items-center justify-center gap-2 cursor-pointer shadow"
          >
            <Pause className="w-4 h-4" />
            <span>إيقاف مؤقت</span>
          </button>
        )}

        {!running && missingList.length > 0 && (
          <button
            type="button"
            onClick={handleRetryMissing}
            className="rounded-2xl border border-[#057a55] bg-emerald-50 text-[#057a55] py-3 px-3 text-xs font-black flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>إعادة الناقص ({missingList.length})</span>
          </button>
        )}

        {!running && processedCount > 0 && (
          <button
            type="button"
            onClick={handleClearReport}
            title="مسح سجل الفحص"
            className="rounded-2xl border border-slate-300 bg-white text-slate-600 p-3 cursor-pointer hover:bg-slate-50"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Live Progress Bar & Active File */}
      {(running || processedCount > 0) && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between text-[11px] font-black text-[#0c2246]">
            <span>
              {running ? 'جاري البحث والتحميل الآن...' : processedCount >= totalSlots ? 'اكتمل الفحص والتحميل' : 'متوقف مؤقتاً — جاهز للاستكمال'}
            </span>
            <span>
              خلص {processedCount} من {totalSlots} ({progressPct}%)
            </span>
          </div>

          <div className="h-2.5 w-full rounded-full bg-[#e9dec0] overflow-hidden border border-[#d4af37]/40">
            <div
              className="h-full bg-gradient-to-l from-[#057a55] via-[#d4af37] to-[#0c2246] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {running && currentLabel && (
            <div className="rounded-xl bg-[#0c2246] text-[#fbf0be] px-3 py-2 text-[11px] font-bold flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#f3d77c]" />
              <span className="truncate">{currentLabel}</span>
            </div>
          )}

          {/* 3 Honest Counters */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 py-2 px-1">
              <p className="text-[10px] font-bold text-emerald-700">اتحمّل واترفع</p>
              <p className="text-base font-black text-[#057a55]">{downloadedCount}</p>
            </div>
            <div className="rounded-2xl bg-sky-50 border border-sky-200 py-2 px-1">
              <p className="text-[10px] font-bold text-sky-700">موجود مسبقاً</p>
              <p className="text-base font-black text-sky-900">{skippedCount}</p>
            </div>
            <div className="rounded-2xl bg-amber-50 border border-amber-200 py-2 px-1">
              <p className="text-[10px] font-bold text-amber-800">ناقص / غير متاح</p>
              <p className="text-base font-black text-amber-900">{missingList.length}</p>
            </div>
          </div>
        </div>
      )}

      {/* Detailed Final Report Subject by Subject */}
      {processedCount > 0 && (
        <div className="pt-2 border-t border-[#d4af37]/40 space-y-2.5">
          <button
            type="button"
            onClick={() => setShowReportDetails((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-black text-[#0c2246] cursor-pointer"
          >
            <span>تقرير التحميل والناقص (مادة مادة)</span>
            <span className="text-[#9b6e19]">{showReportDetails ? 'إخفاء' : 'عرض'}</span>
          </button>

          {showReportDetails && (
            <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-0.5">
              {groupedBySubject.map(({ subject, uploadedFiles, missingItems }) => {
                if (uploadedFiles.length === 0 && missingItems.length === 0) return null;
                return (
                  <div
                    key={subject.id}
                    className="rounded-2xl border border-[#d4af37]/45 bg-white p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-[#0c2246] flex items-center gap-1.5">
                        <span
                          className={`w-6 h-6 rounded-full ${subject.badgeBg} text-white text-[10px] font-black flex items-center justify-center`}
                        >
                          {subject.shortGlyph}
                        </span>
                        {subject.name}
                      </span>
                      <div className="flex items-center gap-1.5 text-[10px] font-extrabold">
                        <span className="rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5">
                          متاح: {uploadedFiles.length}
                        </span>
                        {missingItems.length > 0 && (
                          <span className="rounded-full bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5">
                            ناقص: {missingItems.length}
                          </span>
                        )}
                      </div>
                    </div>

                    {uploadedFiles.length > 0 && (
                      <div className="space-y-1">
                        {uploadedFiles.map((f) => (
                          <div
                            key={f.id}
                            className="flex items-center gap-1.5 text-[10.5px] font-bold text-emerald-800"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {f.title} ({f.term === 'term1' ? 'ترم 1' : 'ترم 2'} • {f.fileSize})
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {missingItems.length > 0 && (
                      <div className="space-y-1.5 pt-1 border-t border-slate-100">
                        {missingItems.map((m) => {
                          const slotObj = CURRICULUM_PLAN_SLOTS.find((s) => s.id === m.slotId);
                          return (
                            <div
                              key={m.slotId}
                              className="rounded-xl bg-amber-50/75 border border-amber-200/80 px-2.5 py-2 space-y-1"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-start gap-1.5 min-w-0">
                                  <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                                  <div className="min-w-0">
                                    <p className="text-[10.5px] font-black text-[#0c2246] truncate">
                                      {m.label}
                                    </p>
                                    <p className="text-[9.5px] font-semibold text-amber-900 leading-snug">
                                      {m.reason}
                                    </p>
                                  </div>
                                </div>
                                {slotObj && (
                                  <button
                                    type="button"
                                    onClick={() => onManualUploadSlot(slotObj)}
                                    className="shrink-0 rounded-lg bg-white border border-[#057a55]/50 text-[#057a55] px-2 py-1 text-[9.5px] font-black flex items-center gap-0.5 cursor-pointer"
                                  >
                                    <Upload className="w-3 h-3" />
                                    <span>رفع</span>
                                  </button>
                                )}
                              </div>
                              {m.referenceUrls && m.referenceUrls.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  {m.referenceUrls.map((ref, idx) => (
                                    <a
                                      key={idx}
                                      href={ref.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-[#0c2246] underline decoration-[#d4af37]"
                                    >
                                      <ExternalLink className="w-2.5 h-2.5" />
                                      <span className="truncate max-w-[160px]">{ref.title || 'مصدر'}</span>
                                    </a>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              {skippedCount > 0 && (
                <p className="text-[10px] font-bold text-slate-500 flex items-center gap-1 justify-center">
                  <SkipForward className="w-3 h-3" />
                  تم تخطي {skippedCount} ملف موجود مسبقاً دون تكرار.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
