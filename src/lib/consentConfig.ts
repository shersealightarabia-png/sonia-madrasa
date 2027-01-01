import { StudentProfile } from '../types';

export const CURRENT_CONSENT_VERSION = 'v1';

// Whenever CURRENT_CONSENT_VERSION is incremented, explain in plain Arabic what changed
export const CONSENT_VERSION_CHANGE_NOTES: Record<string, string> = {
  v1: '',
};

const CONSENT_STORAGE_PREFIX = 'sonia_consent_record_v1_';

export interface StoredConsentRecord {
  uidOrKey: string;
  studentConsentAccepted: boolean;
  parentConsentAccepted: boolean;
  parentConsentAt: string;
  parentConsentVersion: string;
  consentRevokedAt?: string;
  syncedToFirestore: boolean;
}

export function getConsentStorageKey(student: StudentProfile | null, uid?: string | null): string {
  const id = (uid || student?.uid || student?.name || 'local_student').trim().toLowerCase();
  return `${CONSENT_STORAGE_PREFIX}${id.replace(/[^a-z0-9\u0600-\u06ff_-]+/g, '_').slice(0, 64)}`;
}

export function loadLocalConsentRecord(
  student: StudentProfile | null,
  uid?: string | null
): StoredConsentRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(getConsentStorageKey(student, uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredConsentRecord;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveLocalConsentRecord(
  student: StudentProfile | null,
  uid: string | null | undefined,
  rec: StoredConsentRecord
): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getConsentStorageKey(student, uid), JSON.stringify(rec));
  } catch {
    // Non-fatal
  }
}

export function clearLocalConsentRecord(student: StudentProfile | null, uid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(getConsentStorageKey(student, uid));
  } catch {
    // Non-fatal
  }
}

/**
 * Returns true ONLY if both student and parent consented to the current consent version
 * and consent has not been revoked by the owner.
 */
export function isConsentSatisfied(
  student: StudentProfile | null,
  uid?: string | null
): boolean {
  if (!student) return false;
  if (student.consentRevokedAt) return false;

  const local = loadLocalConsentRecord(student, uid);
  const effectiveParent = Boolean(
    student.parentConsentAccepted || (local && local.parentConsentAccepted && !local.consentRevokedAt)
  );
  const effectiveStudent = Boolean(
    student.studentConsentAccepted !== undefined
      ? student.studentConsentAccepted
      : local?.studentConsentAccepted ?? effectiveParent
  );
  const effectiveVersion =
    student.parentConsentVersion || local?.parentConsentVersion || (effectiveParent ? 'v1' : '');

  return Boolean(
    effectiveParent &&
      effectiveStudent &&
      effectiveVersion === CURRENT_CONSENT_VERSION
  );
}

export function getConsentChangeNotice(
  student: StudentProfile | null,
  uid?: string | null
): string | null {
  if (!student) return null;
  if (student.consentRevokedAt) {
    return 'تم إلغاء الموافقة السابقة من إدارة المدرسة — يرجى الموافقة من جديد للمتابعة.';
  }
  const local = loadLocalConsentRecord(student, uid);
  const oldVer = student.parentConsentVersion || local?.parentConsentVersion || '';
  if (oldVer && oldVer !== CURRENT_CONSENT_VERSION) {
    return (
      CONSENT_VERSION_CHANGE_NOTES[CURRENT_CONSENT_VERSION] ||
      `تم تحديث نص الموافقة من النسخة (${oldVer}) إلى (${CURRENT_CONSENT_VERSION}).`
    );
  }
  return null;
}
