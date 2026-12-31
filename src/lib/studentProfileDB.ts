import { AnswerRecord, SkillMastery } from '../types';

const DB_NAME = 'sonia_student_profile_v1';
const DB_VERSION = 1;
const ANSWERS_STORE = 'answers';
const SKILLS_STORE = 'skills';
const SYNC_QUEUE_STORE = 'sync_queue';

export interface SyncQueueItem {
  id: string;
  kind: 'answer' | 'skill';
  docId: string;
  payload: Record<string, any>;
  createdAt: string;
}

function openStudentDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB غير متاح'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ANSWERS_STORE)) {
        const as = db.createObjectStore(ANSWERS_STORE, { keyPath: 'id' });
        as.createIndex('by_subject', 'subjectId', { unique: false });
        as.createIndex('by_skill', 'skillKey', { unique: false });
      }
      if (!db.objectStoreNames.contains(SKILLS_STORE)) {
        const ss = db.createObjectStore(SKILLS_STORE, { keyPath: 'skillKey' });
        ss.createIndex('by_subject', 'subjectId', { unique: false });
        ss.createIndex('by_level', 'level', { unique: false });
      }
      if (!db.objectStoreNames.contains(SYNC_QUEUE_STORE)) {
        db.createObjectStore(SYNC_QUEUE_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('تعذر فتح ملف الطالب المحلي'));
  });
}

// Memory/localStorage fallback for environments without IndexedDB (e.g. strict private mode / Node tests)
const LS_ANSWERS_KEY = 'sonia_v2_answers_fallback';
const LS_SKILLS_KEY = 'sonia_v2_skills_fallback';
const LS_QUEUE_KEY = 'sonia_v2_sync_queue_fallback';

function readLS<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLS<T>(key: string, value: T): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export async function saveAnswerLocally(record: AnswerRecord): Promise<void> {
  try {
    const db = await openStudentDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([ANSWERS_STORE], 'readwrite');
      tx.objectStore(ANSWERS_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const list = readLS<AnswerRecord[]>(LS_ANSWERS_KEY, []);
    const next = [record, ...list.filter((a) => a.id !== record.id)].slice(0, 500);
    writeLS(LS_ANSWERS_KEY, next);
  }
}

export async function saveSkillLocally(skill: SkillMastery): Promise<void> {
  try {
    const db = await openStudentDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([SKILLS_STORE], 'readwrite');
      tx.objectStore(SKILLS_STORE).put(skill);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const list = readLS<SkillMastery[]>(LS_SKILLS_KEY, []);
    const next = [skill, ...list.filter((s) => s.skillKey !== skill.skillKey)];
    writeLS(LS_SKILLS_KEY, next);
  }
}

export async function loadAllLocalAnswers(): Promise<AnswerRecord[]> {
  try {
    const db = await openStudentDB();
    const rows = await new Promise<AnswerRecord[]>((resolve, reject) => {
      const tx = db.transaction([ANSWERS_STORE], 'readonly');
      const req = tx.objectStore(ANSWERS_STORE).getAll();
      req.onsuccess = () => resolve((req.result as AnswerRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch {
    return readLS<AnswerRecord[]>(LS_ANSWERS_KEY, []);
  }
}

export async function loadAllLocalSkills(): Promise<SkillMastery[]> {
  try {
    const db = await openStudentDB();
    const rows = await new Promise<SkillMastery[]>((resolve, reject) => {
      const tx = db.transaction([SKILLS_STORE], 'readonly');
      const req = tx.objectStore(SKILLS_STORE).getAll();
      req.onsuccess = () => resolve((req.result as SkillMastery[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows;
  } catch {
    return readLS<SkillMastery[]>(LS_SKILLS_KEY, []);
  }
}

export async function enqueueSyncItem(item: SyncQueueItem): Promise<void> {
  try {
    const db = await openStudentDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([SYNC_QUEUE_STORE], 'readwrite');
      tx.objectStore(SYNC_QUEUE_STORE).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const list = readLS<SyncQueueItem[]>(LS_QUEUE_KEY, []);
    const next = [...list.filter((q) => q.id !== item.id), item];
    writeLS(LS_QUEUE_KEY, next);
  }
}

export async function loadPendingSyncQueue(): Promise<SyncQueueItem[]> {
  try {
    const db = await openStudentDB();
    const rows = await new Promise<SyncQueueItem[]>((resolve, reject) => {
      const tx = db.transaction([SYNC_QUEUE_STORE], 'readonly');
      const req = tx.objectStore(SYNC_QUEUE_STORE).getAll();
      req.onsuccess = () => resolve((req.result as SyncQueueItem[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows;
  } catch {
    return readLS<SyncQueueItem[]>(LS_QUEUE_KEY, []);
  }
}

export async function removeSyncQueueItem(id: string): Promise<void> {
  try {
    const db = await openStudentDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([SYNC_QUEUE_STORE], 'readwrite');
      tx.objectStore(SYNC_QUEUE_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const list = readLS<SyncQueueItem[]>(LS_QUEUE_KEY, []);
    writeLS(
      LS_QUEUE_KEY,
      list.filter((q) => q.id !== id)
    );
  }
}

export async function bulkCacheRemoteProfileData(
  answers: AnswerRecord[],
  skills: SkillMastery[]
): Promise<void> {
  try {
    const db = await openStudentDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([ANSWERS_STORE, SKILLS_STORE], 'readwrite');
      const aStore = tx.objectStore(ANSWERS_STORE);
      const sStore = tx.objectStore(SKILLS_STORE);
      for (const a of answers) aStore.put(a);
      for (const s of skills) sStore.put(s);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    if (answers.length) writeLS(LS_ANSWERS_KEY, answers.slice(0, 500));
    if (skills.length) writeLS(LS_SKILLS_KEY, skills);
  }
}

export async function markAnswerSyncedLocally(answerId: string): Promise<void> {
  const all = await loadAllLocalAnswers();
  const target = all.find((a) => a.id === answerId);
  if (target) {
    await saveAnswerLocally({ ...target, syncedToFirestore: true });
  }
}

export async function markSkillSyncedLocally(skillKey: string): Promise<void> {
  const all = await loadAllLocalSkills();
  const target = all.find((s) => s.skillKey === skillKey);
  if (target) {
    await saveSkillLocally({ ...target, syncedToFirestore: true });
  }
}
