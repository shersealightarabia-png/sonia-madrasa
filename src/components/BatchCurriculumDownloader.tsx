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
  Link2,
  Copy,
  Check,
  Cpu,
  Square,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  CurriculumFileRecord,
  CurriculumFileType,
  SubjectId,
} from '../types';
import {
  CURRICULUM_PLAN_SLOTS,
  FILE_TYPES,
  GOVERNMENT_SUBJECTS,
  COMMERCIAL_SERIES_SET,
  CurriculumPlanSlot,
  getSlotDedupeKey,
  getSubjectById,
  isSlotFulfilled,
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
const OFFICIAL_MOE_PORTAL = 'https://elearning.moe.gov.eg/';
const DEFAULT_STOPPED_SEARCH_REASON =
  'البحث التلقائي متوقف (HTTP 429) — ارفع برابط PDF مباشر أو رفع يدوي';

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

interface EngineSourceView {
  sourceId: string;
  name: string;
  baseUrl: string;
  status: 'pending' | 'scanning' | 'completed' | 'error';
  pagesScanned: number;
  pdfLinksFound: number;
  lastError?: string;
  lastCrawledAt?: string;
  updatedAt: string;
}

interface EnginePdfLinkView {
  linkId: string;
  url: string;
  fileName: string;
  anchorText: string;
  sourceId: string;
  sourceName: string;
  expectedSubject: SubjectId | 'unknown';
  expectedTerm: 'term1' | 'term2' | 'unknown';
  expectedFileType: CurriculumFileType | 'unknown';
  year: string;
  confidence: number;
  matchedSlotId: string;
  status:
    | 'discovered'
    | 'matched_high'
    | 'matched_medium'
    | 'unmatched'
    | 'probed_ok'
    | 'probed_failed'
    | 'uploaded'
    | 'rejected';
  failureReason?: string;
  updatedAt: string;
}

interface EngineReviewView {
  reviewId: string;
  linkId: string;
  slotId: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  fileType: CurriculumFileType;
  slotLabel: string;
  candidateUrl: string;
  candidateTitle: string;
  sourceName: string;
  confidence: number;
  decision: 'pending' | 'accepted' | 'rejected';
  failureReason?: string;
  updatedAt: string;
}

interface EngineJobView {
  jobId: string;
  kind: 'verify_job' | 'search_job';
  slotId: string;
  linkId?: string;
  sourceUrl?: string;
  confidence: number;
  status: 'queued' | 'verifying' | 'done' | 'failed' | 'needs_review';
  currentStep: string;
  failureReason?: string;
  updatedAt: string;
}

interface EngineStagedMeta {
  stagedId: string;
  slotId: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  fileType: CurriculumFileType;
  series: string;
  title: string;
  sourceUrl: string;
  fileName: string;
  fileSize: string;
  sizeBytes: number;
  contentText: string;
  syncedToFirebase: boolean;
  createdAt: string;
}

interface EngineSnapshot {
  ok: boolean;
  engineEnabled: boolean;
  status: 'running' | 'stopped' | 'cooldown' | 'idle';
  currentTask: string;
  lastRunAt: string;
  cooldownUntil: number;
  cooldownSecondsLeft: number;
  metrics: {
    sourcesTotal: number;
    sourcesScanned: number;
    linksCollected: number;
    highMatchesCount: number;
    mediumReviewCount: number;
    uploadedCount: number;
    remainingCount: number;
  };
  sources: EngineSourceView[];
  pdfLinksSample: EnginePdfLinkView[];
  pendingReviews: EngineReviewView[];
  allReviews: EngineReviewView[];
  recentJobs: EngineJobView[];
  stagedUploads: EngineStagedMeta[];
  updatedAt: string;
}

interface BatchCurriculumDownloaderProps {
  curriculumFiles: CurriculumFileRecord[];
  isFirebaseUser: boolean;
  onAddCurriculumFile: (
    data: Omit<CurriculumFileRecord, 'id' | 'ownerId' | 'createdAt' | 'downloadUrl' | 'storagePath' | 'savedInFirebase'>,
    rawFile: File | null,
    fallbackDownloadUrl?: string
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
  subjectId: SubjectId,
  term: 'term1' | 'term2',
  fileType: CurriculumFileType,
  label: string,
  sourceUrl: string,
  fileName: string,
  fileSize: string
): string {
  const sub = getSubjectById(subjectId);
  const units = term === 'term1' ? sub.term1Units : sub.term2Units;
  const termArabic = term === 'term1' ? 'الترم الأول' : 'الترم الثاني';

  return (
    `[ملف PDF تم التحقق من توقيعه %PDF- وفحصه عبر الخادم]\n` +
    `المادة: ${sub.name} — ${termArabic} (${fileType})\n` +
    `العنوان: ${label}\n` +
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
  const [showMissingSection, setShowMissingSection] = useState(true);
  const [showCommercialNote, setShowCommercialNote] = useState(false);
  const [copiedMissingText, setCopiedMissingText] = useState(false);
  const [cooldownSecondsLeft, setCooldownSecondsLeft] = useState<number>(() => {
    const initial = loadSavedState().cooldownUntil;
    return initial && initial > Date.now() ? Math.ceil((initial - Date.now()) / 1000) : 0;
  });

  // Direct PDF URL Import state (Owner-only via Railway/Render server)
  const [directUrl, setDirectUrl] = useState('');
  const [directSubjectId, setDirectSubjectId] = useState<SubjectId>('arabic');
  const [directTerm, setDirectTerm] = useState<'term1' | 'term2'>('term1');
  const [directFileType, setDirectFileType] = useState<CurriculumFileType>('مذكرة شرح');
  const [directTitle, setDirectTitle] = useState('');
  const [directSlotId, setDirectSlotId] = useState<string>('');
  const [directLoading, setDirectLoading] = useState(false);
  const [directStatusMsg, setDirectStatusMsg] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Smart Background Curriculum Engine state (runs autonomously on Railway even when browser/screen is closed)
  const [engineSnapshot, setEngineSnapshot] = useState<EngineSnapshot | null>(null);
  const [engineActionLoading, setEngineActionLoading] = useState<'start' | 'stop' | 'rescan' | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [engineCooldownLeft, setEngineCooldownLeft] = useState<number>(0);
  const [reviewActionId, setReviewActionId] = useState<string | null>(null);
  const [showEngineSources, setShowEngineSources] = useState(false);

  const stopRequestedRef = useRef(false);
  const curriculumFilesRef = useRef(curriculumFiles);
  const multiInputRef = useRef<HTMLInputElement | null>(null);
  const directUrlInputRef = useRef<HTMLInputElement | null>(null);
  const directBoxRef = useRef<HTMLDivElement | null>(null);
  const firestoreLoadedRef = useRef(false);
  const syncingStagedIdsRef = useRef<Set<string>>(new Set());
  const syncedFirestoreDigestRef = useRef<Record<string, string>>({});
  const onAddCurriculumFileRef = useRef(onAddCurriculumFile);

  useEffect(() => {
    curriculumFilesRef.current = curriculumFiles;
  }, [curriculumFiles]);

  useEffect(() => {
    onAddCurriculumFileRef.current = onAddCurriculumFile;
  }, [onAddCurriculumFile]);

  useEffect(() => {
    try {
      localStorage.setItem(BATCH_STORAGE_KEY, JSON.stringify(batchState));
    } catch {}
  }, [batchState]);

  // Immediately clear stale 'missing' markers in batchState whenever curriculumFiles fulfills a slot (URL import or manual upload)
  useEffect(() => {
    setBatchState((prev) => {
      let changed = false;
      const updated = { ...prev.results };
      const nowIso = new Date().toISOString();
      for (const slot of CURRICULUM_PLAN_SLOTS) {
        if (isSlotFulfilled(slot, curriculumFiles) && updated[slot.id]?.status === 'missing') {
          updated[slot.id] = {
            ...updated[slot.id],
            status: 'downloaded_pdf',
            reason: undefined,
            updatedAt: nowIso,
          };
          changed = true;
        }
      }
      return changed ? { ...prev, results: updated } : prev;
    });
  }, [curriculumFiles]);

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

  // Derive live counters directly from curriculumFiles + CURRICULUM_PLAN_SLOTS (never stale!)
  const {
    openSlots,
    commercialSlots,
    fulfilledOpenSlots,
    missingOpenItems,
  } = useMemo(() => {
    const open = CURRICULUM_PLAN_SLOTS.filter((s) => !COMMERCIAL_SERIES_SET.has(s.series));
    const commercial = CURRICULUM_PLAN_SLOTS.filter((s) => COMMERCIAL_SERIES_SET.has(s.series));
    const fulfilledOpen = open.filter((s) => isSlotFulfilled(s, curriculumFiles));
    const missingOpen = open
      .filter((s) => !isSlotFulfilled(s, curriculumFiles))
      .map((slot) => {
        const sub = getSubjectById(slot.subjectId);
        const recorded = batchState.results[slot.id];
        return {
          slot,
          subjectName: sub.name,
          badgeBg: sub.badgeBg,
          shortGlyph: sub.shortGlyph,
          termArabic: slot.term === 'term1' ? 'الترم الأول' : 'الترم الثاني',
          reason: recorded?.reason || DEFAULT_STOPPED_SEARCH_REASON,
          lastAttemptAt: recorded?.lastAttemptAt,
        };
      });
    return {
      openSlots: open,
      commercialSlots: commercial,
      fulfilledOpenSlots: fulfilledOpen,
      missingOpenItems: missingOpen,
    };
  }, [curriculumFiles, batchState.results]);

  const totalOpenSlots = openSlots.length; // 80
  const fulfilledOpenCount = fulfilledOpenSlots.length;
  const missingOpenCount = missingOpenItems.length; // 64 when 16 exist
  const progressPct = totalOpenSlots > 0 ? Math.min(100, Math.round((fulfilledOpenCount / totalOpenSlots) * 100)) : 0;

  const resultList = Object.values(batchState.results);
  const skippedCount = resultList.filter((r) => r.status === 'skipped').length;
  const hasResumePoint = !running && (batchState.pausedOn429 || (resultList.length > 0 && missingOpenCount > 0));

  const getCurrentFulfilledKeys = (): string[] => {
    const files = curriculumFilesRef.current;
    return openSlots
      .filter((slot) => isSlotFulfilled(slot, files))
      .map((slot) => getSlotDedupeKey(slot));
  };

  const callOwnerEngineApi = async (
    path: string,
    method: 'GET' | 'POST',
    body?: Record<string, unknown>,
    allowRefresh = true
  ): Promise<any> => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified || String(user.email || '').toLowerCase() !== OWNER_EMAIL) {
      throw new Error(`مطلوب تسجيل الدخول بحساب المالك الموثق (${OWNER_EMAIL})`);
    }
    const idToken = await user.getIdToken(!allowRefresh);
    const backendBaseUrl = resolveBackendBaseUrl();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 25000);
    try {
      const resp = await fetch(`${backendBaseUrl}${path}`, {
        method,
        mode: 'cors',
        headers: {
          Accept: 'application/json',
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
          Authorization: `Bearer ${idToken}`,
        },
        body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
        signal: controller.signal,
      });

      if (resp.status === 401 && allowRefresh) {
        return callOwnerEngineApi(path, method, body, false);
      }

      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('application/json')) {
        throw new Error(`HTTP ${resp.status} — استجابة غير متوقعة من الخادم`);
      }
      const data = await resp.json();
      if (!resp.ok && !data?.ok) {
        throw new Error(String(data?.reason || `HTTP ${resp.status}`));
      }
      return data;
    } finally {
      window.clearTimeout(timer);
    }
  };

  const deltaSyncEngineToFirestore = async (snapshot: EngineSnapshot) => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified || String(user.email || '').toLowerCase() !== OWNER_EMAIL) return;

    const sanitizeDocId = (raw: string) =>
      String(raw || '')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 80);

    const writeIfChanged = async (
      collectionName: string,
      rawId: string,
      payload: Record<string, unknown>
    ) => {
      const docId = sanitizeDocId(rawId);
      if (!docId) return;
      const digest = JSON.stringify(payload);
      const cacheKey = `${collectionName}/${docId}`;
      if (syncedFirestoreDigestRef.current[cacheKey] === digest) return;

      try {
        await setDoc(doc(db, collectionName, docId), {
          ...payload,
          ownerId: user.uid,
          updatedAt: serverTimestamp(),
        });
        syncedFirestoreDigestRef.current[cacheKey] = digest;
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, cacheKey);
        } catch {}
      }
    };

    // 1. Sync Engine Summary Job ('engine_state')
    await writeIfChanged('curriculum_engine_jobs', 'engine_state', {
      jobId: 'engine_state',
      kind: 'engine_state',
      status: snapshot.status,
      currentStep: (snapshot.currentTask || snapshot.status).slice(0, 300),
      lastRunAt: (snapshot.lastRunAt || '').slice(0, 60),
      sourcesScanned: Math.min(1000, Math.max(0, Math.trunc(snapshot.metrics.sourcesScanned))),
      linksCollected: Math.min(50000, Math.max(0, Math.trunc(snapshot.metrics.linksCollected))),
      highMatchesCount: Math.min(10000, Math.max(0, Math.trunc(snapshot.metrics.highMatchesCount))),
      mediumReviewCount: Math.min(10000, Math.max(0, Math.trunc(snapshot.metrics.mediumReviewCount))),
      uploadedCount: Math.min(10000, Math.max(0, Math.trunc(snapshot.metrics.uploadedCount))),
      remainingCount: Math.min(10000, Math.max(0, Math.trunc(snapshot.metrics.remainingCount))),
    });

    // 2. Delta Sync Crawled Sources
    for (const src of snapshot.sources || []) {
      const sourceId = sanitizeDocId(src.sourceId);
      if (!sourceId) continue;
      await writeIfChanged('curriculum_sources', sourceId, {
        sourceId,
        name: String(src.name || sourceId).slice(0, 140),
        baseUrl: String(src.baseUrl || '').slice(0, 500),
        status: src.status,
        pagesScanned: Math.min(10000, Math.max(0, Math.trunc(src.pagesScanned || 0))),
        pdfLinksFound: Math.min(50000, Math.max(0, Math.trunc(src.pdfLinksFound || 0))),
        ...(src.lastError ? { lastError: String(src.lastError).slice(0, 500) } : {}),
        ...(src.lastCrawledAt ? { lastCrawledAt: String(src.lastCrawledAt).slice(0, 60) } : {}),
      });
    }

    // 3. Delta Sync Discovered PDF Links Catalog (cap delta pass cleanly)
    for (const link of (snapshot.pdfLinksSample || []).slice(0, 80)) {
      const linkId = sanitizeDocId(link.linkId);
      if (!linkId) continue;
      await writeIfChanged('curriculum_pdf_links', linkId, {
        linkId,
        url: String(link.url || '').slice(0, 1000),
        fileName: String(link.fileName || 'document.pdf').slice(0, 220),
        expectedSubject: link.expectedSubject,
        expectedTerm: link.expectedTerm,
        expectedFileType: link.expectedFileType,
        year: String(link.year || '2026/2027').slice(0, 40),
        sourceName: String(link.sourceName || '').slice(0, 140),
        confidence: Math.min(100, Math.max(0, Math.trunc(link.confidence || 0))),
        matchedSlotId: String(link.matchedSlotId || '').slice(0, 160),
        status: link.status,
        ...(link.failureReason ? { failureReason: String(link.failureReason).slice(0, 500) } : {}),
      });
    }

    // 4. Delta Sync Owner Medium-Confidence Reviews
    for (const rev of (snapshot.allReviews || []).slice(0, 60)) {
      const reviewId = sanitizeDocId(rev.reviewId);
      if (!reviewId) continue;
      await writeIfChanged('curriculum_match_reviews', reviewId, {
        reviewId,
        slotId: String(rev.slotId || '').slice(0, 160),
        subjectId: rev.subjectId,
        term: rev.term,
        fileType: rev.fileType,
        slotLabel: String(rev.slotLabel || rev.slotId).slice(0, 220),
        candidateUrl: String(rev.candidateUrl || '').slice(0, 1000),
        candidateTitle: String(rev.candidateTitle || '').slice(0, 240),
        sourceName: String(rev.sourceName || '').slice(0, 140),
        confidence: Math.min(100, Math.max(0, Math.trunc(rev.confidence || 0))),
        decision: rev.decision,
        ...(rev.failureReason ? { failureReason: String(rev.failureReason).slice(0, 500) } : {}),
      });
    }

    // 5. Delta Sync Recent Individual Verify/Search Jobs
    for (const job of (snapshot.recentJobs || []).slice(0, 30)) {
      const jobId = sanitizeDocId(job.jobId);
      if (!jobId || jobId === 'engine_state') continue;
      await writeIfChanged('curriculum_engine_jobs', jobId, {
        jobId,
        kind: job.kind,
        status: job.status,
        currentStep: String(job.currentStep || '').slice(0, 300),
        ...(job.slotId ? { slotId: String(job.slotId).slice(0, 160) } : {}),
        ...(job.sourceUrl ? { sourceUrl: String(job.sourceUrl).slice(0, 1000) } : {}),
        confidence: Math.min(100, Math.max(0, Math.trunc(job.confidence || 0))),
        ...(job.failureReason ? { failureReason: String(job.failureReason).slice(0, 500) } : {}),
      });
    }
  };

  const syncStagedUploadsFromSnapshot = async (snapshot: EngineSnapshot) => {
    const unsynced = snapshot.stagedUploads || [];
    if (unsynced.length === 0) return;

    for (const meta of unsynced) {
      if (syncingStagedIdsRef.current.has(meta.stagedId)) continue;
      syncingStagedIdsRef.current.add(meta.stagedId);

      try {
        const targetSlot = openSlots.find((s) => s.id === meta.slotId);
        // Never overwrite or duplicate any existing file (including the 16 Ministry books)
        if (targetSlot && isSlotFulfilled(targetSlot, curriculumFilesRef.current)) {
          await callOwnerEngineApi('/api/owner/engine/ack-synced', 'POST', {
            stagedId: meta.stagedId,
            slotId: meta.slotId,
          });
          continue;
        }

        const stagedResp = await callOwnerEngineApi(
          `/api/owner/engine/staged/${encodeURIComponent(meta.stagedId)}`,
          'GET'
        );
        if (!stagedResp?.ok || typeof stagedResp?.pdfBase64 !== 'string') {
          continue;
        }

        const pdfFile = decodeBase64ToPdfFile(stagedResp.pdfBase64, meta.fileName);
        const sub = getSubjectById(meta.subjectId);
        const resolvedUnit =
          targetSlot?.unit ||
          (meta.term === 'term1' ? sub.term1Units[0] : sub.term2Units[0]) ||
          'الوحدة الأولى';

        const saveRes = await onAddCurriculumFileRef.current(
          {
            title: meta.title,
            subjectId: meta.subjectId,
            term: meta.term,
            unit: resolvedUnit,
            lesson: targetSlot?.lesson || meta.fileType,
            pageRange: 'ملف PDF',
            fileType: meta.fileType,
            series: meta.series,
            contentText:
              meta.contentText ||
              buildVerifiedPdfIndexText(
                meta.subjectId,
                meta.term,
                meta.fileType,
                meta.title,
                meta.sourceUrl,
                pdfFile.name,
                meta.fileSize
              ),
            fileName: pdfFile.name,
            fileSize: meta.fileSize,
          },
          pdfFile,
          meta.sourceUrl
        );

        const nowIso = new Date().toISOString();
        if (targetSlot) {
          setBatchState((prev) => ({
            ...prev,
            results: {
              ...prev.results,
              [targetSlot.id]: {
                slotId: targetSlot.id,
                subjectId: targetSlot.subjectId,
                term: targetSlot.term,
                series: targetSlot.series,
                fileType: targetSlot.fileType,
                label: targetSlot.label,
                status: 'downloaded_pdf',
                fileName: pdfFile.name,
                fileSize: meta.fileSize,
                storageUploaded: saveRes ? saveRes.storageUploaded : false,
                lastAttemptAt: nowIso,
                updatedAt: nowIso,
              },
            },
          }));
          void persistSlotStatusToFirestore(targetSlot, 'succeeded', {
            fileName: pdfFile.name,
            fileSize: meta.fileSize,
            lastAttemptAt: nowIso,
          });
        }

        await callOwnerEngineApi('/api/owner/engine/ack-synced', 'POST', {
          stagedId: meta.stagedId,
          slotId: meta.slotId,
        });
      } catch (err) {
        console.warn('Staged PDF sync skipped temporarily:', err);
      } finally {
        syncingStagedIdsRef.current.delete(meta.stagedId);
      }
    }
  };

  const refreshEngineSnapshot = async (silent = true) => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified || String(user.email || '').toLowerCase() !== OWNER_EMAIL) return;
    try {
      const snap = (await callOwnerEngineApi('/api/owner/engine/status', 'POST', {
        fulfilledKeys: getCurrentFulfilledKeys(),
      })) as EngineSnapshot;
      setEngineSnapshot(snap);
      setEngineError(null);
      await syncStagedUploadsFromSnapshot(snap);
      void deltaSyncEngineToFirestore(snap);
    } catch (err: any) {
      if (!silent) {
        setEngineError(err?.message || 'تعذر الاتصال بمحرك الخلفية على الخادم.');
      }
    }
  };

  // Poll engine status while signed in as owner (backend keeps running even when browser/phone is closed)
  useEffect(() => {
    if (!isFirebaseUser) return;
    const user = auth.currentUser;
    if (!user || !user.emailVerified || String(user.email || '').toLowerCase() !== OWNER_EMAIL) return;

    wakeUpSoniaBackend();
    void refreshEngineSnapshot(true);

    const intervalMs =
      engineSnapshot?.status === 'running' || engineSnapshot?.status === 'cooldown' ? 4500 : 14000;
    const timer = window.setInterval(() => {
      void refreshEngineSnapshot(true);
    }, intervalMs);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFirebaseUser, engineSnapshot?.status]);

  // 1-second countdown ticker for Engine 10-minute 429 cooldown
  useEffect(() => {
    const target = engineSnapshot?.cooldownUntil || 0;
    if (!target || target <= Date.now()) {
      setEngineCooldownLeft(0);
      return;
    }
    const tick = () => {
      const diff = Math.ceil((target - Date.now()) / 1000);
      setEngineCooldownLeft(diff > 0 ? diff : 0);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [engineSnapshot?.cooldownUntil]);

  const handleStartBackgroundEngine = async (forceRescan = false) => {
    setEngineError(null);
    setEngineActionLoading(forceRescan ? 'rescan' : 'start');
    wakeUpSoniaBackend();
    try {
      const snap = (await callOwnerEngineApi('/api/owner/engine/start', 'POST', {
        fulfilledKeys: getCurrentFulfilledKeys(),
        forceRescan,
      })) as EngineSnapshot;
      setEngineSnapshot(snap);
      void deltaSyncEngineToFirestore(snap);
    } catch (err: any) {
      setEngineError(err?.message || 'تعذر تشغيل المحرك في الخلفية.');
    } finally {
      setEngineActionLoading(null);
    }
  };

  const handleStopBackgroundEngine = async () => {
    setEngineError(null);
    setEngineActionLoading('stop');
    try {
      const snap = (await callOwnerEngineApi('/api/owner/engine/stop', 'POST', {})) as EngineSnapshot;
      setEngineSnapshot(snap);
      void deltaSyncEngineToFirestore(snap);
    } catch (err: any) {
      setEngineError(err?.message || 'تعذر إيقاف المحرك.');
    } finally {
      setEngineActionLoading(null);
    }
  };

  const handleOwnerReviewAction = async (reviewId: string, decision: 'accepted' | 'rejected') => {
    setEngineError(null);
    setReviewActionId(reviewId);
    try {
      const resp = await callOwnerEngineApi('/api/owner/engine/review', 'POST', {
        reviewId,
        decision,
      });
      if (resp?.snapshot) {
        const snap = resp.snapshot as EngineSnapshot;
        setEngineSnapshot(snap);
        await syncStagedUploadsFromSnapshot(snap);
        void deltaSyncEngineToFirestore(snap);
      } else {
        await refreshEngineSnapshot(false);
      }
    } catch (err: any) {
      setEngineError(err?.message || 'تعذر تسجيل قرار المالك.');
    } finally {
      setReviewActionId(null);
    }
  };

  const handleCopyAllMissingText = async () => {
    const lines = [
      `قائمة نواقص منهج الصف الثاني الإعدادي (العدد: ${missingOpenItems.length} من ${totalOpenSlots})`,
      `المرفوع والمفهرس حالياً: ${fulfilledOpenCount}`,
      '----------------------------------------',
      ...missingOpenItems.map(
        (item, idx) =>
          `${idx + 1}. المادة: ${item.subjectName} | الترم: ${item.termArabic} | نوع الملف: ${item.slot.fileType} | الاسم المطلوب: ${item.slot.label} | سبب النقص: ${item.reason}`
      ),
    ];
    const plainText = lines.join('\n');

    try {
      await navigator.clipboard.writeText(plainText);
      setCopiedMissingText(true);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = plainText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopiedMissingText(true);
      } catch {}
    }
    window.setTimeout(() => setCopiedMissingText(false), 2600);
  };

  const handlePrefillDirectUrlFromSlot = (slot: CurriculumPlanSlot) => {
    setDirectSubjectId(slot.subjectId);
    setDirectTerm(slot.term);
    setDirectFileType(slot.fileType);
    setDirectTitle(slot.label);
    setDirectSlotId(slot.id);
    setDirectStatusMsg(null);
    directBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => directUrlInputRef.current?.focus(), 250);
  };

  const handleDirectUrlImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setDirectStatusMsg(null);

    const currentUser = auth.currentUser;
    const userEmail = String(currentUser?.email || '').toLowerCase();
    if (!currentUser || !currentUser.emailVerified || userEmail !== OWNER_EMAIL) {
      setDirectStatusMsg({
        type: 'err',
        text: `غير مصرح: الاستيراد برابط مباشر متاح لحساب المالك فقط (${OWNER_EMAIL}) بعد تسجيل الدخول وتوثيق البريد.`,
      });
      return;
    }

    const cleanUrl = directUrl.trim();
    if (!/^https?:\/\/\S+/i.test(cleanUrl)) {
      setDirectStatusMsg({
        type: 'err',
        text: 'يرجى لصق رابط PDF مباشر صحيح يبدأ بـ https:// أو http://',
      });
      return;
    }

    // Match target slot in curriculum plan if applicable
    const matchedSlot =
      (directSlotId ? CURRICULUM_PLAN_SLOTS.find((s) => s.id === directSlotId) : undefined) ||
      CURRICULUM_PLAN_SLOTS.find(
        (s) =>
          !COMMERCIAL_SERIES_SET.has(s.series) &&
          s.subjectId === directSubjectId &&
          s.term === directTerm &&
          s.fileType === directFileType
      );

    setDirectLoading(true);
    wakeUpSoniaBackend();
    const backendBaseUrl = resolveBackendBaseUrl();
    const endpoint = `${backendBaseUrl}/api/owner/import-url`;

    const sendDirectFetch = async (allowRefresh = true): Promise<any> => {
      const idToken = await currentUser.getIdToken(!allowRefresh);
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 35000);
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          mode: 'cors',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            url: cleanUrl,
            subjectId: directSubjectId,
            term: directTerm,
            fileType: directFileType,
            slotId: matchedSlot?.id,
            title: directTitle.trim() || matchedSlot?.label,
          }),
          signal: controller.signal,
        });

        if (resp.status === 401 && allowRefresh) {
          return sendDirectFetch(false);
        }

        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('application/json')) {
          return {
            ok: false,
            status: 'missing',
            reason: `HTTP ${resp.status} — استجابة غير متوقعة من الخادم (content-type: ${ct || 'غير معروف'})`,
          };
        }
        return await resp.json();
      } catch (err: any) {
        return {
          ok: false,
          status: 'missing',
          reason:
            err?.name === 'AbortError'
              ? 'انتهت مهلة تحميل وفحص الرابط على الخادم (Timeout)'
              : `تعذر الاتصال بالخادم (${backendBaseUrl}): ${err?.message || 'network_error'}`,
        };
      } finally {
        window.clearTimeout(timer);
      }
    };

    try {
      const result = await sendDirectFetch(true);
      const attemptTime = new Date().toISOString();

      if (!result?.ok || result?.status !== 'downloaded' || typeof result?.pdfBase64 !== 'string') {
        const literalReason = String(
          result?.reason || `HTTP ${result?.httpStatus || 422} — فشل فحص أو تنزيل الملف من الرابط المباشر`
        );
        setDirectStatusMsg({ type: 'err', text: literalReason });

        if (matchedSlot) {
          setBatchState((prev) => ({
            ...prev,
            results: {
              ...prev.results,
              [matchedSlot.id]: {
                slotId: matchedSlot.id,
                subjectId: matchedSlot.subjectId,
                term: matchedSlot.term,
                series: matchedSlot.series,
                fileType: matchedSlot.fileType,
                label: matchedSlot.label,
                status: 'missing',
                reason: literalReason,
                lastAttemptAt: attemptTime,
                updatedAt: attemptTime,
              },
            },
          }));
          void persistSlotStatusToFirestore(matchedSlot, 'missing', {
            reason: literalReason,
            lastAttemptAt: attemptTime,
          });
        }
        return;
      }

      const sub = getSubjectById(directSubjectId);
      const termArabic = directTerm === 'term1' ? 'الترم الأول' : 'الترم الثاني';
      const resolvedTitle =
        directTitle.trim() || matchedSlot?.label || `${directFileType} — ${sub.name} (${termArabic})`;
      const resolvedSeries =
        matchedSlot?.series || (directFileType === 'كتاب الوزارة' ? 'كتاب الوزارة' : 'مذكرات المدرسين');
      const resolvedUnit =
        matchedSlot?.unit ||
        (directTerm === 'term1' ? sub.term1Units[0] : sub.term2Units[0]) ||
        'الوحدة الأولى';
      const resolvedLesson = matchedSlot?.lesson || directFileType;

      const fileName = String(result.fileName || `${directSubjectId}_${directTerm}.pdf`);
      const pdfFile = decodeBase64ToPdfFile(result.pdfBase64, fileName);
      const fileSize = String(result.fileSize || `${Math.max(1, Math.round(pdfFile.size / 1024))} KB`);
      const sourceUrl = String(result.url || cleanUrl);

      const saveRes = await onAddCurriculumFile(
        {
          title: resolvedTitle,
          subjectId: directSubjectId,
          term: directTerm,
          unit: resolvedUnit,
          lesson: resolvedLesson,
          pageRange: 'ملف PDF',
          fileType: directFileType,
          series: resolvedSeries,
          contentText: buildVerifiedPdfIndexText(
            directSubjectId,
            directTerm,
            directFileType,
            resolvedTitle,
            sourceUrl,
            pdfFile.name,
            fileSize
          ),
          fileName: pdfFile.name,
          fileSize,
        },
        pdfFile,
        sourceUrl
      );

      if (matchedSlot) {
        setBatchState((prev) => ({
          ...prev,
          results: {
            ...prev.results,
            [matchedSlot.id]: {
              slotId: matchedSlot.id,
              subjectId: matchedSlot.subjectId,
              term: matchedSlot.term,
              series: matchedSlot.series,
              fileType: matchedSlot.fileType,
              label: matchedSlot.label,
              status: 'downloaded_pdf',
              fileName: pdfFile.name,
              fileSize,
              storageUploaded: saveRes ? saveRes.storageUploaded : false,
              lastAttemptAt: attemptTime,
              updatedAt: attemptTime,
            },
          },
          storageNotice: saveRes && !saveRes.storageUploaded && saveRes.storageNote ? saveRes.storageNote : prev.storageNotice,
        }));
        await persistSlotStatusToFirestore(matchedSlot, 'succeeded', {
          fileName: pdfFile.name,
          fileSize,
          lastAttemptAt: attemptTime,
        });
      }

      setDirectUrl('');
      setDirectTitle('');
      setDirectSlotId('');
      setDirectStatusMsg({
        type: 'ok',
        text: saveRes?.storageUploaded
          ? `تم فحص %PDF- ورفع الملف إلى curriculum/prep_2/${directSubjectId}/${directTerm}/ وفهرسته بنجاح (${fileSize}) ✅`
          : `تم فحص %PDF- (${fileSize}) وفهرسة الملف في Firestore مجاناً (خطة Spark) وتحديث قائمة النواقص فوراً ✅`,
      });
    } finally {
      setDirectLoading(false);
    }
  };

  // Manual batch download queue (never auto-runs on mount; skips all fulfilled slots & commercial manual-only series; no auto-search)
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
    wakeUpSoniaBackend();

    const backendBaseUrl = resolveBackendBaseUrl();
    const fetchEndpoint = `${backendBaseUrl}/api/owner/curriculum-fetch`;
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
            skipSearch: true,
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
      const nowIso = new Date().toISOString();

      // 1. Never re-run already fulfilled items
      if (isSlotFulfilled(slot, curriculumFilesRef.current) || nextResults[slot.id]?.status === 'downloaded_pdf') {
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

      // 2. Commercial series: manual upload only — NEVER search
      if (COMMERCIAL_SERIES_SET.has(slot.series)) {
        continue;
      }

      // 3. Enforce batches of 5 files + 60-second cooldown
      if (batchAttemptedCount > 0 && batchAttemptedCount % BATCH_SIZE === 0) {
        const okToContinue = await waitBetweenBatches(BATCH_COOLDOWN_SECONDS);
        if (!okToContinue) break;
      }

      batchAttemptedCount += 1;
      setCurrentLabel(
        `دفعة ${Math.floor((batchAttemptedCount - 1) / BATCH_SIZE) + 1} (${((batchAttemptedCount - 1) % BATCH_SIZE) + 1}/${BATCH_SIZE}): ${slot.label}`
      );

      const serverData = await callProtectedServerFetch(slot);
      const attemptTime = new Date().toISOString();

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
              contentText: buildVerifiedPdfIndexText(
                slot.subjectId,
                slot.term,
                slot.fileType,
                slot.label,
                sourceUrl,
                pdfFile.name,
                fileSize
              ),
              fileName: pdfFile.name,
              fileSize,
            },
            pdfFile,
            sourceUrl
          );

          if (res && !res.storageUploaded && res.storageNote) {
            storageNotice = res.storageNote;
          }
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
        const failReason = String(serverData?.reason || DEFAULT_STOPPED_SEARCH_REASON);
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
    setShowMissingSection(true);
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
        lastIndex: resultList.length,
        currentBatchSuccessCount: importedSuccess,
        storageNotice,
      }));
    }

    setImporting(false);
    setCurrentLabel('');
  };

  // Manual click only — skips already fulfilled & commercial manual-only slots
  const handleDownloadAll = () => {
    const candidates = CURRICULUM_PLAN_SLOTS.filter(
      (slot) =>
        !COMMERCIAL_SERIES_SET.has(slot.series) &&
        !isSlotFulfilled(slot, curriculumFilesRef.current)
    );
    if (candidates.length === 0) return;
    void runQueue(candidates, batchState.results);
  };

  const handleResumeAfterCooldown = () => {
    if (cooldownSecondsLeft > 0) return;
    handleDownloadAll();
  };

  const handleRetryMissing = () => {
    handleDownloadAll();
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

  const engineStatusBadge = (() => {
    const st = engineSnapshot?.status || 'idle';
    if (st === 'running') {
      return {
        label: 'شغال',
        cls: 'bg-emerald-100 border-emerald-400 text-emerald-950',
      };
    }
    if (st === 'cooldown') {
      const mins = Math.floor(engineCooldownLeft / 60);
      const secs = engineCooldownLeft % 60;
      const timerLabel = engineCooldownLeft > 0 ? ` (${mins}:${String(secs).padStart(2, '0')})` : '';
      return {
        label: `مستني تهدئة${timerLabel}`,
        cls: 'bg-amber-100 border-amber-400 text-amber-950',
      };
    }
    return {
      label: 'واقف',
      cls: 'bg-slate-100 border-slate-300 text-slate-800',
    };
  })();

  const engineMetrics = engineSnapshot?.metrics || {
    sourcesTotal: 8,
    sourcesScanned: 0,
    linksCollected: 0,
    highMatchesCount: 0,
    mediumReviewCount: 0,
    uploadedCount: 0,
    remainingCount: missingOpenCount,
  };

  return (
    <div className="space-y-3">
      {/* 0. Smart Background Curriculum Engine Dashboard (Autonomous on Railway + Spark Delta Sync) */}
      <div className="luxury-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black ${engineStatusBadge.cls}`}
              >
                <Cpu className="w-3 h-3" />
                <span>حالة المحرك: {engineStatusBadge.label}</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#0c2246]/10 border border-[#0c2246]/20 text-[#0c2246] px-2 py-0.5 text-[10px] font-bold">
                <span>يعمل في الخلفية حتى عند إغلاق الهاتف</span>
              </span>
            </div>
            <h3 className="text-[15px] font-black text-[#0c2246]">
              محرك إكمال منهج تانية إعدادي (2026/2027)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void refreshEngineSnapshot(false)}
            title="تحديث حالة المحرك"
            className="shrink-0 rounded-xl border border-slate-300 bg-white p-2 text-[#0c2246] hover:bg-[#fdf9ec] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Current Task + Last Run Time */}
        <div className="rounded-2xl border border-[#d4af37]/40 bg-[#fbf8ee] px-3 py-2 space-y-1">
          <p className="text-[11px] font-black text-[#0c2246] leading-snug">
            بيشتغل على إيه دلوقتي:{' '}
            <span className="font-bold text-[#057a55]">
              {engineSnapshot?.currentTask || 'جاهز لمسح المصادر المصرية المفتوحة (عمق مستويين) والمطابقة العربية المحلية'}
            </span>
          </p>
          <p className="text-[10px] font-bold text-slate-600">
            آخر وقت اشتغل فيه: {formatArabicDateTime(engineSnapshot?.lastRunAt)}
          </p>
        </div>

        {engineError && (
          <div className="rounded-2xl border border-red-300 bg-red-50 p-2.5 text-[11px] font-bold text-red-900 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span className="break-words">{engineError}</span>
          </div>
        )}

        {/* 6 Live Required Counters */}
        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div className="rounded-2xl bg-slate-50 border border-slate-200 py-2 px-1">
            <p className="text-[9.5px] font-bold text-slate-600">مصادر اتمسحت</p>
            <p className="text-sm font-black text-[#0c2246]">
              {engineMetrics.sourcesScanned}
              <span className="text-[10px] font-bold text-slate-500"> / {engineMetrics.sourcesTotal}</span>
            </p>
          </div>
          <div className="rounded-2xl bg-sky-50 border border-sky-200 py-2 px-1">
            <p className="text-[9.5px] font-bold text-sky-800">روابط اتجمعت</p>
            <p className="text-sm font-black text-sky-950">{engineMetrics.linksCollected}</p>
          </div>
          <div className="rounded-2xl bg-indigo-50 border border-indigo-200 py-2 px-1">
            <p className="text-[9.5px] font-bold text-indigo-800">مطابقة عالية</p>
            <p className="text-sm font-black text-indigo-950">{engineMetrics.highMatchesCount}</p>
          </div>
          <div className="rounded-2xl bg-amber-50 border border-amber-300 py-2 px-1">
            <p className="text-[9.5px] font-bold text-amber-800">محتاج تأكيد</p>
            <p className="text-sm font-black text-amber-950">{engineMetrics.mediumReviewCount}</p>
          </div>
          <div className="rounded-2xl bg-emerald-50 border border-emerald-300 py-2 px-1">
            <p className="text-[9.5px] font-bold text-emerald-800">اترفع</p>
            <p className="text-sm font-black text-[#057a55]">
              {engineMetrics.uploadedCount}
              <span className="block text-[9px] font-bold text-emerald-700">
                (الإجمالي {fulfilledOpenCount}/{totalOpenSlots})
              </span>
            </p>
          </div>
          <div className="rounded-2xl bg-rose-50 border border-rose-200 py-2 px-1">
            <p className="text-[9.5px] font-bold text-rose-800">فاضل</p>
            <p className="text-sm font-black text-rose-950">{missingOpenCount}</p>
          </div>
        </div>

        {/* Start / Stop Engine Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {engineSnapshot?.status !== 'running' && engineSnapshot?.status !== 'cooldown' ? (
            <button
              type="button"
              disabled={engineActionLoading !== null || missingOpenCount === 0}
              onClick={() => void handleStartBackgroundEngine(false)}
              className="flex-1 min-w-[140px] gold-button-navy rounded-2xl py-2.5 px-3 text-xs font-black text-[#fbf0be] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {engineActionLoading === 'start' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4 fill-[#fbf0be]" />
              )}
              <span>تشغيل</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={engineActionLoading !== null}
              onClick={() => void handleStopBackgroundEngine()}
              className="flex-1 min-w-[140px] rounded-2xl bg-rose-700 hover:bg-rose-800 text-white py-2.5 px-3 text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {engineActionLoading === 'stop' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Square className="w-3.5 h-3.5 fill-white" />
              )}
              <span>إيقاف</span>
            </button>
          )}

          {engineSnapshot && engineSnapshot.status !== 'running' && (
            <button
              type="button"
              disabled={engineActionLoading !== null}
              onClick={() => void handleStartBackgroundEngine(true)}
              className="rounded-2xl border border-[#0c2246]/30 bg-white hover:bg-[#fdf9ec] text-[#0c2246] py-2.5 px-3 text-[11px] font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {engineActionLoading === 'rescan' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              <span>مسح جديد للمصادر</span>
            </button>
          )}
        </div>

        {/* Collapsible Crawled Sources Status */}
        {engineSnapshot?.sources && engineSnapshot.sources.length > 0 && (
          <div className="pt-1 border-t border-[#d4af37]/30">
            <button
              type="button"
              onClick={() => setShowEngineSources((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] font-black text-slate-700 cursor-pointer"
            >
              <span>مصادر المنهج المصرية المفتوحة ({engineSnapshot.sources.length})</span>
              <span className="text-[#9b6e19]">{showEngineSources ? 'إخفاء' : 'عرض التفاصيل'}</span>
            </button>
            {showEngineSources && (
              <div className="mt-2 space-y-1.5 max-h-[200px] overflow-y-auto pr-0.5">
                {engineSnapshot.sources.map((src) => (
                  <div
                    key={src.sourceId}
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-[#0c2246] truncate">{src.name}</span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-black ${
                          src.status === 'completed'
                            ? 'bg-emerald-100 text-emerald-900'
                            : src.status === 'scanning'
                            ? 'bg-amber-100 text-amber-900'
                            : src.status === 'error'
                            ? 'bg-red-100 text-red-900'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {src.status === 'completed'
                          ? 'مكتمل'
                          : src.status === 'scanning'
                          ? 'بيمسح'
                          : src.status === 'error'
                          ? 'تعذر'
                          : 'في الانتظار'}
                      </span>
                    </div>
                    <p className="text-[9.5px] font-semibold text-slate-600">
                      صفحات ممسوحة: {src.pagesScanned} · روابط PDF: {src.pdfLinksFound}
                      {src.lastError ? ` · السبب: ${src.lastError}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 0b. Owner Medium-Confidence Review Queue (45–74% match confidence) */}
      {engineSnapshot && engineSnapshot.pendingReviews.length > 0 && (
        <div className="luxury-card rounded-3xl p-4 space-y-3 border-2 border-amber-400/70">
          <div className="flex items-center justify-between gap-2">
            <div className="space-y-0.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 text-amber-950 px-2.5 py-0.5 text-[10px] font-black">
                <ShieldCheck className="w-3 h-3" />
                <span>مراجعة المالك (ثقة متوسطة 45%–74%)</span>
              </span>
              <h3 className="text-[14px] font-black text-[#0c2246]">
                روابط محتاجة تأكيد قبل الرفع ({engineSnapshot.pendingReviews.length})
              </h3>
            </div>
          </div>

          <div className="space-y-2 max-h-[300px] overflow-y-auto pr-0.5">
            {engineSnapshot.pendingReviews.map((rev) => (
              <div
                key={rev.reviewId}
                className="rounded-2xl border border-amber-300 bg-white p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-[11px] font-black text-[#0c2246] leading-snug">
                      {rev.slotLabel}
                    </p>
                    <p className="text-[10px] font-bold text-slate-700 break-words">
                      الملف المرشح: {rev.candidateTitle}
                    </p>
                    <p className="text-[9.5px] font-semibold text-slate-500">
                      المصدر: {rev.sourceName} · نسبة التطابق: {rev.confidence}%
                    </p>
                    <a
                      href={rev.candidateUrl}
                      target="_blank"
                      rel="noreferrer"
                      dir="ltr"
                      className="block truncate text-[10px] font-bold text-sky-700 underline"
                    >
                      {rev.candidateUrl}
                    </a>
                    {rev.failureReason && (
                      <p className="text-[10px] font-bold text-red-700">{rev.failureReason}</p>
                    )}
                  </div>
                  <span className="shrink-0 rounded-xl bg-amber-100 text-amber-950 px-2 py-1 text-[10px] font-black">
                    {rev.confidence}%
                  </span>
                </div>

                <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={reviewActionId === rev.reviewId}
                    onClick={() => void handleOwnerReviewAction(rev.reviewId, 'accepted')}
                    className="flex-1 rounded-xl bg-[#057a55] hover:bg-[#046446] text-white py-1.5 px-3 text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    {reviewActionId === rev.reviewId ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>قبول وفحص %PDF-</span>
                  </button>
                  <button
                    type="button"
                    disabled={reviewActionId === rev.reviewId}
                    onClick={() => void handleOwnerReviewAction(rev.reviewId, 'rejected')}
                    className="flex-1 rounded-xl border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-900 py-1.5 px-3 text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>رفض</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 1. Direct PDF URL Import Section (Primary Replacement for HTTP 429 Search) */}
      <div ref={directBoxRef} className="luxury-card rounded-3xl p-4 space-y-3">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-900 px-2.5 py-0.5 text-[10px] font-black">
              <Link2 className="w-3 h-3" />
              <span>بدون بحث تلقائي (Firebase Spark + الخادم)</span>
            </span>
          </div>
          <h3 className="text-[15px] font-black text-[#0c2246]">
            استيراد برابط مباشر (PDF)
          </h3>
          <p className="text-[11px] font-semibold text-slate-600 leading-snug">
            الصق رابط PDF مباشر واختر المادة والترم ونوع الملف. يفحص الخادم توقيع <code>%PDF-</code> والحجم ونوع المحتوى ثم يرفعه ويفهرسه على <code>curriculum/prep_2/</code> لحساب المالك فقط (<code>{OWNER_EMAIL}</code>).
          </p>
        </div>

        {directStatusMsg && (
          <div
            className={`rounded-2xl border p-2.5 text-[11px] font-bold flex items-start gap-2 ${
              directStatusMsg.type === 'ok'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                : 'bg-red-50 border-red-300 text-red-900'
            }`}
          >
            {directStatusMsg.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            )}
            <span className="break-words min-w-0">{directStatusMsg.text}</span>
          </div>
        )}

        <form onSubmit={handleDirectUrlImport} className="space-y-2">
          <input
            ref={directUrlInputRef}
            type="url"
            dir="ltr"
            value={directUrl}
            onChange={(e) => setDirectUrl(e.target.value)}
            placeholder="https://example.com/prep2-book.pdf"
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-[#0d254c] focus:outline-none focus:ring-2 focus:ring-[#057a55]"
            required
          />

          <div className="grid grid-cols-3 gap-1.5">
            <select
              value={directSubjectId}
              onChange={(e) => {
                setDirectSubjectId(e.target.value as SubjectId);
                setDirectSlotId('');
              }}
              className="rounded-xl border border-slate-300 bg-white px-2 py-2 text-[11px] font-bold text-[#0d254c]"
            >
              {GOVERNMENT_SUBJECTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            <select
              value={directTerm}
              onChange={(e) => {
                setDirectTerm(e.target.value as 'term1' | 'term2');
                setDirectSlotId('');
              }}
              className="rounded-xl border border-slate-300 bg-white px-2 py-2 text-[11px] font-bold text-[#0d254c]"
            >
              <option value="term1">الترم الأول</option>
              <option value="term2">الترم الثاني</option>
            </select>

            <select
              value={directFileType}
              onChange={(e) => {
                setDirectFileType(e.target.value as CurriculumFileType);
                setDirectSlotId('');
              }}
              className="rounded-xl border border-slate-300 bg-white px-2 py-2 text-[11px] font-bold text-[#0d254c]"
            >
              {FILE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <input
            type="text"
            value={directTitle}
            onChange={(e) => setDirectTitle(e.target.value)}
            placeholder="الاسم المطلوب للملف (اختياري — يُملأ تلقائياً من الناقص أو اسم الملف)"
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-[11px] font-bold text-[#0d254c] focus:outline-none focus:ring-2 focus:ring-[#057a55]"
          />

          <button
            type="submit"
            disabled={directLoading}
            className="w-full gold-button-navy rounded-2xl py-2.5 px-4 text-xs font-black text-[#fbf0be] flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition disabled:opacity-60"
          >
            {directLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>جاري جلب الرابط وفحص %PDF- وفهرسته...</span>
              </>
            ) : (
              <>
                <Link2 className="w-4 h-4" />
                <span>جلب وفحص %PDF- ورفع وفهرسة</span>
              </>
            )}
          </button>
        </form>
      </div>

      {/* 2. All Missing Items Unified List (64 items in one place + Copy All as Text) */}
      <div className="luxury-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="text-[15px] font-black text-[#0c2246]">
              قائمة النواقص الكاملة ({missingOpenCount} ملف)
            </h3>
            <p className="text-[11px] font-semibold text-slate-600">
              يُحدَّث العداد فوراً ويُحذف العنصر بمجرد رفعه بالرابط المباشر أو يدوياً. (الكتب التجارية للرفع اليدوي: {commercialSlots.length})
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowMissingSection((v) => !v)}
            className="shrink-0 text-xs font-black text-[#9b6e19] cursor-pointer"
          >
            {showMissingSection ? 'إخفاء' : 'عرض'}
          </button>
        </div>

        {/* Live Counters */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-emerald-50 border border-emerald-200 py-2 px-1">
            <p className="text-[9.5px] font-bold text-emerald-700">مرفوع ومفهرس</p>
            <p className="text-base font-black text-[#057a55]">
              {fulfilledOpenCount} <span className="text-[10px] font-bold">/ {totalOpenSlots}</span>
            </p>
          </div>
          <div className="rounded-2xl bg-amber-50 border border-amber-300 py-2 px-1">
            <p className="text-[9.5px] font-bold text-amber-800">الناقص المتبقي</p>
            <p className="text-base font-black text-amber-950">{missingOpenCount}</p>
          </div>
          <div className="rounded-2xl bg-slate-50 border border-slate-200 py-2 px-1">
            <p className="text-[9.5px] font-bold text-slate-600">تجاري (رفع يدوي)</p>
            <p className="text-base font-black text-[#0c2246]">{commercialSlots.length}</p>
          </div>
        </div>

        {/* Copy All Missing List Button */}
        {missingOpenCount > 0 && (
          <button
            type="button"
            onClick={handleCopyAllMissingText}
            className="w-full rounded-2xl border-[1.5px] border-[#0c2246] bg-white hover:bg-[#fdf9ec] text-[#0c2246] py-2.5 px-3 text-xs font-black flex items-center justify-center gap-2 cursor-pointer"
          >
            {copiedMissingText ? (
              <>
                <Check className="w-4 h-4 text-[#057a55]" />
                <span className="text-[#057a55]">تم نسخ قائمة الناقص كلها كنص ({missingOpenCount}) ✅</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-[#9b6e19]" />
                <span>نسخ القائمة كلها كنص ({missingOpenCount} ملف ناقص)</span>
              </>
            )}
          </button>
        )}

        {/* Unified Missing List Table / Cards */}
        {showMissingSection && (
          missingOpenCount === 0 ? (
            <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-center text-xs font-black text-emerald-900">
              ما شاء الله! اكتملت كل ملفات المنهج الأساسية الـ {totalOpenSlots} بالكامل ✅
            </div>
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-0.5">
              {missingOpenItems.map((item, idx) => (
                <div
                  key={item.slot.id}
                  className="rounded-2xl border border-amber-200/90 bg-white px-3 py-2.5 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-full ${item.badgeBg} text-white text-[10px] font-black flex items-center justify-center shrink-0 mt-0.5`}
                      >
                        {item.shortGlyph}
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-[11px] font-black text-[#0c2246] leading-snug">
                          {idx + 1}. {item.slot.label}
                        </p>
                        <p className="text-[10px] font-bold text-slate-700">
                          المادة: {item.subjectName} · الترم: {item.termArabic} · نوع الملف: {item.slot.fileType}
                        </p>
                        <p className="text-[10px] font-semibold text-amber-900 leading-snug break-words">
                          سبب النقص: {item.reason}
                        </p>
                        {item.lastAttemptAt && (
                          <p className="text-[9px] font-semibold text-slate-500">
                            آخر محاولة: {formatArabicDateTime(item.lastAttemptAt)}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => handlePrefillDirectUrlFromSlot(item.slot)}
                      className="rounded-lg bg-[#0c2246] text-[#fbf0be] px-2.5 py-1 text-[10px] font-black flex items-center gap-1 cursor-pointer"
                    >
                      <Link2 className="w-3 h-3" />
                      <span>لصق رابط PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onManualUploadSlot(item.slot)}
                      className="rounded-lg bg-white border border-[#057a55]/60 text-[#057a55] px-2.5 py-1 text-[10px] font-black flex items-center gap-1 cursor-pointer"
                    >
                      <Upload className="w-3 h-3" />
                      <span>رفع يدوي</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {/* Commercial Books Note (Never searched automatically) */}
        <div className="pt-1 border-t border-[#d4af37]/35">
          <button
            type="button"
            onClick={() => setShowCommercialNote((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-black text-slate-700 cursor-pointer"
          >
            <span>الكتب الخارجية التجارية — رفع يدوي من المالك ({commercialSlots.length})</span>
            <span className="text-[#9b6e19]">{showCommercialNote ? 'إخفاء' : 'عرض'}</span>
          </button>
          {showCommercialNote && (
            <div className="mt-2 space-y-1 max-h-[200px] overflow-y-auto pr-0.5">
              {commercialSlots.map((slot) => {
                const sub = getSubjectById(slot.subjectId);
                const done = isSlotFulfilled(slot, curriculumFiles);
                return (
                  <div
                    key={slot.id}
                    className={`rounded-xl border px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10px] ${
                      done ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    <span className="font-bold truncate">
                      {slot.label} — {sub.name} ({done ? 'تم الرفع ✅' : 'يحتاج رفع يدوي من المالك'})
                    </span>
                    {!done && (
                      <button
                        type="button"
                        onClick={() => onManualUploadSlot(slot)}
                        className="shrink-0 rounded-lg bg-white border border-[#057a55]/50 text-[#057a55] px-2 py-0.5 font-black cursor-pointer"
                      >
                        رفع
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 3. Legacy Batch / Manual Multi-Import Card (kept available, manual click only, never auto-runs or searches commercial series) */}
      <div className="luxury-card rounded-3xl p-4 space-y-3">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-300 text-slate-800 px-2.5 py-0.5 text-[10px] font-black">
              <Database className="w-3 h-3" />
              <span>تحميل الكل (تشغيل يدوي فقط • بدون البحث عن الكتب التجارية)</span>
            </span>
          </div>
          <h3 className="text-[14px] font-black text-[#0c2246]">
            تشغيل تحميل الكل أو استيراد دفعة ملفات من جهازك
          </h3>
        </div>

        {batchState.storageNotice && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-2.5 text-[11px] font-bold text-amber-950 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{batchState.storageNotice}</span>
          </div>
        )}

        {!running && (batchState.pausedOn429 || cooldownSecondsLeft > 0) && (
          <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs font-black text-amber-950">
              <Clock className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {cooldownSecondsLeft > 0
                  ? `تم إيقاف الفحص فوراً بسبب HTTP 429 وحفظ التقدم — متبقي: ${cooldownSecondsLeft} ثانية`
                  : 'انتهت فترة التهدئة (60 ثانية) — يمكنك المتابعة أو استخدام الاستيراد بالرابط المباشر'}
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

        <input
          ref={multiInputRef}
          type="file"
          multiple
          accept=".pdf,.txt,.md,application/pdf,text/plain"
          className="hidden"
          onChange={handleMultiFileImport}
        />

        <div className="flex flex-wrap items-center gap-2">
          {!running ? (
            <button
              type="button"
              disabled={importing || cooldownSecondsLeft > 0 || missingOpenCount === 0}
              onClick={handleDownloadAll}
              className="flex-1 min-w-[150px] rounded-2xl border-[1.5px] border-[#0c2246] bg-white hover:bg-[#fdf9ec] text-[#0c2246] py-2.5 px-3 text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {hasResumePoint ? <Play className="w-4 h-4" /> : <Download className="w-4 h-4" />}
              <span>
                {hasResumePoint ? `تحميل الكل (فاضل ${missingOpenCount})` : 'تحميل الكل'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handlePause}
              className="flex-1 min-w-[150px] rounded-2xl bg-amber-600 hover:bg-amber-700 text-white py-2.5 px-3 text-xs font-black flex items-center justify-center gap-2 cursor-pointer shadow"
            >
              <Pause className="w-4 h-4" />
              <span>إيقاف مؤقت</span>
            </button>
          )}

          <button
            type="button"
            disabled={running || importing}
            onClick={() => multiInputRef.current?.click()}
            className="rounded-2xl border-[1.5px] border-[#057a55] bg-emerald-50 hover:bg-emerald-100 text-[#057a55] py-2.5 px-3 text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderPlus className="w-3.5 h-3.5" />}
            <span>استيراد دفعة PDF/TXT</span>
          </button>

          {!running && missingOpenCount > 0 && resultList.length > 0 && (
            <button
              type="button"
              disabled={cooldownSecondsLeft > 0}
              onClick={handleRetryMissing}
              className="rounded-2xl border border-slate-300 bg-white text-slate-700 py-2.5 px-2.5 text-xs font-black flex items-center gap-1 cursor-pointer disabled:opacity-60"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إعادة ({missingOpenCount})</span>
            </button>
          )}

          {!running && resultList.length > 0 && (
            <button
              type="button"
              onClick={handleClearReport}
              title="مسح سجل الفحص"
              className="rounded-2xl border border-slate-300 bg-white text-slate-600 p-2.5 cursor-pointer hover:bg-slate-50"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>

        {(running || importing) && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-[11px] font-black text-[#0c2246]">
              <span>
                {cooldownSecondsLeft > 0
                  ? `فترة تهدئة ${cooldownSecondsLeft} ثانية...`
                  : 'جاري الفحص على دفعات (5 ملفات)...'}
              </span>
              <span>
                {fulfilledOpenCount} / {totalOpenSlots} ({progressPct}%)
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#e9dec0] overflow-hidden border border-[#d4af37]/40">
              <div
                className="h-full bg-gradient-to-l from-[#057a55] via-[#d4af37] to-[#0c2246] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            {currentLabel && (
              <div className="rounded-xl bg-[#0c2246] text-[#fbf0be] px-3 py-2 text-[11px] font-bold flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#f3d77c]" />
                <span className="truncate">{currentLabel}</span>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 pt-1">
          <a
            href={OFFICIAL_MOE_PORTAL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[#0c2246] underline decoration-[#d4af37]"
          >
            <ExternalLink className="w-3 h-3" />
            <span>بوابة التعليم الإلكتروني (وزارة التربية والتعليم)</span>
          </a>
          {skippedCount > 0 && (
            <span className="inline-flex items-center gap-1">
              <SkipForward className="w-3 h-3" />
              تم تخطي {skippedCount} موجود مسبقاً
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
