import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  FacebookAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  collection,
  collectionGroup,
  query,
  where,
  limit,
  serverTimestamp,
  orderBy,
  Timestamp,
} from 'firebase/firestore';
import {
  getStorage,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
} from 'firebase/storage';
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  getToken,
  type AppCheck,
} from 'firebase/app-check';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const firebaseApp = app;
const configuredDatabaseId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-f84f25b6-9c41-410c-a05d-fec4b9d9b2a6';
export const db = getFirestore(app, configuredDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);

let appCheckInstance: AppCheck | null = null;
let appCheckTried = false;

/**
 * Safely initializes Firebase App Check with reCAPTCHA Enterprise on Spark/Web
 * when VITE_RECAPTCHA_ENTERPRISE_SITE_KEY is configured (no secret key in client).
 */
export function ensureFirebaseAppCheck(): boolean {
  if (appCheckInstance) return true;
  if (appCheckTried || typeof window === 'undefined') return false;
  appCheckTried = true;
  const siteKey = String(
    (firebaseConfig as any).recaptchaSiteKey ||
    import.meta.env?.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY ||
    ''
  ).trim();
  if (!siteKey) return false;
  try {
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(siteKey),
      isTokenAutoRefreshEnabled: true,
    });
    return true;
  } catch {
    return false;
  }
}

export async function checkAppCheckTokenStatus(): Promise<string> {
  const ok = ensureFirebaseAppCheck();
  if (!appCheckInstance || !ok) {
    return 'App Check: تعذر تهيئة ReCaptcha Enterprise (مفتاح Site Key مفقود)';
  }
  try {
    const tokenResult = await getToken(appCheckInstance, false);
    if (tokenResult && tokenResult.token) {
      return 'App Check: نجح الحصول على التوكن ✅';
    }
    return 'App Check: فشل الحصول على التوكن (فارغ)';
  } catch (err: any) {
    return `App Check خطأ: ${err?.message || err}`;
  }
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

const schoolDriveProvider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  schoolDriveProvider.addScope(scope);
}
schoolDriveProvider.setCustomParameters({
  prompt: 'select_account consent',
  login_hint: 'soniaalmodaresa@gmail.com',
});

// In-memory cache ONLY (never localStorage or sessionStorage)
let cachedDriveAccessToken: string | null = null;
let cachedDriveEmail: string | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user || user.email?.toLowerCase() !== 'soniaalmodaresa@gmail.com') {
    cachedDriveAccessToken = null;
    cachedDriveEmail = null;
  }
});

export function getDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function getCachedDriveEmail(): string | null {
  return cachedDriveEmail;
}

export function clearDriveAccessToken(): void {
  cachedDriveAccessToken = null;
  cachedDriveEmail = null;
}

export async function connectSchoolGoogleDrive(): Promise<{
  user: User;
  accessToken: string;
}> {
  const result = await signInWithPopup(auth, schoolDriveProvider);
  const email = (result.user.email || '').trim().toLowerCase();
  if (email !== 'soniaalmodaresa@gmail.com') {
    cachedDriveAccessToken = null;
    cachedDriveEmail = null;
    throw new Error(
      `تم اختيار حساب غير مصرح به (${result.user.email || 'غير معروف'}). يجب ربط حساب المدرسة الرسمي soniaalmodaresa@gmail.com فقط، وليس الحساب الشخصي.`
    );
  }
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error(
      'لم يرسل Google رمز صلاحية Drive (Access Token). تأكد من الموافقة على إذن Google Drive لحساب soniaalmodaresa@gmail.com وأعد المحاولة.'
    );
  }
  cachedDriveAccessToken = credential.accessToken;
  cachedDriveEmail = email;
  return { user: result.user, accessToken: credential.accessToken };
}

export const facebookProvider = new FacebookAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission denied on test/connection is expected under default-deny rules;
    // it proves the server IS reachable!
    return true;
  }
}

export {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  collection,
  collectionGroup,
  query,
  where,
  limit,
  orderBy,
  serverTimestamp,
  Timestamp,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  GoogleAuthProvider,
};
export type { User };
