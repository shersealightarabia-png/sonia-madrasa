import {
  CurriculumFileType,
  DriveQuotaInfo,
  EducationGrade,
  EducationStage,
  SchoolDriveFileItem,
} from '../types';
import { clearDriveAccessToken } from './firebase';
import {
  FileHandleLostError,
  isFileHandleLostError,
  safeReadBlobSlice,
  UploadCancelledError,
  isUploadCancelledError,
} from './pdfFirstPages';

export const SCHOOL_DRIVE_EMAIL = 'soniaalmodaresa@gmail.com';
export const LIBRARY_ROOT_FOLDER_NAME = 'مكتبة سونيا';
export const LIBRARY_REVIEW_FOLDER_NAME = 'محتاج تأكيد';
export const LIBRARY_BACKUP_FOLDER_NAME = 'نسخ احتياطي';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const RESUMABLE_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MiB (multiple of 256 KiB required by Google Drive)
const MAX_ONLINE_CHUNK_RETRIES = 6;
const MAX_OFFLINE_WAIT_ATTEMPTS = 60; // Up to ~15 minutes waiting across offline intervals

export class DriveAuthExpiredError extends Error {
  readonly code = 'DRIVE_TOKEN_EXPIRED';
  constructor(message = 'انتهت صلاحية جلسة Google Drive. اضغط «ربط Google Drive لحساب المدرسة» لتجديد الصلاحية.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

export class UploadPausedError extends Error {
  readonly code = 'UPLOAD_PAUSED';
  readonly uploadedBytes: number;
  readonly totalBytes: number;
  readonly sessionUri?: string;

  constructor(
    uploadedBytes = 0,
    totalBytes = 0,
    sessionUri?: string,
    message = 'تم إيقاف الرفع مؤقتاً مع حفظ آخر جزء تم رفعه.'
  ) {
    super(message);
    this.name = 'UploadPausedError';
    this.uploadedBytes = uploadedBytes;
    this.totalBytes = totalBytes;
    this.sessionUri = sessionUri;
  }
}

export function isUploadPausedError(err: unknown): boolean {
  if (err instanceof UploadPausedError) return true;
  const anyErr = err as { code?: string; name?: string } | null;
  return Boolean(anyErr && (anyErr.code === 'UPLOAD_PAUSED' || anyErr.name === 'UploadPausedError'));
}

export function isSchoolDriveReady(
  quota: DriveQuotaInfo | null | undefined,
  connecting: boolean,
  token: string | null | undefined
): boolean {
  return Boolean(
    !connecting &&
      token &&
      quota &&
      quota.isSchoolAccount &&
      quota.email === SCHOOL_DRIVE_EMAIL &&
      quota.limitBytes > 0
  );
}

// Per-session folder ID cache: key = `${parentId || 'root'}::${folderName}`
const folderIdCache = new Map<string, string>();

export function clearDriveFolderCache(): void {
  folderIdCache.clear();
}

export function formatBytesArabic(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 0.1) return `${mb.toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function escapeDriveQueryValue(raw: string): string {
  return String(raw || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function handleDriveHttpError(resp: Response, fallbackContext: string): Promise<never> {
  let detail = '';
  try {
    const errJson = await resp.json();
    detail = errJson?.error?.message || errJson?.error_description || '';
  } catch {
    try {
      detail = (await resp.text()).slice(0, 220);
    } catch {}
  }

  if (resp.status === 401) {
    clearDriveAccessToken();
    clearDriveFolderCache();
    throw new DriveAuthExpiredError(
      'انتهت صلاحية رمز Google Drive (HTTP 401). اضغط «ربط Drive» ثم اضغط «استئناف» للمتابعة من حيث وقفت.'
    );
  }
  if (resp.status === 403 && /quota|storage|limit/i.test(detail)) {
    throw new Error(`مساحة Google Drive غير كافية أو تم تجاوز الحد (${detail}).`);
  }
  if (resp.status === 507) {
    throw new Error('مساحة Google Drive ممتلئة بالكامل (HTTP 507).');
  }
  throw new Error(`${fallbackContext}: HTTP ${resp.status}${detail ? ` — ${detail}` : ''}`);
}

export async function getDriveAccountAndQuota(token: string): Promise<DriveQuotaInfo> {
  const resp = await fetch(
    `${DRIVE_API_BASE}/about?fields=user(emailAddress,displayName),storageQuota(limit,usage,usageInDrive)`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    }
  );
  if (!resp.ok) {
    await handleDriveHttpError(resp, 'تعذر قراءة معلومات Google Drive');
  }

  const data = (await resp.json()) as {
    user?: { emailAddress?: string; displayName?: string };
    storageQuota?: { limit?: string; usage?: string; usageInDrive?: string };
  };

  const email = String(data.user?.emailAddress || '').trim().toLowerCase();
  const isSchoolAccount = email === SCHOOL_DRIVE_EMAIL;
  if (!isSchoolAccount) {
    clearDriveAccessToken(true);
    clearDriveFolderCache();
    throw new Error(
      `حساب Google Drive المتصل (${email || 'غير معروف'}) ليس حساب المدرسة الرسمي. يجب الربط بحساب ${SCHOOL_DRIVE_EMAIL} فقط.`
    );
  }

  const limitBytes = Number(data.storageQuota?.limit || 0);
  const usageBytes = Number(data.storageQuota?.usage || data.storageQuota?.usageInDrive || 0);
  const freeBytes = limitBytes > 0 ? Math.max(0, limitBytes - usageBytes) : Number.MAX_SAFE_INTEGER;

  return {
    email,
    displayName: data.user?.displayName || email,
    limitBytes,
    usageBytes,
    freeBytes,
    isSchoolAccount,
  };
}

export async function findOrCreateDriveFolder(
  token: string,
  folderName: string,
  parentId?: string
): Promise<string> {
  const cleanName = folderName.trim() || 'غير مصنف';
  const cacheKey = `${parentId || 'root'}::${cleanName}`;
  const cached = folderIdCache.get(cacheKey);
  if (cached) return cached;

  const parentClause = parentId
    ? `'${escapeDriveQueryValue(parentId)}' in parents`
    : `'root' in parents`;
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapeDriveQueryValue(
    cleanName
  )}' and ${parentClause} and trashed = false`;

  const searchResp = await fetch(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive&pageSize=1`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    }
  );
  if (!searchResp.ok) {
    await handleDriveHttpError(searchResp, `تعذر البحث عن مجلد "${cleanName}" في Drive`);
  }

  const searchData = (await searchResp.json()) as { files?: Array<{ id: string; name: string }> };
  if (searchData.files && searchData.files.length > 0 && searchData.files[0].id) {
    const id = searchData.files[0].id;
    folderIdCache.set(cacheKey, id);
    return id;
  }

  const createResp = await fetch(`${DRIVE_API_BASE}/files?fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      name: cleanName,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  if (!createResp.ok) {
    await handleDriveHttpError(createResp, `تعذر إنشاء مجلد "${cleanName}" في Drive`);
  }

  const created = (await createResp.json()) as { id: string };
  if (!created?.id) {
    throw new Error(`لم يُرجع Google Drive معرّف المجلد "${cleanName}".`);
  }
  folderIdCache.set(cacheKey, created.id);
  return created.id;
}

export async function ensureOrganizedLibraryFolder(
  token: string,
  opts: {
    stage: EducationStage;
    grade: EducationGrade;
    subjectName: string;
    term: 'term1' | 'term2' | 'unknown';
    fileType: CurriculumFileType;
    needsReview?: boolean;
  }
): Promise<{ folderId: string; folderPath: string }> {
  const rootId = await findOrCreateDriveFolder(token, LIBRARY_ROOT_FOLDER_NAME);

  if (opts.needsReview || opts.term === 'unknown') {
    const reviewId = await findOrCreateDriveFolder(token, LIBRARY_REVIEW_FOLDER_NAME, rootId);
    return {
      folderId: reviewId,
      folderPath: `${LIBRARY_ROOT_FOLDER_NAME} / ${LIBRARY_REVIEW_FOLDER_NAME}`,
    };
  }

  const stageId = await findOrCreateDriveFolder(token, opts.stage, rootId);
  const gradeId = await findOrCreateDriveFolder(token, opts.grade, stageId);
  const subjectId = await findOrCreateDriveFolder(token, opts.subjectName, gradeId);
  const termName = opts.term === 'term2' ? 'الترم الثاني' : 'الترم الأول';
  const termId = await findOrCreateDriveFolder(token, termName, subjectId);
  const typeId = await findOrCreateDriveFolder(token, opts.fileType, termId);

  return {
    folderId: typeId,
    folderPath: `${LIBRARY_ROOT_FOLDER_NAME} / ${opts.stage} / ${opts.grade} / ${opts.subjectName} / ${termName} / ${opts.fileType}`,
  };
}

function parseCommittedByteEnd(rangeHeader: string | null): number | null {
  if (!rangeHeader) return null;
  const match = /bytes=\d+-(\d+)/i.exec(rangeHeader);
  if (!match) return null;
  const end = Number(match[1]);
  return Number.isFinite(end) ? end + 1 : null;
}

export interface DriveUploadedFilePayload {
  id: string;
  size?: string;
  webViewLink?: string;
  webContentLink?: string;
}

export type DriveSessionProbeResult =
  | { status: 'incomplete'; nextByteOffset: number }
  | { status: 'complete'; uploaded: DriveUploadedFilePayload }
  | { status: 'expired' };

/**
 * Queries Google Drive directly for the exact committed byte offset of an existing resumable upload URI.
 */
export async function probeDriveResumableSession(
  sessionUri: string,
  totalBytes: number,
  signal?: AbortSignal
): Promise<DriveSessionProbeResult> {
  const probeResp = await fetch(sessionUri, {
    method: 'PUT',
    headers: {
      'Content-Range': `bytes */${totalBytes}`,
    },
    signal,
  });

  if (probeResp.status === 200 || probeResp.status === 201) {
    const uploaded = (await probeResp.json()) as DriveUploadedFilePayload;
    return { status: 'complete', uploaded };
  }

  if (probeResp.status === 308) {
    const committedNext = parseCommittedByteEnd(probeResp.headers.get('Range'));
    return { status: 'incomplete', nextByteOffset: committedNext !== null ? committedNext : 0 };
  }

  if (probeResp.status === 404 || probeResp.status === 410) {
    return { status: 'expired' };
  }

  if (probeResp.status === 401) {
    clearDriveAccessToken();
    clearDriveFolderCache();
    throw new DriveAuthExpiredError();
  }

  throw new Error(`فشل فحص جلسة Google Drive: HTTP ${probeResp.status}`);
}

async function waitWithAbortOrOnline(
  ms: number,
  opts?: { signal?: AbortSignal; isPaused?: () => boolean; waitForOnline?: boolean }
): Promise<void> {
  if (opts?.isPaused?.()) throw new UploadPausedError();
  if (opts?.signal?.aborted) throw new UploadCancelledError();

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let pollId: ReturnType<typeof setInterval> | null = null;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (pollId) clearInterval(pollId);
      opts?.signal?.removeEventListener('abort', onAbort);
      if (typeof window !== 'undefined' && opts?.waitForOnline) {
        window.removeEventListener('online', onOnline);
      }
      fn();
    };

    const onAbort = () => {
      finish(() => {
        reject(opts?.isPaused?.() ? new UploadPausedError() : new UploadCancelledError());
      });
    };

    const onOnline = () => finish(resolve);

    const timer = setTimeout(() => finish(resolve), ms);
    if (opts?.isPaused) {
      pollId = setInterval(() => {
        if (opts.isPaused?.()) {
          finish(() => reject(new UploadPausedError()));
        }
      }, 250);
    }
    opts?.signal?.addEventListener('abort', onAbort, { once: true });
    if (typeof window !== 'undefined' && opts?.waitForOnline) {
      window.addEventListener('online', onOnline, { once: true });
    }
  });
}

function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (err instanceof TypeError) return true;
  const msg = String((err as any)?.message || '');
  return /failed to fetch|network|offline|internet|load failed|connection/i.test(msg);
}

export interface ResumableUploadControlOptions {
  existingSessionUri?: string;
  initialOffset?: number;
  signal?: AbortSignal;
  isPaused?: () => boolean;
  onSessionCreated?: (sessionUri: string) => void;
  onChunkCommitted?: (uploadedBytes: number, totalBytes: number, percent: number) => void;
  onWaitingNetwork?: (uploadedBytes: number, totalBytes: number) => void;
}

export async function uploadFileToDriveFolder(
  token: string,
  fileBlob: Blob,
  fileName: string,
  folderId: string,
  description?: string,
  onProgress?: (percent: number, uploadedBytes: number, totalBytes: number) => void,
  resumeOpts?: ResumableUploadControlOptions
): Promise<{
  driveFileId: string;
  driveFolderId: string;
  webViewLink: string;
  downloadUrl: string;
  sizeBytes: number;
}> {
  const totalBytes = fileBlob.size;
  if (!totalBytes || totalBytes <= 0) {
    throw new Error(`الملف «${fileName}» فارغ (0 بايت) — اختاري ملفاً صالحاً للرفع.`);
  }

  const checkControlSignals = (currentOffset: number, currentSessionUri?: string) => {
    if (resumeOpts?.isPaused?.()) {
      throw new UploadPausedError(currentOffset, totalBytes, currentSessionUri);
    }
    if (resumeOpts?.signal?.aborted) {
      throw new UploadCancelledError();
    }
  };

  checkControlSignals(resumeOpts?.initialOffset || 0, resumeOpts?.existingSessionUri);

  const mimeType = fileBlob.type || (/\.pdf$/i.test(fileName) ? 'application/pdf' : 'application/octet-stream');
  const createFreshSession = async (): Promise<string> => {
    const metadata = {
      name: fileName,
      parents: [folderId],
      ...(description ? { description: description.slice(0, 500) } : {}),
    };
    const initResp = await fetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,size,webViewLink,webContentLink,parents`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mimeType,
          'X-Upload-Content-Length': String(totalBytes),
        },
        body: JSON.stringify(metadata),
        signal: resumeOpts?.signal,
      }
    );
    if (!initResp.ok) {
      await handleDriveHttpError(initResp, `فشل بدء جلسة رفع "${fileName}" إلى Google Drive`);
    }
    const uri = initResp.headers.get('Location') || initResp.headers.get('location');
    if (!uri) {
      throw new Error(`لم يُرجع Google Drive رابط جلسة الرفع القابل للاستئناف للملف "${fileName}".`);
    }
    resumeOpts?.onSessionCreated?.(uri);
    return uri;
  };

  let sessionUri = resumeOpts?.existingSessionUri || '';
  let offset = Math.max(0, Math.min(totalBytes, resumeOpts?.initialOffset || 0));
  let uploaded: DriveUploadedFilePayload | null = null;

  if (sessionUri) {
    // Always ask Google Drive first for the authoritative last committed byte
    try {
      const probe = await probeDriveResumableSession(sessionUri, totalBytes, resumeOpts?.signal);
      if (probe.status === 'complete') {
        uploaded = probe.uploaded;
        offset = totalBytes;
      } else if (probe.status === 'incomplete') {
        offset = Math.max(0, Math.min(totalBytes, probe.nextByteOffset));
      } else {
        // Session URI expired (404/410) — start a new resumable session cleanly
        sessionUri = await createFreshSession();
        offset = 0;
      }
    } catch (err) {
      if (err instanceof DriveAuthExpiredError || isUploadCancelledError(err) || isUploadPausedError(err)) {
        throw err;
      }
      // If temporarily offline when probing, keep sessionUri & offset and let chunk loop wait for online
      if (!isLikelyNetworkError(err)) {
        sessionUri = await createFreshSession();
        offset = 0;
      }
    }
  } else {
    sessionUri = await createFreshSession();
    offset = 0;
  }

  const initPct = offset >= totalBytes ? 100 : Math.min(99, Math.round((offset / totalBytes) * 100));
  onProgress?.(initPct, offset, totalBytes);
  resumeOpts?.onChunkCommitted?.(offset, totalBytes, initPct);

  // Step 2: Stream chunks in 8 MiB slices with offline wait & Drive probe resume
  while (!uploaded && offset < totalBytes) {
    checkControlSignals(offset, sessionUri);

    const end = Math.min(offset + RESUMABLE_CHUNK_BYTES, totalBytes);
    const chunkBuf = await safeReadBlobSlice(fileBlob, offset, end, fileName);

    let onlineAttempt = 0;
    let offlineWaitAttempt = 0;
    let chunkCommitted = false;

    while (!chunkCommitted) {
      checkControlSignals(offset, sessionUri);

      // If browser is offline right now, pause/wait cleanly for 'online' event without failing
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        offlineWaitAttempt += 1;
        if (offlineWaitAttempt > MAX_OFFLINE_WAIT_ATTEMPTS) {
          throw new UploadPausedError(
            offset,
            totalBytes,
            sessionUri,
            `انقطع الإنترنت طويلاً — توقف مؤقتاً عند ${Math.round((offset / totalBytes) * 100)}% وسيُكمل عند الاستئناف.`
          );
        }
        resumeOpts?.onWaitingNetwork?.(offset, totalBytes);
        await waitWithAbortOrOnline(15000, {
          signal: resumeOpts?.signal,
          isPaused: resumeOpts?.isPaused,
          waitForOnline: true,
        });
        continue;
      }

      onlineAttempt += 1;
      try {
        const chunkResp = await fetch(sessionUri, {
          method: 'PUT',
          headers: {
            'Content-Type': mimeType,
            'Content-Range': `bytes ${offset}-${end - 1}/${totalBytes}`,
          },
          body: chunkBuf,
          signal: resumeOpts?.signal,
        });

        if (chunkResp.status === 200 || chunkResp.status === 201) {
          uploaded = (await chunkResp.json()) as DriveUploadedFilePayload;
          offset = totalBytes;
          chunkCommitted = true;
          onProgress?.(100, totalBytes, totalBytes);
          resumeOpts?.onChunkCommitted?.(totalBytes, totalBytes, 100);
          break;
        }

        if (chunkResp.status === 308) {
          const confirmedNext = parseCommittedByteEnd(chunkResp.headers.get('Range'));
          offset = confirmedNext !== null && confirmedNext > offset ? confirmedNext : end;
          chunkCommitted = true;
          const pct = Math.min(99, Math.round((offset / totalBytes) * 100));
          onProgress?.(pct, offset, totalBytes);
          resumeOpts?.onChunkCommitted?.(offset, totalBytes, pct);
          break;
        }

        if (chunkResp.status === 401) {
          clearDriveAccessToken();
          clearDriveFolderCache();
          throw new DriveAuthExpiredError();
        }

        if (chunkResp.status === 404 || chunkResp.status === 410) {
          // Resumable upload URI expired mid-transfer -> open fresh session and restart byte 0 cleanly
          sessionUri = await createFreshSession();
          offset = 0;
          chunkCommitted = true; // Exit inner loop so outer loop slices byte 0..end
          break;
        }

        // Permanent quota/permission errors should fail immediately
        if (chunkResp.status === 403 || chunkResp.status === 507 || chunkResp.status === 400) {
          await handleDriveHttpError(chunkResp, `فشل رفع جزء الملف "${fileName}"`);
        }

        const retryable = chunkResp.status === 429 || chunkResp.status >= 500;
        if (!retryable || onlineAttempt >= MAX_ONLINE_CHUNK_RETRIES) {
          await handleDriveHttpError(
            chunkResp,
            `فشل رفع جزء الملف "${fileName}" (${formatBytesArabic(offset)} / ${formatBytesArabic(totalBytes)})`
          );
        }
      } catch (err) {
        if (resumeOpts?.isPaused?.()) {
          throw new UploadPausedError(offset, totalBytes, sessionUri);
        }
        if (isUploadCancelledError(err) || resumeOpts?.signal?.aborted) {
          throw new UploadCancelledError();
        }
        if (err instanceof FileHandleLostError || isFileHandleLostError(err)) {
          throw new FileHandleLostError(fileName);
        }
        if (err instanceof DriveAuthExpiredError || err instanceof UploadPausedError) {
          throw err;
        }

        if (isLikelyNetworkError(err)) {
          offlineWaitAttempt += 1;
          onlineAttempt = Math.max(0, onlineAttempt - 1);
          if (offlineWaitAttempt > MAX_OFFLINE_WAIT_ATTEMPTS) {
            throw new UploadPausedError(
              offset,
              totalBytes,
              sessionUri,
              `تعذر استعادة الشبكة — محفوظ عند ${Math.round((offset / totalBytes) * 100)}% وجاهز للاستئناف.`
            );
          }
          resumeOpts?.onWaitingNetwork?.(offset, totalBytes);
          const backoffWait = Math.min(15000, 1500 * Math.pow(2, Math.min(offlineWaitAttempt - 1, 3)));
          await waitWithAbortOrOnline(backoffWait, {
            signal: resumeOpts?.signal,
            isPaused: resumeOpts?.isPaused,
            waitForOnline: true,
          });
        } else if (onlineAttempt >= MAX_ONLINE_CHUNK_RETRIES) {
          throw err;
        } else {
          await waitWithAbortOrOnline(800 * Math.pow(2, Math.min(onlineAttempt - 1, 4)), {
            signal: resumeOpts?.signal,
            isPaused: resumeOpts?.isPaused,
          });
        }

        // Before retrying, ALWAYS ask Google Drive for the last committed byte so already-sent bytes are never re-sent
        try {
          const probe = await probeDriveResumableSession(sessionUri, totalBytes, resumeOpts?.signal);
          if (probe.status === 'complete') {
            uploaded = probe.uploaded;
            offset = totalBytes;
            chunkCommitted = true;
            onProgress?.(100, totalBytes, totalBytes);
            resumeOpts?.onChunkCommitted?.(totalBytes, totalBytes, 100);
            break;
          }
          if (probe.status === 'incomplete') {
            if (probe.nextByteOffset >= end) {
              offset = probe.nextByteOffset;
              chunkCommitted = true;
              const pct = Math.min(99, Math.round((offset / totalBytes) * 100));
              onProgress?.(pct, offset, totalBytes);
              resumeOpts?.onChunkCommitted?.(offset, totalBytes, pct);
              break;
            }
            if (probe.nextByteOffset > offset) {
              offset = probe.nextByteOffset;
              const pct = Math.min(99, Math.round((offset / totalBytes) * 100));
              onProgress?.(pct, offset, totalBytes);
              resumeOpts?.onChunkCommitted?.(offset, totalBytes, pct);
              chunkCommitted = true; // Re-slice from new offset
              break;
            }
          } else if (probe.status === 'expired') {
            sessionUri = await createFreshSession();
            offset = 0;
            chunkCommitted = true;
            break;
          }
        } catch (probeErr) {
          if (resumeOpts?.isPaused?.()) throw new UploadPausedError(offset, totalBytes, sessionUri);
          if (isUploadCancelledError(probeErr)) throw new UploadCancelledError();
          if (probeErr instanceof DriveAuthExpiredError) throw probeErr;
          // Probe failed due to network; loop will continue backoff & wait for online
        }
      }
    }
  }

  if (!uploaded?.id) {
    throw new Error(`لم يُرجع Google Drive معرفاً للملف "${fileName}".`);
  }

  // Best-effort read-only link sharing so students can open approved library files directly
  try {
    await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(uploaded.id)}/permissions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ role: 'reader', type: 'anyone' }),
    });
  } catch {
    // Non-fatal: Drive file is still safely stored in school account
  }

  const webViewLink =
    uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;
  const downloadUrl =
    uploaded.webContentLink || `https://drive.google.com/uc?export=download&id=${uploaded.id}`;

  return {
    driveFileId: uploaded.id,
    driveFolderId: folderId,
    webViewLink,
    downloadUrl,
    sizeBytes: Number(uploaded.size || fileBlob.size || 0),
  };
}

export async function moveDriveFileToFolder(
  token: string,
  driveFileId: string,
  fromFolderId: string | undefined,
  toFolderId: string
): Promise<void> {
  if (!driveFileId || !toFolderId) return;

  let removeParents = fromFolderId || '';
  if (!removeParents) {
    const metaResp = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?fields=parents`,
      {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      }
    );
    if (metaResp.ok) {
      const meta = (await metaResp.json()) as { parents?: string[] };
      removeParents = (meta.parents || []).join(',');
    } else if (metaResp.status === 401) {
      await handleDriveHttpError(metaResp, 'تعذر قراءة مجلد الملف في Drive');
    }
  }

  if (removeParents === toFolderId) return;

  const params = new URLSearchParams({
    addParents: toFolderId,
    fields: 'id,parents',
  });
  if (removeParents) params.set('removeParents', removeParents);

  const patchResp = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    }
  );
  if (!patchResp.ok) {
    await handleDriveHttpError(patchResp, 'تعذر نقل الملف داخل Google Drive');
  }
}

export async function deleteDriveFile(token: string, driveFileId: string): Promise<void> {
  if (!driveFileId) return;
  const resp = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (resp.status === 404) return;
  if (!resp.ok) {
    await handleDriveHttpError(resp, 'تعذر حذف الملف من Google Drive');
  }
}

export async function saveBackupFileToDrive(
  token: string,
  jsonText: string,
  fileName: string
): Promise<{ driveFileId: string; webViewLink: string }> {
  const rootId = await findOrCreateDriveFolder(token, LIBRARY_ROOT_FOLDER_NAME);
  const backupFolderId = await findOrCreateDriveFolder(token, LIBRARY_BACKUP_FOLDER_NAME, rootId);
  const blob = new Blob([jsonText], { type: 'application/json; charset=utf-8' });
  const res = await uploadFileToDriveFolder(
    token,
    blob,
    fileName,
    backupFolderId,
    'نسخة احتياطية لفهرس وبطاقات مكتبة سونيا'
  );
  return { driveFileId: res.driveFileId, webViewLink: res.webViewLink };
}

/**
 * Downloads only the first `maxBytes` slice (default 3 MiB) of a Drive PDF using HTTP Range
 * so the server can read page 1 / cover image without pulling a 100+ MB book into memory.
 */
export async function downloadDriveFileHeadSlice(
  token: string,
  driveFileId: string,
  maxBytes = 3 * 1024 * 1024
): Promise<Blob> {
  if (!driveFileId) {
    throw new Error('معرّف ملف Google Drive مفقود.');
  }
  const safeEnd = Math.max(65536, Math.min(maxBytes, 4 * 1024 * 1024)) - 1;
  const resp = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?alt=media`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Range: `bytes=0-${safeEnd}`,
    },
  });
  if (resp.status === 401) {
    clearDriveFolderCache();
    throw new DriveAuthExpiredError();
  }
  if (!resp.ok && resp.status !== 206) {
    await handleDriveHttpError(resp, 'تعذر قراءة أول صفحات الملف من Google Drive');
  }
  return await resp.blob();
}

/**
 * Lists all real (non-trashed, non-folder, non-backup) library files in the school Google Drive
 * account along with their resolved human-readable folder paths.
 */
export async function listSchoolLibraryDriveFiles(
  token: string
): Promise<SchoolDriveFileItem[]> {
  const folderMap = new Map<string, { name: string; parentId?: string }>();
  const rawFiles: Array<{
    id: string;
    name: string;
    mimeType: string;
    size?: string;
    md5Checksum?: string;
    parents?: string[];
    webViewLink?: string;
    webContentLink?: string;
    createdTime?: string;
  }> = [];

  let pageToken = '';
  for (let page = 0; page < 8; page += 1) {
    const params = new URLSearchParams({
      q: 'trashed = false',
      fields:
        'nextPageToken,files(id,name,mimeType,size,md5Checksum,parents,webViewLink,webContentLink,createdTime)',
      pageSize: '200',
      spaces: 'drive',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const resp = await fetch(`${DRIVE_API_BASE}/files?${params.toString()}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });
    if (!resp.ok) {
      await handleDriveHttpError(resp, 'تعذر قراءة قائمة ملفات مكتبة Google Drive');
    }

    const data = (await resp.json()) as {
      nextPageToken?: string;
      files?: typeof rawFiles;
    };

    for (const f of data.files || []) {
      if (!f?.id) continue;
      if (f.mimeType === 'application/vnd.google-apps.folder') {
        folderMap.set(f.id, {
          name: f.name || '',
          parentId: f.parents && f.parents[0] ? f.parents[0] : undefined,
        });
      } else {
        rawFiles.push(f);
      }
    }

    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  const resolveFolderPath = (parents: string[] | undefined): string => {
    if (!parents || parents.length === 0) return '';
    const parts: string[] = [];
    const seen = new Set<string>();
    let cur: string | undefined = parents[0];
    while (cur && !seen.has(cur) && parts.length < 8) {
      seen.add(cur);
      const node = folderMap.get(cur);
      if (!node) break;
      if (node.name) parts.unshift(node.name);
      cur = node.parentId;
    }
    return parts.join(' / ');
  };

  return rawFiles
    .map((f) => {
      const folderPath = resolveFolderPath(f.parents);
      const sizeBytes = Number(f.size || 0);
      return {
        id: f.id,
        name: f.name || 'ملف بدون اسم',
        mimeType: f.mimeType || 'application/pdf',
        sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
        sizeLabel: formatBytesArabic(sizeBytes),
        md5Checksum: f.md5Checksum,
        parents: f.parents || [],
        folderPath,
        webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
        downloadUrl:
          f.webContentLink || `https://drive.google.com/uc?export=download&id=${f.id}`,
        createdTime: f.createdTime,
      };
    })
    .filter((f) => {
      // Skip JSON backups inside the backup folder or named sonia-library-backup
      const lower = f.name.toLowerCase();
      if (f.folderPath.includes(LIBRARY_BACKUP_FOLDER_NAME) && lower.endsWith('.json')) {
        return false;
      }
      if (lower.startsWith('sonia-library-backup') && lower.endsWith('.json')) {
        return false;
      }
      return true;
    });
}

