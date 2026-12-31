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
  Clock,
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
  toFirestoreSlotDocId,
} from '../data/curriculumData';
import {
  auth,
  db,
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  OperationType,
  handleFirestoreError,
} from '../lib/firebase';
import { resolveBackendBaseUrl, wakeUpSoniaBackend } from '../lib/koreVoiceClient';

const BATCH_STORAGE_KEY = 'sonia_batch_download_v3';
const OWNER_EMAIL = 'soniaalmodaresa@gmail.com';
const BATCH_SIZE = 5;
const BATCH_COOLDOWN_SECONDS = 60;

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
  lastAttemptAt: string;
  updatedAt: string;
}

interface PersistedBatchState {
  results: Record<string, BatchSlotResult>;
  lastIndex: number;
  currentBatchSuccessCount: number;
  pausedOn429?: boolean;
  cooldownUntil?: number;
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
    const raw = localStorage.getItem(BATCH_STORAGE_KEY) || localStorage.getItem('sonia_batch_download_v2');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedBatchState>;
      return {
        results: parsed.results || {},
        lastIndex: Number(parsed.lastIndex) || 0,
        currentBatchSuccessCount: Number(parsed.currentBatchSuccessCount) || 0,
        pausedOn429: Boolean(parsed.pausedOn429),
        cooldownUntil: parsed.cooldownUntil,
        storageNotice: parsed.storageNotice,
        finishedAt: parsed.finishedAt,
      };
    }
  } catch {}
  return { results: {}, lastIndex: 0, currentBatchSuccessCount: 0 };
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

function formatArabicDateTime(iso?: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('ar-EG', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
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
  const [cooldownSecondsLeft, setCooldownSecondsLeft] = useState<number>(() => {
    const initial = loadSavedState().cooldownUntil;
    return initial && initial > Date.now() ? Math.ceil((initial - Date.now()) / 1000) : 0;
  });

  const stopRequestedRef = useRef(false);
  const curriculumFilesRef = useRef(curriculumFiles);
  const multiInputRef = useRef<HTMLInputElement | null>(null);
  const firestoreLoadedRef = useRef(false);

  useEffect(() => {
    curriculumFilesRef.current = curriculumFiles;
  }, [curriculumFiles]);

  useEffect(() => {
    try {
      localStorage.setItem(BATCH_STORAGE_KEY, JSON.stringify(batchState));
    } catch {}
  }, [batchState]);

  // Live 1-second cooldown countdown timer (for 429 or 60s between-batch wait)
  useEffect(() => {
    const target = batchState.cooldownUntil;
    if (!target || target <= Date.now()) {
      setCooldownSecondsLeft(0);
      return;
    }
    const update = () => {
      const diff = Math.ceil((target - Date.now()) / 1000);
      setCooldownSecondsLeft(diff > 0 ? diff : 0);
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [batchState.cooldownUntil]);

  // Load persisted slot statuses from Firestore curriculum_sync_status once on sign-in
  useEffect(() => {
    if (!isFirebaseUser || firestoreLoadedRef.current) return;
    const user = auth.currentUser;
    if (!user || !user.emailVerified || String(user.email || '').toLowerCase() !== OWNER_EMAIL) return;
    firestoreLoadedRef.current = true;
    let cancelled = false;

    const loadFirestoreSyncStatus = async () => {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'curriculum_sync_status'),
            where('ownerId', '==', user.uid),
            limit(250)
          )
        );
        if (cancelled || snap.empty) return;
        setBatchState((prev) => {
          const merged: Record<string, BatchSlotResult> = { ...prev.results };
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const slotId = String(d.slotId || '');
            if (!slotId) return;
            const mappedStatus: BatchSlotResult['status'] =
              d.status === 'succeeded'
                ? 'downloaded_pdf'
                : d.status === 'skipped'
                ? 'skipped'
                : 'missing';
            const lastAttemptAt = String(d.lastAttemptAt || new Date().toISOString());
            const existing = merged[slotId];
            if (!existing || new Date(lastAttemptAt).getTime() >= new Date(existing.lastAttemptAt || 0).getTime()) {
              merged[slotId] = {
                slotId,
                subjectId: (d.subjectId as SubjectId) || 'arabic',
                term: d.term === 'term2' ? 'term2' : 'term1',
                series: String(d.series || ''),
                fileType: (d.fileType as CurriculumFileType) || 'مذكرة شرح',
                label: String(d.label || slotId),
                status: mappedStatus,
                reason: d.failureReason ? String(d.failureReason) : undefined,
                fileName: d.fileName ? String(d.fileName) : undefined,
                fileSize: d.fileSize ? String(d.fileSize) : undefined,
                lastAttemptAt,
                updatedAt: lastAttemptAt,
              };
            }
          });
          return { ...prev, results: merged };
        });
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.LIST, 'curriculum_sync_status');
        } catch {}
      }
    };

    void loadFirestoreSyncStatus();
    return () => {
      cancelled = true;
    };
  }, [isFirebaseUser]);

  useEffect(() => {
    return () => {
      stopRequestedRef.current = true;
    };
  }, []);

  const persistSlotStatusToFirestore = async (
    slot: CurriculumPlanSlot,
    status: 'succeeded' | 'skipped' | 'missing',
    opts: { reason?: string; fileName?: string; fileSize?: string; lastAttemptAt: string }
  ) => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified || String(user.email || '').toLowerCase() !== OWNER_EMAIL) return;
    const docId = toFirestoreSlotDocId(slot.id);
    const path = `curriculum_sync_status/${docId}`;
    try {
      await setDoc(doc(db, 'curriculum_sync_status', docId), {
        slotId: slot.id.slice(0, 160),
        subjectId: slot.subjectId,
        term: slot.term,
        fileType: slot.fileType,
        series: slot.series.slice(0, 80),
        label: slot.label.slice(0, 220),
        status,
        failureReason: (opts.reason || '').slice(0, 600),
        fileName: (opts.fileName || '').slice(0, 180),
        fileSize: (opts.fileSize || '').slice(0, 40),
        lastAttemptAt: opts.lastAttemptAt.slice(0, 60),
        ownerId: user.uid,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, path);
      } catch {}
    }
  };

  const totalSlots = CURRICULUM_PLAN_SLOTS.length;
  const resultList = Object.values(batchState.results);
  const existingKeysSet = useMemo(
    () => new Set(curriculumFiles.map((f) => getSlotDedupeKey(f))),
    [curriculumFiles]
  );
  const pdfCount = resultList.filter((r) => r.status === 'downloaded_pdf').length;
  const syllabusCount = resultList.filter((r) => r.status === 'indexed_syllabus').length;
  const totalUploadedCount = pdfCount + syllabusCount;
  const skippedCount = resultList.filter((r) => r.status === 'skipped').length;
  const missingList = resultList.filter((r) => r.status === 'missing');
  const processedCount = resultList.length;
  const remainingSlotsCount = CURRICULUM_PLAN_SLOTS.filter(
    (slot) => !batchState.results[slot.id] && !existingKeysSet.has(getSlotDedupeKey(slot))
  ).length;
  const progressPct = totalSlots > 0 ? Math.min(100, Math.round((processedCount / totalSlots) * 100)) : 0;
  const hasResumePoint = !running && (batchState.pausedOn429 || (processedCount > 0 && remainingSlotsCount > 0));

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
    let batchSuccess = 0;
    let batchAttemptedCount = 0;
    let idToken = '';

    setBatchState((prev) => ({
      ...prev,
      currentBatchSuccessCount: 0,
      pausedOn429: false,
      cooldownUntil: undefined,
      storageNotice: undefined,
    }));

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
        const isMinistryBook = slot.fileType === 'كتاب الوزارة' || slot.series === 'كتاب الوزارة';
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
            url: slot.staticOfficialUrl,
            skipSearch: isMinistryBook,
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
            rateLimited: resp.status === 429,
            retryAfterSeconds: resp.status === 429 ? BATCH_COOLDOWN_SECONDS : undefined,
            reason: `HTTP ${resp.status} — content-type غلط من السيرفر: ${ct || 'غير معروف'}`,
          };
        }

        const data = await resp.json();
        if (resp.status === 429 || data?.rateLimited || data?.code === 'QUOTA_429') {
          return {
            status: 'missing',
            rateLimited: true,
            retryAfterSeconds: Number(data?.retryAfterSeconds) || BATCH_COOLDOWN_SECONDS,
            reason: data?.reason || 'HTTP 429 — تم تجاوز حد البحث المؤقت',
          };
        }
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
          reason: `تعذر الاتصال بالسيرفر (${backendBaseUrl}): ${err?.message || 'network_error'}`,
        };
      } finally {
        window.clearTimeout(timer);
      }
    };

    const waitBetweenBatches = async (seconds: number): Promise<boolean> => {
      const target = Date.now() + seconds * 1000;
      setBatchState((prev) => ({ ...prev, cooldownUntil: target }));
      while (Date.now() < target) {
        if (stopRequestedRef.current) {
          setBatchState((prev) => ({
            ...prev,
            cooldownUntil: prev.pausedOn429 ? prev.cooldownUntil : undefined,
          }));
          return false;
        }
        const left = Math.max(0, Math.ceil((target - Date.now()) / 1000));
        setCurrentLabel(`انتظار تهدئة بين الدفعات (5 ملفات/دفعة): ${left} ثانية...`);
        await new Promise((r) => window.setTimeout(r, 400));
      }
      setBatchState((prev) => ({ ...prev, cooldownUntil: undefined }));
      return !stopRequestedRef.current;
    };

    let hit429 = false;
    let cooldownSecOn429 = BATCH_COOLDOWN_SECONDS;

    for (let i = 0; i < slotsToRun.length; i++) {
      if (stopRequestedRef.current) break;
      const slot = slotsToRun[i];
      const key = getSlotDedupeKey(slot);
      const nowIso = new Date().toISOString();

      // 1. Never re-run succeeded items or the 16 already-existing records in Firebase
      if (existingKeys.has(key) || nextResults[slot.id]?.status === 'downloaded_pdf') {
        const alreadySucceeded = nextResults[slot.id]?.status === 'downloaded_pdf';
        if (!alreadySucceeded) {
          nextResults[slot.id] = {
            slotId: slot.id,
            subjectId: slot.subjectId,
            term: slot.term,
            series: slot.series,
            fileType: slot.fileType,
            label: slot.label,
            status: 'skipped',
            reason: 'موجود ومفهرس بالفعل — تم التخطي لمنع التكرار',
            lastAttemptAt: nowIso,
            updatedAt: nowIso,
          };
          void persistSlotStatusToFirestore(slot, 'skipped', {
            reason: 'موجود ومفهرس بالفعل — تم التخطي لمنع التكرار',
            lastAttemptAt: nowIso,
          });
        }
        setBatchState((prev) => ({
          ...prev,
          results: { ...nextResults },
          lastIndex: i + 1,
          currentBatchSuccessCount: batchSuccess,
          storageNotice,
        }));
        continue;
      }

      // 2. Commercial series (الأستاذ، الامتحان، المعاصر، الأضواء، الشاطر...): manual only, NO search
      if (COMMERCIAL_SERIES.has(slot.series)) {
        const manualReason = 'يحتاج رفع يدوي من المالك';
        nextResults[slot.id] = {
          slotId: slot.id,
          subjectId: slot.subjectId,
          term: slot.term,
          series: slot.series,
          fileType: slot.fileType,
          label: slot.label,
          status: 'missing',
          reason: manualReason,
          referenceUrls: [],
          lastAttemptAt: nowIso,
          updatedAt: nowIso,
        };
        void persistSlotStatusToFirestore(slot, 'missing', {
          reason: manualReason,
          lastAttemptAt: nowIso,
        });
        setBatchState((prev) => ({
          ...prev,
          results: { ...nextResults },
          lastIndex: i + 1,
          currentBatchSuccessCount: batchSuccess,
          storageNotice,
        }));
        continue;
      }

      // 3. Enforce strict small batches of 5 files + 60-second wait between batches
      if (batchAttemptedCount > 0 && batchAttemptedCount % BATCH_SIZE === 0) {
        const okToContinue = await waitBetweenBatches(BATCH_COOLDOWN_SECONDS);
        if (!okToContinue) break;
      }

      batchAttemptedCount += 1;
      setCurrentLabel(
        `دفعة ${Math.floor((batchAttemptedCount - 1) / BATCH_SIZE) + 1} (${((batchAttemptedCount - 1) % BATCH_SIZE) + 1}/${BATCH_SIZE}): ${slot.label}`
      );

      // 4. Fetch and validate from protected owner endpoint in server.ts
      const serverData = await callProtectedServerFetch(slot);
      const attemptTime = new Date().toISOString();

      // Immediate stop & save on HTTP 429
      if (serverData?.rateLimited || String(serverData?.reason || '').includes('429')) {
        const reason429 = String(serverData?.reason || 'HTTP 429 — تم تجاوز حد البحث المؤقت');
        cooldownSecOn429 = Math.max(BATCH_COOLDOWN_SECONDS, Number(serverData?.retryAfterSeconds) || BATCH_COOLDOWN_SECONDS);
        nextResults[slot.id] = {
          slotId: slot.id,
          subjectId: slot.subjectId,
          term: slot.term,
          series: slot.series,
          fileType: slot.fileType,
          label: slot.label,
          status: 'missing',
          reason: reason429,
          referenceUrls: Array.isArray(serverData?.referenceUrls) ? serverData.referenceUrls : [],
          lastAttemptAt: attemptTime,
          updatedAt: attemptTime,
        };
        await persistSlotStatusToFirestore(slot, 'missing', {
          reason: reason429,
          lastAttemptAt: attemptTime,
        });
        hit429 = true;
        setBatchState((prev) => ({
          ...prev,
          results: { ...nextResults },
          lastIndex: i,
          currentBatchSuccessCount: batchSuccess,
          pausedOn429: true,
          cooldownUntil: Date.now() + cooldownSecOn429 * 1000,
          storageNotice,
        }));
        break;
      }

      if (serverData?.status === 'downloaded' && typeof serverData.pdfBase64 === 'string' && serverData.pdfBase64) {
        try {
          const fileName = String(serverData.fileName || `${slot.id}.pdf`);
          const pdfFile = decodeBase64ToPdfFile(serverData.pdfBase64, fileName);
          const fileSize = String(serverData.fileSize || `${Math.max(1, Math.round(pdfFile.size / 1024))} KB`);
          const sourceUrl = String(serverData.url || slot.staticOfficialUrl || OFFICIAL_MOE_PORTAL);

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
          batchSuccess += 1;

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
            lastAttemptAt: attemptTime,
            updatedAt: attemptTime,
          };
          await persistSlotStatusToFirestore(slot, 'succeeded', {
            fileName: pdfFile.name,
            fileSize,
            lastAttemptAt: attemptTime,
          });
        } catch (saveErr: any) {
          const failMsg = `فشل الحفظ في Firebase: ${saveErr?.message || 'FIREBASE_SAVE_ERROR'}`;
          nextResults[slot.id] = {
            slotId: slot.id,
            subjectId: slot.subjectId,
            term: slot.term,
            series: slot.series,
            fileType: slot.fileType,
            label: slot.label,
            status: 'missing',
            reason: failMsg,
            referenceUrls: Array.isArray(serverData.referenceUrls) ? serverData.referenceUrls : [],
            lastAttemptAt: attemptTime,
            updatedAt: attemptTime,
          };
          await persistSlotStatusToFirestore(slot, 'missing', {
            reason: failMsg,
            lastAttemptAt: attemptTime,
          });
        }
      } else {
        const failReason = String(serverData?.reason || 'HTTP 404 — تعذر التحميل من المصدر');
        nextResults[slot.id] = {
          slotId: slot.id,
          subjectId: slot.subjectId,
          term: slot.term,
          series: slot.series,
          fileType: slot.fileType,
          label: slot.label,
          status: 'missing',
          reason: failReason,
          referenceUrls: Array.isArray(serverData?.referenceUrls) ? serverData.referenceUrls : [],
          lastAttemptAt: attemptTime,
          updatedAt: attemptTime,
        };
        await persistSlotStatusToFirestore(slot, 'missing', {
          reason: failReason,
          lastAttemptAt: attemptTime,
        });
      }

      setBatchState((prev) => ({
        ...prev,
        results: { ...nextResults },
        lastIndex: i + 1,
        currentBatchSuccessCount: batchSuccess,
        storageNotice,
      }));
    }

    const stoppedEarly = stopRequestedRef.current || hit429;
    setRunning(false);
    setCurrentLabel('');
    if (!stoppedEarly) {
      setBatchState((prev) => ({
        ...prev,
        results: { ...nextResults },
        lastIndex: CURRICULUM_PLAN_SLOTS.length,
        currentBatchSuccessCount: batchSuccess,
        pausedOn429: false,
        cooldownUntil: undefined,
        storageNotice,
        finishedAt: new Date().toISOString(),
      }));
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
    let importedSuccess = 0;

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
      const attemptTime = new Date().toISOString();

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
        importedSuccess += 1;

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
          lastAttemptAt: attemptTime,
          updatedAt: attemptTime,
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
          lastAttemptAt: attemptTime,
          updatedAt: attemptTime,
        };
      }
      setBatchState((prev) => ({
        ...prev,
        results: { ...nextResults },
        lastIndex: processedCount,
        currentBatchSuccessCount: importedSuccess,
        storageNotice,
      }));
    }

    setImporting(false);
    setCurrentLabel('');
  };

  // Start or continue only unprocessed & non-succeeded items
  const handleDownloadAll = () => {
    const existing = new Set(curriculumFilesRef.current.map((f) => getSlotDedupeKey(f)));
    const unprocessed = CURRICULUM_PLAN_SLOTS.filter(
      (slot) => !batchState.results[slot.id] && !existing.has(getSlotDedupeKey(slot))
    );
    if (unprocessed.length > 0) {
      void runQueue(unprocessed, batchState.results);
      return;
    }
    // If all 110 were processed once, retry ONLY non-commercial missing items (never re-run succeeded or 16 existing!)
    const retryableMissing = CURRICULUM_PLAN_SLOTS.filter((slot) => {
      const r = batchState.results[slot.id];
      if (!r) return true;
      if (existing.has(getSlotDedupeKey(slot)) || r.status === 'downloaded_pdf' || r.status === 'skipped') return false;
      return r.status === 'missing' && !COMMERCIAL_SERIES.has(slot.series);
    });
    if (retryableMissing.length > 0) {
      void runQueue(retryableMissing, batchState.results);
    }
  };

  // Resume from where we paused (including 429 cooldown resume) — skips everything succeeded & existing 16
  const handleResumeAfterCooldown = () => {
    if (cooldownSecondsLeft > 0) return;
    const existing = new Set(curriculumFilesRef.current.map((f) => getSlotDedupeKey(f)));
    const pendingAnd429 = CURRICULUM_PLAN_SLOTS.filter((slot) => {
      if (existing.has(getSlotDedupeKey(slot))) return false;
      const r = batchState.results[slot.id];
      if (!r) return true;
      if (r.status === 'downloaded_pdf' || r.status === 'skipped') return false;
      if (r.status === 'missing' && String(r.reason || '').includes('429')) return true;
      return false;
    });
    if (pendingAnd429.length > 0) {
      void runQueue(pendingAnd429, batchState.results);
    } else {
      handleRetryMissing();
    }
  };

  // Retry ONLY missing items (never re-runs succeeded or skipped)
  const handleRetryMissing = () => {
    const existing = new Set(curriculumFilesRef.current.map((f) => getSlotDedupeKey(f)));
    const missingSlots = CURRICULUM_PLAN_SLOTS.filter(
      (slot) =>
        !existing.has(getSlotDedupeKey(slot)) &&
        batchState.results[slot.id]?.status === 'missing' &&
        !COMMERCIAL_SERIES.has(slot.series)
    );
    if (missingSlots.length === 0) return;
    void runQueue(missingSlots, batchState.results);
  };

  const handlePause = () => {
    stopRequestedRef.current = true;
    setRunning(false);
    setCurrentLabel('');
    setBatchState((prev) => ({
      ...prev,
      cooldownUntil: prev.pausedOn429 ? prev.cooldownUntil : undefined,
    }));
  };

  const handleClearReport = () => {
    stopRequestedRef.current = true;
    setRunning(false);
    setCurrentLabel('');
    setBatchState({ results: {}, lastIndex: 0, currentBatchSuccessCount: 0 });
    try {
      localStorage.removeItem(BATCH_STORAGE_KEY);
      localStorage.removeItem('sonia_batch_download_v2');
    } catch {}
  };

  return (
    <div className="luxury-card rounded-3xl p-4 space-y-3">
      <div className="space-y-1">
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-900 px-2.5 py-0.5 text-[10px] font-black">
            <Database className="w-3 h-3" />
            <span>دفعات ذكية 5 ملفات / 60 ثانية (Spark مجاني)</span>
          </span>
        </div>
        <h3 className="text-[15px] font-black text-[#0c2246]">
          النوع الأول: تحميل الكل وفهرسة المنهج على Firebase
        </h3>
        <p className="text-[11px] font-semibold text-slate-600 leading-snug">
          يعمل الخادم على دفعات صغيرة (5 ملفات ثم انتظار 60 ثانية) بحساب المالك (<code>{OWNER_EMAIL}</code>). كتب الوزارة تستخدم الروابط الثابتة بدون بحث، والكتب التجارية تبقى للرفع اليدوي، وتُحفظ حالة كل عنصر في Firestore لاستكمال الناقص فقط.
        </p>
      </div>

      {/* Honest Storage/Spark Fallback Banner */}
      {batchState.storageNotice && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-2.5 text-[11px] font-bold text-amber-950 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>{batchState.storageNotice}</span>
        </div>
      )}

      {/* HTTP 429 Cooldown Banner + Instant Resume Action */}
      {!running && (batchState.pausedOn429 || cooldownSecondsLeft > 0) && (
        <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 space-y-2">
          <div className="flex items-center gap-2 text-xs font-black text-amber-950">
            <Clock className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {cooldownSecondsLeft > 0
                ? `تم إيقاف البحث فوراً بسبب HTTP 429 وحفظ التقدم — وقت التهدئة المتبقي: ${cooldownSecondsLeft} ثانية`
                : 'انتهت فترة التهدئة (60 ثانية) — يمكنك استكمال التحميل من حيث وقفت دون إعادة الناجح'}
            </span>
          </div>
          <button
            type="button"
            disabled={cooldownSecondsLeft > 0 || importing}
            onClick={handleResumeAfterCooldown}
            className="w-full gold-button-navy rounded-xl py-2.5 px-3 text-xs font-black text-[#fbf0be] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Play className="w-3.5 h-3.5 fill-[#fbf0be]" />
            <span>
              {cooldownSecondsLeft > 0
                ? `أكمل من حيث وقفت بعد التهدئة (${cooldownSecondsLeft}ث)`
                : 'أكمل من حيث وقفت بعد التهدئة'}
            </span>
          </button>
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
            disabled={importing || cooldownSecondsLeft > 0}
            onClick={handleDownloadAll}
            className="flex-1 min-w-[160px] gold-button-navy rounded-2xl py-3 px-4 text-sm font-black text-[#fbf0be] flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition disabled:opacity-60"
          >
            {hasResumePoint ? <Play className="w-4 h-4 fill-[#fbf0be]" /> : <Download className="w-4 h-4" />}
            <span>
              {hasResumePoint
                ? `متابعة التحميل (فاضل ${remainingSlotsCount})`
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

        {!running && missingList.some((m) => !COMMERCIAL_SERIES.has(m.series)) && (
          <button
            type="button"
            disabled={cooldownSecondsLeft > 0}
            onClick={handleRetryMissing}
            className="rounded-2xl border border-[#057a55] bg-emerald-50 text-[#057a55] py-3 px-3 text-xs font-black flex items-center gap-1 cursor-pointer disabled:opacity-60"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>
              إعادة الناقص ({missingList.filter((m) => !COMMERCIAL_SERIES.has(m.series)).length})
            </span>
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
                ? cooldownSecondsLeft > 0
                  ? `فترة تهدئة ${cooldownSecondsLeft} ثانية...`
                  : 'جاري الفحص على دفعات (5 ملفات)...'
                : batchState.pausedOn429
                ? 'متوقف بعد 429 — التقدم محفوظ'
                : remainingSlotsCount === 0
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

          {/* Batch Counters: Succeeded in this batch, Remaining, Skipped/Existing, Missing, Cooldown */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 py-2 px-1">
              <p className="text-[9.5px] font-bold text-emerald-700">نجح في الدفعة دي</p>
              <p className="text-base font-black text-[#057a55]">
                {batchState.currentBatchSuccessCount}
                <span className="text-[10px] font-bold text-emerald-700"> (إجمالي {totalUploadedCount})</span>
              </p>
            </div>
            <div className="rounded-2xl bg-teal-50 border border-teal-200 py-2 px-1">
              <p className="text-[9.5px] font-bold text-teal-700">اللي فاضل</p>
              <p className="text-base font-black text-teal-900">{remainingSlotsCount}</p>
            </div>
            <div className="rounded-2xl bg-sky-50 border border-sky-200 py-2 px-1">
              <p className="text-[9.5px] font-bold text-sky-700">موجود مسبقاً</p>
              <p className="text-base font-black text-sky-900">{skippedCount}</p>
            </div>
            <div className="rounded-2xl bg-amber-50 border border-amber-200 py-2 px-1">
              <p className="text-[9.5px] font-bold text-amber-800">
                {cooldownSecondsLeft > 0 ? `ناقص (تهدئة ${cooldownSecondsLeft}ث)` : 'ناقص / رفع يدوي'}
              </p>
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
                                    {m.lastAttemptAt && (
                                      <p className="text-[9px] font-semibold text-slate-500">
                                        آخر محاولة: {formatArabicDateTime(m.lastAttemptAt)}
                                      </p>
                                    )}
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
