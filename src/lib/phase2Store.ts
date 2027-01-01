import {
  DailyChallengeState,
  DictationEntry,
  LessonMasteryItem,
  LessonResumeState,
  MistakeNotebookEntry,
  OwnerCorrection,
  PlacementTestResult,
  SafetyAlertEntry,
  SoniaUtteranceLog,
  SubjectId,
} from '../types';

const KEYS = {
  mistakes: 'sonia_p2_mistakes',
  placements: 'sonia_p2_placements',
  lessonMastery: 'sonia_p2_lesson_mastery',
  dictations: 'sonia_p2_dictations',
  ownerCorrections: 'sonia_p2_owner_corrections',
  utterances: 'sonia_p2_utterances',
  safetyAlerts: 'sonia_p2_safety_alerts',
  dailyChallenge: 'sonia_p2_daily_challenge',
  resumeState: 'sonia_p2_resume_state',
};

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

export const loadLocalMistakes = () => readJson<MistakeNotebookEntry[]>(KEYS.mistakes, []);
export const saveLocalMistakes = (rows: MistakeNotebookEntry[]) =>
  writeJson(KEYS.mistakes, rows.slice(0, 200));

export const loadLocalPlacements = () => readJson<PlacementTestResult[]>(KEYS.placements, []);
export const saveLocalPlacements = (rows: PlacementTestResult[]) =>
  writeJson(KEYS.placements, rows.slice(0, 20));

export const loadLocalLessonMastery = () => readJson<LessonMasteryItem[]>(KEYS.lessonMastery, []);
export const saveLocalLessonMastery = (rows: LessonMasteryItem[]) =>
  writeJson(KEYS.lessonMastery, rows.slice(0, 300));

export const loadLocalDictations = () => readJson<DictationEntry[]>(KEYS.dictations, []);
export const saveLocalDictations = (rows: DictationEntry[]) =>
  writeJson(KEYS.dictations, rows.slice(0, 120));

export const loadLocalOwnerCorrections = () =>
  readJson<OwnerCorrection[]>(KEYS.ownerCorrections, []);
export const saveLocalOwnerCorrections = (rows: OwnerCorrection[]) =>
  writeJson(KEYS.ownerCorrections, rows.slice(0, 200));

export const loadLocalUtterances = () => readJson<SoniaUtteranceLog[]>(KEYS.utterances, []);
export const saveLocalUtterances = (rows: SoniaUtteranceLog[]) =>
  writeJson(KEYS.utterances, rows.slice(0, 80));

export function appendLocalUtterance(entry: SoniaUtteranceLog): SoniaUtteranceLog[] {
  const next = [entry, ...loadLocalUtterances()].slice(0, 80);
  saveLocalUtterances(next);
  return next;
}

export const loadLocalSafetyAlerts = () => readJson<SafetyAlertEntry[]>(KEYS.safetyAlerts, []);
export const saveLocalSafetyAlerts = (rows: SafetyAlertEntry[]) =>
  writeJson(KEYS.safetyAlerts, rows.slice(0, 60));

export const loadLocalDailyChallenge = () =>
  readJson<DailyChallengeState | null>(KEYS.dailyChallenge, null);
export const saveLocalDailyChallenge = (value: DailyChallengeState | null) => {
  if (!value) {
    try {
      localStorage.removeItem(KEYS.dailyChallenge);
    } catch {}
    return;
  }
  writeJson(KEYS.dailyChallenge, value);
};

export function saveLessonResumeState(state: LessonResumeState): void {
  const map = readJson<Record<string, LessonResumeState>>(KEYS.resumeState, {});
  map[state.subjectId] = state;
  writeJson(KEYS.resumeState, map);
}

export function loadLessonResumeState(subjectId: SubjectId): LessonResumeState | null {
  const map = readJson<Record<string, LessonResumeState>>(KEYS.resumeState, {});
  return map[subjectId] || null;
}

export function clearPhase2LocalData(): void {
  if (typeof window === 'undefined') return;
  for (const k of Object.values(KEYS)) {
    try {
      localStorage.removeItem(k);
    } catch {}
  }
}
