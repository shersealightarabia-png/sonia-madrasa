import { CurriculumFileRecord } from '../types';
import { IndexedPageChunk, splitFileIntoPages } from './arabicSearch';

const DB_NAME = 'sonia_offline_library_v1';
const DB_VERSION = 1;
const FILES_STORE = 'files';
const PAGES_STORE = 'pages';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB غير مدعوم في هذه البيئة'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FILES_STORE)) {
        const fs = db.createObjectStore(FILES_STORE, { keyPath: 'id' });
        fs.createIndex('by_subject', 'subjectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(PAGES_STORE)) {
        const ps = db.createObjectStore(PAGES_STORE, { keyPath: 'key' });
        ps.createIndex('by_subject', 'subjectId', { unique: false });
        ps.createIndex('by_file', 'fileId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('تعذر فتح قاعدة البيانات المحلية'));
  });
}

/**
 * Sync the full curriculum files list + page-by-page search index into IndexedDB
 * so students can search offline inside every downloaded file on phone/tablet.
 */
export async function syncOfflineFiles(files: CurriculumFileRecord[]): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([FILES_STORE, PAGES_STORE], 'readwrite');
      const filesStore = tx.objectStore(FILES_STORE);
      const pagesStore = tx.objectStore(PAGES_STORE);

      filesStore.clear();
      pagesStore.clear();

      for (const file of files) {
        filesStore.put(file);
        const pages = splitFileIntoPages(file);
        for (const p of pages) {
          pagesStore.put({ ...p, key: `${p.fileId}_p${p.pageNumber}` });
        }
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Gracefully skip if browser disables IndexedDB (e.g. strict private mode)
  }
}

export async function loadOfflineFiles(): Promise<CurriculumFileRecord[]> {
  try {
    const db = await openDB();
    const rows = await new Promise<CurriculumFileRecord[]>((resolve, reject) => {
      const tx = db.transaction(FILES_STORE, 'readonly');
      const req = tx.objectStore(FILES_STORE).getAll();
      req.onsuccess = () => resolve((req.result as CurriculumFileRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows;
  } catch {
    return [];
  }
}

export async function getOfflinePageCountForSubject(subjectId: string): Promise<number> {
  try {
    const db = await openDB();
    const count = await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(PAGES_STORE, 'readonly');
      const index = tx.objectStore(PAGES_STORE).index('by_subject');
      const req = index.count(subjectId);
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return count;
  } catch {
    return 0;
  }
}

export async function loadOfflinePagesForSubject(subjectId: string): Promise<IndexedPageChunk[]> {
  try {
    const db = await openDB();
    const rows = await new Promise<IndexedPageChunk[]>((resolve, reject) => {
      const tx = db.transaction(PAGES_STORE, 'readonly');
      const index = tx.objectStore(PAGES_STORE).index('by_subject');
      const req = index.getAll(subjectId);
      req.onsuccess = () => resolve((req.result as IndexedPageChunk[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows;
  } catch {
    return [];
  }
}

/**
 * Save/merge a specific subject or term subset of curriculum files into IndexedDB
 * (plus Cache API for real downloadable PDFs) so students can use them completely offline.
 */
export async function saveOfflineSubjectFiles(
  filesToSave: CurriculumFileRecord[]
): Promise<{ savedFiles: number; savedPages: number; cachedBlobs: number }> {
  let savedPages = 0;
  let cachedBlobs = 0;
  if (filesToSave.length === 0) return { savedFiles: 0, savedPages: 0, cachedBlobs: 0 };

  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([FILES_STORE, PAGES_STORE], 'readwrite');
    const filesStore = tx.objectStore(FILES_STORE);
    const pagesStore = tx.objectStore(PAGES_STORE);

    for (const file of filesToSave) {
      filesStore.put(file);
      const pages = splitFileIntoPages(file);
      savedPages += pages.length;
      for (const p of pages) {
        pagesStore.put({ ...p, key: `${p.fileId}_p${p.pageNumber}` });
      }
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open('sonia-student-files-v1');
      for (const file of filesToSave) {
        if (file.downloadUrl && /^https?:\/\//i.test(file.downloadUrl)) {
          try {
            const resp = await fetch(file.downloadUrl, { mode: 'cors' });
            if (resp.ok) {
              await cache.put(file.downloadUrl, resp);
              cachedBlobs += 1;
            }
          } catch {
            // CORS or offline blob download skipped safely — text/pages are already saved in IndexedDB
          }
        }
      }
    } catch {
      // Cache API unavailable
    }
  }

  return { savedFiles: filesToSave.length, savedPages, cachedBlobs };
}

