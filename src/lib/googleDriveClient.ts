import {
  CurriculumFileType,
  DriveQuotaInfo,
  EducationGrade,
  EducationStage,
} from '../types';
import { clearDriveAccessToken } from './firebase';

export const SCHOOL_DRIVE_EMAIL = 'soniaalmodaresa@gmail.com';
export const LIBRARY_ROOT_FOLDER_NAME = 'مكتبة سونيا';
export const LIBRARY_REVIEW_FOLDER_NAME = 'محتاج تأكيد';
export const LIBRARY_BACKUP_FOLDER_NAME = 'نسخ احتياطي';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export class DriveAuthExpiredError extends Error {
  readonly code = 'DRIVE_TOKEN_EXPIRED';
  constructor(message = 'انتهت صلاحية جلسة Google Drive. اضغط «ربط Google Drive لحساب المدرسة» لتجديد الصلاحية.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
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

export async function uploadFileToDriveFolder(
  token: string,
  fileBlob: Blob,
  fileName: string,
  folderId: string,
  description?: string
): Promise<{
  driveFileId: string;
  driveFolderId: string;
  webViewLink: string;
  downloadUrl: string;
  sizeBytes: number;
}> {
  const metadata = {
    name: fileName,
    parents: [folderId],
    ...(description ? { description: description.slice(0, 500) } : {}),
  };

  const boundary = `sonia_drive_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metaPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n`;
  const fileHeader =
    `--${boundary}\r\n` +
    `Content-Type: ${fileBlob.type || 'application/octet-stream'}\r\n\r\n`;
  const closing = `\r\n--${boundary}--`;

  const bodyBlob = new Blob([metaPart, fileHeader, fileBlob, closing], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const resp = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,size,webViewLink,webContentLink,parents`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: bodyBlob,
    }
  );
  if (!resp.ok) {
    await handleDriveHttpError(resp, `فشل رفع الملف "${fileName}" إلى Google Drive`);
  }

  const uploaded = (await resp.json()) as {
    id: string;
    size?: string;
    webViewLink?: string;
    webContentLink?: string;
  };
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
