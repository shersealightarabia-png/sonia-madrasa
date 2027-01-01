import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  Loader2,
  ExternalLink,
  Upload,
  Trash2,
  FolderPlus,
  HardDrive,
  Link2,
  Copy,
  Check,
  Cpu,
  Play,
  Square,
  RotateCcw,
  RefreshCw,
  ShieldCheck,
  XCircle,
  X,
} from 'lucide-react';
import {
  AddCurriculumFileResult,
  BatchFileProgressItem,
  CurriculumFileRecord,
  CurriculumFileType,
  DriveQuotaInfo,
  EducationGrade,
  EducationStage,
  IngestStageProgress,
  SubjectId,
  UploadBatchFailureItem,
  UploadBatchReport,
} from '../types';
import {
  ALL_EGYPTIAN_GRADES,
  CURRICULUM_PLAN_SLOTS,
  FILE_TYPES,
  GOVERNMENT_SUBJECTS,
  COMMERCIAL_SERIES_SET,
  CurriculumPlanSlot,
  getSlotDedupeKey,
  getStageForGrade,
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
  getDriveAccessToken,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  OperationType,
  handleFirestoreError,
} from '../lib/firebase';
import { resolveBackendBaseUrl, wakeUpSoniaBackend } from '../lib/koreVoiceClient';
import { formatBytesArabic, isSchoolDriveReady } from '../lib/googleDriveClient';
import { isFileHandleLostError, safeReadBlobSlice, verifyFileReadable } from '../lib/pdfFirstPages';

export type { AddCurriculumFileResult } from '../types';

const BATCH_STORAGE_KEY = 'sonia_batch_download_v3';
const OWNER_EMAIL = 'soniaalmodaresa@gmail.com';
const OFFICIAL_MOE_PORTAL = 'https://elearning.moe.gov.eg/';
const DEFAULT_MISSING_REASON =
  'لم يُرفع بعد — ارفعه مباشرة من جهازك إلى Google Drive أو بالرابط المباشر';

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
  lastAttemptAt: string;
  updatedAt: string;
}

interface PersistedBatchState {
  results: Record<string, BatchSlotResult>;
  lastIndex: number;
  currentBatchSuccessCount: number;
  storageNotice?: string;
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
  driveQuota: DriveQuotaInfo | null;
  driveError: string | null;
  driveConnecting: boolean;
  onConnectSchoolDrive: () => Promise<DriveQuotaInfo | null>;
  onRefreshDriveQuota: () => Promise<DriveQuotaInfo | null>;
  onAddCurriculumFile: (
    data: Omit<CurriculumFileRecord, 'id' | 'ownerId' | 'createdAt' | 'downloadUrl' | 'storagePath' | 'savedInFirebase'>,
    rawFile: File | null,
    fallbackDownloadUrl?: string,
    ingestOptions?: {
      autoClassify?: boolean;
      overrideGrade?: EducationGrade;
      overrideStage?: EducationStage;
      onProgress?: (info: IngestStageProgress) => void;
    }
  ) => Promise<AddCurriculumFileResult | void>;
  onManualUploadSlot: (slot: CurriculumPlanSlot) => void;
}

function loadSavedState(): PersistedBatchState {
  try {
    const raw = localStorage.getItem(BATCH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedBatchState>;
      return {
        results: parsed.results || {},
        lastIndex: Number(parsed.lastIndex) || 0,
        currentBatchSuccessCount: Number(parsed.currentBatchSuccessCount) || 0,
        storageNotice: parsed.storageNotice,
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
    `المصدر: ${sourceUrl}\n` +
    `الوحدات المقررة:\n${units.map((u, idx) => `${idx + 1}. ${u}`).join('\n')}`
  );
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
  driveQuota,
  driveError,
  driveConnecting,
  onConnectSchoolDrive,
  onRefreshDriveQuota,
  onAddCurriculumFile,
  onManualUploadSlot,
}) => {
  const [batchState, setBatchState] = useState<PersistedBatchState>(() => loadSavedState());
  const [showMissingSection, setShowMissingSection] = useState(true);
  const [showCommercialNote, setShowCommercialNote] = useState(false);
  const [copiedMissingText, setCopiedMissingText] = useState(false);

  // Bulk Multi-File Device Import (Drive + SHA-256 Dedupe + Auto Classifier)
  const [queuedBulkFiles, setQueuedBulkFiles] = useState<File[]>([]);
  const [bulkAutoClassify, setBulkAutoClassify] = useState(true);
  const [bulkGrade, setBulkGrade] = useState<EducationGrade>('الصف الثاني الإعدادي');
  const [importing, setImporting] = useState(false);
  const [currentLabel, setCurrentLabel] = useState('');
  const [bulkProgressList, setBulkProgressList] = useState<BatchFileProgressItem[]>([]);
  const [bulkReport, setBulkReport] = useState<UploadBatchReport | null>(null);

  // Direct PDF URL Import state (Owner-only via Railway/Render server -> Google Drive)
  const [directUrl, setDirectUrl] = useState('');
  const [directGrade, setDirectGrade] = useState<EducationGrade>('الصف الثاني الإعدادي');
  const [directSubjectId, setDirectSubjectId] = useState<SubjectId>('arabic');
  const [directTerm, setDirectTerm] = useState<'term1' | 'term2'>('term1');
  const [directFileType, setDirectFileType] = useState<CurriculumFileType>('مذكرات');
  const [directTitle, setDirectTitle] = useState('');
  const [directAutoClassify, setDirectAutoClassify] = useState(false);
  const [directSlotId, setDirectSlotId] = useState('');
  const [directLoading, setDirectLoading] = useState(false);
  const [directStatusMsg, setDirectStatusMsg] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Smart Background Curriculum Engine state
  const [engineSnapshot, setEngineSnapshot] = useState<EngineSnapshot | null>(null);
  const [engineActionLoading, setEngineActionLoading] = useState<'start' | 'stop' | 'rescan' | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [engineCooldownLeft, setEngineCooldownLeft] = useState<number>(0);
  const [reviewActionId, setReviewActionId] = useState<string | null>(null);
  const [showEngineSources, setShowEngineSources] = useState(false);
  const [stagedDrivePendingCount, setStagedDrivePendingCount] = useState(0);

  const curriculumFilesRef = useRef(curriculumFiles);
  const driveQuotaRef = useRef(driveQuota);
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
    driveQuotaRef.current = driveQuota;
  }, [driveQuota]);

  useEffect(() => {
    onAddCurriculumFileRef.current = onAddCurriculumFile;
  }, [onAddCurriculumFile]);

  useEffect(() => {
    try {
      localStorage.setItem(BATCH_STORAGE_KEY, JSON.stringify(batchState));
    } catch {}
  }, [batchState]);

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

  // Load persisted slot statuses once on owner sign-in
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
                fileType: (d.fileType as CurriculumFileType) || 'مذكرات',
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

  // Honest 2nd Prep missing counters + dynamic summary across all 12 Egyptian grades
  const {
    openSlots,
    commercialSlots,
    fulfilledOpenSlots,
    missingOpenItems,
    extraGradesSummary,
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
          reason: recorded?.reason || DEFAULT_MISSING_REASON,
          lastAttemptAt: recorded?.lastAttemptAt,
        };
      });

    const otherGradeCounts: Array<{ grade: EducationGrade; stage: EducationStage; count: number }> = [];
    for (const g of ALL_EGYPTIAN_GRADES) {
      if (g.grade === 'الصف الثاني الإعدادي') continue;
      const count = curriculumFiles.filter((f) => !f.needsReview && f.grade === g.grade).length;
      if (count > 0) {
        otherGradeCounts.push({ grade: g.grade, stage: g.stage, count });
      }
    }

    return {
      openSlots: open,
      commercialSlots: commercial,
      fulfilledOpenSlots: fulfilledOpen,
      missingOpenItems: missingOpen,
      extraGradesSummary: otherGradeCounts,
    };
  }, [curriculumFiles, batchState.results]);

  const totalOpenSlots = openSlots.length;
  const fulfilledOpenCount = fulfilledOpenSlots.length;
  const missingOpenCount = missingOpenItems.length;

  const totalQueuedBytes = useMemo(
    () => queuedBulkFiles.reduce((sum, f) => sum + f.size, 0),
    [queuedBulkFiles]
  );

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
    if (unsynced.length === 0) {
      setStagedDrivePendingCount(0);
      return;
    }

    // Do not attempt Drive binary upload when School Google Drive is not connected yet
    if (!driveQuotaRef.current) {
      setStagedDrivePendingCount(unsynced.length);
      return;
    }
    setStagedDrivePendingCount(0);

    for (const meta of unsynced) {
      if (syncingStagedIdsRef.current.has(meta.stagedId)) continue;
      syncingStagedIdsRef.current.add(meta.stagedId);

      try {
        const targetSlot = openSlots.find((s) => s.id === meta.slotId);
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

        let saveRes: AddCurriculumFileResult | void = undefined;
        let isDuplicate = false;
        try {
          saveRes = await onAddCurriculumFileRef.current(
            {
              title: meta.title,
              stage: 'المرحلة الإعدادية',
              grade: 'الصف الثاني الإعدادي',
              subjectId: meta.subjectId,
              subjectName: sub.name,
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
            meta.sourceUrl,
            { autoClassify: false }
          );
        } catch (err: any) {
          if (String(err?.message || '').startsWith('DUPLICATE_FILE::')) {
            isDuplicate = true;
          } else {
            throw err;
          }
        }

        const nowIso = new Date().toISOString();
        if (targetSlot && !isDuplicate) {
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
      } catch (err: any) {
        if (err?.code === 'DRIVE_TOKEN_EXPIRED' || String(err?.message || '').includes('انتهت صلاحية')) {
          void onRefreshDriveQuota();
        }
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
  }, [isFirebaseUser, engineSnapshot?.status, Boolean(driveQuota)]);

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
          `${idx + 1}. المادة: ${item.subjectName} | الترم: ${item.termArabic} | نوع الملف: ${item.slot.fileType} | الاسم المطلوب: ${item.slot.label} | الحالة: ${item.reason}`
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
    setDirectGrade('الصف الثاني الإعدادي');
    setDirectSubjectId(slot.subjectId);
    setDirectTerm(slot.term);
    setDirectFileType(slot.fileType);
    setDirectTitle(slot.label);
    setDirectAutoClassify(false);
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
        text: `غير مصرح: الاستيراد برابط مباشر متاح لحساب المالك فقط (${OWNER_EMAIL}).`,
      });
      return;
    }

    if (!driveQuota) {
      setDirectStatusMsg({
        type: 'err',
        text: `اربط Google Drive لحساب المدرسة (${OWNER_EMAIL}) أولاً قبل استيراد الملفات حتى يُحفظ الملف في Drive مباشرة.`,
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

    const matchedSlot =
      (directSlotId ? CURRICULUM_PLAN_SLOTS.find((s) => s.id === directSlotId) : undefined) ||
      (directGrade === 'الصف الثاني الإعدادي'
        ? CURRICULUM_PLAN_SLOTS.find(
            (s) =>
              !COMMERCIAL_SERIES_SET.has(s.series) &&
              s.subjectId === directSubjectId &&
              s.term === directTerm &&
              s.fileType === directFileType
          )
        : undefined);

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
            reason: `HTTP ${resp.status} — استجابة غير متوقعة من الخادم (${ct || 'غير معروف'})`,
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
      const fileSize = formatBytesArabic(pdfFile.size);
      const sourceUrl = String(result.url || cleanUrl);

      if (driveQuota && pdfFile.size > driveQuota.freeBytes) {
        setDirectStatusMsg({
          type: 'err',
          text: `المساحة المتاحة في Google Drive (${formatBytesArabic(driveQuota.freeBytes)}) غير كافية لحجم الملف (${fileSize}).`,
        });
        return;
      }

      const saveRes = await onAddCurriculumFile(
        {
          title: resolvedTitle,
          stage: getStageForGrade(directGrade),
          grade: directGrade,
          subjectId: directSubjectId,
          subjectName: sub.name,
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
        sourceUrl,
        {
          autoClassify: directAutoClassify,
          overrideStage: directAutoClassify ? undefined : getStageForGrade(directGrade),
          overrideGrade: directAutoClassify ? undefined : directGrade,
        }
      );

      if (matchedSlot && !saveRes?.needsReview) {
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
        text: saveRes?.needsReview
          ? `تم فحص %PDF- (${fileSize}) ورفعه إلى Drive (${saveRes.driveFolderPath}) داخل قائمة «محتاج تأكيد» لمراجعتك (${saveRes.reviewReason || 'تأكد من التصنيف'})`
          : `تم فحص %PDF- (${fileSize}) ورفعه إلى Google Drive (${saveRes?.driveFolderPath || 'مكتبة سونيا'}) وحفظ البطاقة في Firestore ✓`,
      });
    } catch (err: any) {
      const msg = String(err?.message || 'حدث خطأ أثناء الحفظ');
      if (msg.startsWith('DUPLICATE_FILE::')) {
        setDirectStatusMsg({
          type: 'err',
          text: msg.replace('DUPLICATE_FILE::', ''),
        });
      } else {
        if (err?.code === 'DRIVE_TOKEN_EXPIRED' || msg.includes('انتهت صلاحية')) {
          void onRefreshDriveQuota();
        }
        setDirectStatusMsg({ type: 'err', text: msg });
      }
    } finally {
      setDirectLoading(false);
    }
  };

  const driveReady = isSchoolDriveReady(driveQuota, driveConnecting, getDriveAccessToken());

  const handleBulkFilesPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;
    setBulkReport(null);
    setBulkProgressList([]);
    setQueuedBulkFiles((prev) => {
      const keys = new Set(prev.map((f) => `${f.name}_${f.size}_${f.lastModified}`));
      const next = [...prev];
      for (const f of picked) {
        const k = `${f.name}_${f.size}_${f.lastModified}`;
        if (!keys.has(k)) {
          keys.add(k);
          next.push(f);
        }
      }
      return next;
    });
  };

  const handleRunBulkUpload = async () => {
    if (queuedBulkFiles.length === 0 || importing) return;

    const currentToken = getDriveAccessToken();
    if (!isSchoolDriveReady(driveQuota, driveConnecting, currentToken) || !driveQuota) {
      setBulkReport({
        totalSelected: queuedBulkFiles.length,
        uploadedCount: 0,
        autoClassifiedCount: 0,
        needsReviewCount: 0,
        duplicateCount: 0,
        failedCount: queuedBulkFiles.length,
        failures: [
          {
            fileName: 'Google Drive',
            reason: driveConnecting
              ? 'جاري استكمال ربط Google Drive — انتظر ظهور حالة الاتصال والمساحة المتاحة أولاً.'
              : `اربط Google Drive لحساب المدرسة (${OWNER_EMAIL}) وتأكد من ظهور المساحة المتاحة أولاً قبل الرفع.`,
          },
        ],
        finishedAt: new Date().toISOString(),
      });
      return;
    }

    if (totalQueuedBytes > driveQuota.freeBytes) {
      setBulkReport({
        totalSelected: queuedBulkFiles.length,
        uploadedCount: 0,
        autoClassifiedCount: 0,
        needsReviewCount: 0,
        duplicateCount: 0,
        failedCount: queuedBulkFiles.length,
        failures: [
          {
            fileName: 'مساحة Google Drive',
            reason: `المساحة المتاحة (${formatBytesArabic(driveQuota.freeBytes)}) أقل من إجمالي الملفات المختارة (${formatBytesArabic(totalQueuedBytes)}).`,
          },
        ],
        finishedAt: new Date().toISOString(),
      });
      return;
    }

    const filesSnapshot = [...queuedBulkFiles];
    const initialProgress: BatchFileProgressItem[] = filesSnapshot.map((f, idx) => ({
      key: `${f.name}_${f.size}_${f.lastModified}_${idx}`,
      fileName: f.name,
      fileSizeBytes: f.size,
      fileSizeLabel: formatBytesArabic(f.size),
      stage: 'queued',
      stageLabel: 'في الانتظار',
      percent: 0,
    }));

    const updateProgressItem = (idx: number, patch: Partial<BatchFileProgressItem>) => {
      setBulkProgressList((prev) =>
        prev.map((row, rowIdx) => (rowIdx === idx ? { ...row, ...patch } : row))
      );
    };

    setBulkProgressList(initialProgress);
    setImporting(true);
    setBulkReport(null);

    let uploadedCount = 0;
    let autoClassifiedCount = 0;
    let needsReviewCount = 0;
    let duplicateCount = 0;
    let failedCount = 0;
    const failures: UploadBatchFailureItem[] = [];
    const remainingFailed: File[] = [];

    for (let i = 0; i < filesSnapshot.length; i++) {
      const file = filesSnapshot[i];
      setCurrentLabel(`ملف (${i + 1}/${filesSnapshot.length}): ${file.name}`);

      try {
        // Check File handle is still alive right before processing this item
        await verifyFileReadable(file);

        const isText = file.type.startsWith('text/') || /\.(txt|md)$/i.test(file.name);
        let contentText = '';
        if (isText) {
          const ab = await safeReadBlobSlice(file, 0, Math.min(180000, file.size), file.name);
          contentText = new TextDecoder('utf-8', { fatal: false }).decode(ab);
        }

        const sizeLabel = formatBytesArabic(file.size);
        const cleanTitle = file.name.replace(/\.[^.]+$/, '');
        const selectedStage = getStageForGrade(bulkGrade);

        const res = await onAddCurriculumFile(
          {
            title: cleanTitle,
            stage: bulkAutoClassify ? undefined : selectedStage,
            grade: bulkAutoClassify ? undefined : bulkGrade,
            subjectId: 'arabic',
            term: 'term1',
            unit: 'الوحدة الأولى',
            lesson: cleanTitle,
            pageRange: isText ? 'نص كامل' : 'ملف PDF',
            fileType: 'مذكرات',
            series: 'مذكرات المدرسين',
            contentText,
            fileName: file.name,
            fileSize: sizeLabel,
          },
          file,
          undefined,
          {
            autoClassify: bulkAutoClassify,
            overrideStage: bulkAutoClassify ? undefined : selectedStage,
            overrideGrade: bulkAutoClassify ? undefined : bulkGrade,
            onProgress: (info) => {
              setCurrentLabel(`(${i + 1}/${filesSnapshot.length}) ${file.name} — ${info.stageLabel}`);
              updateProgressItem(i, {
                stage: info.stage,
                percent: info.percent,
                stageLabel: info.stageLabel,
              });
            },
          }
        );

        uploadedCount += 1;
        if (res?.needsReview) {
          needsReviewCount += 1;
          updateProgressItem(i, {
            stage: 'needs_review',
            percent: 100,
            stageLabel: 'محتاج تأكيد 🟡',
            reason: res.reviewReason || 'محفوظ في مجلد محتاج تأكيد',
          });
        } else {
          autoClassifiedCount += 1;
          updateProgressItem(i, {
            stage: 'done',
            percent: 100,
            stageLabel: `خلص ✅ (${res?.detectedGrade || ''} · ${res?.driveFolderPath ? 'Drive + البطاقة' : 'تم'})`,
          });
        }
      } catch (err: any) {
        const rawMsg = isFileHandleLostError(err)
          ? `اختار الملف ده تاني (${file.name}) — المتصفح فقد صلاحية قراءة الملف من الهاتف قبل اكتمال العملية.`
          : String(err?.message || 'فشل الرفع');

        if (rawMsg.startsWith('DUPLICATE_FILE::')) {
          const dupMsg = rawMsg.replace('DUPLICATE_FILE::', '');
          duplicateCount += 1;
          failures.push({ fileName: file.name, reason: dupMsg });
          updateProgressItem(i, {
            stage: 'duplicate',
            percent: 100,
            stageLabel: 'مكرر ⏭️',
            reason: dupMsg,
          });
        } else {
          failedCount += 1;
          remainingFailed.push(file);
          failures.push({ fileName: file.name, reason: rawMsg });
          updateProgressItem(i, {
            stage: 'failed',
            percent: 0,
            stageLabel: 'فشل ❌',
            reason: rawMsg,
          });
          if (err?.code === 'DRIVE_TOKEN_EXPIRED' || rawMsg.includes('انتهت صلاحية')) {
            void onRefreshDriveQuota();
          }
        }
      }
    }

    setImporting(false);
    setCurrentLabel('');
    setQueuedBulkFiles(remainingFailed);
    setBulkReport({
      totalSelected: filesSnapshot.length,
      uploadedCount,
      autoClassifiedCount,
      needsReviewCount,
      duplicateCount,
      failedCount,
      failures,
      finishedAt: new Date().toISOString(),
    });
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
        label: `انتظار${timerLabel}`,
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

  const hasEnoughDriveSpace = driveQuota ? totalQueuedBytes <= driveQuota.freeBytes : false;

  return (
    <div className="space-y-3">
      {/* 1. Bulk Device Multi-File Uploader -> Google Drive + Auto-Classify + Report */}
      <div className="luxury-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-0.5">
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#0c2246] text-[#f3d77c] px-2 py-0.5 text-[10px] font-black">
              <HardDrive className="w-3 h-3" />
              <span>رفع جماعي مباشر من الهاتف إلى Google Drive</span>
            </span>
            <h3 className="text-[15px] font-black text-[#0c2246]">
              رفع عدة ملفات دفعة واحدة (من الجهاز بدون رابط)
            </h3>
            <p className="text-[11px] font-semibold text-slate-600 leading-snug">
              اختاري ملفاً أو عدة ملفات (PDF / TXT / MD) من تليفونك — نفحص المساحة والبصمة (SHA-256)، ونصنفها تلقائياً من الصف الأول الابتدائي للثالث الثانوي داخل مجلدات Drive.
            </p>
          </div>
        </div>

        {/* School Drive Status Strip */}
        <div
          className={`rounded-2xl border px-3 py-2 flex items-center justify-between gap-2 text-xs ${
            driveQuota
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-amber-50 border-amber-300 text-amber-950'
          }`}
        >
          <div className="min-w-0">
            {driveQuota ? (
              <>
                <p className="font-black truncate">متصل: {driveQuota.email}</p>
                <p className="text-[10.5px] font-bold text-emerald-800">
                  المساحة المتاحة: {formatBytesArabic(driveQuota.freeBytes)} (من {formatBytesArabic(driveQuota.limitBytes)})
                </p>
              </>
            ) : (
              <>
                <p className="font-black">Google Drive غير مربوط حالياً</p>
                <p className="text-[10px] font-bold text-amber-900">
                  مطلوب الربط بحساب المدرسة {OWNER_EMAIL} قبل الرفع
                </p>
              </>
            )}
          </div>
          {!driveQuota ? (
            <button
              type="button"
              disabled={driveConnecting}
              onClick={() => void onConnectSchoolDrive()}
              className="shrink-0 rounded-xl bg-[#0c2246] text-[#f3d77c] px-3 py-1.5 text-[11px] font-black cursor-pointer disabled:opacity-60"
            >
              {driveConnecting ? 'جاري الربط...' : 'ربط Google Drive'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void onRefreshDriveQuota()}
              title="تحديث المساحة"
              className="shrink-0 rounded-xl border border-emerald-300 bg-white p-1.5 text-emerald-800 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {driveError && (
          <div className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-[11px] font-bold text-red-900 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
            <span className="break-words">{driveError}</span>
          </div>
        )}

        <input
          ref={multiInputRef}
          type="file"
          multiple
          accept=".pdf,.txt,.md,application/pdf,text/plain"
          className="hidden"
          onChange={handleBulkFilesPicked}
        />

        <button
          type="button"
          disabled={importing}
          onClick={() => multiInputRef.current?.click()}
          className="w-full rounded-2xl border-2 border-dashed border-[#057a55] bg-emerald-50/70 hover:bg-emerald-100/70 text-[#057a55] py-3 px-4 text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          <FolderPlus className="w-4 h-4" />
          <span>
            {queuedBulkFiles.length > 0
              ? `إضافة ملفات أخرى من الجهاز (${queuedBulkFiles.length} مختارة)`
              : 'اختيار ملف أو عدة ملفات من الجهاز (PDF / TXT / MD)'}
          </span>
        </button>

        {/* Pre-Upload Size Preview & Classification Options */}
        {queuedBulkFiles.length > 0 && (
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-black text-[#0c2246]">
                معاينة قبل الرفع ({queuedBulkFiles.length} ملف)
              </span>
              <button
                type="button"
                disabled={importing}
                onClick={() => setQueuedBulkFiles([])}
                className="text-[10.5px] font-black text-rose-700 cursor-pointer disabled:opacity-50"
              >
                مسح القائمة
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-center text-[11px]">
              <div className="rounded-xl bg-white border border-slate-200 py-1.5 px-2">
                <p className="text-[9.5px] font-bold text-slate-500">إجمالي حجم الملفات</p>
                <p className="font-black text-[#0c2246]">{formatBytesArabic(totalQueuedBytes)}</p>
              </div>
              <div
                className={`rounded-xl border py-1.5 px-2 ${
                  driveQuota && !hasEnoughDriveSpace
                    ? 'bg-red-50 border-red-300 text-red-900'
                    : 'bg-white border-slate-200 text-[#057a55]'
                }`}
              >
                <p className="text-[9.5px] font-bold text-slate-500">المساحة المتاحة في Drive</p>
                <p className="font-black">
                  {driveQuota ? formatBytesArabic(driveQuota.freeBytes) : 'غير مربوط'}
                </p>
              </div>
            </div>

            {/* Individual Selected Files List */}
            <div className="space-y-1 max-h-[170px] overflow-y-auto pr-0.5">
              {queuedBulkFiles.map((file, idx) => (
                <div
                  key={`${file.name}_${file.size}_${file.lastModified}_${idx}`}
                  className="rounded-xl bg-white border border-slate-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                >
                  <span className="font-bold text-[#0c2246] truncate">{file.name}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-extrabold text-slate-500">
                      {formatBytesArabic(file.size)}
                    </span>
                    <button
                      type="button"
                      disabled={importing}
                      onClick={() =>
                        setQueuedBulkFiles((prev) => prev.filter((_, fileIdx) => fileIdx !== idx))
                      }
                      aria-label="إزالة الملف"
                      className="text-slate-400 hover:text-rose-600 cursor-pointer disabled:opacity-40"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Auto-classify toggle or manual default grade */}
            <label className="flex items-center gap-2 text-xs font-bold text-[#0c2246] cursor-pointer pt-0.5">
              <input
                type="checkbox"
                checked={bulkAutoClassify}
                onChange={(e) => setBulkAutoClassify(e.target.checked)}
                className="accent-[#057a55] w-4 h-4"
              />
              <span>تصنيف تلقائي من اسم الملف والصفحات الأولى (12 صف + 7 أنواع + أزهر/لغات)</span>
            </label>

            {!bulkAutoClassify && (
              <select
                value={bulkGrade}
                onChange={(e) => setBulkGrade(e.target.value as EducationGrade)}
                className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-[#0c224c]"
              >
                {ALL_EGYPTIAN_GRADES.map((g) => (
                  <option key={g.grade} value={g.grade}>
                    {g.stage} — {g.grade}
                  </option>
                ))}
              </select>
            )}

            {!driveReady && (
              <p className="text-[11px] font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-xl px-2.5 py-2">
                {driveConnecting
                  ? 'جاري استكمال ربط Google Drive — انتظر لحظة حتى تظهر حالة الاتصال والمساحة المتاحة.'
                  : `اربط Google Drive لحساب المدرسة (${OWNER_EMAIL}) أولاً وانتظر ظهور المساحة المتاحة قبل بدء الرفع.`}
              </p>
            )}

            {driveQuota && !hasEnoughDriveSpace && (
              <p className="text-[11px] font-bold text-red-700">
                المساحة المتاحة على Google Drive غير كافية لهذا الحجم — احذفي بعض الملفات أو قلّلي المختار.
              </p>
            )}

            <button
              type="button"
              disabled={importing || !driveReady || !hasEnoughDriveSpace}
              onClick={() => void handleRunBulkUpload()}
              className="w-full rounded-2xl bg-[#057a55] hover:bg-[#046c4e] text-white py-2.5 px-4 text-xs font-black flex items-center justify-center gap-2 shadow cursor-pointer disabled:opacity-60"
            >
              {importing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="truncate">{currentLabel || 'جاري الرفع والتصنيف...'}</span>
                </>
              ) : !driveReady ? (
                <>
                  <HardDrive className="w-4 h-4" />
                  <span>{driveConnecting ? 'جاري ربط Google Drive...' : 'اربط Google Drive للمدرسة أولاً'}</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  <span>بدء الرفع والتصنيف 1×1 إلى Google Drive ({queuedBulkFiles.length})</span>
                </>
              )}
            </button>

            <p className="text-[10px] font-semibold text-slate-500 leading-snug text-center">
              يُرفع كل ملف على حدة (شرائح 8 MB) دون تحميله كاملاً في الذاكرة — أبقِ هذه الصفحة مفتوحة أثناء الرفع على الهاتف.
            </p>
          </div>
        )}

        {/* Live Per-File Sequential Progress Queue */}
        {bulkProgressList.length > 0 && (
          <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-black text-[#0c2246]">
              <span>حالة الملفات لحظة بلحظة ({bulkProgressList.length})</span>
              {!importing && (
                <button
                  type="button"
                  onClick={() => setBulkProgressList([])}
                  className="text-[10px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  إخفاء السجل
                </button>
              )}
            </div>
            <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-0.5">
              {bulkProgressList.map((row) => {
                const isActive =
                  row.stage === 'hashing' ||
                  row.stage === 'classifying' ||
                  row.stage === 'uploading' ||
                  row.stage === 'saving_card';
                const badgeCls =
                  row.stage === 'done'
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : row.stage === 'needs_review'
                    ? 'bg-amber-100 text-amber-950 border-amber-300'
                    : row.stage === 'duplicate'
                    ? 'bg-slate-200 text-slate-800 border-slate-300'
                    : row.stage === 'failed'
                    ? 'bg-rose-100 text-rose-900 border-rose-300'
                    : isActive
                    ? 'bg-sky-100 text-sky-950 border-sky-300'
                    : 'bg-slate-50 text-slate-600 border-slate-200';
                return (
                  <div
                    key={row.key}
                    className={`rounded-xl border px-2.5 py-2 text-[10.5px] space-y-1 ${badgeCls}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black truncate">{row.fileName}</span>
                      <span className="shrink-0 text-[9.5px] font-bold opacity-85">{row.fileSizeLabel}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">{row.stageLabel}</span>
                      {isActive && <span className="font-black">{row.percent}%</span>}
                    </div>
                    {isActive && (
                      <div className="h-1.5 w-full rounded-full bg-white/80 overflow-hidden">
                        <div
                          className="h-full bg-[#057a55] transition-all"
                          style={{ width: `${Math.max(4, Math.min(100, row.percent))}%` }}
                        />
                      </div>
                    )}
                    {row.reason && (
                      <p className="text-[9.5px] font-semibold break-words leading-snug">{row.reason}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Post-Upload Report */}
        {bulkReport && (
          <div className="rounded-2xl border border-[#d4af37]/60 bg-[#fdfaf0] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-black text-[#0c2246]">
              <span>تقرير عملية الرفع ({bulkReport.totalSelected} ملف)</span>
              <span className="text-[10px] font-bold text-slate-500">
                {formatArabicDateTime(bulkReport.finishedAt)}
              </span>
            </div>

            <div className="grid grid-cols-5 gap-1 text-center text-[10px]">
              <div className="rounded-xl bg-emerald-100 border border-emerald-300 py-1.5 px-1">
                <p className="font-bold text-emerald-800">اترفع</p>
                <p className="text-sm font-black text-emerald-950">{bulkReport.uploadedCount}</p>
              </div>
              <div className="rounded-xl bg-sky-100 border border-sky-300 py-1.5 px-1">
                <p className="font-bold text-sky-800">اتصنف</p>
                <p className="text-sm font-black text-sky-950">{bulkReport.autoClassifiedCount}</p>
              </div>
              <div className="rounded-xl bg-amber-100 border border-amber-300 py-1.5 px-1">
                <p className="font-bold text-amber-800">محتاج تأكيد</p>
                <p className="text-sm font-black text-amber-950">{bulkReport.needsReviewCount}</p>
              </div>
              <div className="rounded-xl bg-slate-200 border border-slate-300 py-1.5 px-1">
                <p className="font-bold text-slate-700">مكرر</p>
                <p className="text-sm font-black text-slate-900">{bulkReport.duplicateCount}</p>
              </div>
              <div className="rounded-xl bg-rose-100 border border-rose-300 py-1.5 px-1">
                <p className="font-bold text-rose-800">فشل</p>
                <p className="text-sm font-black text-rose-950">{bulkReport.failedCount}</p>
              </div>
            </div>

            {bulkReport.failures.length > 0 && (
              <div className="space-y-1 max-h-[140px] overflow-y-auto pt-1 border-t border-[#d4af37]/30">
                <p className="text-[10.5px] font-black text-rose-900">التفاصيل والأسباب الحرفية:</p>
                {bulkReport.failures.map((item, idx) => (
                  <p key={idx} className="text-[10px] font-bold text-slate-700 break-words">
                    • <strong>{item.fileName}</strong>: {item.reason}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Honest Background Engine Dashboard (Real sources only — never masks failures) */}
      <div className="luxury-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-black ${engineStatusBadge.cls}`}
              >
                <Cpu className="w-3 h-3" />
                <span>حالة المحرك: {engineStatusBadge.label}</span>
              </span>
              {stagedDrivePendingCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-950 px-2 py-0.5 text-[10px] font-black">
                  <span>{stagedDrivePendingCount} ملف منتظر ربط Drive للرفع</span>
                </span>
              )}
            </div>
            <h3 className="text-[15px] font-black text-[#0c2246]">
              محرك المصادر الرسمية المفتوحة (بدون بحث أعمى 429)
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

        <div className="rounded-2xl border border-[#d4af37]/40 bg-[#fbf8ee] px-3 py-2 space-y-1">
          <p className="text-[11px] font-black text-[#0c2246] leading-snug">
            الحالة الحالية:{' '}
            <span className="font-bold text-[#057a55]">
              {engineSnapshot?.currentTask || 'جاهز لمسح المصادر الحقيقية المفتوحة والتوقف تلقائياً إذا لم تتوفر ملفات PDF حقيقية'}
            </span>
          </p>
          <p className="text-[10px] font-bold text-slate-600">
            آخر تشغيل: {formatArabicDateTime(engineSnapshot?.lastRunAt)}
          </p>
        </div>

        {engineError && (
          <div className="rounded-2xl border border-red-300 bg-red-50 p-2.5 text-[11px] font-bold text-red-900 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span className="break-words">{engineError}</span>
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div className="rounded-2xl bg-slate-50 border border-slate-200 py-2 px-1">
            <p className="text-[9.5px] font-bold text-slate-600">مصادر اتمسحت</p>
            <p className="text-sm font-black text-[#0c2246]">
              {engineMetrics.sourcesScanned}
              <span className="text-[10px] font-bold text-slate-500"> / {engineMetrics.sourcesTotal}</span>
            </p>
          </div>
          <div className="rounded-2xl bg-sky-50 border border-sky-200 py-2 px-1">
            <p className="text-[9.5px] font-bold text-sky-800">روابط PDF حقيقية</p>
            <p className="text-sm font-black text-sky-950">{engineMetrics.linksCollected}</p>
          </div>
          <div className="rounded-2xl bg-emerald-50 border border-emerald-300 py-2 px-1">
            <p className="text-[9.5px] font-bold text-emerald-800">مرفوع (2 إعدادي)</p>
            <p className="text-sm font-black text-[#057a55]">
              {fulfilledOpenCount}
              <span className="text-[10px] font-bold text-emerald-700"> / {totalOpenSlots}</span>
            </p>
          </div>
        </div>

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
              <span>فحص المصادر الرسمية</span>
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
              <span>إعادة مسح</span>
            </button>
          )}
        </div>

        {engineSnapshot?.sources && engineSnapshot.sources.length > 0 && (
          <div className="pt-1 border-t border-[#d4af37]/30">
            <button
              type="button"
              onClick={() => setShowEngineSources((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] font-black text-slate-700 cursor-pointer"
            >
              <span>تقرير المصادر الفعلي ({engineSnapshot.sources.length})</span>
              <span className="text-[#9b6e19]">{showEngineSources ? 'إخفاء' : 'عرض الأسباب الحرفية'}</span>
            </button>
            {showEngineSources && (
              <div className="mt-2 space-y-1.5 max-h-[220px] overflow-y-auto pr-0.5">
                {engineSnapshot.sources.map((src) => (
                  <div
                    key={src.sourceId}
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-[#0c2246] truncate">{src.name}</span>
                      <span
                        className={`shrink-0 rounded-md px-2 py-0.5 text-[9px] font-black ${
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
                          ? 'فشل / تعذر'
                          : 'في الانتظار'}
                      </span>
                    </div>
                    <p className="text-[9.5px] font-semibold text-slate-600 break-words">
                      صفحات ناجحة: {src.pagesScanned} · روابط PDF: {src.pdfLinksFound}
                      {src.lastError ? ` · السبب الحرفي: ${src.lastError}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Engine Pending Candidate Links */}
      {engineSnapshot && engineSnapshot.pendingReviews.length > 0 && (
        <div className="luxury-card rounded-3xl p-4 space-y-3 border-2 border-amber-400/70">
          <div className="space-y-0.5">
            <span className="inline-flex items-center gap-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-950 px-2 py-0.5 text-[10px] font-black">
              <ShieldCheck className="w-3 h-3" />
              <span>روابط مرشحة تحتاج موافقتك قبل الجلب ({engineSnapshot.pendingReviews.length})</span>
            </span>
          </div>

          <div className="space-y-2 max-h-[260px] overflow-y-auto pr-0.5">
            {engineSnapshot.pendingReviews.map((rev) => (
              <div
                key={rev.reviewId}
                className="rounded-2xl border border-amber-300 bg-white p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-[11px] font-black text-[#0c2246] leading-snug">{rev.slotLabel}</p>
                    <p className="text-[10px] font-bold text-slate-700 break-words">{rev.candidateTitle}</p>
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
                  <span className="shrink-0 rounded-lg bg-amber-100 text-amber-950 px-2 py-1 text-[10px] font-black">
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
                    <span>قبول وجلب لـ Drive</span>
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

      {/* 3. Direct PDF URL Import (Server fetches %PDF- -> Saved to Google Drive + Firestore Index) */}
      <div ref={directBoxRef} className="luxury-card rounded-3xl p-4 space-y-3">
        <div className="space-y-1">
          <h3 className="text-[15px] font-black text-[#0c2246]">
            استيراد برابط PDF مباشر (يحفظ الملف في Google Drive)
          </h3>
          <p className="text-[11px] font-semibold text-slate-600 leading-snug">
            الخادم يفحص توقيع <code>%PDF-</code> فقط، ثم يُرفع الملف مباشرة إلى حساب المدرسة على Google Drive وتُسجل بطاقته وبصمته في Firestore Spark.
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
            placeholder="https://example.com/book.pdf"
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-[#0d254c] focus:outline-none focus:ring-2 focus:ring-[#057a55]"
            required
          />

          <select
            value={directGrade}
            onChange={(e) => {
              setDirectGrade(e.target.value as EducationGrade);
              setDirectSlotId('');
            }}
            className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-bold text-[#0d254c]"
          >
            {ALL_EGYPTIAN_GRADES.map((g) => (
              <option key={g.grade} value={g.grade}>
                {g.stage} — {g.grade}
              </option>
            ))}
          </select>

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
            placeholder="عنوان الملف (اختياري)"
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-[11px] font-bold text-[#0d254c] focus:outline-none focus:ring-2 focus:ring-[#057a55]"
          />

          <label className="flex items-center gap-2 text-[11px] font-bold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={directAutoClassify}
              onChange={(e) => setDirectAutoClassify(e.target.checked)}
              className="accent-[#057a55] w-3.5 h-3.5"
            />
            <span>اكتشف التصنيف والنطاق (عام / أزهر / لغات) تلقائياً من الصفحات الأولى</span>
          </label>

          <button
            type="submit"
            disabled={directLoading || !driveQuota}
            className="w-full gold-button-navy rounded-2xl py-2.5 px-4 text-xs font-black text-[#fbf0be] flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition disabled:opacity-60"
          >
            {directLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>جاري الفحص والرفع إلى Google Drive...</span>
              </>
            ) : (
              <>
                <Link2 className="w-4 h-4" />
                <span>{driveQuota ? 'فحص %PDF- وحفظ في Google Drive' : 'اربط Google Drive أولاً'}</span>
              </>
            )}
          </button>
        </form>
      </div>

      {/* 4. Dynamic Other Grades Summary (Reveals automatically as files for other grades are uploaded) */}
      {extraGradesSummary.length > 0 && (
        <div className="luxury-card rounded-3xl p-4 space-y-2">
          <h3 className="text-[14px] font-black text-[#0c2246]">
            الصفوف الأخرى المفعلة في المكتبة تلقائياً ({extraGradesSummary.length})
          </h3>
          <div className="grid grid-cols-2 gap-2">
            {extraGradesSummary.map((item) => (
              <div
                key={item.grade}
                className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px]"
              >
                <p className="font-black text-[#0c2246]">{item.grade}</p>
                <p className="text-[10px] font-bold text-emerald-800">{item.count} ملف معتمد</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. Honest Missing Counter for 2nd Prep */}
      <div className="luxury-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="text-[15px] font-black text-[#0c2246]">
              عداد النواقص الصريح — الصف الثاني الإعدادي ({missingOpenCount} ناقص)
            </h3>
            <p className="text-[11px] font-semibold text-slate-600">
              الموجود = موجود والناقص = ناقص فعلاً، ويُسقط فوراً عند رفع الملف أو اعتماده.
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

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-emerald-50 border border-emerald-200 py-2 px-1">
            <p className="text-[9.5px] font-bold text-emerald-700">موجود ومفهرس</p>
            <p className="text-base font-black text-[#057a55]">
              {fulfilledOpenCount} <span className="text-[10px] font-bold">/ {totalOpenSlots}</span>
            </p>
          </div>
          <div className="rounded-2xl bg-amber-50 border border-amber-300 py-2 px-1">
            <p className="text-[9.5px] font-bold text-amber-800">الناقص الفعلي</p>
            <p className="text-base font-black text-amber-950">{missingOpenCount}</p>
          </div>
          <div className="rounded-2xl bg-slate-50 border border-slate-200 py-2 px-1">
            <p className="text-[9.5px] font-bold text-slate-600">كتب خارجية</p>
            <p className="text-base font-black text-[#0c2246]">{commercialSlots.length}</p>
          </div>
        </div>

        {missingOpenCount > 0 && (
          <button
            type="button"
            onClick={handleCopyAllMissingText}
            className="w-full rounded-2xl border-[1.5px] border-[#0c2246] bg-white hover:bg-[#fdf9ec] text-[#0c2246] py-2.5 px-3 text-xs font-black flex items-center justify-center gap-2 cursor-pointer"
          >
            {copiedMissingText ? (
              <>
                <Check className="w-4 h-4 text-[#057a55]" />
                <span className="text-[#057a55]">تم نسخ قائمة الناقص كلها ({missingOpenCount}) ✅</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-[#9b6e19]" />
                <span>نسخ قائمة النواقص كلها كنص ({missingOpenCount})</span>
              </>
            )}
          </button>
        )}

        {showMissingSection && (
          missingOpenCount === 0 ? (
            <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-center text-xs font-black text-emerald-900">
              اكتملت كل ملفات منهج الصف الثاني الإعدادي الأساسية الـ {totalOpenSlots} ✅
            </div>
          ) : (
            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-0.5">
              {missingOpenItems.map((item, idx) => (
                <div
                  key={item.slot.id}
                  className="rounded-2xl border border-amber-200/90 bg-white px-3 py-2.5 space-y-1.5"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span
                      className={`w-6 h-6 rounded-lg ${item.badgeBg} text-white text-[10px] font-black flex items-center justify-center shrink-0 mt-0.5`}
                    >
                      {item.shortGlyph}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[11px] font-black text-[#0c2246] leading-snug">
                        {idx + 1}. {item.slot.label}
                      </p>
                      <p className="text-[10px] font-bold text-slate-700">
                        {item.subjectName} · {item.termArabic} · {item.slot.fileType}
                      </p>
                      <p className="text-[10px] font-semibold text-amber-900 leading-snug break-words">
                        {item.reason}
                      </p>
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
                      <span>رفع من الجهاز</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        <div className="pt-1 border-t border-[#d4af37]/35 space-y-2">
          <button
            type="button"
            onClick={() => setShowCommercialNote((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-black text-slate-700 cursor-pointer"
          >
            <span>الكتب الخارجية ({commercialSlots.length}) — رفع يدوي من المالك</span>
            <span className="text-[#9b6e19]">{showCommercialNote ? 'إخفاء' : 'عرض'}</span>
          </button>
          {showCommercialNote && (
            <div className="space-y-1 max-h-[180px] overflow-y-auto pr-0.5">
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
                      {slot.label} — {sub.name} ({done ? 'موجود ✅' : 'ناقص'})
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
            {Object.values(batchState.results).some((r) => r.status === 'missing') && (
              <button
                type="button"
                onClick={() => {
                  setBatchState({ results: {}, lastIndex: 0, currentBatchSuccessCount: 0 });
                  try {
                    localStorage.removeItem(BATCH_STORAGE_KEY);
                  } catch {}
                }}
                className="text-slate-500 hover:text-slate-800 inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>تصفير سجل الحالات</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
