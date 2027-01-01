import { UploadSessionRecord } from '../types';

const DB_NAME = 'sonia_upload_sessions_v1';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';

function openUploadSessionsDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'sessionId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed opening upload sessions DB'));
  });
}

export async function saveUploadSessionLocal(record: UploadSessionRecord): Promise<void> {
  try {
    const db = await openUploadSessionsDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('saveUploadSessionLocal skipped:', err);
  }
}

export async function loadAllUploadSessionsLocal(): Promise<UploadSessionRecord[]> {
  try {
    const db = await openUploadSessionsDB();
    const rows = await new Promise<UploadSessionRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as UploadSessionRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function deleteUploadSessionLocal(sessionId: string): Promise<void> {
  try {
    const db = await openUploadSessionsDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(sessionId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('deleteUploadSessionLocal skipped:', err);
  }
}
