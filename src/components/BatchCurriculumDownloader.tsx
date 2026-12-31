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
  FolderPlus,
  Database,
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
  getSubjectById,
} from '../data/curriculumData';
import { auth } from '../lib/firebase';
import { resolveBackendBaseUrl, wakeUpSoniaBackend } from '../lib/koreVoiceClient';

const BATCH_STORAGE_KEY = 'sonia_batch_download_v2';
const OWNER_EMAIL = 'soniaalmodaresa@gmail.com';

const COMMERCIAL_SERIES = new Set([
  'الأستاذ',
  'الامتحان',
  'المعاصر',
  'الأضواء',
  'الشاطر',
  'المتفوق',
  'الإنقاذ',
]);

const OFFICIAL_MOE_PORTAL = 'https://elearning.moe.gov.eg/';

export interface AddCurriculumFileResult {
  savedInFirebase: boolean;
  storageUploaded: boolean;
  storageNote?: string;
}

interface BatchSlotResult {
  slotId: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  series: string;
  fileType: CurriculumFileType;
  label: string;
  status: 'downloaded_pdf' | 'indexed_syllabus' | 'skipped' | 'missing';
  reason?: string;
  fileName?: string;
  fileSize?: string;
  storageUploaded?: boolean;
  referenceUrls?: Array<{ url: string; title: string }>;
  updatedAt: string;
}

interface PersistedBatchState {
  results: Record<string, BatchSlotResult>;
  lastIndex: number;
  storageNotice?: string;
  finishedAt?: string;
}

interface BatchCurriculumDownloaderProps {
  curriculumFiles: CurriculumFileRecord[];
  isFirebaseUser: boolean;
  onAddCurriculumFile: (
    data: Omit<CurriculumFileRecord, 'id' | 'ownerId' | 'createdAt' | 'downloadUrl' | 'storagePath' | 'savedInFirebase'>,
    rawFile: File | null
  ) => Promise<AddCurriculumFileResult | void>;
  onManualUploadSlot: (slot: CurriculumPlanSlot) => void;
}

function loadSavedState(): PersistedBatchState {
  try {
    const raw = localStorage.getItem(BATCH_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as PersistedBatchState;
  } catch {}
  return { results: {}, lastIndex: 0 };
}

function decodeBase64ToPdfFile(base64: string, fileName: string): File {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const safeName = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  return new File([bytes], safeName, { type: 'application/pdf' });
}

function buildVerifiedPdfIndexText(
  slot: CurriculumPlanSlot,
  sourceUrl: string,
  fileName: string,
  fileSize: string
): string {
  const sub = getSubjectById(slot.subjectId);
  const units = slot.term === 'term1' ? sub.term1Units : sub.term2Units;
  const termArabic = slot.term === 'term1' ? 'الترم الأول' : 'الترم الثاني';

  return (
    `[ملف PDF تم فحصه وتنزيله عبر الخادم]\n` +
    `المادة: ${sub.name} — ${termArabic} (${slot.fileType})\n` +
    `العنوان: ${slot.label}\n` +
    `الملف: ${fileName} (${fileSize})\n` +
    `المصدر الموثق: ${sourceUrl}\n` +
    `الوحدات المقررة:\n${units.map((u, idx) => `${idx + 1}. ${u}`).join('\n')}`
  );
}

function detectSubjectAndTermFromFileName(name: string): {
  subjectId: SubjectId;
  term: 'term1' | 'term2';
} {
  const n = name.toLowerCase();
  let subjectId: SubjectId = 'arabic';
  if (/math|رياض|جبر|هندس/.test(n)) subjectId = 'math';
  else if (/science|علوم/.test(n)) subjectId = 'science';
  else if (/social|دراس|جغرافي|تاريخ/.test(n)) subjectId = 'social';
  else if (/eng|انجل|إنجل/.test(n)) subjectId = 'english';
  else if (/relig|دين|قرآن|إسلام|اسلام/.test(n)) subjectId = 'religion';
  else if (/art|فني|رسم/.test(n)) subjectId = 'art';
  else if (/ict|حاسب|كمبيوتر|تكنولوج/.test(n)) subjectId = 'ict';

  const term: 'term1' | 'term2' = /term2|t2|ثان|تاني|2\s*ترم|ترم\s*2|ترم2/.test(n)
    ? 'term2'
    : 'term1';
  return { subjectId, term };
}

export const BatchCurriculumDownloader: React.FC<BatchCurriculumDownloaderProps> = ({
  curriculumFiles,
  isFirebaseUser,
  onAddCurriculumFile,
  onManualUploadSlot,
}) => {
  const [batchState, setBatchState] = useState<PersistedBatchState>(() => loadSavedState());
  const [running, setRunning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [currentLabel, setCurrentLabel] = useState<string>('');
  const [showReportDetails, setShowReportDetails] = useState(true);

  const stopRequestedRef = useRef(false);
  const curriculumFilesRef = useRef(curriculumFiles);
  const multiInputRef = useRef<HTMLInputElement | null>(null);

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
  const pdfCount = resultList.filter((r) => r.status === 'downloaded_pdf').length;
  const syllabusCount = resultList.filter((r) => r.status === 'indexed_syllabus').length;
  const totalUploadedCount = pdfCount + syllabusCount;
  const skippedCount = resultList.filter((r) => r.status === 'skipped').length;
  const missingList = resultList.filter((r) => r.status === 'missing');
  const processedCount = resultList.length;
  const progressPct = totalSlots > 0 ? Math.min(100, Math.round((processedCount / totalSlots) * 100)) : 0;
  const hasResumePoint = processedCount > 0 && processedCount < totalSlots && !running;

  const groupedBySubject = useMemo(() => {
    return GOVERNMENT_SUBJECTS.map((sub) => {
      const uploadedFiles = curriculumFiles.filter((f) => f.subjectId === sub.id);
      const missingItems = missingList.filter((m) => m.subjectId === sub.id);
      return {
        subject: sub,
        uploadedFiles,
        missingItems,
      };
    });
  }, [curriculumFiles, missingList]);

  const runQueue = async (
    slotsToRun: CurriculumPlanSlot[],
    initialResults: Record<string, BatchSlotResult>
  ) => {
    const currentUser = auth.currentUser;
    const userEmail = String(currentUser?.email || '').toLowerCase();
    if (!currentUser || !currentUser.emailVerified || userEmail !== OWNER_EMAIL) {
      setBatchState((prev) => ({
        ...prev,
        storageNotice: `يجب تسجيل الدخول بحساب المالك الموثق (${OWNER_EMAIL}) لتشغيل التحميل المحمي من الخادم.`,
      }));
      return;
    }

    stopRequestedRef.current = false;
    setRunning(true);
    setShowReportDetails(true);
    wakeUpSoniaBackend();

    const backendBaseUrl = resolveBackendBaseUrl();
    const fetchEndpoint = `${backendBaseUrl}/api/owner/curriculum-fetch`;
    const existingKeys = new Set(curriculumFilesRef.current.map((f) => getSlotDedupeKey(f)));
    const nextResults: Record<string, BatchSlotResult> = { ...initialResults };
    let storageNotice: string | undefined = undefined;
    let idToken = '';

    try {
      idToken = await currentUser.getIdToken();
    } catch (tokErr: any) {
      setRunning(false);
      setCurrentLabel('');
      setBatchState((prev) => ({
        ...prev,
        storageNotice: `تعذر استخراج Firebase ID Token (${tokErr?.message || 'AUTH_TOKEN_ERROR'})`,
      }));
      return;
    }

    const callProtectedServerFetch = async (slot: CurriculumPlanSlot, allowTokenRefresh = true): Promise<any> => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 35000);
      try {
        const resp = await fetch(fetchEndpoint, {
          method: 'POST',
          mode: 'cors',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            slotId: slot.id,
            subjectId: slot.subjectId,
            term: slot.term,
            fileType: slot.fileType,
            series: slot.series,
            label: slot.label,
          }),
          signal: controller.signal,
        });

        if (resp.status === 401 && allowTokenRefresh && auth.currentUser) {
          idToken = await auth.currentUser.getIdToken(true);
          return callProtectedServerFetch(slot, false);
        }

        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('application/json')) {
          return {
            status: 'missing',
            reason: `HTTP ${resp.status} — content-type غلط من السيرفر: ${ct || 'غير معروف'}`,
          };
        }

        const data = await resp.json();
        if (!resp.ok && data?.status !== 'missing') {
          return {
            status: 'missing',
            reason: data?.reason || `HTTP ${resp.status}`,
          };
        }
        return data;
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          return {
            status: 'missing',
            reason: 'انتهت مهلة انتظار استجابة السيرفر (Timeout)',
          };
        }
        return {
          status: 'missing',
          reason: COMMERCIAL_SERIES.has(slot.series)
            ? 'يحتاج رفع يدوي من المالك'
            : `تعذر الاتصال بالسيرفر (${backendBaseUrl}): ${err?.message || 'network_error'}`,
        };
      } finally {
        window.clearTimeout(timer);
      }
    };

    for (let i = 0; i < slotsToRun.length; i++) {
      if (stopRequestedRef.current) break;
      const slot = slotsToRun[i];
      const key = getSlotDedupeKey(slot);

      setCurrentLabel(slot.label);

      // 1. Deduplication check — skip existing records (never duplicate the 16 existing items)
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
        setBatchState({ results: { ...nextResults }, lastIndex: i + 1, storageNotice });
        continue;
      }

      // 2. Fetch and validate from protected owner endpoint in server.ts
      const serverData = await callProtectedServerFetch(slot);

      if (serverData?.status === 'downloaded' && typeof serverData.pdfBase64 === 'string' && serverData.pdfBase64) {
        try {
          const fileName = String(serverData.fileName || `${slot.id}.pdf`);
          const pdfFile = decodeBase64ToPdfFile(serverData.pdfBase64, fileName);
          const fileSize = String(serverData.fileSize || `${Math.max(1, Math.round(pdfFile.size / 1024))} KB`);
          const sourceUrl = String(serverData.url || OFFICIAL_MOE_PORTAL);

          const res = await onAddCurriculumFile(
            {
              title: slot.label,
              subjectId: slot.subjectId,
              term: slot.term,
              unit: slot.unit,
              lesson: slot.lesson,
              pageRange: 'ملف PDF',
              fileType: slot.fileType,
              series: slot.series,
              contentText: buildVerifiedPdfIndexText(slot, sourceUrl, pdfFile.name, fileSize),
              fileName: pdfFile.name,
              fileSize,
            },
            pdfFile
          );

          if (res && !res.storageUploaded && res.storageNote) {
            storageNotice = res.storageNote;
          }
          existingKeys.add(key);

          nextResults[slot.id] = {
            slotId: slot.id,
            subjectId: slot.subjectId,
            term: slot.term,
            series: slot.series,
            fileType: slot.fileType,
            label: slot.label,
            status: 'downloaded_pdf',
            fileName: pdfFile.name,
            fileSize,
            storageUploaded: res ? res.storageUploaded : false,
            referenceUrls: Array.isArray(serverData.referenceUrls) ? serverData.referenceUrls : [],
            updatedAt: new Date().toISOString(),
          };
        } catch (saveErr: any) {
          nextResults[slot.id] = {
            slotId: slot.id,
            subjectId: slot.subjectId,
            term: slot.term,
            series: slot.series,
            fileType: slot.fileType,
            label: slot.label,
            status: 'missing',
            reason: `فشل الحفظ في Firebase: ${saveErr?.message || 'FIREBASE_SAVE_ERROR'}`,
            referenceUrls: Array.isArray(serverData.referenceUrls) ? serverData.referenceUrls : [],
            updatedAt: new Date().toISOString(),
          };
        }
      } else {
        // Strict honest failure: NEVER count a failure as successful or indexed_syllabus
        const fallbackCommercial = COMMERCIAL_SERIES.has(slot.series) ? 'يحتاج رفع يدوي من المالك' : '';
        nextResults[slot.id] = {
          slotId: slot.id,
          subjectId: slot.subjectId,
          term: slot.term,
          series: slot.series,
          fileType: slot.fileType,
          label: slot.label,
          status: 'missing',
          reason: String(serverData?.reason || fallbackCommercial || 'HTTP 404 — تعذر التحميل من المصدر'),
          referenceUrls: Array.isArray(serverData?.referenceUrls) ? serverData.referenceUrls : [],
          updatedAt: new Date().toISOString(),
        };
      }

      setBatchState({ results: { ...nextResults }, lastIndex: i + 1, storageNotice });
    }

    const stoppedEarly = stopRequestedRef.current;
    setRunning(false);
    setCurrentLabel('');
    if (!stoppedEarly) {
      setBatchState({
        results: { ...nextResults },
        lastIndex: CURRICULUM_PLAN_SLOTS.length,
        storageNotice,
        finishedAt: new Date().toISOString(),
      });
    }
  };

  const handleMultiFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;

    setImporting(true);
    setShowReportDetails(true);
    const nextResults: Record<string, BatchSlotResult> = { ...batchState.results };
    let storageNotice = batchState.storageNotice;

    for (const file of picked) {
      const { subjectId, term } = detectSubjectAndTermFromFileName(file.name);
      const sub = getSubjectById(subjectId);
      const isText = file.type.startsWith('text/') || /\.(txt|md)$/i.test(file.name);
      let contentText = '';
      if (isText) {
        try {
          contentText = (await file.text()).slice(0, 180000);
        } catch {}
      } else {
        contentText = `[ص 1] ملف PDF مرفوع من جهاز المالك: ${file.name}\nالمادة: ${sub.name} | الترم: ${term === 'term1' ? 'الأول' : 'الثاني'}`;
      }

      const sizeMB = file.size / (1024 * 1024);
      const sizeLabel = sizeMB >= 0.1 ? `${sizeMB.toFixed(2)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`;
      const cleanTitle = file.name.replace(/\.[^.]+$/, '');
      const slotId = `import_${subjectId}_${term}_${cleanTitle.slice(0, 24)}_${file.size}`;

      setCurrentLabel(`استيراد: ${file.name}`);
      try {
        const res = await onAddCurriculumFile(
          {
            title: cleanTitle,
            subjectId,
            term,
            unit: (term === 'term1' ? sub.term1Units[0] : sub.term2Units[0]) || 'الوحدة الأولى',
            lesson: cleanTitle,
            pageRange: isText ? 'نص كامل' : 'ملف PDF',
            fileType: 'مذكرة شرح',
            series: 'مذكرات المدرسين',
            contentText,
            fileName: file.name,
            fileSize: sizeLabel,
          },
          file
        );

        if (res && !res.storageUploaded && res.storageNote) {
          storageNotice = res.storageNote;
        }

        nextResults[slotId] = {
          slotId,
          subjectId,
          term,
          series: 'مذكرات المدرسين',
          fileType: 'مذكرة شرح',
          label: cleanTitle,
          status: res?.storageUploaded ? 'downloaded_pdf' : 'indexed_syllabus',
          reason: res?.storageUploaded
            ? 'تم الرفع إلى Firebase Storage وفهرسته في Firestore بنجاح.'
            : 'تم الحفظ والفهرسة في Firestore مجاناً (بدون Blaze/Storage).',
          fileName: file.name,
          fileSize: sizeLabel,
          storageUploaded: res?.storageUploaded,
          updatedAt: new Date().toISOString(),
        };
      } catch (err: any) {
        nextResults[slotId] = {
          slotId,
          subjectId,
          term,
          series: 'مذكرات المدرسين',
          fileType: 'مذكرة شرح',
          label: cleanTitle,
          status: 'missing',
          reason: `فشل الاستيراد: ${err?.message || 'خطأ في الحفظ'}`,
          updatedAt: new Date().toISOString(),
        };
      }
      setBatchState({ results: { ...nextResults }, lastIndex: processedCount, storageNotice });
    }

    setImporting(false);
    setCurrentLabel('');
  };

  const handleDownloadAll = () => {
    const remaining = CURRICULUM_PLAN_SLOTS.filter((slot) => !batchState.results[slot.id]);
    if (remaining.length === 0) {
      const missingOrRetry = CURRICULUM_PLAN_SLOTS.filter(
        (slot) => batchState.results[slot.id]?.status === 'missing'
      );
      if (missingOrRetry.length > 0) {
        runQueue(missingOrRetry, batchState.results);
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
      <div className="space-y-1">
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-900 px-2.5 py-0.5 text-[10px] font-black">
            <Database className="w-3 h-3" />
            <span>جلب محمي عبر الخادم للمالك فقط (Spark مجاني)</span>
          </span>
        </div>
        <h3 className="text-[15px] font-black text-[#0c2246]">
          النوع الأول: تحميل الكل وفهرسة المنهج على Firebase
        </h3>
        <p className="text-[11px] font-semibold text-slate-600 leading-snug">
          يجلب الخادم الروابط للمالك (<code>{OWNER_EMAIL}</code>) بعد التحقق من Firebase ID Token، ويفحص <code>content-type</code> والحجم ويرفض أي HTML أو صفحة خطأ، ثم يرفع/يفهرس الناجح في{' '}
          {isFirebaseUser ? 'Firebase (curriculum/prep_2/)' : 'الجهاز (وسجّل بـ Google للرفع إلى Firebase)'}{' '}
          دون تكرار، ويعرض سبب الفشل بالحرف في تقرير الناقص.
        </p>
      </div>

      {/* Honest Storage/Spark Fallback Banner when Storage requires Blaze or fails */}
      {batchState.storageNotice && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-2.5 text-[11px] font-bold text-amber-950 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>{batchState.storageNotice}</span>
        </div>
      )}

      {/* Hidden Multi-file Picker for Owner Batch Import */}
      <input
        ref={multiInputRef}
        type="file"
        multiple
        accept=".pdf,.txt,.md,application/pdf,text/plain"
        className="hidden"
        onChange={handleMultiFileImport}
      />

      {/* Primary ONE-CLICK Button Row */}
      <div className="flex flex-wrap items-center gap-2">
        {!running ? (
          <button
            type="button"
            disabled={importing}
            onClick={handleDownloadAll}
            className="flex-1 min-w-[160px] gold-button-navy rounded-2xl py-3 px-4 text-sm font-black text-[#fbf0be] flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition disabled:opacity-60"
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

        <button
          type="button"
          disabled={running || importing}
          onClick={() => multiInputRef.current?.click()}
          className="rounded-2xl border-[1.5px] border-[#0c2246] bg-white hover:bg-[#fdf9ec] text-[#0c2246] py-3 px-3 text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
        >
          {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderPlus className="w-3.5 h-3.5 text-[#9b6e19]" />}
          <span>استيراد دفعة PDF/TXT</span>
        </button>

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
      {(running || importing || processedCount > 0) && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between text-[11px] font-black text-[#0c2246]">
            <span>
              {running || importing
                ? 'جاري الفحص والفهرسة مباشرة...'
                : processedCount >= totalSlots
                ? 'اكتمل الفحص والفهرسة'
                : 'متوقف مؤقتاً — جاهز للاستكمال'}
            </span>
            <span>
              خلص {Math.min(processedCount, totalSlots)} من {totalSlots} ({progressPct}%)
            </span>
          </div>

          <div className="h-2.5 w-full rounded-full bg-[#e9dec0] overflow-hidden border border-[#d4af37]/40">
            <div
              className="h-full bg-gradient-to-l from-[#057a55] via-[#d4af37] to-[#0c2246] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {(running || importing) && currentLabel && (
            <div className="rounded-xl bg-[#0c2246] text-[#fbf0be] px-3 py-2 text-[11px] font-bold flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#f3d77c]" />
              <span className="truncate">{currentLabel}</span>
            </div>
          )}

          {/* 4 Honest Counters */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 py-2 px-1">
              <p className="text-[9.5px] font-bold text-emerald-700">اتحمّل واترفع (إجمالي)</p>
              <p className="text-base font-black text-[#057a55]">{totalUploadedCount}</p>
            </div>
            <div className="rounded-2xl bg-teal-50 border border-teal-200 py-2 px-1">
              <p className="text-[9.5px] font-bold text-teal-700">فهرس رسمي مجاني</p>
              <p className="text-base font-black text-teal-900">{syllabusCount}</p>
            </div>
            <div className="rounded-2xl bg-sky-50 border border-sky-200 py-2 px-1">
              <p className="text-[9.5px] font-bold text-sky-700">موجود مسبقاً</p>
              <p className="text-base font-black text-sky-900">{skippedCount}</p>
            </div>
            <div className="rounded-2xl bg-amber-50 border border-amber-200 py-2 px-1">
              <p className="text-[9.5px] font-bold text-amber-800">ناقص / CORS / محمي</p>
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
                                  <div className="min-w-0 space-y-0.5">
                                    <p className="text-[10.5px] font-black text-[#0c2246] truncate">
                                      {m.label}
                                    </p>
                                    <p className="text-[9.5px] font-bold text-slate-700">
                                      المادة: {subject.name} · الترم: {m.term === 'term1' ? 'الأول' : 'الثاني'} · النوع: {m.fileType}
                                    </p>
                                    <p className="text-[9.5px] font-semibold text-amber-900 leading-snug break-words">
                                      السبب: {m.reason}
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
                                      <span className="truncate max-w-[180px]">{ref.title || 'مصدر'}</span>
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
