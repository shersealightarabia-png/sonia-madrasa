import {
  CurriculumFileType,
  DriveQuotaInfo,
  EducationGrade,
  EducationStage,
} from '../types';
import { clearDriveAccessToken } from './firebase';
import {
  FileHandleLostError,
  isFileHandleLostError,
  safeReadBlobSlice,
} from './pdfFirstPages';

export const SCHOOL_DRIVE_EMAIL = 'soniaalmodaresa@gmail.com';
export const LIBRARY_ROOT_FOLDER_NAME = 'مكتبة سونيا';
export const LIBRARY_REVIEW_FOLDER_NAME = 'محتاج تأكيد';
export const LIBRARY_BACKUP_FOLDER_NAME = 'نسخ احتياطي';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const RESUMABLE_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MiB (multiple of 256 KiB required by Google Drive)
const MAX_CHUNK_RETRIES = 4;

export class DriveAuthExpiredError extends Error {
  readonly code = 'DRIVE_TOKEN_EXPIRED';
  constructor(message = 'انتهت صلاحية جلسة Google Drive. اضغط «ربط Google Drive لحساب المدرسة» لتجديد الصلاحية.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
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
      'انتهت صلاحية رمز Google Drive (HTTP 401). اضغط «إعادة ربط Google Drive لحساب المدرسة» ثم أعد المحاولة.'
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
    clearDriveAccessToken();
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
    term: 'term1' | 'term2';
    fileType: CurriculumFileType;
    needsReview?: boolean;
  }
): Promise<{ folderId: string; folderPath: string }> {
  const rootId = await findOrCreateDriveFolder(token, LIBRARY_ROOT_FOLDER_NAME);

  if (opts.needsReview) {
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

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function uploadFileToDriveFolder(
  token: string,
  fileBlob: Blob,
  fileName: string,
  folderId: string,
  description?: string,
  onProgress?: (percent: number, uploadedBytes: number, totalBytes: number) => void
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

  const mimeType = fileBlob.type || (/\.pdf$/i.test(fileName) ? 'application/pdf' : 'application/octet-stream');
  const metadata = {
    name: fileName,
    parents: [folderId],
    ...(description ? { description: description.slice(0, 500) } : {}),
  };

  // Step 1: Initiate Google Drive Resumable Upload session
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
    }
  );
  if (!initResp.ok) {
    await handleDriveHttpError(initResp, `فشل بدء جلسة رفع "${fileName}" إلى Google Drive`);
  }

  const sessionUri = initResp.headers.get('Location') || initResp.headers.get('location');
  if (!sessionUri) {
    throw new Error(`لم يُرجع Google Drive رابط جلسة الرفع القابل للاستئناف للملف "${fileName}".`);
  }

  // Step 2: Stream chunks in 8 MiB slices with per-chunk retry (never loads whole file into RAM)
  let offset = 0;
  let uploaded: {
    id: string;
    size?: string;
    webViewLink?: string;
    webContentLink?: string;
  } | null = null;

  onProgress?.(0, 0, totalBytes);

  while (offset < totalBytes) {
    const end = Math.min(offset + RESUMABLE_CHUNK_BYTES, totalBytes);
    const chunkBuf = await safeReadBlobSlice(fileBlob, offset, end, fileName);

    let chunkAttempt = 0;
    let chunkCommitted = false;

    while (!chunkCommitted) {
      chunkAttempt += 1;
      try {
        const chunkResp = await fetch(sessionUri, {
          method: 'PUT',
          headers: {
            'Content-Type': mimeType,
            'Content-Range': `bytes ${offset}-${end - 1}/${totalBytes}`,
          },
          body: chunkBuf,
        });

        if (chunkResp.status === 200 || chunkResp.status === 201) {
          uploaded = (await chunkResp.json()) as {
            id: string;
            size?: string;
            webViewLink?: string;
            webContentLink?: string;
          };
          offset = totalBytes;
          chunkCommitted = true;
          onProgress?.(100, totalBytes, totalBytes);
          break;
        }

        if (chunkResp.status === 308) {
          const confirmedNext = parseCommittedByteEnd(chunkResp.headers.get('Range'));
          offset = confirmedNext !== null && confirmedNext > offset ? confirmedNext : end;
          chunkCommitted = true;
          const pct = Math.min(99, Math.round((offset / totalBytes) * 100));
          onProgress?.(pct, offset, totalBytes);
          break;
        }

        if (chunkResp.status === 401) {
          clearDriveAccessToken();
          clearDriveFolderCache();
          throw new DriveAuthExpiredError();
        }

        // Permanent quota/permission errors should fail immediately without spinning retries
        if (chunkResp.status === 403 || chunkResp.status === 507 || chunkResp.status === 400) {
          await handleDriveHttpError(chunkResp, `فشل رفع جزء الملف "${fileName}"`);
        }

        const retryable = chunkResp.status === 429 || chunkResp.status >= 500;
        if (!retryable || chunkAttempt >= MAX_CHUNK_RETRIES) {
          await handleDriveHttpError(
            chunkResp,
            `فشل رفع جزء الملف "${fileName}" (${formatBytesArabic(offset)} / ${formatBytesArabic(totalBytes)})`
          );
        }
      } catch (err) {
        if (err instanceof FileHandleLostError || isFileHandleLostError(err)) {
          throw new FileHandleLostError(fileName);
        }
        if (err instanceof DriveAuthExpiredError) {
          throw err;
        }
        if (chunkAttempt >= MAX_CHUNK_RETRIES) {
          throw err;
        }

        // Probe committed offset before retrying ONLY this failed chunk
        try {
          const probeResp = await fetch(sessionUri, {
            method: 'PUT',
            headers: {
              'Content-Range': `bytes */${totalBytes}`,
            },
          });
          if (probeResp.status === 200 || probeResp.status === 201) {
            uploaded = (await probeResp.json()) as {
              id: string;
              size?: string;
              webViewLink?: string;
              webContentLink?: string;
            };
            offset = totalBytes;
            chunkCommitted = true;
            onProgress?.(100, totalBytes, totalBytes);
            break;
          }
          if (probeResp.status === 308) {
            const committedNext = parseCommittedByteEnd(probeResp.headers.get('Range'));
            if (committedNext !== null && committedNext >= end) {
              offset = committedNext;
              chunkCommitted = true;
              const pct = Math.min(99, Math.round((offset / totalBytes) * 100));
              onProgress?.(pct, offset, totalBytes);
              break;
            }
          }
        } catch {
          // Probe failed too; fall through to backoff & retry chunk
        }
      }

      await waitMs(800 * Math.pow(2, chunkAttempt - 1));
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
