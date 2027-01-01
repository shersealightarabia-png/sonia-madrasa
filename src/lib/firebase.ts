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

export const SCHOOL_OWNER_EMAIL = 'soniaalmodaresa@gmail.com';
export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

const DRIVE_SESSION_STORAGE_KEY = 'sonia_school_drive_session_v1';
const DEFAULT_DRIVE_TOKEN_TTL_MS = 52 * 60 * 1000; // Refresh proactively before 60m Google expiry

export interface PersistedDriveSession {
  email: string;
  connected: boolean;
  manuallyDisconnected: boolean;
  accessToken?: string;
  expiresAt?: number;
  quota?: {
    email: string;
    displayName?: string;
    limitBytes: number;
    usageBytes: number;
    freeBytes: number;
    isSchoolAccount: boolean;
  };
}

function readPersistedDriveSession(): PersistedDriveSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(DRIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedDriveSession;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

function writePersistedDriveSession(next: PersistedDriveSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!next) {
      localStorage.removeItem(DRIVE_SESSION_STORAGE_KEY);
    } else {
      localStorage.setItem(DRIVE_SESSION_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {}
}

let cachedDriveAccessToken: string | null = null;
let cachedDriveEmail: string | null = null;
let cachedDriveExpiresAt = 0;

// Hydrate cached token/email immediately on startup so reloads preserve connected state without prompting
(() => {
  const saved = readPersistedDriveSession();
  if (
    saved &&
    saved.connected &&
    !saved.manuallyDisconnected &&
    saved.email?.toLowerCase() === SCHOOL_OWNER_EMAIL &&
    saved.accessToken &&
    Number(saved.expiresAt || 0) > Date.now() + 30_000
  ) {
    cachedDriveAccessToken = saved.accessToken;
    cachedDriveEmail = SCHOOL_OWNER_EMAIL;
    cachedDriveExpiresAt = Number(saved.expiresAt || 0);
  }
})();

let authSawSignedInUser = false;

onAuthStateChanged(auth, (user) => {
  if (user) {
    authSawSignedInUser = true;
    if (user.email?.toLowerCase() !== SCHOOL_OWNER_EMAIL) {
      // Account changed away from school owner -> clear Drive linkage cleanly
      cachedDriveAccessToken = null;
      cachedDriveEmail = null;
      cachedDriveExpiresAt = 0;
      writePersistedDriveSession(null);
    }
  } else if (authSawSignedInUser) {
    // Explicit sign-out (not initial pre-hydration null)
    cachedDriveAccessToken = null;
    cachedDriveEmail = null;
    cachedDriveExpiresAt = 0;
    writePersistedDriveSession(null);
  }
});

export function getStoredDriveSessionMeta(): PersistedDriveSession | null {
  return readPersistedDriveSession();
}

export function saveDriveSessionQuota(quota: PersistedDriveSession['quota']): void {
  if (!quota || quota.email.toLowerCase() !== SCHOOL_OWNER_EMAIL) return;
  const prev = readPersistedDriveSession();
  writePersistedDriveSession({
    email: SCHOOL_OWNER_EMAIL,
    connected: true,
    manuallyDisconnected: false,
    accessToken: cachedDriveAccessToken || prev?.accessToken,
    expiresAt: cachedDriveExpiresAt || prev?.expiresAt,
    quota,
  });
}

export function getDriveAccessToken(): string | null {
  if (cachedDriveAccessToken && cachedDriveExpiresAt > Date.now() + 15_000) {
    return cachedDriveAccessToken;
  }
  const saved = readPersistedDriveSession();
  if (
    saved &&
    saved.connected &&
    !saved.manuallyDisconnected &&
    saved.email?.toLowerCase() === SCHOOL_OWNER_EMAIL &&
    saved.accessToken &&
    Number(saved.expiresAt || 0) > Date.now() + 15_000
  ) {
    cachedDriveAccessToken = saved.accessToken;
    cachedDriveEmail = SCHOOL_OWNER_EMAIL;
    cachedDriveExpiresAt = Number(saved.expiresAt || 0);
    return cachedDriveAccessToken;
  }
  return null;
}

export function getDriveTokenExpiresAt(): number {
  if (cachedDriveExpiresAt > 0) return cachedDriveExpiresAt;
  return Number(readPersistedDriveSession()?.expiresAt || 0);
}

export function getCachedDriveEmail(): string | null {
  return cachedDriveEmail || readPersistedDriveSession()?.email || null;
}

/**
 * Clears active access token (e.g. on 401 or manual disconnect).
 * When `manualDisconnect === true`, marks manuallyDisconnected so auto-refresh won't reconnect automatically.
 */
export function clearDriveAccessToken(manualDisconnect = false): void {
  cachedDriveAccessToken = null;
  cachedDriveEmail = null;
  cachedDriveExpiresAt = 0;
  if (manualDisconnect) {
    writePersistedDriveSession({
      email: SCHOOL_OWNER_EMAIL,
      connected: false,
      manuallyDisconnected: true,
    });
  } else {
    const prev = readPersistedDriveSession();
    if (prev && prev.connected && !prev.manuallyDisconnected) {
      writePersistedDriveSession({
        ...prev,
        accessToken: undefined,
        expiresAt: 0,
      });
    }
  }
}

let gisScriptPromise: Promise<boolean> | null = null;
function loadGoogleIdentityScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  const g = (window as any).google;
  if (g?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve(true);
  }
  if (gisScriptPromise) return gisScriptPromise;

  gisScriptPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    const timer = window.setTimeout(() => resolve(false), 6000);
    const done = (ok: boolean) => {
      window.clearTimeout(timer);
      resolve(ok);
    };
    if (existing) {
      const check = window.setInterval(() => {
        if ((window as any).google?.accounts?.oauth2?.initTokenClient) {
          window.clearInterval(check);
          done(true);
        }
      }, 100);
      window.setTimeout(() => {
        window.clearInterval(check);
        done(Boolean((window as any).google?.accounts?.oauth2?.initTokenClient));
      }, 4000);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => done(Boolean((window as any).google?.accounts?.oauth2?.initTokenClient));
    script.onerror = () => done(false);
    document.head.appendChild(script);
  });
  return gisScriptPromise;
}

let inFlightSilentRefresh: Promise<{ ok: boolean; accessToken?: string; reasonArabic?: string }> | null = null;

/**
 * Attempts a completely silent background OAuth token renewal for soniaalmodaresa@gmail.com
 * without showing popups or asking the owner to re-approve permissions.
 */
export async function refreshDriveTokenSilently(): Promise<{
  ok: boolean;
  accessToken?: string;
  reasonArabic?: string;
}> {
  if (inFlightSilentRefresh) return inFlightSilentRefresh;

  inFlightSilentRefresh = (async () => {
    const saved = readPersistedDriveSession();
    if (saved?.manuallyDisconnected) {
      return { ok: false, reasonArabic: 'تم فصل Google Drive يدوياً.' };
    }
    const clientId = String((firebaseConfig as any).oAuthClientId || '').trim();
    if (!clientId) {
      return {
        ok: false,
        reasonArabic: 'تعذر التجديد التلقائي لعدم توفر معرّف OAuth Client ID في الإعدادات.',
      };
    }

    const loaded = await loadGoogleIdentityScript();
    const oauth2 = (window as any)?.google?.accounts?.oauth2;
    if (!loaded || !oauth2?.initTokenClient) {
      return {
        ok: false,
        reasonArabic:
          'تعذر تحميل خدمة التجديد التلقائي من Google (تحقق من الاتصال بالإنترنت أو أدوات حجب المتصفح).',
      };
    }

    return new Promise<{ ok: boolean; accessToken?: string; reasonArabic?: string }>((resolve) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({
          ok: false,
          reasonArabic:
            'انتهت مهلة التجديد الصامت لرمز Google Drive في الخلفية — اضغطي «تجديد اتصال Drive» مرة واحدة.',
        });
      }, 6500);

      try {
        const client = oauth2.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPES.join(' '),
          hint: SCHOOL_OWNER_EMAIL,
          prompt: 'none',
          callback: (resp: any) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            if (resp?.access_token) {
              const ttlSec = Math.max(300, Number(resp.expires_in) || 3500);
              const expAt = Date.now() + Math.max(180_000, (ttlSec - 120) * 1000);
              cachedDriveAccessToken = resp.access_token;
              cachedDriveEmail = SCHOOL_OWNER_EMAIL;
              cachedDriveExpiresAt = expAt;
              const prev = readPersistedDriveSession();
              writePersistedDriveSession({
                email: SCHOOL_OWNER_EMAIL,
                connected: true,
                manuallyDisconnected: false,
                accessToken: resp.access_token,
                expiresAt: expAt,
                quota: prev?.quota,
              });
              resolve({ ok: true, accessToken: resp.access_token });
              return;
            }
            const errCode = String(resp?.error || resp?.type || 'silent_refresh_failed');
            resolve({
              ok: false,
              reasonArabic:
                errCode === 'interaction_required' || errCode === 'consent_required' || errCode === 'login_required'
                  ? `انتهت جلسة Google المؤقتة (${errCode}) وطلب المتصفح تأكيداً يدوياً — اضغطي «تجديد اتصال Drive» مرة واحدة.`
                  : `تعذر تجديد رمز Google Drive تلقائياً (${errCode}) — اضغطي «تجديد اتصال Drive» للمتابعة.`,
            });
          },
          error_callback: (err: any) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            const code = String(err?.type || err?.message || 'popup_blocked');
            resolve({
              ok: false,
              reasonArabic: `منع متصفح الهاتف التجديد الخفي لـ Drive (${code}) — اضغطي «تجديد اتصال Drive» مرة واحدة.`,
            });
          },
        });
        client.requestAccessToken({ prompt: 'none', hint: SCHOOL_OWNER_EMAIL });
      } catch (err: any) {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve({
            ok: false,
            reasonArabic: `تعذر التجديد الصامت لـ Google Drive (${err?.message || 'error'}).`,
          });
        }
      }
    });
  })().finally(() => {
    inFlightSilentRefresh = null;
  });

  return inFlightSilentRefresh;
}

export async function connectSchoolGoogleDrive(opts?: { forceConsent?: boolean }): Promise<{
  user: User;
  accessToken: string;
}> {
  const saved = readPersistedDriveSession();
  const provider = new GoogleAuthProvider();
  for (const scope of DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  const needConsent = Boolean(opts?.forceConsent || !saved?.connected || saved?.manuallyDisconnected);
  provider.setCustomParameters({
    prompt: needConsent ? 'select_account consent' : 'select_account',
    login_hint: SCHOOL_OWNER_EMAIL,
  });

  try {
    const result = await signInWithPopup(auth, provider);
    const email = (result.user.email || '').trim().toLowerCase();
    if (email !== SCHOOL_OWNER_EMAIL) {
      clearDriveAccessToken(true);
      throw new Error(
        `تم اختيار حساب غير مصرح به (${result.user.email || 'غير معروف'}). يجب ربط حساب المدرسة الرسمي ${SCHOOL_OWNER_EMAIL} فقط، وليس الحساب الشخصي.`
      );
    }
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        `لم يرسل Google رمز صلاحية Drive (Access Token). تأكد من الموافقة على إذن Google Drive لحساب ${SCHOOL_OWNER_EMAIL} وأعد المحاولة.`
      );
    }
    const expAt = Date.now() + DEFAULT_DRIVE_TOKEN_TTL_MS;
    cachedDriveAccessToken = credential.accessToken;
    cachedDriveEmail = email;
    cachedDriveExpiresAt = expAt;
    writePersistedDriveSession({
      email: SCHOOL_OWNER_EMAIL,
      connected: true,
      manuallyDisconnected: false,
      accessToken: credential.accessToken,
      expiresAt: expAt,
      quota: saved?.quota,
    });
    return { user: result.user, accessToken: credential.accessToken };
  } catch (err: any) {
    const code = err?.code || '';
    const msg = err?.message || '';
    const currentHost = typeof window !== 'undefined' ? window.location.host : 'railway.app';
    if (code === 'auth/unauthorized-domain' || /origin_mismatch|unauthorized_client|redirect_uri_mismatch/i.test(msg)) {
      throw new Error(
        `خطأ Origin Mismatch: نطاق النشر (${currentHost}) غير مصرح به في Firebase Auth. أضف النطاق في إعدادات Firebase Console > Authentication > Authorized domains أو استخدم الرمز المباشر.`
      );
    }
    throw err;
  }
}

export function saveManualDriveAccessToken(token: string): { email: string; accessToken: string } {
  const clean = token.trim();
  if (!clean) throw new Error('الرمز فارغ.');
  const expAt = Date.now() + DEFAULT_DRIVE_TOKEN_TTL_MS;
  cachedDriveAccessToken = clean;
  cachedDriveEmail = SCHOOL_OWNER_EMAIL;
  cachedDriveExpiresAt = expAt;
  writePersistedDriveSession({
    email: SCHOOL_OWNER_EMAIL,
    connected: true,
    manuallyDisconnected: false,
    accessToken: clean,
    expiresAt: expAt,
  });
  return { email: SCHOOL_OWNER_EMAIL, accessToken: clean };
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
