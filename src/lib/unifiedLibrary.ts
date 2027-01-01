import {
  AutoPipelineState,
  CurriculumFileRecord,
  CurriculumFileType,
  EducationGrade,
  PendingReviewLibraryItem,
  SchoolDriveFileItem,
  SubjectId,
  UnifiedEntryStatus,
  UnifiedLibraryCounts,
  UnifiedLibraryEntry,
} from '../types';
import {
  CurriculumPlanSlot,
  getStageForGrade,
  getSubjectById,
  isSlotFulfilled,
  normalizeCanonicalFileType,
} from '../data/curriculumData';
import { classifyCurriculumFile } from './curriculumClassifier';
import { normalizeArabic } from './arabicSearch';
import { formatBytesArabic } from './googleDriveClient';

export const AUTO_PIPELINE_STORAGE_KEY = 'sonia_auto_pipeline_v1';
export const AUTO_PIPELINE_TOTAL_STEPS = 7;

export function createInitialPipelineState(): AutoPipelineState {
  return {
    running: false,
    stepIndex: 0,
    totalSteps: AUTO_PIPELINE_TOTAL_STEPS,
    stepLabel: 'موقوفة مؤقتاً (بانتظار اختبار قراءة صفحة 25)',
    detail: 'الفهرسة متوقفة تماماً لحين إجراء واجتياز اختبار قراءة صفحة 25 من ملحق المعاصر.',
    progressPercent: 0,
    failedItems: [],
    notices: [],
    lastRunAt: '',
    lastReportSummary: '',
  };
}

export function loadPersistedPipelineState(): AutoPipelineState {
  if (typeof window === 'undefined') return createInitialPipelineState();
  try {
    const raw = localStorage.getItem(AUTO_PIPELINE_STORAGE_KEY);
    if (!raw) return createInitialPipelineState();
    const parsed = JSON.parse(raw) as Partial<AutoPipelineState>;
    return {
      ...createInitialPipelineState(),
      ...parsed,
      running: false, // On fresh load, pipeline resumes cleanly instead of pretending it's running
      failedItems: Array.isArray(parsed.failedItems) ? parsed.failedItems.slice(0, 25) : [],
      notices: Array.isArray(parsed.notices) ? parsed.notices.slice(0, 10) : [],
    };
  } catch {
    return createInitialPipelineState();
  }
}

export function savePersistedPipelineState(state: AutoPipelineState): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(AUTO_PIPELINE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Non-fatal
  }
}

function normalizeFileNameKey(name: string): string {
  return normalizeArabic(String(name || '').replace(/\.[^.]+$/, ''))
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
    .trim();
}

function computePriorityRank(grade: string | undefined, term: string): number {
  const isPrep2 = !grade || grade === 'الصف الثاني الإعدادي';
  if (isPrep2 && term === 'term1') return 0;
  if (isPrep2 && term === 'term2') return 1;
  if (term === 'term1') return 2;
  if (term === 'term2') return 3;
  return 4;
}

/**
 * Rule #5: Ask owner ONLY for real owner decisions:
 * - Azhari-only material ('أزهري صرف')
 * - Conflicting classification after page-1 reading ('conflict')
 */
export function isTrueOwnerDecision(item: {
  scopeTag?: string;
  sourceAgreement?: string;
  reviewReason?: string;
}): { isDecision: boolean; kind?: 'azhari_only' | 'conflict' | 'other' } {
  if (item.scopeTag === 'أزهري صرف') {
    return { isDecision: true, kind: 'azhari_only' };
  }
  const r = normalizeArabic(item.reviewReason || '');
  if (
    item.sourceAgreement === 'conflict' ||
    /(تعارض|متعارض|تضارب|اختلاف بين)/.test(r)
  ) {
    return { isDecision: true, kind: 'conflict' };
  }
  if (/(ازهري صرف|خاص بالازهر)/.test(r)) {
    return { isDecision: true, kind: 'azhari_only' };
  }
  return { isDecision: false };
}

function buildIndexingLabel(
  file: CurriculumFileRecord,
  indexingBooks: Record<string, string>
): { status: UnifiedEntryStatus; statusLabel: string; reason?: string } {
  if (indexingBooks[file.id]) {
    return {
      status: 'preparing',
      statusLabel: indexingBooks[file.id],
    };
  }
  const missingCount = file.missingPagesCount ?? (file.missingPageNumbers?.length || 0);
  if (file.indexStatus === 'partial' || (file.indexStatus === 'ready' && missingCount > 0)) {
    const pages = file.indexedPagesCount || file.totalPagesCount || 0;
    const numsPreview =
      file.missingPageNumbers && file.missingPageNumbers.length > 0
        ? ` (ص ${file.missingPageNumbers.slice(0, 6).join('، ')})`
        : '';
    return {
      status: 'preparing',
      statusLabel: `جاهز ناقص ${missingCount || 1} صفحة`,
      reason: `تمت فهرسة ${pages} صفحة وتبقت صفحات تحتاج إعادة قراءة${numsPreview}`,
    };
  }
  if (file.indexStatus === 'ready') {
    const pages = file.indexedPagesCount || file.totalPagesCount || 0;
    return {
      status: 'ready',
      statusLabel: pages > 0 ? `جاهز لسونيا (${pages} ص)` : 'جاهز لسونيا',
    };
  }
  if (file.indexStatus === 'indexing' || file.indexStatus === 'paused') {
    const reached = file.indexedPagesCount || 0;
    const total = file.totalPagesCount || 0;
    return {
      status: 'preparing',
      statusLabel:
        missingCount > 0
          ? `بيتفهرس: ص ${reached}${total > 0 ? `/${total}` : ''} · ناقص ${missingCount}`
          : total > 0
            ? `بيتفهرس: ص ${reached} من ${total}`
            : `بيتفهرس: ص ${reached}`,
      reason: file.indexError || undefined,
    };
  }
  if (file.indexStatus === 'error') {
    return {
      status: 'preparing',
      statusLabel: 'في انتظار إعادة الفهرسة',
      reason: file.indexError || 'تعذرت الفهرسة مؤقتاً',
    };
  }
  return {
    status: 'preparing',
    statusLabel: 'في انتظار الفهرسة',
  };
}

export interface BuildUnifiedLedgerInput {
  curriculumFiles: CurriculumFileRecord[];
  pendingReviews: PendingReviewLibraryItem[];
  driveFiles: SchoolDriveFileItem[];
  manifestSlots: CurriculumPlanSlot[];
  indexingBooks: Record<string, string>;
  driveConnected: boolean;
}

export interface BuildUnifiedLedgerResult {
  entries: UnifiedLibraryEntry[];
  counts: UnifiedLibraryCounts;
  orphanDriveFiles: SchoolDriveFileItem[];
  cardsMissingDriveFile: CurriculumFileRecord[];
}

/**
 * Merges ALL books from the 3 real sources into ONE single deduplicated ledger:
 * 1) School Google Drive files (soniaalmodaresa@gmail.com)
 * 2) Firestore curriculum_files cards (+ pending review items)
 * 3) Old curriculum manifest slots (CURRICULUM_PLAN_SLOTS)
 */
export function buildUnifiedLibraryLedger(
  input: BuildUnifiedLedgerInput
): BuildUnifiedLedgerResult {
  const {
    curriculumFiles,
    pendingReviews,
    driveFiles,
    manifestSlots,
    indexingBooks,
    driveConnected,
  } = input;

  const entries: UnifiedLibraryEntry[] = [];
  const driveById = new Map<string, SchoolDriveFileItem>();
  const matchedDriveIds = new Set<string>();
  const seenCardHashes = new Map<string, UnifiedLibraryEntry>();
  const seenCardDriveIds = new Map<string, UnifiedLibraryEntry>();
  const seenCardNameSize = new Map<string, UnifiedLibraryEntry>();
  let duplicateMergedCount = 0;

  for (const df of driveFiles) {
    if (df.id) driveById.set(df.id, df);
  }

  const findDriveMatch = (rec: {
    driveFileId?: string;
    fileName?: string;
    fileSizeBytes?: number;
  }): SchoolDriveFileItem | undefined => {
    if (rec.driveFileId && driveById.has(rec.driveFileId)) {
      return driveById.get(rec.driveFileId);
    }
    const nameKey = normalizeFileNameKey(rec.fileName || '');
    const sizeBytes = rec.fileSizeBytes || 0;
    if (nameKey && sizeBytes > 0) {
      return driveFiles.find(
        (df) =>
          !matchedDriveIds.has(df.id) &&
          df.sizeBytes === sizeBytes &&
          normalizeFileNameKey(df.name) === nameKey
      );
    }
    return undefined;
  };

  const cardsMissingDriveFile: CurriculumFileRecord[] = [];
  const checkDrivePresence = driveConnected && driveFiles.length > 0;

  // 1) Process Firestore curriculum_files cards (deduplicated by hash, driveFileId, name+size)
  for (const file of curriculumFiles) {
    const hashKey = (file.fileHash || '').trim().toLowerCase();
    const dId = (file.driveFileId || '').trim();
    const nsKey =
      file.fileName && (file.fileSizeBytes || 0) > 0
        ? `${normalizeFileNameKey(file.fileName)}::${file.fileSizeBytes}`
        : '';

    const existingDup =
      (dId && seenCardDriveIds.get(dId)) ||
      (hashKey && hashKey.length >= 16 ? seenCardHashes.get(hashKey) : undefined) ||
      (nsKey ? seenCardNameSize.get(nsKey) : undefined);

    if (existingDup) {
      existingDup.duplicateCount += 1;
      duplicateMergedCount += 1;
      // Prefer the entry that is already ready/indexed
      if (file.indexStatus === 'ready' && existingDup.status !== 'ready') {
        existingDup.status = 'ready';
        existingDup.statusLabel = buildIndexingLabel(file, indexingBooks).statusLabel;
        existingDup.fileRecord = file;
        existingDup.fileId = file.id;
      }
      continue;
    }

    const driveMatch = findDriveMatch(file);
    if (driveMatch) matchedDriveIds.add(driveMatch.id);

    const hasRealLocalText = !dId && Boolean((file.contentText || '').trim().length > 20);
    const missingInDrive = checkDrivePresence && Boolean(dId) && !driveMatch;

    const grade = (file.grade as EducationGrade) || 'الصف الثاني الإعدادي';
    const stage = file.stage || getStageForGrade(grade);
    const subjectId: SubjectId = file.subjectId || 'arabic';
    const subjectName = file.subjectName || getSubjectById(subjectId).name;
    const term: 'term1' | 'term2' | 'unknown' = file.term === 'term2' ? 'term2' : 'term1';
    const sizeBytes = driveMatch?.sizeBytes || file.fileSizeBytes || 0;
    const sizeLabel =
      sizeBytes > 0 ? formatBytesArabic(sizeBytes) : file.fileSize && file.fileSize !== '-' ? file.fileSize : '—';

    let status: UnifiedEntryStatus = 'preparing';
    let statusLabel = 'في انتظار الفهرسة';
    let reason: string | undefined;
    let decisionKind: UnifiedLibraryEntry['decisionKind'];

    const decisionCheck = isTrueOwnerDecision({
      scopeTag: file.scopeTag,
      reviewReason: file.reviewReason,
    });

    if (missingInDrive) {
      status = 'missing_file';
      statusLabel = 'ناقص ملف';
      reason = 'البطاقة موجودة في Firestore لكن ملف PDF غير موجود في Drive حساب المدرسة.';
      cardsMissingDriveFile.push(file);
    } else if (decisionCheck.isDecision && file.needsReview) {
      status = 'needs_decision';
      statusLabel =
        decisionCheck.kind === 'azhari_only' ? 'محتاج قرار (أزهري صرف)' : 'محتاج قرار (تصنيف متعارض)';
      reason = file.reviewReason || statusLabel;
      decisionKind = decisionCheck.kind;
    } else {
      const idx = buildIndexingLabel(file, indexingBooks);
      status = idx.status;
      statusLabel = idx.statusLabel;
      reason = idx.reason;
    }

    const entry: UnifiedLibraryEntry = {
      key: `card_${file.id}`,
      title: file.title || file.fileName || 'كتاب بدون عنوان',
      grade,
      stage,
      subjectId,
      subjectName,
      term,
      fileType: normalizeCanonicalFileType(file.fileType),
      series: file.series || 'كتاب الوزارة',
      sizeBytes,
      sizeLabel,
      status,
      statusLabel,
      reason,
      source: driveMatch ? 'drive_and_card' : hasRealLocalText ? 'card_only' : missingInDrive ? 'card_only' : 'drive_and_card',
      decisionKind,
      fileId: file.id,
      driveFileId: driveMatch?.id || dId || undefined,
      downloadUrl: driveMatch?.webViewLink || file.downloadUrl || undefined,
      indexedPagesCount: file.indexedPagesCount || 0,
      totalPagesCount: file.totalPagesCount || 0,
      fileRecord: file,
      driveFile: driveMatch,
      duplicateCount: 0,
      priorityRank: computePriorityRank(grade, term),
    };

    entries.push(entry);
    if (dId) seenCardDriveIds.set(dId, entry);
    if (hashKey && hashKey.length >= 16) seenCardHashes.set(hashKey, entry);
    if (nsKey) seenCardNameSize.set(nsKey, entry);
  }

  // 2) Process Pending Review items (keep ONLY true owner decisions in 'needs_decision')
  for (const rev of pendingReviews) {
    const revDrive = findDriveMatch(rev);
    if (revDrive) matchedDriveIds.add(revDrive.id);

    const hashKey = (rev.fileHash || '').trim().toLowerCase();
    const dId = (rev.driveFileId || '').trim();
    if (
      (dId && seenCardDriveIds.has(dId)) ||
      (hashKey && hashKey.length >= 16 && seenCardHashes.has(hashKey))
    ) {
      duplicateMergedCount += 1;
      continue;
    }

    const decisionCheck = isTrueOwnerDecision({
      scopeTag: rev.scopeTag,
      sourceAgreement: rev.sourceAgreement,
      reviewReason: rev.reviewReason,
    });

    const missingInDrive = checkDrivePresence && Boolean(dId) && !revDrive;
    const status: UnifiedEntryStatus = missingInDrive
      ? 'missing_file'
      : decisionCheck.isDecision
        ? 'needs_decision'
        : 'preparing';

    const statusLabel = missingInDrive
      ? 'ناقص ملف'
      : decisionCheck.isDecision
        ? decisionCheck.kind === 'azhari_only'
          ? 'محتاج قرار (أزهري صرف)'
          : 'محتاج قرار (تصنيف متعارض)'
        : 'بيتجهز (استكمال التصنيف التلقائي)';

    const entry: UnifiedLibraryEntry = {
      key: `rev_${rev.id}`,
      title: rev.title || rev.fileName,
      grade: rev.grade || 'الصف الثاني الإعدادي',
      stage: rev.stage || getStageForGrade(rev.grade || 'الصف الثاني الإعدادي'),
      subjectId: rev.subjectId || 'arabic',
      subjectName: rev.subjectName || getSubjectById(rev.subjectId || 'arabic').name,
      term: rev.term === 'term2' ? 'term2' : rev.term === 'term1' ? 'term1' : 'unknown',
      fileType: normalizeCanonicalFileType(rev.fileType),
      series: rev.series || 'غير محدد',
      sizeBytes: revDrive?.sizeBytes || rev.fileSizeBytes || 0,
      sizeLabel: revDrive?.sizeLabel || rev.fileSize || '—',
      status,
      statusLabel,
      reason: rev.reviewReason || undefined,
      source: 'pending_review',
      decisionKind: decisionCheck.kind,
      driveFileId: revDrive?.id || dId || undefined,
      downloadUrl: revDrive?.webViewLink || rev.downloadUrl || undefined,
      indexedPagesCount: 0,
      totalPagesCount: 0,
      pendingReview: rev,
      driveFile: revDrive,
      duplicateCount: 0,
      priorityRank: computePriorityRank(rev.grade, rev.term),
    };
    entries.push(entry);
    if (dId) seenCardDriveIds.set(dId, entry);
    if (hashKey && hashKey.length >= 16) seenCardHashes.set(hashKey, entry);
  }

  // 3) Process Orphan Drive files (present in School Drive with NO Firestore card yet!)
  const orphanDriveFiles: SchoolDriveFileItem[] = [];
  for (const df of driveFiles) {
    if (matchedDriveIds.has(df.id)) continue;
    orphanDriveFiles.push(df);

    const guess = classifyCurriculumFile({
      fileName: df.name,
      extractedText: df.folderPath || '',
    });
    const decisionCheck = isTrueOwnerDecision({
      scopeTag: guess.scopeTag,
      reviewReason: guess.reviewReason,
    });

    entries.push({
      key: `drive_${df.id}`,
      title: df.name.replace(/\.[^.]+$/, '').trim() || 'ملف بدون عنوان',
      grade: guess.grade || 'الصف الثاني الإعدادي',
      stage: guess.stage || getStageForGrade(guess.grade || 'الصف الثاني الإعدادي'),
      subjectId: guess.subjectId || 'arabic',
      subjectName: guess.subjectName || getSubjectById(guess.subjectId || 'arabic').name,
      term: guess.term === 'term2' ? 'term2' : guess.term === 'term1' ? 'term1' : 'unknown',
      fileType: normalizeCanonicalFileType(guess.fileType),
      series: guess.series || 'غير محدد',
      sizeBytes: df.sizeBytes,
      sizeLabel: df.sizeLabel,
      status: decisionCheck.isDecision ? 'needs_decision' : 'preparing',
      statusLabel: decisionCheck.isDecision
        ? 'محتاج قرار (أزهري صرف)'
        : 'في Drive — جاري عمل بطاقة وتصنيف',
      reason: decisionCheck.isDecision
        ? guess.reviewReason || 'يحتاج قرار المالك'
        : 'موجود في Drive حساب المدرسة وسيتم إنشاء بطاقته تلقائياً.',
      source: 'drive_only',
      decisionKind: decisionCheck.kind,
      driveFileId: df.id,
      downloadUrl: df.webViewLink,
      indexedPagesCount: 0,
      totalPagesCount: 0,
      driveFile: df,
      duplicateCount: 0,
      priorityRank: computePriorityRank(guess.grade, guess.term),
    });
  }

  // 4) Process Old Manifest Slots (CURRICULUM_PLAN_SLOTS) — mark unfulfilled as 'missing_file'
  const existingForSlotCheck = entries
    .filter((e) => e.status !== 'missing_file' && e.term !== 'unknown')
    .map((e) => ({
      subjectId: e.subjectId,
      term: e.term as 'term1' | 'term2',
      fileType: e.fileType,
      series: e.series,
      grade: e.grade,
      needsReview: e.status === 'needs_decision',
    }));

  for (const slot of manifestSlots) {
    if (isSlotFulfilled(slot, existingForSlotCheck)) continue;
    const sub = getSubjectById(slot.subjectId);
    entries.push({
      key: `slot_${slot.id}`,
      title: slot.label,
      grade: 'الصف الثاني الإعدادي',
      stage: 'المرحلة الإعدادية',
      subjectId: slot.subjectId,
      subjectName: sub.name,
      term: slot.term,
      fileType: normalizeCanonicalFileType(slot.fileType),
      series: slot.series,
      sizeBytes: 0,
      sizeLabel: '—',
      status: 'missing_file',
      statusLabel: 'ناقص',
      reason: 'مذكور في قائمة المنهج القديمة لكن لا يوجد له ملف مرفوع في Drive.',
      source: 'manifest_only',
      indexedPagesCount: 0,
      totalPagesCount: 0,
      duplicateCount: 0,
      priorityRank: computePriorityRank('الصف الثاني الإعدادي', slot.term),
    });
  }

  // 5) Compute ONE authoritative summary counter from the unified entries
  const ready = entries.filter((e) => e.status === 'ready').length;
  const preparing = entries.filter((e) => e.status === 'preparing').length;
  const needsDecision = entries.filter((e) => e.status === 'needs_decision').length;
  const missing = entries.filter((e) => e.status === 'missing_file').length;
  const existing = ready + preparing + needsDecision;

  return {
    entries,
    counts: {
      total: entries.length,
      existing,
      ready,
      preparing,
      needsDecision,
      missing,
      orphanDriveCount: orphanDriveFiles.length,
      duplicateMergedCount,
    },
    orphanDriveFiles,
    cardsMissingDriveFile,
  };
}

export interface UnifiedSubjectGroup {
  subjectId: SubjectId;
  subjectName: string;
  counts: { existing: number; ready: number; preparing: number; needsDecision: number; missing: number };
  terms: Array<{
    term: 'term1' | 'term2' | 'unknown';
    termLabel: string;
    types: Array<{
      fileType: CurriculumFileType;
      items: UnifiedLibraryEntry[];
    }>;
  }>;
}

/**
 * Groups the unified ledger simply: Subject -> Term -> File Type.
 */
export function groupUnifiedLibrary(entries: UnifiedLibraryEntry[]): UnifiedSubjectGroup[] {
  const bySubject = new Map<SubjectId, UnifiedLibraryEntry[]>();
  for (const e of entries) {
    const arr = bySubject.get(e.subjectId) || [];
    arr.push(e);
    bySubject.set(e.subjectId, arr);
  }

  const termOrder: Array<'term1' | 'term2' | 'unknown'> = ['term1', 'term2', 'unknown'];
  const termLabelMap: Record<'term1' | 'term2' | 'unknown', string> = {
    term1: 'الترم الأول',
    term2: 'الترم الثاني',
    unknown: 'ترم غير محدد',
  };

  const groups: UnifiedSubjectGroup[] = [];
  for (const [subjectId, subItems] of bySubject.entries()) {
    const terms: UnifiedSubjectGroup['terms'] = [];
    for (const term of termOrder) {
      const tItems = subItems.filter((i) => i.term === term);
      if (tItems.length === 0) continue;
      const byType = new Map<CurriculumFileType, UnifiedLibraryEntry[]>();
      for (const item of tItems) {
        const list = byType.get(item.fileType) || [];
        list.push(item);
        byType.set(item.fileType, list);
      }
      const types = Array.from(byType.entries()).map(([fileType, items]) => ({
        fileType,
        items: items.sort((a, b) => a.priorityRank - b.priorityRank || a.title.localeCompare(b.title, 'ar')),
      }));
      terms.push({
        term,
        termLabel: termLabelMap[term],
        types,
      });
    }

    const ready = subItems.filter((i) => i.status === 'ready').length;
    const preparing = subItems.filter((i) => i.status === 'preparing').length;
    const needsDecision = subItems.filter((i) => i.status === 'needs_decision').length;
    const missing = subItems.filter((i) => i.status === 'missing_file').length;
    groups.push({
      subjectId,
      subjectName: getSubjectById(subjectId).name,
      counts: {
        existing: ready + preparing + needsDecision,
        ready,
        preparing,
        needsDecision,
        missing,
      },
      terms,
    });
  }

  return groups.sort((a, b) => b.counts.existing - a.counts.existing || a.subjectName.localeCompare(b.subjectName, 'ar'));
}

/**
 * Picks the highest-priority book that still needs page-by-page indexing:
 * 1) Any book requested directly from Classroom (priorityBookId)
 * 2) Prep 2 Term 1
 * 3) Prep 2 Term 2
 * 4) Remaining books
 */
export function pickNextPriorityBooksToIndex(
  files: CurriculumFileRecord[],
  skippedIds: Set<string>,
  priorityBookId?: string
): CurriculumFileRecord[] {
  const candidates = files.filter((f) => {
    if (skippedIds.has(f.id) || f.needsReview) return false;
    if (!(Boolean(f.driveFileId) || Boolean((f.contentText || '').trim().length > 20))) return false;
    const hasMissing = (f.missingPagesCount ?? (f.missingPageNumbers?.length || 0)) > 0;
    return f.indexStatus !== 'ready' || hasMissing;
  });

  return candidates.sort((a, b) => {
    if (priorityBookId) {
      if (a.id === priorityBookId && b.id !== priorityBookId) return -1;
      if (b.id === priorityBookId && a.id !== priorityBookId) return 1;
    }
    // Prioritize books that only need missing pages re-read (quick win!)
    const aMiss = (a.missingPagesCount ?? (a.missingPageNumbers?.length || 0)) > 0 && a.indexStatus === 'partial';
    const bMiss = (b.missingPagesCount ?? (b.missingPageNumbers?.length || 0)) > 0 && b.indexStatus === 'partial';
    if (aMiss && !bMiss) return -1;
    if (bMiss && !aMiss) return 1;

    const rA = computePriorityRank(a.grade, a.term);
    const rB = computePriorityRank(b.grade, b.term);
    if (rA !== rB) return rA - rB;
    return (b.indexedPagesCount || 0) - (a.indexedPagesCount || 0);
  });
}
