import React, { useState, useEffect, useCallback } from 'react';
import { X, Download, Smartphone } from 'lucide-react';
import {
  StudentProfile,
  SubjectId,
  SubjectProgress,
  CurriculumFileRecord,
  CurriculumFileType,
  EducationGrade,
  EducationStage,
  PendingReviewLibraryItem,
  DriveQuotaInfo,
  AddCurriculumFileResult,
  IngestStageProgress,
  LibraryBackupPayload,
  LessonPageContext,
  QuizAttempt,
  HomeworkItem,
  PronunciationLog,
  SessionReport,
  AnswerRecord,
  SkillMastery,
  ScreenRoute,
  OfficeTab,
  UploadSessionRecord,
  UploadSessionClassification,
  MistakeNotebookEntry,
  PlacementTestResult,
  LessonMasteryItem,
  DictationEntry,
  OwnerCorrection,
  SoniaUtteranceLog,
  SafetyAlertEntry,
  DailyChallengeState,
  QuotaStatus,
  IndexedBookPage,
  AutoPipelineState,
  SchoolDriveFileItem,
} from './types';
import { ParentConsentGate } from './components/Phase2LearningHub';
import { StudentConsentRow } from './components/OwnerConsentManager';
import {
  CURRENT_CONSENT_VERSION,
  getConsentChangeNotice,
  isConsentSatisfied,
  loadLocalConsentRecord,
  saveLocalConsentRecord,
} from './lib/consentConfig';
import {
  appendLocalUtterance,
  clearPhase2LocalData,
  loadLocalDailyChallenge,
  loadLocalDictations,
  loadLocalLessonMastery,
  loadLocalMistakes,
  loadLocalOwnerCorrections,
  loadLocalPlacements,
  loadLocalSafetyAlerts,
  loadLocalUtterances,
  saveLocalDailyChallenge,
  saveLocalDictations,
  saveLocalLessonMastery,
  saveLocalMistakes,
  saveLocalOwnerCorrections,
  saveLocalPlacements,
  saveLocalSafetyAlerts,
} from './lib/phase2Store';
import { createOrUpdateMistake, getDueMistakes } from './lib/soniaTeachingEngine';
import {
  CURRICULUM_PLAN_SLOTS,
  createInitialProgress,
  getStageForGrade,
  getSubjectById,
  normalizeCanonicalFileType,
} from './data/curriculumData';
import { usePWAInstall } from './hooks/usePWAInstall';
import { unlockAudioPlayback } from './lib/audioUnlock';
import {
  requestIndexBookBatch,
  requestQuotaStatus,
  resolveBackendBaseUrl,
  wakeUpSoniaBackend,
} from './lib/koreVoiceClient';
import { splitFileIntoPages } from './lib/arabicSearch';
import { listUniqueLessonsFromPages } from './lib/lessonConductor';
import { MicAcquireResult, requestMicStreamOnGesture } from './lib/micPermission';
import { loadOfflineFiles, syncOfflineFiles } from './lib/offlineSearchDB';
import {
  saveUploadSessionLocal,
  loadAllUploadSessionsLocal,
  deleteUploadSessionLocal,
} from './lib/uploadManagerDB';
import {
  saveAnswerLocally,
  saveSkillLocally,
  loadAllLocalAnswers,
  loadAllLocalSkills,
  enqueueSyncItem,
  loadPendingSyncQueue,
  removeSyncQueueItem,
  bulkCacheRemoteProfileData,
  markAnswerSyncedLocally,
  markSkillSyncedLocally,
} from './lib/studentProfileDB';
import {
  computeStarsFromPercent,
  evaluateEarnedBadges,
  updateSkillMastery,
} from './lib/adaptiveEngine';
import { RegistrationScreen } from './components/RegistrationScreen';
import { AccountScreen } from './components/AccountScreen';
import { Classroom } from './components/Classroom';
import { TeacherOffice } from './components/TeacherOffice';
import { StudentSubjectsDownloads } from './components/StudentSubjectsDownloads';
import { BottomDock, DockTarget } from './components/BottomDock';
import { ReclassifyPendingResult, StickyUploadStatusBar } from './components/UploadQueuePanel';
import {
  auth,
  db,
  googleProvider,
  facebookProvider,
  connectSchoolGoogleDrive,
  saveManualDriveAccessToken,
  getDriveAccessToken,
  getDriveTokenExpiresAt,
  getStoredDriveSessionMeta,
  saveDriveSessionQuota,
  refreshDriveTokenSilently,
  clearDriveAccessToken,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  testConnection,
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
  serverTimestamp,
  OperationType,
  handleFirestoreError,
  User,
} from './lib/firebase';
import {
  SCHOOL_DRIVE_EMAIL,
  getDriveAccountAndQuota,
  ensureOrganizedLibraryFolder,
  uploadFileToDriveFolder,
  moveDriveFileToFolder,
  deleteDriveFile,
  saveBackupFileToDrive,
  downloadDriveFileHeadSlice,
  listSchoolLibraryDriveFiles,
  formatBytesArabic,
  DriveAuthExpiredError,
  isUploadPausedError,
  UploadPausedError,
} from './lib/googleDriveClient';
import {
  buildUnifiedLibraryLedger,
  isTrueOwnerDecision,
  loadPersistedPipelineState,
  pickNextPriorityBooksToIndex,
  savePersistedPipelineState,
} from './lib/unifiedLibrary';
import {
  computeFileSha256,
  extractCoverImageAndHeadSlice,
  callServerClassifyFirstPage,
  FileHandleLostError,
  isFileHandleLostError,
  verifyFileReadable,
  isUploadCancelledError,
  UploadCancelledError,
} from './lib/pdfFirstPages';
import {
  classifyCurriculumFile,
  mergeThreeSourceClassification,
  ServerFirstPageClassificationResponse,
} from './lib/curriculumClassifier';

const STORAGE_KEYS = {
  profile: 'sonia_v2_profile',
  progress: 'sonia_v2_progress',
  files: 'sonia_v2_files',
  pendingReviews: 'sonia_v2_pending_reviews',
  quizzes: 'sonia_v2_quizzes',
  homework: 'sonia_v2_homework',
  pronunciation: 'sonia_v2_pron',
  reports: 'sonia_v2_reports',
};

const OWNER_EMAIL = 'soniaalmodaresa@gmail.com';

function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function defaultProfile(name: string, uid?: string, authProvider: 'google' | 'facebook' | 'local' = 'local'): StudentProfile {
  return {
    uid,
    name,
    age: 14,
    schoolName: '',
    governorate: '',
    grade: 'الصف الثاني الإعدادي',
    educationType: 'حكومي عربي',
    academicYear: '2026 / 2027',
    favoriteSubject: 'arabic',
    weakSubject: 'english',
    totalStars: 0,
    completedQuizzesCount: 0,
    secondStudentName: '',
    secondStudentStars: 0,
    authProvider,
    savedInFirebase: Boolean(uid),
  };
}

export default function App() {
  const { isInstalled, isIOS, install } = usePWAInstall();

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const isOwner = Boolean(
    firebaseUser &&
      firebaseUser.emailVerified &&
      firebaseUser.email?.toLowerCase() === OWNER_EMAIL
  );

  const [student, setStudent] = useState<StudentProfile | null>(() =>
    readLocal<StudentProfile | null>(STORAGE_KEYS.profile, null)
  );
  const [progress, setProgress] = useState<Record<SubjectId, SubjectProgress>>(() =>
    readLocal<Record<SubjectId, SubjectProgress>>(STORAGE_KEYS.progress, createInitialProgress())
  );
  const [curriculumFiles, setCurriculumFiles] = useState<CurriculumFileRecord[]>(() =>
    readLocal<CurriculumFileRecord[]>(STORAGE_KEYS.files, [])
  );
  const [pendingReviews, setPendingReviews] = useState<PendingReviewLibraryItem[]>(() =>
    readLocal<PendingReviewLibraryItem[]>(STORAGE_KEYS.pendingReviews, [])
  );
  const [uploadSessions, setUploadSessions] = useState<UploadSessionRecord[]>([]);
  const [driveFiles, setDriveFiles] = useState<SchoolDriveFileItem[]>([]);
  const [versionStatus, setVersionStatus] = useState<any | null>(null);
  const [testingPage, setTestingPage] = useState(false);
  const [testDiagnosticResult, setTestDiagnosticResult] = useState<any | null>(null);

  useEffect(() => {
    fetch('/api/owner/version-status')
      .then((r) => r.json())
      .then((data) => setVersionStatus(data))
      .catch(() => setVersionStatus({ version: 'v2027.01.01-v7', tools: { ghostscript: true } }));
  }, []);

  const handleTogglePipelineRunning = () => {
    setAutoPipeline((prev) => {
      const nextRunning = !prev.running;
      const nextState = {
        ...prev,
        running: nextRunning,
        stepLabel: nextRunning ? 'الفهرسة التلقائية تعمل' : 'الفهرسة موقوفة مؤقتاً',
        detail: nextRunning ? 'جاري فحص وفهرسة الملفات تباعاً.' : 'تم إيقاف الفهرسة التلقائية بناءً على طلب المالك.',
      };
      savePersistedPipelineState(nextState);
      return nextState;
    });
  };

  const handleRunTestPageDiagnostic = async () => {
    if (testingPage) return;
    setTestingPage(true);
    setTestDiagnosticResult(null);
    try {
      const token = getDriveAccessToken();
      const res = await fetch('/api/owner/test-page-diagnostic', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          fileId: 'malhaq_1_moasser_2prep_t1',
          driveFileId: '',
          bookTitle: 'ملحق 1 المعاصر انجليزي 2ع',
          subjectId: 'english',
          subjectName: 'اللغة الإنجليزية',
          pageNumber: 25,
        }),
      });
      const data = await res.json();
      setTestDiagnosticResult(data);
      if (data.ok) {
        setAutoPipeline((prev) => {
          const next = {
            ...prev,
            stepLabel: 'نجح اختبار صفحة 25 - جاهز لاستئناف الفهرسة',
            detail: `طريقة النجاح: ${data.methodChosen} | حروف النص: ${data.bodyChars} | الزمن: ${Math.round((data.timingMs?.total || 0)/1000)} ث`,
          };
          savePersistedPipelineState(next);
          return next;
        });
      } else {
        setAutoPipeline((prev) => {
          const next = {
            ...prev,
            stepLabel: 'فشل اختبار صفحة 25',
            detail: data.error || 'خطأ غير معروف',
          };
          savePersistedPipelineState(next);
          return next;
        });
      }
    } catch (err: any) {
      setTestDiagnosticResult({ ok: false, error: err?.message || 'خطأ في الاتصال بالخادم' });
    } finally {
      setTestingPage(false);
    }
  };

  const [autoPipeline, setAutoPipeline] = useState<AutoPipelineState>(() =>
    loadPersistedPipelineState()
  );
  const autoPipelineRunningRef = React.useRef(false);
  const autoPipelineSkippedIdsRef = React.useRef<Set<string>>(new Set());
  const autoPipelineMissingScanDoneRef = React.useRef<Set<string>>(new Set());
  const priorityBookIdRef = React.useRef<string | undefined>(undefined);
  const autoPipelineLastScanRef = React.useRef<number>(0);
  const autoPipelineTriggeredForOfficeRef = React.useRef(false);
  const curriculumFilesRef = React.useRef<CurriculumFileRecord[]>(curriculumFiles);
  const pendingReviewsRef = React.useRef<PendingReviewLibraryItem[]>(pendingReviews);
  const [indexingBooks, setIndexingBooks] = useState<Record<string, string>>({});
  const indexPauseSetRef = React.useRef<Set<string>>(new Set());
  const indexRunningRef = React.useRef<Set<string>>(new Set());
  const [driveQuota, setDriveQuota] = useState<DriveQuotaInfo | null>(() => {
    const saved = getStoredDriveSessionMeta();
    if (
      saved?.connected &&
      !saved.manuallyDisconnected &&
      saved.quota?.email?.toLowerCase() === SCHOOL_DRIVE_EMAIL
    ) {
      return saved.quota;
    }
    return null;
  });
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveConnecting, setDriveConnecting] = useState(false);
  const [quizzes, setQuizzes] = useState<QuizAttempt[]>(() =>
    readLocal<QuizAttempt[]>(STORAGE_KEYS.quizzes, [])
  );
  const [homework, setHomework] = useState<HomeworkItem[]>(() =>
    readLocal<HomeworkItem[]>(STORAGE_KEYS.homework, [])
  );
  const [pronunciationLogs, setPronunciationLogs] = useState<PronunciationLog[]>(() =>
    readLocal<PronunciationLog[]>(STORAGE_KEYS.pronunciation, [])
  );
  const [reports, setReports] = useState<SessionReport[]>(() =>
    readLocal<SessionReport[]>(STORAGE_KEYS.reports, [])
  );
  const [parentInboxReports, setParentInboxReports] = useState<SessionReport[]>([]);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);
  const [skills, setSkills] = useState<SkillMastery[]>([]);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);

  // Phase 2 pedagogical & safety state
  const [mistakes, setMistakes] = useState<MistakeNotebookEntry[]>(() => loadLocalMistakes());
  const [placements, setPlacements] = useState<PlacementTestResult[]>(() => loadLocalPlacements());
  const [lessonMastery, setLessonMastery] = useState<LessonMasteryItem[]>(() => loadLocalLessonMastery());
  const [dictations, setDictations] = useState<DictationEntry[]>(() => loadLocalDictations());
  const [ownerCorrections, setOwnerCorrections] = useState<OwnerCorrection[]>(() => loadLocalOwnerCorrections());
  const [utterances, setUtterances] = useState<SoniaUtteranceLog[]>(() => loadLocalUtterances());
  const [safetyAlerts, setSafetyAlerts] = useState<SafetyAlertEntry[]>(() => loadLocalSafetyAlerts());
  const [dailyChallenge, setDailyChallenge] = useState<DailyChallengeState | null>(() => loadLocalDailyChallenge());
  const [quotaStatus, setQuotaStatus] = useState<QuotaStatus | null>(null);

  const [screen, setScreen] = useState<ScreenRoute>(() => (student ? 'account' : 'register'));
  const [navStack, setNavStack] = useState<ScreenRoute[]>([]);
  const [officeTab, setOfficeTab] = useState<OfficeTab>('subjects');
  const [selectedSubjectId, setSelectedSubjectId] = useState<SubjectId>('arabic');
  const [activeLessonPage, setActiveLessonPage] = useState<LessonPageContext | null>(null);
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const micAcquirePromiseRef = React.useRef<Promise<MicAcquireResult> | null>(null);
  const knownFileHashesRef = React.useRef<Map<string, string>>(new Map());
  const uploadSessionsRef = React.useRef<UploadSessionRecord[]>([]);
  const liveUploadFilesRef = React.useRef<Map<string, File>>(new Map());
  const activeUploadCtrlRef = React.useRef<
    Map<string, { abortController: AbortController; pauseRequested: boolean }>
  >(new Map());
  const queueRunnerActiveRef = React.useRef(false);
  const driveQuotaRef = React.useRef<DriveQuotaInfo | null>(driveQuota);
  const driveSilentErrShownRef = React.useRef<string | null>(null);

  useEffect(() => {
    uploadSessionsRef.current = uploadSessions;
  }, [uploadSessions]);

  useEffect(() => {
    driveQuotaRef.current = driveQuota;
  }, [driveQuota]);

  // Trigger getUserMedia + audio unlock + Render pre-wake inside click gesture entering Classroom
  const prepareMicForClassroom = useCallback(() => {
    void unlockAudioPlayback();
    wakeUpSoniaBackend();
    micAcquirePromiseRef.current = requestMicStreamOnGesture();
  }, []);

  // Persist local cache cleanly
  useEffect(() => {
    if (student) localStorage.setItem(STORAGE_KEYS.profile, JSON.stringify(student));
    else localStorage.removeItem(STORAGE_KEYS.profile);
  }, [student]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.progress, JSON.stringify(progress));
  }, [progress]);

  // Hydrate offline files + student learning profile from IndexedDB on startup
  useEffect(() => {
    if (curriculumFiles.length === 0) {
      loadOfflineFiles().then((cached) => {
        if (cached.length > 0) setCurriculumFiles(cached);
      });
    }
    loadAllLocalAnswers().then((rows) => {
      if (rows.length > 0) setAnswers(rows);
    });
    loadAllLocalSkills().then((rows) => {
      if (rows.length > 0) setSkills(rows);
    });
    loadPendingSyncQueue().then((q) => setPendingSyncCount(q.length));
    loadAllUploadSessionsLocal().then((localRows) => {
      if (localRows.length === 0) return;
      const normalized = localRows.map((rec) => {
        const isUnfinished =
          rec.status === 'queued' ||
          rec.status === 'hashing' ||
          rec.status === 'classifying' ||
          rec.status === 'uploading' ||
          rec.status === 'paused' ||
          rec.status === 'saving_card';
        if (isUnfinished && !liveUploadFilesRef.current.has(rec.sessionId)) {
          return {
            ...rec,
            status: 'awaiting_reselect' as const,
            stepLabel: `محتاج إعادة اختيار الملف لإكمال ${rec.percent}%`,
            errorReason: `تم إغلاق الصفحة أو تحديثها — اختار نفس الملف ده تاني (${rec.fileName}) عشان أكمل من ${rec.percent}%.`,
          };
        }
        return rec;
      });
      uploadSessionsRef.current = normalized;
      setUploadSessions(normalized);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.files, JSON.stringify(curriculumFiles));
    void syncOfflineFiles(curriculumFiles);
    try {
      localStorage.setItem(STORAGE_KEYS.pendingReviews, JSON.stringify(pendingReviews));
    } catch {}
    const map = new Map<string, string>();
    for (const f of curriculumFiles) {
      if (f.fileHash) map.set(f.fileHash, f.title);
    }
    for (const p of pendingReviews) {
      if (p.fileHash) map.set(p.fileHash, p.title);
    }
    knownFileHashesRef.current = map;
  }, [curriculumFiles, pendingReviews]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.quizzes, JSON.stringify(quizzes));
  }, [quizzes]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.homework, JSON.stringify(homework));
  }, [homework]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.pronunciation, JSON.stringify(pronunciationLogs));
  }, [pronunciationLogs]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.reports, JSON.stringify(reports));
  }, [reports]);

  // Startup connection check, Render Free pre-wake & Auth state listener
  useEffect(() => {
    testConnection();
    wakeUpSoniaBackend();
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Load user's real Firestore records once signed in
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const uid = firebaseUser.uid;
    let cancelled = false;

    const loadAll = async () => {
      try {
        const userRef = doc(db, 'users', uid);
        const snap = await getDoc(userRef);
        if (snap.exists() && !cancelled) {
          const data = snap.data();
          const localConsent = loadLocalConsentRecord(null, uid);
          const remoteRevokedAt =
            typeof data.consentRevokedAt === 'string' ? data.consentRevokedAt : '';
          const remoteParentConsent = Boolean(data.parentConsentAccepted);
          const remoteStudentConsent =
            data.studentConsentAccepted !== undefined
              ? Boolean(data.studentConsentAccepted)
              : remoteParentConsent;
          const remoteConsentVersion =
            typeof data.parentConsentVersion === 'string' ? data.parentConsentVersion : '';
          const remoteConsentAt =
            typeof data.parentConsentAt === 'string' ? data.parentConsentAt : '';

          const effectiveRevoked = remoteRevokedAt;
          const effectiveParentConsent = effectiveRevoked
            ? false
            : remoteParentConsent || Boolean(localConsent?.parentConsentAccepted && !localConsent.consentRevokedAt);
          const effectiveStudentConsent = effectiveRevoked
            ? false
            : remoteStudentConsent || Boolean(localConsent?.studentConsentAccepted && !localConsent.consentRevokedAt);
          const effectiveConsentAt = remoteConsentAt || localConsent?.parentConsentAt || '';
          const effectiveConsentVersion =
            remoteConsentVersion ||
            localConsent?.parentConsentVersion ||
            (effectiveParentConsent ? CURRENT_CONSENT_VERSION : '');

          setStudent({
            uid,
            name: data.name || firebaseUser.displayName || 'طالب متميز',
            age: Number(data.age) || 14,
            schoolName: data.schoolName || '',
            governorate: data.governorate || '',
            grade: 'الصف الثاني الإعدادي',
            educationType: 'حكومي عربي',
            academicYear: '2026 / 2027',
            favoriteSubject: (data.favoriteSubject as SubjectId) || 'arabic',
            weakSubject: (data.weakSubject as SubjectId) || 'english',
            totalStars: Number(data.totalStars) || 0,
            totalPoints: Number(data.totalPoints) || 0,
            earnedBadges: Array.isArray(data.earnedBadges) ? data.earnedBadges.map(String) : [],
            completedQuizzesCount: Number(data.completedQuizzesCount) || 0,
            completedLessonsCount: Number(data.completedLessonsCount) || 0,
            secondStudentName: data.secondStudentName || '',
            secondStudentStars: Number(data.secondStudentStars) || 0,
            parentEmail: typeof data.parentEmail === 'string' ? data.parentEmail : '',
            parentEmailConfirmed: Boolean(data.parentEmailConfirmed),
            teacherPersona: data.teacherPersona === 'mister' ? 'mister' : 'sonia',
            personaLocked: Boolean(data.personaLocked),
            parentConsentAccepted: effectiveParentConsent,
            studentConsentAccepted: effectiveStudentConsent,
            parentConsentAt: effectiveConsentAt,
            parentConsentVersion: effectiveConsentVersion,
            consentRevokedAt: effectiveRevoked,
            dailySessionMinutes:
              typeof data.dailySessionMinutes === 'number' ? data.dailySessionMinutes : undefined,
            authProvider:
              firebaseUser.providerData[0]?.providerId === 'facebook.com' ? 'facebook' : 'google',
            savedInFirebase: true,
          });
          if (effectiveRevoked) {
            saveLocalConsentRecord(null, uid, {
              uidOrKey: uid,
              studentConsentAccepted: false,
              parentConsentAccepted: false,
              parentConsentAt: effectiveConsentAt,
              parentConsentVersion: effectiveConsentVersion || CURRENT_CONSENT_VERSION,
              consentRevokedAt: effectiveRevoked,
              syncedToFirestore: true,
            });
          } else if (effectiveParentConsent && effectiveStudentConsent) {
            saveLocalConsentRecord(null, uid, {
              uidOrKey: uid,
              studentConsentAccepted: true,
              parentConsentAccepted: true,
              parentConsentAt: effectiveConsentAt,
              parentConsentVersion: effectiveConsentVersion || CURRENT_CONSENT_VERSION,
              consentRevokedAt: '',
              syncedToFirestore: remoteParentConsent,
            });
          }
        } else if (!cancelled) {
          const fresh = defaultProfile(
            firebaseUser.displayName || student?.name || 'طالب الصف الثاني الإعدادي',
            uid,
            firebaseUser.providerData[0]?.providerId === 'facebook.com' ? 'facebook' : 'google'
          );
          await setDoc(userRef, {
            uid,
            name: fresh.name,
            age: fresh.age,
            schoolName: fresh.schoolName,
            governorate: fresh.governorate,
            grade: 'الصف الثاني الإعدادي',
            educationType: 'حكومي عربي',
            academicYear: '2026 / 2027',
            favoriteSubject: fresh.favoriteSubject,
            weakSubject: fresh.weakSubject,
            totalStars: 0,
            completedQuizzesCount: 0,
            secondStudentName: '',
            secondStudentStars: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setStudent(fresh);
        }

        // Load real progress subcollection
        const progSnap = await getDocs(query(collection(db, 'users', uid, 'progress'), limit(20)));
        if (!progSnap.empty && !cancelled) {
          const next = createInitialProgress();
          progSnap.forEach((d) => {
            const p = d.data();
            const sId = p.subjectId as SubjectId;
            if (next[sId]) {
              next[sId] = {
                subjectId: sId,
                percent: Number(p.percent) || 0,
                lastTopic: p.lastTopic || 'اضغط لبدء الشرح مع الأستاذة سونيا',
                lessonsCompleted: Number(p.lessonsCompleted) || 0,
              };
            }
          });
          setProgress(next);
        }

        // Load real quiz attempts
        const quizSnap = await getDocs(query(collection(db, 'users', uid, 'quizzes'), limit(50)));
        if (!cancelled) {
          const list: QuizAttempt[] = [];
          quizSnap.forEach((d) => {
            const q = d.data();
            list.push({
              id: d.id,
              subjectId: q.subjectId as SubjectId,
              title: q.title || '',
              totalQuestions: Number(q.totalQuestions) || 0,
              correctCount: Number(q.correctCount) || 0,
              scorePercent: Number(q.scorePercent) || 0,
              intelligenceScore: Number(q.intelligenceScore) || 0,
              memoryScore: Number(q.memoryScore) || 0,
              focusScore: Number(q.focusScore) || 0,
              durationSeconds: Number(q.durationSeconds) || 0,
              quizType: q.quizType || 'timed',
              createdAt: q.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
            });
          });
          setQuizzes(list);
        }

        // Load real homework
        const hwSnap = await getDocs(query(collection(db, 'users', uid, 'homework'), limit(50)));
        if (!cancelled) {
          const list: HomeworkItem[] = [];
          hwSnap.forEach((d) => {
            const h = d.data();
            list.push({
              id: d.id,
              subjectId: h.subjectId as SubjectId,
              title: h.title || '',
              instructions: h.instructions || '',
              completed: Boolean(h.completed),
              studentAnswer: h.studentAnswer || '',
              createdAt: h.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
            });
          });
          setHomework(list);
        }

        // Load real pronunciation logs
        const prSnap = await getDocs(query(collection(db, 'users', uid, 'pronunciation'), limit(30)));
        if (!cancelled) {
          const list: PronunciationLog[] = [];
          prSnap.forEach((d) => {
            const p = d.data();
            list.push({
              id: d.id,
              targetSentence: p.targetSentence || '',
              spokenText: p.spokenText || '',
              accuracyPercent: Number(p.accuracyPercent) || 0,
              feedback: p.feedback || '',
              createdAt: p.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
            });
          });
          setPronunciationLogs(list);
        }

        // Load student's full answer history & skill mastery (and cache into IndexedDB)
        try {
          const [ansSnap, skillSnap] = await Promise.all([
            getDocs(query(collection(db, 'users', uid, 'answers'), limit(100))),
            getDocs(query(collection(db, 'users', uid, 'skills'), limit(100))),
          ]);
          const remoteAnswers: AnswerRecord[] = [];
          ansSnap.forEach((d) => {
            const a = d.data();
            remoteAnswers.push({
              id: d.id,
              subjectId: (a.subjectId as SubjectId) || 'arabic',
              term: a.term === 'term2' ? 'term2' : 'term1',
              unit: a.unit || '',
              lesson: a.lesson || '',
              skillKey: a.skillKey || d.id,
              skillLabel: a.skillLabel || '',
              questionText: a.questionText || '',
              phrasingKey: a.phrasingKey || '',
              studentAnswer: a.studentAnswer || '',
              correctAnswer: a.correctAnswer || '',
              outcome: a.outcome === 'correct' || a.outcome === 'partial' ? a.outcome : 'wrong',
              scoreEarned: Number(a.scoreEarned) || 0,
              pointsEarned: Number(a.pointsEarned) || 0,
              starsEarned: Number(a.starsEarned) || 1,
              durationSeconds: Number(a.durationSeconds) || 0,
              attempts: Number(a.attempts) || 1,
              hintUsed: Boolean(a.hintUsed),
              syncedToFirestore: true,
              createdAt: a.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
            });
          });
          const remoteSkills: SkillMastery[] = [];
          skillSnap.forEach((d) => {
            const s = d.data();
            remoteSkills.push({
              skillKey: s.skillKey || d.id,
              skillLabel: s.skillLabel || '',
              subjectId: (s.subjectId as SubjectId) || 'arabic',
              term: s.term === 'term2' ? 'term2' : 'term1',
              unit: s.unit || '',
              lesson: s.lesson || '',
              masteryPercent: Number(s.masteryPercent) || 0,
              level: s.level === 'strong' || s.level === 'medium' ? s.level : 'weak',
              attemptsCount: Number(s.attemptsCount) || 0,
              correctCount: Number(s.correctCount) || 0,
              partialCount: Number(s.partialCount) || 0,
              wrongCount: Number(s.wrongCount) || 0,
              lastAnsweredAt: s.lastAnsweredAt || new Date().toISOString(),
              nextReviewAt: s.nextReviewAt || new Date().toISOString(),
              seenPhrasings: Array.isArray(s.seenPhrasings) ? s.seenPhrasings.map(String) : [],
              syncedToFirestore: true,
            });
          });
          if (!cancelled && (remoteAnswers.length > 0 || remoteSkills.length > 0)) {
            await bulkCacheRemoteProfileData(remoteAnswers, remoteSkills);
            const mergedAns = await loadAllLocalAnswers();
            const mergedSkills = await loadAllLocalSkills();
            setAnswers(mergedAns);
            setSkills(mergedSkills);
          }
        } catch (profileErr) {
          console.warn('Could not load remote answers/skills:', profileErr);
        }

        // Load student's own session & quiz reports
        try {
          const repSnap = await getDocs(query(collection(db, 'users', uid, 'reports'), limit(50)));
          if (!cancelled) {
            const list: SessionReport[] = [];
            repSnap.forEach((d) => {
              const r = d.data();
              list.push({
                id: d.id,
                reportType: r.reportType === 'quiz' ? 'quiz' : 'lesson',
                studentName: r.studentName || '',
                subjectId: (r.subjectId as SubjectId) || 'arabic',
                lessonTitle: r.lessonTitle || '',
                durationSeconds: Number(r.durationSeconds) || 0,
                questionsCount: Number(r.questionsCount) || 0,
                questionsSummary: Array.isArray(r.questionsSummary) ? r.questionsSummary.map(String) : [],
                scorePercent:
                  r.scorePercent === null || r.scorePercent === undefined
                    ? null
                    : Number(r.scorePercent),
                weakPoints: Array.isArray(r.weakPoints) ? r.weakPoints.map(String) : [],
                summaryText: r.summaryText || '',
                parentEmail: r.parentEmail || '',
                savedInFirebase: true,
                createdAt: r.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
              });
            });
            list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            setReports(list);
          }
        } catch (repErr) {
          console.warn('Could not load student reports:', repErr);
        }

        // Load reports addressed to this verified email (Parent Account Inbox)
        if (firebaseUser.emailVerified && firebaseUser.email) {
          try {
            const parentEmailKey = firebaseUser.email.trim().toLowerCase();
            const inboxSnap = await getDocs(
              query(
                collectionGroup(db, 'reports'),
                where('parentEmail', '==', parentEmailKey),
                limit(50)
              )
            );
            if (!cancelled) {
              const inbox: SessionReport[] = [];
              inboxSnap.forEach((d) => {
                const r = d.data();
                if (r.uid === uid) return; // avoid duplicating student's own reports if same email
                inbox.push({
                  id: d.id,
                  reportType: r.reportType === 'quiz' ? 'quiz' : 'lesson',
                  studentName: r.studentName || '',
                  subjectId: (r.subjectId as SubjectId) || 'arabic',
                  lessonTitle: r.lessonTitle || '',
                  durationSeconds: Number(r.durationSeconds) || 0,
                  questionsCount: Number(r.questionsCount) || 0,
                  questionsSummary: Array.isArray(r.questionsSummary) ? r.questionsSummary.map(String) : [],
                  scorePercent:
                    r.scorePercent === null || r.scorePercent === undefined
                      ? null
                      : Number(r.scorePercent),
                  weakPoints: Array.isArray(r.weakPoints) ? r.weakPoints.map(String) : [],
                  summaryText: r.summaryText || '',
                  parentEmail: r.parentEmail || parentEmailKey,
                  savedInFirebase: true,
                  createdAt: r.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
                });
              });
              inbox.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
              setParentInboxReports(inbox);
            }
          } catch (inboxErr) {
            console.warn('Parent inbox collectionGroup skipped:', inboxErr);
          }
        }

        // Phase 2: Load private student collections & permanent owner corrections
        try {
          const [mkSnap, plSnap, dcSnap, saSnap, ocSnap] = await Promise.all([
            getDocs(query(collection(db, 'users', uid, 'mistakes'), limit(150))),
            getDocs(query(collection(db, 'users', uid, 'placements'), limit(20))),
            getDocs(query(collection(db, 'users', uid, 'dictations'), limit(80))),
            getDocs(query(collection(db, 'users', uid, 'safety_alerts'), limit(40))),
            getDocs(query(collection(db, 'owner_corrections'), limit(150))),
          ]);
          if (!cancelled) {
            const mkList: MistakeNotebookEntry[] = [];
            mkSnap.forEach((d) => {
              const x = d.data();
              mkList.push({
                id: x.id || d.id,
                subjectId: (x.subjectId as SubjectId) || 'arabic',
                lessonTitle: x.lessonTitle || '',
                questionText: x.questionText || '',
                studentAnswer: x.studentAnswer || '',
                correctAnswer: x.correctAnswer || '',
                reason: x.reason || '',
                stage: x.stage === 'day7' || x.stage === 'mastered' ? x.stage : 'day1',
                reviewCount: Number(x.reviewCount) || 0,
                nextReviewAt: x.nextReviewAt || new Date().toISOString(),
                createdAt: x.createdAt || new Date().toISOString(),
              });
            });
            setMistakes(mkList);
            saveLocalMistakes(mkList);

            const plList: PlacementTestResult[] = [];
            plSnap.forEach((d) => {
              const x = d.data();
              plList.push({
                subjectId: (x.subjectId as SubjectId) || 'arabic',
                level: x.level === 'advanced' || x.level === 'on_track' ? x.level : 'foundation',
                scorePercent: Number(x.scorePercent) || 0,
                memoryScore: Number(x.memoryScore) || 0,
                understandingScore: Number(x.understandingScore) || 0,
                intelligenceScore: Number(x.intelligenceScore) || 0,
                summary: x.summary || '',
                completedAt: x.completedAt || new Date().toISOString(),
              });
            });
            setPlacements(plList);
            saveLocalPlacements(plList);

            const dcList: DictationEntry[] = [];
            dcSnap.forEach((d) => {
              const x = d.data();
              dcList.push({
                id: x.id || d.id,
                subjectId: (x.subjectId as SubjectId) || 'arabic',
                targetText: x.targetText || '',
                writtenText: x.writtenText || '',
                accuracyPercent: Number(x.accuracyPercent) || 0,
                mistakes: Array.isArray(x.mistakes) ? x.mistakes.map(String) : [],
                feedback: x.feedback || '',
                createdAt: x.createdAt || new Date().toISOString(),
              });
            });
            dcList.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            setDictations(dcList);
            saveLocalDictations(dcList);

            const saList: SafetyAlertEntry[] = [];
            saSnap.forEach((d) => {
              const x = d.data();
              saList.push({
                id: x.id || d.id,
                studentName: x.studentName || '',
                subjectId: (x.subjectId as SubjectId) || 'arabic',
                studentMessage: x.studentMessage || '',
                calmResponse: x.calmResponse || '',
                parentEmail: x.parentEmail || '',
                parentNotified: Boolean(x.parentNotified),
                createdAt: x.createdAt || new Date().toISOString(),
              });
            });
            saList.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            setSafetyAlerts(saList);
            saveLocalSafetyAlerts(saList);

            const ocList: OwnerCorrection[] = [];
            ocSnap.forEach((d) => {
              const x = d.data();
              ocList.push({
                id: x.id || d.id,
                subjectId: (x.subjectId as SubjectId) || 'arabic',
                lessonTitle: x.lessonTitle || '',
                wrongStatement: x.wrongStatement || '',
                correctedStatement: x.correctedStatement || '',
                note: x.note || '',
                createdAt: x.createdAt || new Date().toISOString(),
              });
            });
            ocList.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            setOwnerCorrections(ocList);
            saveLocalOwnerCorrections(ocList);
          }
        } catch (p2Err) {
          console.warn('Phase 2 Firestore hydration skipped:', p2Err);
        }

        // Load quota status (non-blocking)
        void (async () => {
          try {
            const idTok = await auth.currentUser?.getIdToken().catch(() => undefined);
            const qs = await requestQuotaStatus(undefined, idTok);
            if (!cancelled && qs) setQuotaStatus(qs as QuotaStatus);
          } catch {}
        })();

        // Load shared curriculum files (cards & text index only)
        const filesSnap = await getDocs(
          query(
            collection(db, 'curriculum_files'),
            where('subjectId', 'in', ['arabic', 'math', 'science', 'social', 'english', 'religion', 'art', 'ict']),
            limit(300)
          )
        );
        if (!cancelled) {
          const list: CurriculumFileRecord[] = [];
          filesSnap.forEach((d) => {
            const f = d.data();
            const grade = (f.grade as EducationGrade) || 'الصف الثاني الإعدادي';
            const stage = (f.stage as EducationStage) || getStageForGrade(grade);
            const subId = (f.subjectId as SubjectId) || 'arabic';
            list.push({
              id: d.id,
              title: f.title || '',
              stage,
              grade,
              subjectId: subId,
              subjectName: f.subjectName || getSubjectById(subId).name,
              term: f.term === 'term2' ? 'term2' : 'term1',
              unit: f.unit || '',
              lesson: f.lesson || '',
              pageRange: f.pageRange || '-',
              fileType: (f.fileType as CurriculumFileType) || 'مذكرات',
              series: f.series || 'كتاب الوزارة',
              year: f.year || '2026/2027',
              confidence: typeof f.confidence === 'number' ? f.confidence : 100,
              fileHash: f.fileHash || '',
              fileSizeBytes: typeof f.fileSizeBytes === 'number' ? f.fileSizeBytes : 0,
              driveFileId: f.driveFileId || '',
              driveFolderId: f.driveFolderId || '',
              driveFolderPath: f.driveFolderPath || '',
              scopeTag: f.scopeTag || 'عام',
              needsReview: Boolean(f.needsReview),
              reviewReason: f.reviewReason || '',
              contentText: f.contentText || '',
              fileName: f.fileName || '',
              fileSize: f.fileSize || '-',
              downloadUrl: f.downloadUrl || '#',
              storagePath: f.storagePath || '',
              ownerId: f.ownerId || '',
              createdAt: f.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
              savedInFirebase: true,
              indexStatus: f.indexStatus || 'unindexed',
              indexedPagesCount: typeof f.indexedPagesCount === 'number' ? f.indexedPagesCount : 0,
              totalPagesCount: typeof f.totalPagesCount === 'number' ? f.totalPagesCount : 0,
              indexLessons: Array.isArray(f.indexLessons) ? f.indexLessons : [],
              indexError: f.indexError || '',
              indexedAt: f.indexedAt || '',
              missingPageNumbers: Array.isArray(f.missingPageNumbers)
                ? f.missingPageNumbers
                    .map((n: any) => Math.round(Number(n)))
                    .filter((n: number) => Number.isFinite(n) && n >= 1 && n <= 5000)
                : [],
              missingPagesCount:
                typeof f.missingPagesCount === 'number'
                  ? f.missingPagesCount
                  : Array.isArray(f.missingPageNumbers)
                    ? f.missingPageNumbers.length
                    : 0,
            });
          });
          setCurriculumFiles(list);
        }

        // Load Owner-only Pending Review Queue ('محتاج تأكيد')
        if (firebaseUser.emailVerified && firebaseUser.email?.toLowerCase() === OWNER_EMAIL) {
          try {
            const revSnap = await getDocs(
              query(
                collection(db, 'curriculum_pending_review'),
                where('ownerId', '==', uid),
                limit(200)
              )
            );
            if (!cancelled) {
              const revList: PendingReviewLibraryItem[] = [];
              revSnap.forEach((d) => {
                const r = d.data();
                const grade = (r.grade as EducationGrade) || 'الصف الثاني الإعدادي';
                const stage = (r.stage as EducationStage) || getStageForGrade(grade);
                const subId = (r.subjectId as SubjectId) || 'arabic';
                revList.push({
                  id: d.id,
                  title: r.title || '',
                  stage,
                  grade,
                  subjectId: subId,
                  subjectName: r.subjectName || getSubjectById(subId).name,
                  term: r.term === 'term2' ? 'term2' : r.term === 'term1' ? 'term1' : 'unknown',
                  unit: r.unit || 'الوحدة الأولى',
                  lesson: r.lesson || '',
                  fileType: normalizeCanonicalFileType((r.fileType as CurriculumFileType) || 'مذكرات'),
                  series: r.series || 'مذكرات المدرسين',
                  year: r.year || '2026/2027',
                  confidence: typeof r.confidence === 'number' ? r.confidence : 50,
                  fileHash: r.fileHash || '',
                  fileSizeBytes: typeof r.fileSizeBytes === 'number' ? r.fileSizeBytes : 0,
                  fileSize: r.fileSize || '-',
                  fileName: r.fileName || '',
                  driveFileId: r.driveFileId || '',
                  driveFolderId: r.driveFolderId || '',
                  driveFolderPath: r.driveFolderPath || 'مكتبة سونيا / محتاج تأكيد',
                  downloadUrl: r.downloadUrl || '#',
                  scopeTag: r.scopeTag || 'عام',
                  reviewReason: r.reviewReason || 'بانتظار تأكيد المالك',
                  ...(r.pageOneSummary ? { pageOneSummary: String(r.pageOneSummary) } : {}),
                  ...(Array.isArray(r.missingFields)
                    ? { missingFields: r.missingFields.map(String) }
                    : {}),
                  ...(r.sourceAgreement === 'high' ||
                  r.sourceAgreement === 'conflict' ||
                  r.sourceAgreement === 'incomplete'
                    ? { sourceAgreement: r.sourceAgreement }
                    : {}),
                  contentText: r.contentText || '',
                  ownerId: r.ownerId || uid,
                  createdAt: r.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
                });
              });
              setPendingReviews(revList);
            }

            // Load Owner's unfinished upload sessions from Firestore and merge with local IndexedDB checkpoints
            try {
              const sessSnap = await getDocs(
                query(
                  collection(db, 'curriculum_upload_sessions'),
                  where('ownerId', '==', uid),
                  limit(80)
                )
              );
              if (!cancelled && !sessSnap.empty) {
                const remoteMap = new Map<string, UploadSessionRecord>();
                sessSnap.forEach((d) => {
                  const s = d.data();
                  const st = String(s.status || 'awaiting_reselect') as UploadSessionRecord['status'];
                  const hasLive = liveUploadFilesRef.current.has(d.id);
                  const pct = Math.min(100, Math.max(0, Number(s.percent) || 0));
                  const normalizedStatus: UploadSessionRecord['status'] =
                    !hasLive &&
                    (st === 'queued' ||
                      st === 'hashing' ||
                      st === 'classifying' ||
                      st === 'uploading' ||
                      st === 'paused' ||
                      st === 'saving_card')
                      ? 'awaiting_reselect'
                      : st;
                  const rec: UploadSessionRecord = {
                    sessionId: d.id,
                    fileName: String(s.fileName || d.id),
                    fileSizeBytes: Number(s.fileSizeBytes) || 0,
                    fileSizeLabel: String(s.fileSizeLabel || formatBytesArabic(Number(s.fileSizeBytes) || 0)),
                    lastModified: 0,
                    fileHash: String(s.fileHash || ''),
                    autoClassify: true,
                    ...(s.subjectId && s.grade
                      ? {
                          classification: {
                            title: String(s.title || s.fileName || ''),
                            stage: (s.stage as EducationStage) || getStageForGrade(s.grade as EducationGrade),
                            grade: s.grade as EducationGrade,
                            subjectId: s.subjectId as SubjectId,
                            subjectName: String(s.subjectName || getSubjectById(s.subjectId as SubjectId).name),
                            term: s.term === 'term2' ? 'term2' : s.term === 'term1' ? 'term1' : 'unknown',
                            unit: 'الوحدة الأولى',
                            lesson: String(s.title || s.fileName || ''),
                            pageRange: 'ملف PDF',
                            fileType: normalizeCanonicalFileType((s.fileType as CurriculumFileType) || 'مذكرات'),
                            series: String(s.series || 'مذكرات المدرسين'),
                            year: String(s.year || '2026/2027'),
                            scopeTag: (s.scopeTag as UploadSessionClassification['scopeTag']) || 'عام',
                            confidence: typeof s.confidence === 'number' ? s.confidence : 80,
                            needsReview: Boolean(s.needsReview),
                            reviewReason: '',
                          },
                        }
                      : {}),
                    driveSessionUri: s.driveSessionUri ? String(s.driveSessionUri) : undefined,
                    driveFolderId: s.driveFolderId ? String(s.driveFolderId) : undefined,
                    driveFolderPath: s.driveFolderPath ? String(s.driveFolderPath) : undefined,
                    uploadedBytes: Number(s.uploadedBytes) || 0,
                    percent: pct,
                    status: normalizedStatus,
                    stepLabel:
                      normalizedStatus === 'awaiting_reselect'
                        ? `محتاج إعادة اختيار الملف لإكمال ${pct}%`
                        : String(s.stepLabel || ''),
                    classificationNotice: s.classificationNotice ? String(s.classificationNotice) : undefined,
                    errorReason:
                      normalizedStatus === 'awaiting_reselect'
                        ? `تم إغلاق الصفحة أو تحديثها — اختار نفس الملف ده تاني (${String(s.fileName || '')}) عشان أكمل من ${pct}%.`
                        : s.errorReason
                        ? String(s.errorReason)
                        : undefined,
                    createdAt: new Date().toISOString(),
                    updatedAt: s.updatedAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
                  };
                  remoteMap.set(rec.sessionId, rec);
                });

                const mergedById = new Map<string, UploadSessionRecord>();
                for (const localRec of uploadSessionsRef.current) {
                  mergedById.set(localRec.sessionId, localRec);
                }
                for (const [id, remoteRec] of remoteMap.entries()) {
                  const existingLocal = mergedById.get(id);
                  if (
                    !existingLocal ||
                    (!liveUploadFilesRef.current.has(id) &&
                      remoteRec.uploadedBytes >= existingLocal.uploadedBytes)
                  ) {
                    mergedById.set(id, remoteRec);
                    void saveUploadSessionLocal(remoteRec);
                  }
                }
                const mergedList = Array.from(mergedById.values()).sort(
                  (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
                );
                uploadSessionsRef.current = mergedList;
                setUploadSessions(mergedList);
              }
            } catch (sessErr) {
              console.warn('Could not load upload sessions:', sessErr);
            }
          } catch (revErr) {
            console.warn('Could not load pending reviews:', revErr);
          }
        } else if (!cancelled) {
          setPendingReviews([]);
        }
      } catch (err) {
        console.error('Failed loading Firebase data:', err);
        try {
          handleFirestoreError(err, OperationType.GET, `users/${uid}`);
        } catch {
          // already logged structured error
        }
      }
    };

    loadAll();
    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser]);

  const navigateTo = useCallback(
    (next: ScreenRoute) => {
      setNavStack((prev) => (screen !== next ? [...prev.slice(-10), screen] : prev));
      setScreen(next);
    },
    [screen]
  );

  const goBack = useCallback(() => {
    setNavStack((prev) => {
      if (prev.length === 0) {
        setScreen(student ? (screen === 'register' ? 'account' : 'register') : 'register');
        return [];
      }
      const copy = [...prev];
      const target = copy.pop()!;
      setScreen(target);
      return copy;
    });
  }, [screen, student]);

  const handleInstallClick = async () => {
    const outcome = await install();
    if (outcome === 'manual') {
      setShowInstallGuide(true);
    }
  };

  const handleDockSelect = (target: DockTarget) => {
    if (target === 'install') {
      handleInstallClick();
      return;
    }
    if (target === 'classroom') {
      prepareMicForClassroom();
      navigateTo('classroom');
      return;
    }
    if (target === 'account') {
      navigateTo('account');
      return;
    }
    if (target === 'exam') {
      setOfficeTab('exam');
      navigateTo('office');
      return;
    }
    if (target === 'reports') {
      setOfficeTab('reports');
      navigateTo('office');
    }
  };

  const handleStartLocal = (studentName: string) => {
    setAuthError(null);
    prepareMicForClassroom();
    if (student && student.name === studentName) {
      navigateTo('classroom');
      return;
    }
    const fresh = defaultProfile(studentName, firebaseUser?.uid, student?.authProvider || 'local');
    setStudent(fresh);
    navigateTo('classroom');
  };

  const handleGoogleLogin = async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      setFirebaseUser(cred.user);
      navigateTo('account');
    } catch (err: any) {
      console.error('Google login error:', err);
      setAuthError(
        err?.code === 'auth/popup-closed-by-user'
          ? 'تم إغلاق نافذة تسجيل الدخول بـ Google.'
          : `تعذر تسجيل الدخول بـ Google (${err?.code || 'error'})`
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleFacebookLogin = async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      const cred = await signInWithPopup(auth, facebookProvider);
      setFirebaseUser(cred.user);
      navigateTo('account');
    } catch (err: any) {
      console.error('Facebook login error:', err);
      if (err?.code === 'auth/operation-not-allowed' || err?.code === 'auth/configuration-not-found') {
        setAuthError('لتفعيل Facebook: فعّل موفّر Facebook من Firebase Console > Authentication > Sign-in method.');
      } else if (err?.code === 'auth/popup-closed-by-user') {
        setAuthError('تم إغلاق نافذة تسجيل الدخول بـ Facebook.');
      } else {
        setAuthError(`تعذر تسجيل الدخول بـ Facebook (${err?.code || 'error'})`);
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleUpdateProfile = async (updates: Partial<StudentProfile>) => {
    if (!student) return;
    const normalizedParentEmail =
      updates.parentEmail !== undefined
        ? updates.parentEmail.trim().toLowerCase().slice(0, 160)
        : (student.parentEmail || '').trim().toLowerCase().slice(0, 160);
    const merged: StudentProfile = {
      ...student,
      ...updates,
      parentEmail: normalizedParentEmail,
      parentEmailConfirmed:
        updates.parentEmailConfirmed !== undefined
          ? Boolean(updates.parentEmailConfirmed)
          : Boolean(student.parentEmailConfirmed),
      grade: 'الصف الثاني الإعدادي',
      educationType: 'حكومي عربي',
      savedInFirebase: Boolean(firebaseUser),
    };
    setStudent(merged);

    if (firebaseUser) {
      const path = `users/${firebaseUser.uid}`;
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          name: merged.name,
          age: merged.age,
          schoolName: merged.schoolName,
          governorate: merged.governorate,
          favoriteSubject: merged.favoriteSubject,
          weakSubject: merged.weakSubject,
          parentEmail: merged.parentEmail || '',
          parentEmailConfirmed: Boolean(merged.parentEmailConfirmed),
          teacherPersona: merged.teacherPersona || 'sonia',
          personaLocked: Boolean(merged.personaLocked),
          parentConsentAccepted: Boolean(merged.parentConsentAccepted),
          studentConsentAccepted: Boolean(
            merged.studentConsentAccepted ?? merged.parentConsentAccepted
          ),
          ...(merged.parentConsentAt ? { parentConsentAt: merged.parentConsentAt } : {}),
          ...(merged.parentConsentVersion
            ? { parentConsentVersion: merged.parentConsentVersion }
            : {}),
          consentRevokedAt: merged.consentRevokedAt || '',
          ...(typeof merged.dailySessionMinutes === 'number'
            ? { dailySessionMinutes: Math.max(5, Math.min(120, Math.round(merged.dailySessionMinutes))) }
            : {}),
          grade: 'الصف الثاني الإعدادي',
          educationType: 'حكومي عربي',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    }
  };

  const handleAcceptConsent = useCallback(
    async (payload: {
      studentAccepted: boolean;
      parentAccepted: boolean;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!student) return { ok: false, error: 'لا يوجد حساب طالب نشط حالياً.' };
      if (!payload.studentAccepted || !payload.parentAccepted) {
        return { ok: false, error: 'يجب وضع علامة موافقة الطالب وولي الأمر معاً.' };
      }
      const nowIso = new Date().toISOString();
      const uid = firebaseUser?.uid || student.uid || 'local_student';

      // Save locally IMMEDIATELY so the modal never loops even if Firestore is temporarily unavailable
      saveLocalConsentRecord(student, firebaseUser?.uid, {
        uidOrKey: uid,
        studentConsentAccepted: true,
        parentConsentAccepted: true,
        parentConsentAt: nowIso,
        parentConsentVersion: CURRENT_CONSENT_VERSION,
        consentRevokedAt: '',
        syncedToFirestore: false,
      });

      setStudent((prev) =>
        prev
          ? {
              ...prev,
              studentConsentAccepted: true,
              parentConsentAccepted: true,
              parentConsentAt: nowIso,
              parentConsentVersion: CURRENT_CONSENT_VERSION,
              consentRevokedAt: '',
            }
          : prev
      );

      if (!firebaseUser) {
        return { ok: true };
      }

      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          studentConsentAccepted: true,
          parentConsentAccepted: true,
          parentConsentAt: nowIso,
          parentConsentVersion: CURRENT_CONSENT_VERSION,
          consentRevokedAt: '',
          updatedAt: serverTimestamp(),
        });
        saveLocalConsentRecord(student, firebaseUser.uid, {
          uidOrKey: firebaseUser.uid,
          studentConsentAccepted: true,
          parentConsentAccepted: true,
          parentConsentAt: nowIso,
          parentConsentVersion: CURRENT_CONSENT_VERSION,
          consentRevokedAt: '',
          syncedToFirestore: true,
        });
        return { ok: true };
      } catch (err: any) {
        const msg = String(err?.message || err?.code || 'خطأ غير معروف');
        return {
          ok: false,
          error: `تعذر الحفظ في Firestore (${msg}). تم حفظ الموافقة محلياً على الجهاز ولن تتكرر الشاشة.`,
        };
      }
    },
    [firebaseUser, student]
  );

  const handleLoadStudentConsents = useCallback(async (): Promise<StudentConsentRow[]> => {
    if (!isOwner || !firebaseUser) return [];
    const snap = await getDocs(query(collection(db, 'users'), limit(100)));
    const rows: StudentConsentRow[] = [];
    snap.forEach((d) => {
      const data = d.data();
      rows.push({
        uid: d.id,
        name: String(data.name || 'طالب'),
        parentEmail: String(data.parentEmail || ''),
        studentConsentAccepted: Boolean(
          data.studentConsentAccepted !== undefined
            ? data.studentConsentAccepted
            : data.parentConsentAccepted
        ),
        parentConsentAccepted: Boolean(data.parentConsentAccepted),
        parentConsentAt: String(data.parentConsentAt || ''),
        parentConsentVersion: String(data.parentConsentVersion || ''),
        consentRevokedAt: String(data.consentRevokedAt || ''),
      });
    });
    return rows.sort((a, b) => (b.parentConsentAt || '').localeCompare(a.parentConsentAt || ''));
  }, [firebaseUser, isOwner]);

  const handleRevokeStudentConsent = useCallback(
    async (targetUid: string): Promise<{ ok: boolean; error?: string }> => {
      if (!isOwner || !firebaseUser) {
        return { ok: false, error: 'هذه الصلاحية للمالك فقط.' };
      }
      try {
        const revokedAt = new Date().toISOString();
        await updateDoc(doc(db, 'users', targetUid), {
          studentConsentAccepted: false,
          parentConsentAccepted: false,
          consentRevokedAt: revokedAt,
          updatedAt: serverTimestamp(),
        });
        if (targetUid === firebaseUser.uid) {
          saveLocalConsentRecord(student, firebaseUser.uid, {
            uidOrKey: firebaseUser.uid,
            studentConsentAccepted: false,
            parentConsentAccepted: false,
            parentConsentAt: student?.parentConsentAt || '',
            parentConsentVersion: student?.parentConsentVersion || CURRENT_CONSENT_VERSION,
            consentRevokedAt: revokedAt,
            syncedToFirestore: true,
          });
          setStudent((prev) =>
            prev
              ? {
                  ...prev,
                  studentConsentAccepted: false,
                  parentConsentAccepted: false,
                  consentRevokedAt: revokedAt,
                }
              : prev
          );
        }
        return { ok: true };
      } catch (err: any) {
        return {
          ok: false,
          error: `تعذر إلغاء الموافقة (${err?.message || err?.code || 'خطأ'})`,
        };
      }
    },
    [firebaseUser, isOwner, student]
  );

  // Phase 2 Handlers
  const handleAddMistake = useCallback(
    async (entry: {
      subjectId: SubjectId;
      lessonTitle: string;
      questionText: string;
      studentAnswer: string;
      correctAnswer: string;
      reason: string;
    }) => {
      setMistakes((prev) => {
        const next = createOrUpdateMistake(prev, entry);
        saveLocalMistakes(next);
        const created = next[0];
        if (firebaseUser && created) {
          void setDoc(doc(db, 'users', firebaseUser.uid, 'mistakes', created.id), {
            uid: firebaseUser.uid,
            ...created,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
        return next;
      });
    },
    [firebaseUser]
  );

  const handleUpdateMistake = useCallback(
    async (updated: MistakeNotebookEntry) => {
      setMistakes((prev) => {
        const next = prev.map((m) => (m.id === updated.id ? updated : m));
        saveLocalMistakes(next);
        return next;
      });
      if (firebaseUser) {
        try {
          await updateDoc(doc(db, 'users', firebaseUser.uid, 'mistakes', updated.id), {
            stage: updated.stage,
            reviewCount: updated.reviewCount,
            nextReviewAt: updated.nextReviewAt,
            updatedAt: serverTimestamp(),
          });
        } catch {}
      }
    },
    [firebaseUser]
  );

  const handleSavePlacement = useCallback(
    async (result: PlacementTestResult) => {
      setPlacements((prev) => {
        const next = [result, ...prev.filter((p) => p.subjectId !== result.subjectId)];
        saveLocalPlacements(next);
        return next;
      });
      if (firebaseUser) {
        try {
          await setDoc(doc(db, 'users', firebaseUser.uid, 'placements', result.subjectId), {
            uid: firebaseUser.uid,
            ...result,
            updatedAt: serverTimestamp(),
          });
        } catch {}
      }
    },
    [firebaseUser]
  );

  const handleSaveDictation = useCallback(
    async (entry: DictationEntry) => {
      setDictations((prev) => {
        const next = [entry, ...prev].slice(0, 120);
        saveLocalDictations(next);
        return next;
      });
      if (firebaseUser) {
        try {
          await setDoc(doc(db, 'users', firebaseUser.uid, 'dictations', entry.id), {
            uid: firebaseUser.uid,
            ...entry,
          });
        } catch {}
      }
    },
    [firebaseUser]
  );

  const handleSaveDailyChallenge = useCallback((state: DailyChallengeState) => {
    setDailyChallenge(state);
    saveLocalDailyChallenge(state);
  }, []);

  const handleSaveLessonMastery = useCallback(
    async (item: LessonMasteryItem) => {
      setLessonMastery((prev) => {
        const next = [item, ...prev.filter((x) => x.lessonKey !== item.lessonKey)].slice(0, 300);
        saveLocalLessonMastery(next);
        return next;
      });
      if (firebaseUser) {
        const safeKey = item.lessonKey.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120) || 'lesson_1';
        try {
          await setDoc(doc(db, 'users', firebaseUser.uid, 'lesson_mastery', safeKey), {
            uid: firebaseUser.uid,
            ...item,
            lessonKey: safeKey,
            updatedAt: serverTimestamp(),
          });
        } catch {}
      }
    },
    [firebaseUser]
  );

  const handleLogUtterance = useCallback((entry: Omit<SoniaUtteranceLog, 'id' | 'createdAt'>) => {
    const full: SoniaUtteranceLog = {
      id: `utt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ...entry,
      createdAt: new Date().toISOString(),
    };
    const next = appendLocalUtterance(full);
    setUtterances(next);
  }, []);

  const handleTriggerSafetyAlert = useCallback(
    async (entry: Omit<SafetyAlertEntry, 'id' | 'createdAt'>) => {
      const full: SafetyAlertEntry = {
        id: `sa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ...entry,
        createdAt: new Date().toISOString(),
      };
      setSafetyAlerts((prev) => {
        const next = [full, ...prev].slice(0, 60);
        saveLocalSafetyAlerts(next);
        return next;
      });
      if (firebaseUser) {
        try {
          await setDoc(doc(db, 'users', firebaseUser.uid, 'safety_alerts', full.id), {
            uid: firebaseUser.uid,
            ...full,
          });
        } catch {}
      }
    },
    [firebaseUser]
  );

  const handleAddOwnerCorrection = useCallback(
    async (input: {
      subjectId: SubjectId;
      lessonTitle: string;
      wrongStatement: string;
      correctedStatement: string;
      note?: string;
    }) => {
      if (!isOwner) return;
      const full: OwnerCorrection = {
        id: `oc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ...input,
        createdAt: new Date().toISOString(),
      };
      setOwnerCorrections((prev) => {
        const next = [full, ...prev].slice(0, 200);
        saveLocalOwnerCorrections(next);
        return next;
      });
      if (firebaseUser) {
        try {
          await setDoc(doc(db, 'owner_corrections', full.id), {
            ...full,
            ownerId: firebaseUser.uid,
          });
        } catch {}
      }
    },
    [firebaseUser, isOwner]
  );

  const handleDeleteOwnerCorrection = useCallback(
    async (id: string) => {
      if (!isOwner) return;
      setOwnerCorrections((prev) => {
        const next = prev.filter((c) => c.id !== id);
        saveLocalOwnerCorrections(next);
        return next;
      });
      if (firebaseUser) {
        try {
          await deleteDoc(doc(db, 'owner_corrections', id));
        } catch {}
      }
    },
    [firebaseUser, isOwner]
  );

  const handleAwardBonus = useCallback(
    async (stars: number, points: number) => {
      if (!student) return;
      const nextStars = (student.totalStars || 0) + Math.max(0, stars);
      const nextPoints = (student.totalPoints || 0) + Math.max(0, points);
      setStudent({ ...student, totalStars: nextStars, totalPoints: nextPoints });
      if (firebaseUser) {
        try {
          await updateDoc(doc(db, 'users', firebaseUser.uid), {
            totalStars: nextStars,
            totalPoints: nextPoints,
            updatedAt: serverTimestamp(),
          });
        } catch {}
      }
    },
    [firebaseUser, student]
  );

  const handleUpdateSecondStudent = async (name: string) => {
    if (!student) return;
    const merged: StudentProfile = { ...student, secondStudentName: name };
    setStudent(merged);
    if (firebaseUser) {
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          secondStudentName: name,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${firebaseUser.uid}`);
      }
    }
  };

  const refreshDriveQuota = useCallback(async (): Promise<DriveQuotaInfo | null> => {
    let token = getDriveAccessToken();
    const meta = getStoredDriveSessionMeta();

    if (!token) {
      if (meta?.connected && !meta.manuallyDisconnected) {
        const silent = await refreshDriveTokenSilently();
        if (silent.ok && silent.accessToken) {
          token = silent.accessToken;
        } else {
          if (silent.reasonArabic && driveSilentErrShownRef.current !== silent.reasonArabic) {
            driveSilentErrShownRef.current = silent.reasonArabic;
            setDriveError(silent.reasonArabic);
          }
          return driveQuotaRef.current;
        }
      } else {
        setDriveQuota(null);
        return null;
      }
    }

    try {
      const qInfo = await getDriveAccountAndQuota(token);
      setDriveQuota(qInfo);
      saveDriveSessionQuota(qInfo);
      setDriveError(null);
      driveSilentErrShownRef.current = null;
      return qInfo;
    } catch (err: any) {
      if (err instanceof DriveAuthExpiredError && meta?.connected && !meta.manuallyDisconnected) {
        const silent = await refreshDriveTokenSilently();
        if (silent.ok && silent.accessToken) {
          try {
            const qInfo = await getDriveAccountAndQuota(silent.accessToken);
            setDriveQuota(qInfo);
            saveDriveSessionQuota(qInfo);
            setDriveError(null);
            driveSilentErrShownRef.current = null;
            return qInfo;
          } catch {}
        }
        const reason = silent.reasonArabic || err?.message || 'انتهت جلسة Google Drive — اضغطي «تجديد اتصال Drive» مرة واحدة.';
        if (driveSilentErrShownRef.current !== reason) {
          driveSilentErrShownRef.current = reason;
          setDriveError(reason);
        }
        return driveQuotaRef.current;
      }
      const msg = err?.message || 'تعذر قراءة مساحة Google Drive';
      setDriveError(msg);
      return driveQuotaRef.current;
    }
  }, []);

  // Proactive background silent Drive session hydration & renewal for owner (no repeat reconnect popups)
  useEffect(() => {
    if (!authReady || !isOwner) return;
    let cancelled = false;

    const ensureFreshDriveInBackground = async () => {
      if (cancelled) return;
      const meta = getStoredDriveSessionMeta();
      if (!meta?.connected || meta.manuallyDisconnected) return;
      if (meta.quota && !driveQuotaRef.current) {
        setDriveQuota(meta.quota);
      }
      const active = getDriveAccessToken();
      const exp = getDriveTokenExpiresAt();
      if (!active || exp - Date.now() < 6 * 60_000) {
        const silent = await refreshDriveTokenSilently();
        if (cancelled) return;
        if (silent.ok && silent.accessToken) {
          try {
            const qInfo = await getDriveAccountAndQuota(silent.accessToken);
            if (!cancelled) {
              setDriveQuota(qInfo);
              saveDriveSessionQuota(qInfo);
              setDriveError(null);
              driveSilentErrShownRef.current = null;
            }
          } catch {}
        } else if (silent.reasonArabic && driveSilentErrShownRef.current !== silent.reasonArabic) {
          driveSilentErrShownRef.current = silent.reasonArabic;
          setDriveError(silent.reasonArabic);
        }
      } else if (!driveQuotaRef.current) {
        void refreshDriveQuota();
      }
    };

    void ensureFreshDriveInBackground();
    const timer = window.setInterval(() => {
      void ensureFreshDriveInBackground();
    }, 10 * 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void ensureFreshDriveInBackground();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [authReady, isOwner, refreshDriveQuota]);

  const handleConnectSchoolDrive = async (): Promise<DriveQuotaInfo | null> => {
    setDriveError(null);
    driveSilentErrShownRef.current = null;
    setDriveConnecting(true);
    try {
      const meta = getStoredDriveSessionMeta();
      const { user, accessToken } = await connectSchoolGoogleDrive({
        forceConsent: Boolean(!meta?.connected || meta?.manuallyDisconnected),
      });
      setFirebaseUser(user);
      const qInfo = await getDriveAccountAndQuota(accessToken);
      setDriveQuota(qInfo);
      saveDriveSessionQuota(qInfo);
      return qInfo;
    } catch (err: any) {
      clearDriveAccessToken(false);
      setDriveError(
        err?.code === 'auth/popup-closed-by-user'
          ? 'تم إغلاق نافذة ربط Google Drive قبل استكمال الإذن.'
          : err?.message || `تعذر ربط Google Drive لحساب المدرسة (${SCHOOL_DRIVE_EMAIL})`
      );
      return null;
    } finally {
      setDriveConnecting(false);
    }
  };

  const handleDisconnectSchoolDrive = () => {
    clearDriveAccessToken(true);
    driveSilentErrShownRef.current = null;
    setDriveQuota(null);
    setDriveError(null);
  };

  const handleSaveManualToken = async (token: string) => {
    setDriveError(null);
    try {
      const { accessToken } = saveManualDriveAccessToken(token);
      const qInfo = await getDriveAccountAndQuota(accessToken);
      setDriveQuota(qInfo);
      saveDriveSessionQuota(qInfo);
    } catch (err: any) {
      setDriveError(err?.message || 'فشل التحقق من رمز Google Drive المدخل.');
    }
  };

  const handleAddCurriculumFile = async (
    data: Omit<CurriculumFileRecord, 'id' | 'ownerId' | 'createdAt' | 'downloadUrl' | 'storagePath' | 'savedInFirebase'>,
    rawFile: File | null,
    fallbackDownloadUrl?: string,
    ingestOptions?: {
      autoClassify?: boolean;
      overrideGrade?: EducationGrade;
      overrideStage?: EducationStage;
      onProgress?: (info: IngestStageProgress) => void;
    }
  ): Promise<AddCurriculumFileResult> => {
    if (!isOwner || !firebaseUser) {
      throw new Error(`هذه الميزة متاحة لحساب المالك فقط (${SCHOOL_DRIVE_EMAIL}).`);
    }

    const fileId = `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    let fileHash = data.fileHash || '';
    let fileSizeBytes = rawFile ? rawFile.size : Number(data.fileSizeBytes || 0);
    let extractedText = data.contentText || '';
    let activeDriveToken: string | null = null;

    if (rawFile) {
      if (driveConnecting) {
        throw new Error('جاري استكمال ربط Google Drive لحساب المدرسة — انتظر ظهور المساحة المتاحة أولاً.');
      }

      activeDriveToken = getDriveAccessToken();
      if (!activeDriveToken && getStoredDriveSessionMeta()?.connected && !getStoredDriveSessionMeta()?.manuallyDisconnected) {
        const silent = await refreshDriveTokenSilently();
        if (silent.ok && silent.accessToken) {
          activeDriveToken = silent.accessToken;
        }
      }
      if (!activeDriveToken) {
        throw new Error(
          `يرجى ربط Google Drive لحساب المدرسة (${SCHOOL_DRIVE_EMAIL}) أولاً وتأكيد ظهور المساحة المتاحة قبل بدء الرفع.`
        );
      }

      // Settle & verify school Drive quota BEFORE hashing/reading chunks
      let verifiedQuota = driveQuota;
      if (!verifiedQuota || !verifiedQuota.isSchoolAccount || verifiedQuota.email !== SCHOOL_DRIVE_EMAIL || verifiedQuota.limitBytes <= 0) {
        verifiedQuota = await getDriveAccountAndQuota(activeDriveToken);
        setDriveQuota(verifiedQuota);
        saveDriveSessionQuota(verifiedQuota);
      }
      if (verifiedQuota.freeBytes < rawFile.size) {
        throw new Error(
          `المساحة المتاحة في Google Drive (${formatBytesArabic(verifiedQuota.freeBytes)}) غير كافية لحجم الملف (${formatBytesArabic(rawFile.size)}).`
        );
      }

      // Confirm live File handle is readable before starting slice work
      await verifyFileReadable(rawFile);

      try {
        if (!fileHash) {
          ingestOptions?.onProgress?.({
            stage: 'hashing',
            percent: null,
            stageLabel: `بيحسب البصمة (${formatBytesArabic(rawFile.size)})...`,
          });
          fileHash = await computeFileSha256(rawFile, {
            fileName: rawFile.name,
            onProgress: (pct) => {
              ingestOptions?.onProgress?.({
                stage: 'hashing',
                percent: null,
                stageLabel: pct >= 100 ? 'اكتمل حساب البصمة' : `بيحسب البصمة (${pct}%)`,
              });
            },
          });
        }

        const existingRefTitle = knownFileHashesRef.current.get(fileHash);
        const existingApprovedDup = curriculumFiles.find((f) => f.fileHash && f.fileHash === fileHash);
        const existingPendingDup = pendingReviews.find((p) => p.fileHash && p.fileHash === fileHash);
        if (existingRefTitle || existingApprovedDup || existingPendingDup) {
          const dupTitle =
            existingApprovedDup?.title || existingPendingDup?.title || existingRefTitle || rawFile.name;
          throw new Error(`DUPLICATE_FILE::ملف مكرر بنفس البصمة (${dupTitle}) — تم رفض التكرار فوراً.`);
        }

        // Filename-first fast classification; if ambiguous/missing any field, run server-side first-page & cover OCR
        const fnCheck = ingestOptions?.autoClassify
          ? classifyCurriculumFile({
              fileName: data.fileName || data.title || rawFile.name,
              extractedText,
              overrideStage: ingestOptions.overrideStage,
              overrideGrade: ingestOptions.overrideGrade,
            })
          : null;
        const canSkipPdfWait =
          !ingestOptions?.autoClassify ||
          Boolean(fnCheck && !fnCheck.needsReview && fnCheck.term !== 'unknown' && fnCheck.confidence >= 90);

        if (canSkipPdfWait) {
          ingestOptions?.onProgress?.({
            stage: 'classifying',
            percent: null,
            stageLabel: 'تم التصنيف الفوري من اسم الملف — جاري تجهيز الرفع...',
          });
        } else {
          ingestOptions?.onProgress?.({
            stage: 'classifying',
            percent: null,
            stageLabel: 'بيقرأ الغلاف وأول صفحة على الخادم (OCR عربي)...',
          });
          let serverRead: ServerFirstPageClassificationResponse | null = null;
          let hardTimer: number | undefined;
          const headRes = await Promise.race([
            extractCoverImageAndHeadSlice(rawFile, rawFile.name, { timeoutMs: 8_000 }),
            new Promise<Awaited<ReturnType<typeof extractCoverImageAndHeadSlice>>>((resolve) => {
              hardTimer = window.setTimeout(() => {
                resolve({
                  firstPageText: '',
                  isScannedLikely: true,
                  fallbackNotice: 'انتهت مهلة تجهيز الغلاف محلياً — تم إكمال التصنيف من اسم الملف.',
                });
              }, 8_000);
            }),
          ]).finally(() => {
            if (hardTimer !== undefined) window.clearTimeout(hardTimer);
          });

          if (headRes.firstPageText.trim().length > 0) {
            extractedText = extractedText.trim()
              ? `${extractedText.trim()}\n\n--- مقتطف الصفحات الأولى ---\n${headRes.firstPageText}`
              : headRes.firstPageText;
          }

          if (headRes.coverImageBase64 || headRes.pdfSnippetBase64 || headRes.firstPageText.trim().length > 15) {
            try {
              const idToken = await firebaseUser.getIdToken(false);
              serverRead = await callServerClassifyFirstPage({
                backendBaseUrl: resolveBackendBaseUrl(),
                idToken,
                fileName: data.fileName || data.title || rawFile.name,
                firstPageText: headRes.firstPageText,
                coverImageBase64: headRes.coverImageBase64,
                coverMimeType: headRes.coverMimeType,
                pdfSnippetBase64: headRes.pdfSnippetBase64,
                timeoutMs: 14_000,
              });
            } catch (ocrErr: any) {
              serverRead = {
                ok: false,
                reasonArabic: ocrErr?.message || 'تعذر الاتصال بخادم فحص الغلاف — تم الاعتماد على اسم الملف.',
              };
            }
          } else if (headRes.fallbackNotice) {
            serverRead = { ok: false, reasonArabic: headRes.fallbackNotice };
          }

          (data as any).__serverRead = serverRead;
        }
      } catch (err) {
        if (isFileHandleLostError(err)) {
          throw new FileHandleLostError(rawFile.name);
        }
        throw err;
      }
    }

    const serverReadPayload = ((data as any).__serverRead || null) as ServerFirstPageClassificationResponse | null;
    if ((data as any).__serverRead !== undefined) {
      delete (data as any).__serverRead;
    }

    const classified = ingestOptions?.autoClassify
      ? mergeThreeSourceClassification({
          fileName: data.fileName || data.title || rawFile?.name || 'file.pdf',
          extractedText,
          serverRead: serverReadPayload,
          overrideStage: ingestOptions.overrideStage,
          overrideGrade: ingestOptions.overrideGrade,
        })
      : mergeThreeSourceClassification({
          fileName: data.fileName || data.title || rawFile?.name || 'file.pdf',
          extractedText,
          serverRead: serverReadPayload,
          overrideStage: data.stage || (data.grade ? getStageForGrade(data.grade) : 'المرحلة الإعدادية'),
          overrideGrade: data.grade || 'الصف الثاني الإعدادي',
          overrideSubjectId: data.subjectId,
          overrideTerm: data.term,
          overrideFileType: normalizeCanonicalFileType(data.fileType),
          overrideSeries: data.series,
        });

    const resolvedStage: EducationStage = data.stage || classified.stage;
    const resolvedGrade: EducationGrade = data.grade || classified.grade;
    const resolvedSubjectId: SubjectId = ingestOptions?.autoClassify ? classified.subjectId : data.subjectId;
    const resolvedSubjectName =
      ingestOptions?.autoClassify
        ? classified.subjectName
        : data.subjectName || getSubjectById(resolvedSubjectId).name;
    const resolvedTerm: 'term1' | 'term2' | 'unknown' = ingestOptions?.autoClassify
      ? classified.term
      : data.term;
    const resolvedFileType: CurriculumFileType = ingestOptions?.autoClassify
      ? classified.fileType
      : normalizeCanonicalFileType(data.fileType);
    const resolvedSeries = ingestOptions?.autoClassify ? classified.series : data.series || classified.series;
    const resolvedYear = data.year || classified.year || '2026/2027';
    // NEVER allow unknown term into approved curriculum_files!
    const resolvedNeedsReview =
      resolvedTerm === 'unknown' ||
      (typeof data.needsReview === 'boolean' ? data.needsReview : classified.needsReview);
    const resolvedReviewReason = data.reviewReason || classified.reviewReason;
    const resolvedScopeTag = data.scopeTag || classified.scopeTag;
    const resolvedConfidence =
      typeof data.confidence === 'number' ? data.confidence : classified.confidence;
    const resolvedPageOneSummary = classified.pageOneSummary;
    const resolvedMissingFields = classified.missingFields;
    const resolvedSourceAgreement = classified.sourceAgreement;

    const cleanTitle = (
      data.title ||
      (rawFile ? rawFile.name.replace(/\.[^.]+$/, '') : `${resolvedFileType} — ${resolvedSubjectName}`)
    )
      .trim()
      .slice(0, 200);

    const safeFileSize =
      data.fileSize || (rawFile ? formatBytesArabic(rawFile.size) : formatBytesArabic(extractedText.length));
    const finalContentText =
      extractedText.trim() ||
      `[${cleanTitle}]\nالمادة: ${resolvedSubjectName} (${resolvedGrade} — ${
        resolvedTerm === 'term1'
          ? 'الترم الأول'
          : resolvedTerm === 'term2'
          ? 'الترم الثاني'
          : 'ترم غير محدد'
      })\nالنوع: ${resolvedFileType}\nالسنة: ${resolvedYear}`;

    let downloadUrl =
      fallbackDownloadUrl && /^https?:\/\//i.test(fallbackDownloadUrl)
        ? fallbackDownloadUrl.slice(0, 1000)
        : '#';
    let driveFileId = data.driveFileId || '';
    let driveFolderId = data.driveFolderId || '';
    let driveFolderPath = data.driveFolderPath || '';
    let storageUploaded = false;

    if (rawFile) {
      const token = activeDriveToken || getDriveAccessToken();
      if (!token) {
        throw new Error(
          `يرجى ربط Google Drive لحساب المدرسة (${SCHOOL_DRIVE_EMAIL}) أولاً ليتم حفظ الملف في Drive مباشرة.`
        );
      }

      ingestOptions?.onProgress?.({
        stage: 'uploading',
        percent: 0,
        stageLabel: 'بيجهز مجلد Drive...',
      });

      const folder = await ensureOrganizedLibraryFolder(token, {
        stage: resolvedStage,
        grade: resolvedGrade,
        subjectName: resolvedSubjectName,
        term: resolvedTerm,
        fileType: resolvedFileType,
        needsReview: resolvedNeedsReview,
      });

      const uploaded = await uploadFileToDriveFolder(
        token,
        rawFile,
        data.fileName || rawFile.name,
        folder.folderId,
        `${cleanTitle} | ${resolvedGrade} | ${resolvedSubjectName} | ${resolvedYear}`,
        (pct, sentBytes, totalBytes) => {
          ingestOptions?.onProgress?.({
            stage: 'uploading',
            percent: pct,
            stageLabel: `بيترفع ${pct}% (${formatBytesArabic(sentBytes)} / ${formatBytesArabic(totalBytes)})`,
          });
        }
      );

      driveFileId = uploaded.driveFileId;
      driveFolderId = uploaded.driveFolderId;
      driveFolderPath = folder.folderPath;
      downloadUrl = uploaded.webViewLink || uploaded.downloadUrl;
      fileSizeBytes = uploaded.sizeBytes || rawFile.size;
      storageUploaded = true;
    }

    ingestOptions?.onProgress?.({
      stage: 'saving_card',
      percent: null,
      stageLabel: 'بيحفظ البطاقة في Firestore...',
    });

    if (resolvedNeedsReview && driveFileId) {
      const reviewPath = `curriculum_pending_review/${fileId}`;
      try {
        await setDoc(doc(db, 'curriculum_pending_review', fileId), {
          title: cleanTitle,
          stage: resolvedStage,
          grade: resolvedGrade,
          subjectId: resolvedSubjectId,
          subjectName: resolvedSubjectName.slice(0, 80),
          term: resolvedTerm,
          unit: (data.unit || 'الوحدة الأولى').slice(0, 120),
          lesson: (data.lesson || cleanTitle).slice(0, 160),
          fileType: resolvedFileType,
          series: resolvedSeries.slice(0, 80),
          year: resolvedYear.slice(0, 40),
          confidence: Math.min(100, Math.max(0, Math.round(resolvedConfidence))),
          fileHash: (fileHash || fileId).slice(0, 128),
          fileSizeBytes: Math.max(0, Math.round(fileSizeBytes)),
          fileSize: safeFileSize.slice(0, 40),
          fileName: (data.fileName || rawFile?.name || cleanTitle).slice(0, 180),
          driveFileId,
          driveFolderId,
          driveFolderPath: driveFolderPath.slice(0, 400),
          downloadUrl,
          scopeTag: resolvedScopeTag,
          reviewReason: resolvedReviewReason.slice(0, 400),
          ...(resolvedPageOneSummary
            ? { pageOneSummary: resolvedPageOneSummary.slice(0, 950) }
            : {}),
          ...(resolvedMissingFields && resolvedMissingFields.length > 0
            ? { missingFields: resolvedMissingFields.slice(0, 10) }
            : {}),
          ...(resolvedSourceAgreement
            ? { sourceAgreement: resolvedSourceAgreement }
            : {}),
          contentText: finalContentText.slice(0, 180000),
          ownerId: firebaseUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err: any) {
        // Prevent orphan Drive file if Firestore card write fails, and NEVER mark completed
        if (driveFileId && activeDriveToken) {
          await deleteDriveFile(activeDriveToken, driveFileId).catch(() => {});
        }
        try {
          handleFirestoreError(err, OperationType.CREATE, reviewPath);
        } catch (wrappedErr: any) {
          const reason = err?.message || wrappedErr?.message || 'فشل الكتابة في Firestore';
          throw new Error(`فشل حفظ بطاقة المراجعة في Firestore (${reason}) — لم يُعتمد الملف كمكتمل.`);
        }
      }

      if (fileHash) {
        knownFileHashesRef.current.set(fileHash, cleanTitle);
      }
      if (rawFile) {
        void refreshDriveQuota();
      }

      const pendingItem: PendingReviewLibraryItem = {
        id: fileId,
        title: cleanTitle,
        stage: resolvedStage,
        grade: resolvedGrade,
        subjectId: resolvedSubjectId,
        subjectName: resolvedSubjectName,
        term: resolvedTerm,
        unit: data.unit || 'الوحدة الأولى',
        lesson: data.lesson || cleanTitle,
        fileType: resolvedFileType,
        series: resolvedSeries,
        year: resolvedYear,
        confidence: resolvedConfidence,
        fileHash: fileHash || fileId,
        fileSizeBytes,
        fileSize: safeFileSize,
        fileName: data.fileName || rawFile?.name || cleanTitle,
        driveFileId,
        driveFolderId,
        driveFolderPath: driveFolderPath || 'مكتبة سونيا / محتاج تأكيد',
        downloadUrl,
        scopeTag: resolvedScopeTag,
        reviewReason: resolvedReviewReason,
        ...(resolvedPageOneSummary ? { pageOneSummary: resolvedPageOneSummary } : {}),
        ...(resolvedMissingFields && resolvedMissingFields.length > 0
          ? { missingFields: resolvedMissingFields }
          : {}),
        ...(resolvedSourceAgreement ? { sourceAgreement: resolvedSourceAgreement } : {}),
        contentText: finalContentText.slice(0, 180000),
        ownerId: firebaseUser.uid,
        createdAt: new Date().toISOString(),
      };
      setPendingReviews((prev) => [pendingItem, ...prev]);

      return {
        savedInFirebase: true,
        storageUploaded,
        needsReview: true,
        reviewReason: resolvedReviewReason,
        driveFileId,
        driveFolderPath,
        fileHash,
        confidence: resolvedConfidence,
        detectedStage: resolvedStage,
        detectedGrade: resolvedGrade,
        detectedSubjectId: resolvedSubjectId,
        detectedTerm: resolvedTerm,
        detectedFileType: resolvedFileType,
        storageNote: `تم حفظ الملف في Drive (${driveFolderPath}) وإضافته لقائمة «محتاج تأكيد» لمراجعتك.`,
      };
    }

    const approvedTerm: 'term1' | 'term2' = resolvedTerm === 'term2' ? 'term2' : 'term1';
    const cardPath = `curriculum_files/${fileId}`;
    try {
      await setDoc(doc(db, 'curriculum_files', fileId), {
        title: cleanTitle,
        stage: resolvedStage,
        grade: resolvedGrade,
        subjectId: resolvedSubjectId,
        subjectName: resolvedSubjectName.slice(0, 80),
        term: approvedTerm,
        unit: (data.unit || 'الوحدة الأولى').slice(0, 120),
        lesson: (data.lesson || cleanTitle).slice(0, 160),
        pageRange: (data.pageRange || 'PDF').slice(0, 60),
        fileType: resolvedFileType,
        series: resolvedSeries.slice(0, 80),
        year: resolvedYear.slice(0, 40),
        confidence: Math.min(100, Math.max(0, Math.round(resolvedConfidence))),
        fileHash: (fileHash || '').slice(0, 128),
        fileSizeBytes: Math.max(0, Math.round(fileSizeBytes)),
        driveFileId,
        driveFolderId,
        driveFolderPath: driveFolderPath.slice(0, 400),
        scopeTag: resolvedScopeTag,
        needsReview: false,
        reviewReason: resolvedReviewReason.slice(0, 300),
        contentText: finalContentText.slice(0, 180000),
        fileName: (data.fileName || rawFile?.name || cleanTitle).slice(0, 180),
        fileSize: safeFileSize.slice(0, 40),
        downloadUrl,
        storagePath: driveFolderPath ? `gdrive://${driveFileId}` : '',
        ownerId: firebaseUser.uid,
        createdAt: serverTimestamp(),
      });
    } catch (err: any) {
      if (driveFileId && activeDriveToken) {
        await deleteDriveFile(activeDriveToken, driveFileId).catch(() => {});
      }
      try {
        handleFirestoreError(err, OperationType.CREATE, cardPath);
      } catch (wrappedErr: any) {
        const reason = err?.message || wrappedErr?.message || 'فشل الكتابة في Firestore';
        throw new Error(`فشل حفظ البطاقة في Firestore (${reason}) — لم يُعتمد الملف كمكتمل.`);
      }
    }

    if (fileHash) {
      knownFileHashesRef.current.set(fileHash, cleanTitle);
    }
    if (rawFile) {
      void refreshDriveQuota();
    }

    const record: CurriculumFileRecord = {
      ...data,
      id: fileId,
      title: cleanTitle,
      stage: resolvedStage,
      grade: resolvedGrade,
      subjectId: resolvedSubjectId,
      subjectName: resolvedSubjectName,
      term: approvedTerm,
      fileType: resolvedFileType,
      series: resolvedSeries,
      year: resolvedYear,
      confidence: resolvedConfidence,
      fileHash,
      fileSizeBytes,
      driveFileId,
      driveFolderId,
      driveFolderPath,
      scopeTag: resolvedScopeTag,
      needsReview: false,
      reviewReason: resolvedReviewReason,
      contentText: finalContentText.slice(0, 180000),
      fileSize: safeFileSize,
      ownerId: firebaseUser.uid,
      downloadUrl,
      storagePath: driveFolderPath ? `gdrive://${driveFileId}` : '',
      createdAt: new Date().toISOString(),
      savedInFirebase: true,
    };
    setCurriculumFiles((prev) => [record, ...prev]);

    return {
      savedInFirebase: true,
      storageUploaded,
      needsReview: false,
      driveFileId,
      driveFolderPath,
      fileHash,
      confidence: resolvedConfidence,
      detectedStage: resolvedStage,
      detectedGrade: resolvedGrade,
      detectedSubjectId: resolvedSubjectId,
      detectedTerm: approvedTerm,
      detectedFileType: resolvedFileType,
      storageNote: storageUploaded
        ? `تم الرفع إلى Google Drive (${driveFolderPath}) وحفظ البطاقة والفهرس في Firestore ✓`
        : 'تم حفظ البطاقة والفهرس في Firestore بنجاح ✓',
    };
  };

  // --- Persistent Resumable Background Upload Manager (survives tab switches, screen locks & drops) ---
  const syncUploadSessionToFirestore = useCallback(
    async (rec: UploadSessionRecord, removeRemote = false) => {
      if (!isOwner || !firebaseUser) return;
      const docRef = doc(db, 'curriculum_upload_sessions', rec.sessionId);
      if (removeRemote) {
        await deleteDoc(docRef).catch(() => {});
        return;
      }
      try {
        const cls = rec.classification;
        await setDoc(docRef, {
          sessionId: rec.sessionId,
          fileName: rec.fileName.slice(0, 200),
          fileSizeBytes: Math.max(0, Math.round(rec.fileSizeBytes)),
          fileSizeLabel: rec.fileSizeLabel.slice(0, 40),
          ...(rec.fileHash ? { fileHash: rec.fileHash.slice(0, 128) } : {}),
          ...(cls?.title ? { title: cls.title.slice(0, 200) } : {}),
          ...(cls?.stage ? { stage: cls.stage } : {}),
          ...(cls?.grade ? { grade: cls.grade.slice(0, 60) } : {}),
          ...(cls?.subjectId ? { subjectId: cls.subjectId } : {}),
          ...(cls?.subjectName ? { subjectName: cls.subjectName.slice(0, 80) } : {}),
          ...(cls?.term ? { term: cls.term } : {}),
          ...(cls?.fileType ? { fileType: cls.fileType } : {}),
          ...(cls?.series ? { series: cls.series.slice(0, 80) } : {}),
          ...(cls?.year ? { year: cls.year.slice(0, 40) } : {}),
          ...(cls?.scopeTag ? { scopeTag: cls.scopeTag } : {}),
          ...(typeof cls?.confidence === 'number'
            ? { confidence: Math.min(100, Math.max(0, Math.round(cls.confidence))) }
            : {}),
          ...(typeof cls?.needsReview === 'boolean' ? { needsReview: cls.needsReview } : {}),
          ...(rec.driveSessionUri ? { driveSessionUri: rec.driveSessionUri.slice(0, 2000) } : {}),
          ...(rec.driveFolderId ? { driveFolderId: rec.driveFolderId.slice(0, 180) } : {}),
          ...(rec.driveFolderPath ? { driveFolderPath: rec.driveFolderPath.slice(0, 400) } : {}),
          uploadedBytes: Math.max(0, Math.round(rec.uploadedBytes)),
          percent: Math.min(100, Math.max(0, Math.round(rec.percent))),
          status: rec.status,
          stepLabel: (rec.stepLabel || rec.status).slice(0, 220),
          ...(rec.classificationNotice
            ? { classificationNotice: rec.classificationNotice.slice(0, 400) }
            : {}),
          ...(rec.errorReason ? { errorReason: rec.errorReason.slice(0, 500) } : {}),
          ownerId: firebaseUser.uid,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Firestore upload session checkpoint deferred:', err);
      }
    },
    [firebaseUser, isOwner]
  );

  const patchUploadSession = useCallback(
    (
      sessionId: string,
      patch: Partial<UploadSessionRecord>,
      opts?: { syncRemote?: boolean; removeRemote?: boolean; removeLocal?: boolean }
    ): UploadSessionRecord | null => {
      let updatedRec: UploadSessionRecord | null = null;
      const nowIso = new Date().toISOString();
      const nextList = uploadSessionsRef.current.map((item) => {
        if (item.sessionId !== sessionId) return item;
        updatedRec = { ...item, ...patch, updatedAt: nowIso };
        return updatedRec;
      });
      if (!updatedRec) return null;
      uploadSessionsRef.current = nextList;
      setUploadSessions(nextList);

      if (opts?.removeLocal) {
        void deleteUploadSessionLocal(sessionId);
      } else {
        void saveUploadSessionLocal(updatedRec);
      }
      if (opts?.syncRemote || opts?.removeRemote) {
        void syncUploadSessionToFirestore(updatedRec, Boolean(opts?.removeRemote));
      }
      return updatedRec;
    },
    [syncUploadSessionToFirestore]
  );

  const processSingleUploadSession = useCallback(
    async (sessionId: string): Promise<void> => {
      const current = uploadSessionsRef.current.find((s) => s.sessionId === sessionId);
      if (!current || current.status !== 'queued') return;
      if (!isOwner || !firebaseUser) {
        patchUploadSession(
          sessionId,
          {
            status: 'failed',
            stepLabel: 'فشل ❌',
            errorReason: `هذه الميزة متاحة لحساب المالك فقط (${SCHOOL_DRIVE_EMAIL}).`,
          },
          { syncRemote: true }
        );
        return;
      }

      const rawFile = liveUploadFilesRef.current.get(sessionId);
      if (!rawFile) {
        patchUploadSession(
          sessionId,
          {
            status: 'awaiting_reselect',
            stepLabel: `محتاج إعادة اختيار الملف لإكمال ${current.percent}%`,
            errorReason: `اختار نفس الملف ده تاني (${current.fileName}) عشان أكمل من ${current.percent}%.`,
          },
          { syncRemote: true }
        );
        return;
      }

      const ctrl = new AbortController();
      const ctrlEntry = { abortController: ctrl, pauseRequested: false };
      activeUploadCtrlRef.current.set(sessionId, ctrlEntry);

      const getLatest = () =>
        uploadSessionsRef.current.find((s) => s.sessionId === sessionId) || current;

      try {
        let activeDriveToken = getDriveAccessToken();
        if (!activeDriveToken) {
          const meta = getStoredDriveSessionMeta();
          if (meta?.connected && !meta.manuallyDisconnected) {
            const silent = await refreshDriveTokenSilently();
            if (silent.ok && silent.accessToken) {
              activeDriveToken = silent.accessToken;
            } else {
              throw new DriveAuthExpiredError(
                silent.reasonArabic ||
                  `انتهت صلاحية ربط Google Drive (${SCHOOL_DRIVE_EMAIL}) — اضغطي «تجديد اتصال Drive» ثم «استئناف» للمتابعة من ${current.percent}%.`
              );
            }
          } else {
            throw new DriveAuthExpiredError(
              `انتهت صلاحية ربط Google Drive (${SCHOOL_DRIVE_EMAIL}) — اضغطي «ربط Drive» ثم «استئناف» للمتابعة من ${current.percent}%.`
            );
          }
        }

        let verifiedQuota = driveQuotaRef.current;
        if (
          !verifiedQuota ||
          !verifiedQuota.isSchoolAccount ||
          verifiedQuota.email !== SCHOOL_DRIVE_EMAIL ||
          verifiedQuota.limitBytes <= 0
        ) {
          verifiedQuota = await getDriveAccountAndQuota(activeDriveToken);
          setDriveQuota(verifiedQuota);
          saveDriveSessionQuota(verifiedQuota);
        }

        // Only verify total quota when starting a brand-new upload (not already partially uploaded on Drive)
        const remainingBytes = Math.max(0, rawFile.size - (getLatest().uploadedBytes || 0));
        if (verifiedQuota.freeBytes < remainingBytes) {
          throw new Error(
            `المساحة المتاحة في Google Drive (${formatBytesArabic(verifiedQuota.freeBytes)}) غير كافية للجزء المتبقي (${formatBytesArabic(remainingBytes)}).`
          );
        }

        await verifyFileReadable(rawFile);

        // STEP 1: SHA-256 fingerprint on 4 MiB slices (NEVER report 100% upload % during hashing)
        let fileHash = getLatest().fileHash || '';
        if (!fileHash) {
          patchUploadSession(
            sessionId,
            {
              status: 'hashing',
              percent: getLatest().uploadedBytes > 0 ? getLatest().percent : 0,
              stepStartedAt: new Date().toISOString(),
              stepLabel: `بيحسب البصمة (${formatBytesArabic(rawFile.size)})...`,
              errorReason: undefined,
            },
            { syncRemote: true }
          );
          let lastHashPct = -1;
          fileHash = await computeFileSha256(rawFile, {
            fileName: rawFile.name,
            signal: ctrl.signal,
            onProgress: (pct) => {
              if (pct === lastHashPct) return;
              lastHashPct = pct;
              patchUploadSession(sessionId, {
                status: 'hashing',
                stepLabel:
                  pct >= 100
                    ? 'اكتمل حساب البصمة — جاري فحص التكرار...'
                    : `بيفحص البصمة (SHA-256) (${pct}%)`,
              });
            },
          });
          patchUploadSession(
            sessionId,
            {
              fileHash,
              stepLabel: 'تم حساب البصمة — جاري الانتقال للتصنيف...',
            },
            { syncRemote: true }
          );
        }

        if (ctrlEntry.pauseRequested) throw new UploadPausedError(getLatest().uploadedBytes, rawFile.size, getLatest().driveSessionUri);
        if (ctrl.signal.aborted) throw new UploadCancelledError();

        // Check duplicate hash only if we don't already have an active resumed Drive URI for this session
        if (!getLatest().driveSessionUri) {
          const dupTitle = knownFileHashesRef.current.get(fileHash);
          if (dupTitle) {
            patchUploadSession(
              sessionId,
              {
                status: 'duplicate',
                percent: 0,
                completedAt: new Date().toISOString(),
                stepLabel: 'مكرر ⏭️',
                errorReason: `ملف مكرر بنفس البصمة (${dupTitle}) — تم رفض التكرار فوراً.`,
              },
              { removeRemote: true }
            );
            liveUploadFilesRef.current.delete(sessionId);
            return;
          }
        }

        // STEP 2: Filename-First Fast Classification + Genuine Full Outer Promise.race (10s max) for ambiguous PDFs
        let cls = getLatest().classification;
        let classificationNotice = getLatest().classificationNotice;

        if (!cls) {
          patchUploadSession(
            sessionId,
            {
              status: 'classifying',
              percent: getLatest().uploadedBytes > 0 ? getLatest().percent : 0,
              stepStartedAt: new Date().toISOString(),
              stepLabel: 'بيصنف الملف...',
              errorReason: undefined,
            },
            { syncRemote: true }
          );

          const sSnap = getLatest();
          const autoMode = sSnap.autoClassify;
          const md = sSnap.manualDefaults || {};
          let extractedText = md.contentText || '';

          // Run filename classification FIRST without blocking on PDF bytes
          const filenameClassified = autoMode
            ? classifyCurriculumFile({
                fileName: rawFile.name,
                extractedText,
                overrideStage: sSnap.overrideStage,
                overrideGrade: sSnap.overrideGrade,
              })
            : classifyCurriculumFile({
                fileName: rawFile.name,
                extractedText,
                overrideStage:
                  sSnap.overrideStage ||
                  (sSnap.overrideGrade ? getStageForGrade(sSnap.overrideGrade) : 'المرحلة الإعدادية'),
                overrideGrade: sSnap.overrideGrade || 'الصف الثاني الإعدادي',
                overrideSubjectId: md.subjectId || 'arabic',
                overrideTerm: md.term || 'term1',
                overrideFileType: normalizeCanonicalFileType(md.fileType || 'مذكرات'),
                overrideSeries: md.series,
              });

          const canClassifyImmediatelyFromName =
            !autoMode ||
            (!filenameClassified.needsReview &&
              filenameClassified.term !== 'unknown' &&
              filenameClassified.confidence >= 90);

          let finalClassified = filenameClassified;
          let serverRead: ServerFirstPageClassificationResponse | null = null;

          if (canClassifyImmediatelyFromName) {
            classificationNotice =
              'تم التصنيف الفوري من اسم الملف والانتقال للرفع مباشرة دون تعطيل قراءة صفحات PDF.';
          } else {
            patchUploadSession(sessionId, {
              status: 'classifying',
              stepLabel: 'بيقرأ الغلاف وأول صفحة على الخادم (OCR عربي)...',
            });

            let hardTimer: number | undefined;
            const headRes = await Promise.race([
              extractCoverImageAndHeadSlice(rawFile, rawFile.name, {
                timeoutMs: 8_000,
                signal: ctrl.signal,
              }),
              new Promise<Awaited<ReturnType<typeof extractCoverImageAndHeadSlice>>>((resolve) => {
                hardTimer = window.setTimeout(() => {
                  resolve({
                    firstPageText: '',
                    isScannedLikely: true,
                    fallbackNotice:
                      'انتهت مهلة تجهيز صورة الغلاف محلياً (8 ثواني) — تم التصنيف من اسم الملف ومتابعة الرفع فوراً.',
                  });
                }, 8_000);
              }),
            ]).finally(() => {
              if (hardTimer !== undefined) window.clearTimeout(hardTimer);
            });

            if (headRes.firstPageText && headRes.firstPageText.trim().length > 0) {
              extractedText = extractedText.trim()
                ? `${extractedText.trim()}\n\n--- مقتطف الصفحات الأولى ---\n${headRes.firstPageText}`
                : headRes.firstPageText;
            }

            if (
              headRes.coverImageBase64 ||
              headRes.pdfSnippetBase64 ||
              headRes.firstPageText.trim().length > 15
            ) {
              try {
                const idToken = await firebaseUser.getIdToken(false);
                serverRead = await callServerClassifyFirstPage({
                  backendBaseUrl: resolveBackendBaseUrl(),
                  idToken,
                  fileName: rawFile.name,
                  firstPageText: headRes.firstPageText,
                  coverImageBase64: headRes.coverImageBase64,
                  coverMimeType: headRes.coverMimeType,
                  pdfSnippetBase64: headRes.pdfSnippetBase64,
                  timeoutMs: 14_000,
                  signal: ctrl.signal,
                });
              } catch (ocrErr: any) {
                if (isUploadCancelledError(ocrErr)) throw ocrErr;
                serverRead = {
                  ok: false,
                  reasonArabic:
                    ocrErr?.message ||
                    'تعذر الاتصال بخادم فحص الغلاف — تم التصنيف من اسم الملف ومتابعة الرفع.',
                };
              }
            } else if (headRes.fallbackNotice) {
              serverRead = { ok: false, reasonArabic: headRes.fallbackNotice };
            }

            if (serverRead && !serverRead.ok && serverRead.reasonArabic) {
              classificationNotice = serverRead.reasonArabic;
            } else if (serverRead?.ok && serverRead.hasVisualRead) {
              classificationNotice = 'تم فحص الغلاف وأول صفحة على الخادم (OCR عربي) ✓';
            } else if (headRes.fallbackNotice) {
              classificationNotice = headRes.fallbackNotice;
            }

            finalClassified = mergeThreeSourceClassification({
              fileName: rawFile.name,
              extractedText,
              serverRead,
              overrideStage: sSnap.overrideStage,
              overrideGrade: sSnap.overrideGrade,
            });
          }

          if (ctrlEntry.pauseRequested) throw new UploadPausedError(getLatest().uploadedBytes, rawFile.size, getLatest().driveSessionUri);
          if (ctrl.signal.aborted) throw new UploadCancelledError();

          const resolvedStage = sSnap.overrideStage || finalClassified.stage;
          const resolvedGrade = sSnap.overrideGrade || finalClassified.grade;
          const resolvedSubjectId = autoMode ? finalClassified.subjectId : md.subjectId || finalClassified.subjectId;
          const resolvedSubjectName = autoMode
            ? finalClassified.subjectName
            : getSubjectById(resolvedSubjectId).name;
          const resolvedTerm = autoMode ? finalClassified.term : md.term || finalClassified.term;
          const resolvedFileType = autoMode
            ? finalClassified.fileType
            : normalizeCanonicalFileType(md.fileType || finalClassified.fileType);
          const resolvedSeries = autoMode ? finalClassified.series : md.series || finalClassified.series;
          const resolvedYear = md.year || finalClassified.year || '2026/2027';
          const resolvedNeedsReview =
            resolvedTerm === 'unknown' || finalClassified.needsReview;
          const cleanTitle = (md.title || rawFile.name.replace(/\.[^.]+$/, '')).trim().slice(0, 200);
          const termStepText =
            resolvedTerm === 'term1' ? 'ترم 1' : resolvedTerm === 'term2' ? 'ترم 2' : 'ترم غير محدد';
          const finalText =
            extractedText.trim() ||
            `[${cleanTitle}]\nالمادة: ${resolvedSubjectName} (${resolvedGrade} — ${termStepText})\nالنوع: ${resolvedFileType}\nالسنة: ${resolvedYear}`;

          cls = {
            title: cleanTitle,
            stage: resolvedStage,
            grade: resolvedGrade,
            subjectId: resolvedSubjectId,
            subjectName: resolvedSubjectName,
            term: resolvedTerm,
            unit: (md.unit || 'الوحدة الأولى').slice(0, 120),
            lesson: (md.lesson || cleanTitle).slice(0, 160),
            pageRange: (md.pageRange || 'ملف PDF').slice(0, 60),
            fileType: resolvedFileType,
            series: resolvedSeries,
            year: resolvedYear,
            scopeTag: finalClassified.scopeTag,
            confidence: finalClassified.confidence,
            needsReview: resolvedNeedsReview,
            reviewReason: finalClassified.reviewReason,
            ...(finalClassified.pageOneSummary
              ? { pageOneSummary: finalClassified.pageOneSummary }
              : {}),
            ...(finalClassified.missingFields.length > 0
              ? { missingFields: finalClassified.missingFields }
              : {}),
            sourceAgreement: finalClassified.sourceAgreement,
            contentText: finalText.slice(0, 180000),
          };

          patchUploadSession(
            sessionId,
            {
              classification: cls,
              classificationNotice,
              stepLabel: `تم التصنيف: ${cls.subjectName} · ${cls.grade} (${termStepText})`,
            },
            { syncRemote: true }
          );
        }

        if (ctrlEntry.pauseRequested) throw new UploadPausedError(getLatest().uploadedBytes, rawFile.size, getLatest().driveSessionUri);
        if (ctrl.signal.aborted) throw new UploadCancelledError();

        // STEP 3: Prepare destination folder on Google Drive & run resumable chunked upload (with silent refresh retry on 401)
        const runDriveUploadWithSilentRefresh = async () => {
          const executeOnce = async (tokenToUse: string) => {
            let folderId = getLatest().driveFolderId || '';
            let folderPath = getLatest().driveFolderPath || '';
            if (!folderId) {
              patchUploadSession(sessionId, {
                status: 'uploading',
                stepStartedAt: new Date().toISOString(),
                stepLabel: 'بيجهز مجلد Google Drive...',
              });
              const folder = await ensureOrganizedLibraryFolder(tokenToUse, {
                stage: cls!.stage,
                grade: cls!.grade,
                subjectName: cls!.subjectName,
                term: cls!.term,
                fileType: cls!.fileType,
                needsReview: cls!.needsReview,
              });
              folderId = folder.folderId;
              folderPath = folder.folderPath;
              patchUploadSession(
                sessionId,
                {
                  driveFolderId: folderId,
                  driveFolderPath: folderPath,
                  status: 'uploading',
                  stepStartedAt: new Date().toISOString(),
                  stepLabel: getLatest().driveSessionUri
                    ? `بيستأنف الرفع من ${getLatest().percent}%...`
                    : 'بيجهز جلسة رفع Google Drive...',
                },
                { syncRemote: true }
              );
            } else {
              patchUploadSession(sessionId, {
                status: 'uploading',
                stepStartedAt: new Date().toISOString(),
                stepLabel: `بيستأنف الرفع من ${getLatest().percent}%...`,
              });
            }

            const uploadedRes = await uploadFileToDriveFolder(
              tokenToUse,
              rawFile,
              rawFile.name,
              folderId,
              `${cls!.title} | ${cls!.grade} | ${cls!.subjectName} | ${cls!.year}`,
              (pct, sentBytes, totalBytes) => {
                patchUploadSession(sessionId, {
                  status: 'uploading',
                  percent: pct,
                  uploadedBytes: sentBytes,
                  stepLabel: `بيترفع ${pct}% (${formatBytesArabic(sentBytes)} / ${formatBytesArabic(totalBytes)})`,
                });
              },
              {
                existingSessionUri: getLatest().driveSessionUri,
                initialOffset: getLatest().uploadedBytes,
                signal: ctrl.signal,
                isPaused: () => ctrlEntry.pauseRequested,
                onSessionCreated: (uri) => {
                  patchUploadSession(
                    sessionId,
                    { driveSessionUri: uri, uploadedBytes: 0, percent: 0 },
                    { syncRemote: true }
                  );
                },
                onChunkCommitted: (sentBytes, totalBytes, pct) => {
                  patchUploadSession(
                    sessionId,
                    {
                      status: 'uploading',
                      uploadedBytes: sentBytes,
                      percent: pct,
                      stepLabel: `بيترفع ${pct}% (${formatBytesArabic(sentBytes)} / ${formatBytesArabic(totalBytes)})`,
                    },
                    { syncRemote: true }
                  );
                },
                onWaitingNetwork: (sentBytes, totalBytes) => {
                  const pct = Math.min(99, Math.round((sentBytes / totalBytes) * 100));
                  patchUploadSession(
                    sessionId,
                    {
                      status: 'uploading',
                      uploadedBytes: sentBytes,
                      percent: pct,
                      stepLabel: `انقطع الإنترنت — محفوظ عند ${pct}% وفي انتظار عودة الشبكة...`,
                    },
                    { syncRemote: true }
                  );
                },
              }
            );
            return { uploaded: uploadedRes, folderPath, tokenUsed: tokenToUse };
          };

          try {
            return await executeOnce(activeDriveToken!);
          } catch (err) {
            if (err instanceof DriveAuthExpiredError && !getStoredDriveSessionMeta()?.manuallyDisconnected) {
              const silent = await refreshDriveTokenSilently();
              if (silent.ok && silent.accessToken) {
                activeDriveToken = silent.accessToken;
                return await executeOnce(silent.accessToken);
              }
              throw new DriveAuthExpiredError(
                silent.reasonArabic ||
                  `انتهت صلاحية ربط Google Drive عند ${getLatest().percent}% — اضغطي «تجديد اتصال Drive» ثم «استئناف».`
              );
            }
            throw err;
          }
        };

        const { uploaded, folderPath, tokenUsed } = await runDriveUploadWithSilentRefresh();
        activeDriveToken = tokenUsed;

        // STEP 4: Persist final Firestore card (ONLY mark complete AFTER Firestore write commits!)
        patchUploadSession(
          sessionId,
          {
            status: 'saving_card',
            uploadedBytes: rawFile.size,
            percent: 100,
            stepStartedAt: new Date().toISOString(),
            stepLabel: 'بيحفظ البطاقة والفهرس في Firestore...',
          },
          { syncRemote: true }
        );

        const cardId = `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const downloadUrl = uploaded.webViewLink || uploaded.downloadUrl;
        const sizeLabel = formatBytesArabic(uploaded.sizeBytes || rawFile.size);
        const contentText = (
          cls.contentText ||
          `[${cls.title}]\nالمادة: ${cls.subjectName} (${cls.grade} — ${cls.term === 'term1' ? 'الترم الأول' : 'الترم الثاني'})\nالنوع: ${cls.fileType}\nالسنة: ${cls.year}`
        ).slice(0, 180000);

        if (cls.needsReview || cls.term === 'unknown') {
          const reviewPath = `curriculum_pending_review/${cardId}`;
          try {
            await setDoc(doc(db, 'curriculum_pending_review', cardId), {
              title: cls.title,
              stage: cls.stage,
              grade: cls.grade,
              subjectId: cls.subjectId,
              subjectName: cls.subjectName.slice(0, 80),
              term: cls.term,
              unit: cls.unit,
              lesson: cls.lesson,
              fileType: cls.fileType,
              series: cls.series.slice(0, 80),
              year: cls.year.slice(0, 40),
              confidence: Math.min(100, Math.max(0, Math.round(cls.confidence))),
              fileHash: (fileHash || cardId).slice(0, 128),
              fileSizeBytes: Math.max(0, Math.round(uploaded.sizeBytes || rawFile.size)),
              fileSize: sizeLabel.slice(0, 40),
              fileName: rawFile.name.slice(0, 180),
              driveFileId: uploaded.driveFileId,
              driveFolderId: uploaded.driveFolderId,
              driveFolderPath: folderPath.slice(0, 400),
              downloadUrl,
              scopeTag: cls.scopeTag,
              reviewReason: (cls.reviewReason || 'بانتظار مراجعة المالك').slice(0, 400),
              ...(cls.pageOneSummary
                ? { pageOneSummary: cls.pageOneSummary.slice(0, 950) }
                : {}),
              ...(cls.missingFields && cls.missingFields.length > 0
                ? { missingFields: cls.missingFields.slice(0, 10) }
                : {}),
              ...(cls.sourceAgreement ? { sourceAgreement: cls.sourceAgreement } : {}),
              contentText,
              ownerId: firebaseUser.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (err: any) {
            await deleteDriveFile(activeDriveToken, uploaded.driveFileId).catch(() => {});
            try {
              handleFirestoreError(err, OperationType.CREATE, reviewPath);
            } catch (wrappedErr: any) {
              const reason = err?.message || wrappedErr?.message || 'فشل الحفظ في Firestore';
              throw new Error(`فشل حفظ بطاقة المراجعة في Firestore (${reason}) — لم يُعتمد الملف كمكتمل.`);
            }
          }

          knownFileHashesRef.current.set(fileHash, cls.title);
          void refreshDriveQuota();
          const pendingItem: PendingReviewLibraryItem = {
            id: cardId,
            title: cls.title,
            stage: cls.stage,
            grade: cls.grade,
            subjectId: cls.subjectId,
            subjectName: cls.subjectName,
            term: cls.term,
            unit: cls.unit,
            lesson: cls.lesson,
            fileType: cls.fileType,
            series: cls.series,
            year: cls.year,
            confidence: cls.confidence,
            fileHash,
            fileSizeBytes: uploaded.sizeBytes || rawFile.size,
            fileSize: sizeLabel,
            fileName: rawFile.name,
            driveFileId: uploaded.driveFileId,
            driveFolderId: uploaded.driveFolderId,
            driveFolderPath: folderPath || 'مكتبة سونيا / محتاج تأكيد',
            downloadUrl,
            scopeTag: cls.scopeTag,
            reviewReason: cls.reviewReason,
            ...(cls.pageOneSummary ? { pageOneSummary: cls.pageOneSummary } : {}),
            ...(cls.missingFields && cls.missingFields.length > 0
              ? { missingFields: cls.missingFields }
              : {}),
            ...(cls.sourceAgreement ? { sourceAgreement: cls.sourceAgreement } : {}),
            contentText,
            ownerId: firebaseUser.uid,
            createdAt: new Date().toISOString(),
          };
          setPendingReviews((prev) => [pendingItem, ...prev]);
          patchUploadSession(
            sessionId,
            {
              status: 'needs_review',
              linkedReviewId: cardId,
              percent: 100,
              completedAt: new Date().toISOString(),
              stepLabel: `محتاج تأكيد 🟡 (${cls.reviewReason})`,
              errorReason: undefined,
            },
            { removeRemote: true }
          );
        } else {
          const approvedTerm: 'term1' | 'term2' = cls.term === 'term2' ? 'term2' : 'term1';
          const cardPath = `curriculum_files/${cardId}`;
          try {
            await setDoc(doc(db, 'curriculum_files', cardId), {
              title: cls.title,
              stage: cls.stage,
              grade: cls.grade,
              subjectId: cls.subjectId,
              subjectName: cls.subjectName.slice(0, 80),
              term: approvedTerm,
              unit: cls.unit,
              lesson: cls.lesson,
              pageRange: cls.pageRange,
              fileType: cls.fileType,
              series: cls.series.slice(0, 80),
              year: cls.year.slice(0, 40),
              confidence: Math.min(100, Math.max(0, Math.round(cls.confidence))),
              fileHash: fileHash.slice(0, 128),
              fileSizeBytes: Math.max(0, Math.round(uploaded.sizeBytes || rawFile.size)),
              driveFileId: uploaded.driveFileId,
              driveFolderId: uploaded.driveFolderId,
              driveFolderPath: folderPath.slice(0, 400),
              scopeTag: cls.scopeTag,
              needsReview: false,
              reviewReason: (cls.reviewReason || 'تصنيف آلي عالي الثقة ✓').slice(0, 300),
              contentText,
              fileName: rawFile.name.slice(0, 180),
              fileSize: sizeLabel.slice(0, 40),
              downloadUrl,
              storagePath: `gdrive://${uploaded.driveFileId}`,
              ownerId: firebaseUser.uid,
              createdAt: serverTimestamp(),
            });
          } catch (err: any) {
            await deleteDriveFile(activeDriveToken, uploaded.driveFileId).catch(() => {});
            try {
              handleFirestoreError(err, OperationType.CREATE, cardPath);
            } catch (wrappedErr: any) {
              const reason = err?.message || wrappedErr?.message || 'فشل الحفظ في Firestore';
              throw new Error(`فشل حفظ البطاقة في Firestore (${reason}) — لم يُعتمد الملف كمكتمل.`);
            }
          }

          knownFileHashesRef.current.set(fileHash, cls.title);
          void refreshDriveQuota();
          const record: CurriculumFileRecord = {
            id: cardId,
            title: cls.title,
            stage: cls.stage,
            grade: cls.grade,
            subjectId: cls.subjectId,
            subjectName: cls.subjectName,
            term: approvedTerm,
            unit: cls.unit,
            lesson: cls.lesson,
            pageRange: cls.pageRange,
            fileType: cls.fileType,
            series: cls.series,
            year: cls.year,
            confidence: cls.confidence,
            fileHash,
            fileSizeBytes: uploaded.sizeBytes || rawFile.size,
            driveFileId: uploaded.driveFileId,
            driveFolderId: uploaded.driveFolderId,
            driveFolderPath: folderPath,
            scopeTag: cls.scopeTag,
            needsReview: false,
            reviewReason: cls.reviewReason,
            contentText,
            fileName: rawFile.name,
            fileSize: sizeLabel,
            downloadUrl,
            storagePath: `gdrive://${uploaded.driveFileId}`,
            ownerId: firebaseUser.uid,
            createdAt: new Date().toISOString(),
            savedInFirebase: true,
          };
          setCurriculumFiles((prev) => [record, ...prev]);
          // Auto-index newly uploaded Drive PDF page-by-page & refresh unified ledger pipeline
          if (record.driveFileId && record.fileName.toLowerCase().endsWith('.pdf')) {
            setTimeout(() => {
              void handlePrioritizeIndexBook(record);
            }, 600);
          }
          patchUploadSession(
            sessionId,
            {
              status: 'done',
              percent: 100,
              completedAt: new Date().toISOString(),
              stepLabel: `خلص ✅ (${cls.subjectName} · ${cls.grade} · Drive + البطاقة — بتبدأ الفهرسة تلقائياً)`,
              errorReason: undefined,
            },
            { removeRemote: true }
          );
        }
        liveUploadFilesRef.current.delete(sessionId);
      } catch (err: any) {
        const latest = getLatest();
        if (ctrlEntry.pauseRequested || isUploadPausedError(err)) {
          patchUploadSession(
            sessionId,
            {
              status: 'paused',
              stepLabel: `متوقف مؤقتاً عند ${latest.percent}%`,
              errorReason: err instanceof UploadPausedError ? err.message : undefined,
            },
            { syncRemote: true }
          );
        } else if (isUploadCancelledError(err) && !ctrlEntry.pauseRequested) {
          liveUploadFilesRef.current.delete(sessionId);
          patchUploadSession(
            sessionId,
            {
              status: 'cancelled',
              completedAt: new Date().toISOString(),
              stepLabel: 'تم الإلغاء ⛔',
              errorReason: 'تم إلغاء الرفع بواسطة المعلمة.',
            },
            { removeRemote: true }
          );
        } else if (isFileHandleLostError(err)) {
          liveUploadFilesRef.current.delete(sessionId);
          patchUploadSession(
            sessionId,
            {
              status: 'awaiting_reselect',
              stepLabel: `محتاج إعادة اختيار الملف لإكمال ${latest.percent}%`,
              errorReason: `اختار نفس الملف ده تاني (${latest.fileName}) عشان أكمل من ${latest.percent}%.`,
            },
            { syncRemote: true }
          );
        } else if (err instanceof DriveAuthExpiredError) {
          patchUploadSession(
            sessionId,
            {
              status: 'paused',
              stepLabel: `متوقف لانتهاء صلاحية Drive (${latest.percent}%)`,
              errorReason: err.message,
            },
            { syncRemote: true }
          );
          if (driveSilentErrShownRef.current !== err.message) {
            driveSilentErrShownRef.current = err.message;
            setDriveError(err.message);
          }
        } else {
          patchUploadSession(
            sessionId,
            {
              status: 'failed',
              completedAt: new Date().toISOString(),
              stepLabel: 'فشل ❌',
              errorReason: String(err?.message || 'حدث خطأ غير متوقع أثناء الرفع.'),
            },
            { syncRemote: true }
          );
        }
      } finally {
        activeUploadCtrlRef.current.delete(sessionId);
      }
    },
    [firebaseUser, isOwner, patchUploadSession, refreshDriveQuota]
  );

  const runUploadQueue = useCallback(async () => {
    if (queueRunnerActiveRef.current) return;
    queueRunnerActiveRef.current = true;
    try {
      while (true) {
        const nextQueued = uploadSessionsRef.current.find((s) => s.status === 'queued');
        if (!nextQueued) break;
        await processSingleUploadSession(nextQueued.sessionId);
      }
    } finally {
      queueRunnerActiveRef.current = false;
    }
  }, [processSingleUploadSession]);

  const enqueueUploadFiles = useCallback(
    (
      files: File[],
      opts?: {
        autoClassify?: boolean;
        overrideGrade?: EducationGrade;
        overrideStage?: EducationStage;
        manualDefaults?: UploadSessionRecord['manualDefaults'];
      }
    ) => {
      if (files.length === 0) return;
      const nowIso = new Date().toISOString();
      const newRecords: UploadSessionRecord[] = [];
      for (const file of files) {
        const alreadyActive = uploadSessionsRef.current.find(
          (s) =>
            s.fileName === file.name &&
            s.fileSizeBytes === file.size &&
            s.lastModified === file.lastModified &&
            (s.status === 'queued' ||
              s.status === 'hashing' ||
              s.status === 'classifying' ||
              s.status === 'uploading' ||
              s.status === 'saving_card' ||
              s.status === 'paused' ||
              s.status === 'awaiting_reselect')
        );
        if (alreadyActive) {
          liveUploadFilesRef.current.set(alreadyActive.sessionId, file);
          if (alreadyActive.status === 'awaiting_reselect' || alreadyActive.status === 'paused') {
            patchUploadSession(
              alreadyActive.sessionId,
              {
                status: 'queued',
                stepLabel: `جاهز للاستكمال من ${alreadyActive.percent}%...`,
                errorReason: undefined,
              },
              { syncRemote: true }
            );
          }
          continue;
        }

        const sessionId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        liveUploadFilesRef.current.set(sessionId, file);
        const rec: UploadSessionRecord = {
          sessionId,
          fileName: file.name,
          fileSizeBytes: file.size,
          fileSizeLabel: formatBytesArabic(file.size),
          lastModified: file.lastModified,
          fileHash: '',
          autoClassify: opts?.autoClassify ?? true,
          overrideGrade: opts?.overrideGrade,
          overrideStage: opts?.overrideStage,
          manualDefaults: opts?.manualDefaults,
          uploadedBytes: 0,
          percent: 0,
          status: 'queued',
          stepLabel: 'في الانتظار...',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        newRecords.push(rec);
        void saveUploadSessionLocal(rec);
        void syncUploadSessionToFirestore(rec);
      }

      if (newRecords.length > 0) {
        const combined = [...newRecords, ...uploadSessionsRef.current];
        uploadSessionsRef.current = combined;
        setUploadSessions(combined);
      }
      void runUploadQueue();
    },
    [patchUploadSession, runUploadQueue, syncUploadSessionToFirestore]
  );

  const handlePauseUploadSession = useCallback(
    (sessionId: string) => {
      const target = uploadSessionsRef.current.find((s) => s.sessionId === sessionId);
      if (!target) return;
      const activeCtrl = activeUploadCtrlRef.current.get(sessionId);
      if (activeCtrl) {
        activeCtrl.pauseRequested = true;
        activeCtrl.abortController.abort();
      } else if (target.status === 'queued') {
        patchUploadSession(
          sessionId,
          {
            status: 'paused',
            stepLabel: `متوقف مؤقتاً عند ${target.percent}%`,
          },
          { syncRemote: true }
        );
      }
    },
    [patchUploadSession]
  );

  const handleResumeUploadSession = useCallback(
    (sessionId: string) => {
      const target = uploadSessionsRef.current.find((s) => s.sessionId === sessionId);
      if (!target) return;
      if (!liveUploadFilesRef.current.has(sessionId)) {
        patchUploadSession(
          sessionId,
          {
            status: 'awaiting_reselect',
            stepLabel: `محتاج إعادة اختيار الملف لإكمال ${target.percent}%`,
            errorReason: `اختار نفس الملف ده تاني (${target.fileName}) عشان أكمل من ${target.percent}%.`,
          },
          { syncRemote: true }
        );
        return;
      }
      patchUploadSession(
        sessionId,
        {
          status: 'queued',
          stepLabel: `جاري الاستئناف من ${target.percent}%...`,
          errorReason: undefined,
        },
        { syncRemote: true }
      );
      void runUploadQueue();
    },
    [patchUploadSession, runUploadQueue]
  );

  const handleCancelUploadSession = useCallback(
    (sessionId: string) => {
      const activeCtrl = activeUploadCtrlRef.current.get(sessionId);
      if (activeCtrl) {
        activeCtrl.pauseRequested = false;
        activeCtrl.abortController.abort();
      }
      liveUploadFilesRef.current.delete(sessionId);
      patchUploadSession(
        sessionId,
        {
          status: 'cancelled',
          stepLabel: 'تم الإلغاء ⛔',
          errorReason: 'تم إلغاء الملف قبل الاكتمال.',
        },
        { removeRemote: true }
      );
    },
    [patchUploadSession]
  );

  const handleReselectUploadSessionFile = useCallback(
    async (sessionId: string, pickedFile: File): Promise<{ ok: boolean; error?: string }> => {
      const target = uploadSessionsRef.current.find((s) => s.sessionId === sessionId);
      if (!target) return { ok: false, error: 'الجلسة غير موجودة.' };

      if (pickedFile.size !== target.fileSizeBytes) {
        return {
          ok: false,
          error: `الحجم غير مطابق! الملف المطلوب: «${target.fileName}» (${target.fileSizeLabel}) بينما المختار حجمه ${formatBytesArabic(pickedFile.size)}.`,
        };
      }

      if (target.fileHash) {
        patchUploadSession(sessionId, {
          stepLabel: 'بيطابق بصمة الملف المختار (SHA-256)...',
          errorReason: undefined,
        });
        const pickedHash = await computeFileSha256(pickedFile, { fileName: pickedFile.name });
        if (pickedHash !== target.fileHash) {
          patchUploadSession(sessionId, {
            status: 'awaiting_reselect',
            stepLabel: `محتاج إعادة اختيار الملف لإكمال ${target.percent}%`,
            errorReason: `الملف المختار محتواه مختلف عن «${target.fileName}» (بصمة SHA-256 غير متطابقة) — اختاري نفس الملف الأصلي.`,
          });
          return {
            ok: false,
            error: `بصمة الملف المختار لا تطابق الملف الأصلي «${target.fileName}» — اختاري نفس الملف بالضبط للمتابعة من ${target.percent}%.`,
          };
        }
      }

      liveUploadFilesRef.current.set(sessionId, pickedFile);
      patchUploadSession(
        sessionId,
        {
          status: 'queued',
          stepLabel: `تم التأكد من الملف ✓ — جاري الاستئناف من ${target.percent}%...`,
          errorReason: undefined,
        },
        { syncRemote: true }
      );
      void runUploadQueue();
      return { ok: true };
    },
    [patchUploadSession, runUploadQueue]
  );

  const handleClearFinishedUploadSessions = useCallback(() => {
    const kept: UploadSessionRecord[] = [];
    for (const rec of uploadSessionsRef.current) {
      const isFinished =
        rec.status === 'done' ||
        rec.status === 'needs_review' ||
        rec.status === 'duplicate' ||
        rec.status === 'cancelled';
      if (isFinished) {
        void deleteUploadSessionLocal(rec.sessionId);
        void syncUploadSessionToFirestore(rec, true);
      } else {
        kept.push(rec);
      }
    }
    uploadSessionsRef.current = kept;
    setUploadSessions(kept);
  }, [syncUploadSessionToFirestore]);

  useEffect(() => {
    const onResumeSignals = () => {
      if (uploadSessionsRef.current.some((s) => s.status === 'queued')) {
        void runUploadQueue();
      }
    };
    window.addEventListener('online', onResumeSignals);
    const onVis = () => {
      if (document.visibilityState === 'visible') onResumeSignals();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('online', onResumeSignals);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [runUploadQueue]);

  const handleApprovePendingReview = async (
    item: PendingReviewLibraryItem,
    edits?: Partial<PendingReviewLibraryItem>
  ): Promise<void> => {
    if (!isOwner || !firebaseUser) {
      throw new Error(`هذه الميزة متاحة لحساب المالك فقط (${SCHOOL_DRIVE_EMAIL}).`);
    }

    const termCandidate = edits?.term ?? item.term;
    if (termCandidate !== 'term1' && termCandidate !== 'term2') {
      throw new Error('اختاري الترم (الأول أو الثاني) أولاً قبل التأكيد — ممنوع التخمين.');
    }
    const term: 'term1' | 'term2' = termCandidate;

    let token = getDriveAccessToken();
    if (
      !token &&
      getStoredDriveSessionMeta()?.connected &&
      !getStoredDriveSessionMeta()?.manuallyDisconnected
    ) {
      const silent = await refreshDriveTokenSilently();
      if (silent.ok && silent.accessToken) {
        token = silent.accessToken;
      }
    }
    if (!token) {
      throw new Error(
        `اربط أو جدّد اتصال Google Drive لحساب المدرسة (${SCHOOL_DRIVE_EMAIL}) أولاً لنقل الملف من مجلد محتاج تأكيد.`
      );
    }

    const grade = edits?.grade || item.grade;
    const stage = edits?.stage || getStageForGrade(grade);
    const subjectId = edits?.subjectId || item.subjectId;
    const subjectName = edits?.subjectName || getSubjectById(subjectId).name;
    const fileType = normalizeCanonicalFileType(edits?.fileType || item.fileType);
    const series = edits?.series || item.series;
    const year = edits?.year || item.year || '2026/2027';
    const title = (edits?.title || item.title).trim().slice(0, 200);
    const scopeTag = edits?.scopeTag || (item.scopeTag === 'غير متوافق' ? 'عام' : item.scopeTag);

    const destFolder = await ensureOrganizedLibraryFolder(token, {
      stage,
      grade,
      subjectName,
      term,
      fileType,
      needsReview: false,
    });

    if (item.driveFileId) {
      await moveDriveFileToFolder(token, item.driveFileId, item.driveFolderId, destFolder.folderId);
    }

    await setDoc(doc(db, 'curriculum_files', item.id), {
      title,
      stage,
      grade,
      subjectId,
      subjectName: subjectName.slice(0, 80),
      term,
      unit: (edits?.unit || item.unit || 'الوحدة الأولى').slice(0, 120),
      lesson: (edits?.lesson || item.lesson || title).slice(0, 160),
      pageRange: 'PDF',
      fileType,
      series: series.slice(0, 80),
      year: year.slice(0, 40),
      confidence: 100,
      fileHash: item.fileHash.slice(0, 128),
      fileSizeBytes: Math.max(0, Math.round(item.fileSizeBytes || 0)),
      driveFileId: item.driveFileId,
      driveFolderId: destFolder.folderId,
      driveFolderPath: destFolder.folderPath.slice(0, 400),
      scopeTag,
      needsReview: false,
      reviewReason: 'معتمد ومنقول لمكانه الصحيح بواسطة المالك ✓',
      contentText: item.contentText.slice(0, 180000),
      fileName: item.fileName.slice(0, 180),
      fileSize: item.fileSize.slice(0, 40),
      downloadUrl: item.downloadUrl,
      storagePath: `gdrive://${item.driveFileId}`,
      ownerId: firebaseUser.uid,
      createdAt: serverTimestamp(),
    });

    await deleteDoc(doc(db, 'curriculum_pending_review', item.id));

    const approvedRecord: CurriculumFileRecord = {
      id: item.id,
      title,
      stage,
      grade,
      subjectId,
      subjectName,
      term,
      unit: edits?.unit || item.unit || 'الوحدة الأولى',
      lesson: edits?.lesson || item.lesson || title,
      pageRange: 'PDF',
      fileType,
      series,
      year,
      confidence: 100,
      fileHash: item.fileHash,
      fileSizeBytes: item.fileSizeBytes,
      driveFileId: item.driveFileId,
      driveFolderId: destFolder.folderId,
      driveFolderPath: destFolder.folderPath,
      scopeTag,
      needsReview: false,
      reviewReason: 'معتمد بواسطة المالك ✓',
      contentText: item.contentText,
      fileName: item.fileName,
      fileSize: item.fileSize,
      downloadUrl: item.downloadUrl,
      storagePath: `gdrive://${item.driveFileId}`,
      ownerId: firebaseUser.uid,
      createdAt: new Date().toISOString(),
      savedInFirebase: true,
    };

    setCurriculumFiles((prev) => [approvedRecord, ...prev.filter((f) => f.id !== item.id)]);
    setPendingReviews((prev) => prev.filter((p) => p.id !== item.id));

    // Also update any matching upload session yellow card to 'done'
    const matchingSess = uploadSessionsRef.current.find(
      (s) =>
        s.linkedReviewId === item.id ||
        (item.fileHash && s.fileHash === item.fileHash) ||
        (item.fileName && s.fileName === item.fileName && s.status === 'needs_review')
    );
    if (matchingSess) {
      patchUploadSession(
        matchingSess.sessionId,
        {
          status: 'done',
          percent: 100,
          completedAt: new Date().toISOString(),
          driveFolderId: destFolder.folderId,
          driveFolderPath: destFolder.folderPath,
          stepLabel: `خلص ✅ (${subjectName} · ${grade} · تم النقل والاعتماد)`,
          errorReason: undefined,
        },
        { removeRemote: true }
      );
    }

    void refreshDriveQuota();
  };

  const handleDeletePendingReview = async (item: PendingReviewLibraryItem) => {
    if (!isOwner) return;
    let token = getDriveAccessToken();
    if (
      !token &&
      getStoredDriveSessionMeta()?.connected &&
      !getStoredDriveSessionMeta()?.manuallyDisconnected
    ) {
      const silent = await refreshDriveTokenSilently();
      if (silent.ok && silent.accessToken) token = silent.accessToken;
    }
    if (item.driveFileId && token) {
      await deleteDriveFile(token, item.driveFileId);
    }
    setPendingReviews((prev) => prev.filter((p) => p.id !== item.id));
    if (firebaseUser) {
      try {
        await deleteDoc(doc(db, 'curriculum_pending_review', item.id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `curriculum_pending_review/${item.id}`);
      }
    }

    const matchingSess = uploadSessionsRef.current.find(
      (s) =>
        s.linkedReviewId === item.id ||
        (item.fileHash && s.fileHash === item.fileHash) ||
        (item.fileName && s.fileName === item.fileName && s.status === 'needs_review')
    );
    if (matchingSess) {
      patchUploadSession(
        matchingSess.sessionId,
        {
          status: 'cancelled',
          completedAt: new Date().toISOString(),
          stepLabel: 'تم الرفض والحذف ⛔',
          errorReason: 'تم حذف الملف من مجلد «محتاج تأكيد» بواسطة المالك.',
        },
        { removeRemote: true }
      );
    }
    void refreshDriveQuota();
  };

  const handleReclassifyPendingFromDrive = async (
    item: PendingReviewLibraryItem
  ): Promise<ReclassifyPendingResult> => {
    if (!isOwner || !firebaseUser) {
      return {
        ok: false,
        messageArabic: `هذه الميزة متاحة لحساب المالك فقط (${SCHOOL_DRIVE_EMAIL}).`,
      };
    }
    if (!item.driveFileId) {
      return {
        ok: false,
        messageArabic: 'لا يوجد معرّف Google Drive لهذا الملف.',
      };
    }

    let token = getDriveAccessToken();
    if (
      !token &&
      getStoredDriveSessionMeta()?.connected &&
      !getStoredDriveSessionMeta()?.manuallyDisconnected
    ) {
      const silent = await refreshDriveTokenSilently();
      if (silent.ok && silent.accessToken) token = silent.accessToken;
    }
    if (!token) {
      return {
        ok: false,
        messageArabic: `جدّدي اتصال Google Drive لحساب المدرسة (${SCHOOL_DRIVE_EMAIL}) أولاً لإعادة فحص أول صفحة.`,
      };
    }

    let headBlob: Blob;
    try {
      headBlob = await downloadDriveFileHeadSlice(token, item.driveFileId, 3 * 1024 * 1024);
    } catch (err: any) {
      return {
        ok: false,
        messageArabic: err?.message || 'تعذر تنزيل أول شريحة من الملف في Google Drive.',
      };
    }

    const headRes = await extractCoverImageAndHeadSlice(
      headBlob,
      item.fileName || item.title || 'book.pdf',
      { timeoutMs: 8_000 }
    );

    const idToken = await firebaseUser.getIdToken(false);
    const serverRead = await callServerClassifyFirstPage({
      backendBaseUrl: resolveBackendBaseUrl(),
      idToken,
      fileName: item.fileName || item.title || 'book.pdf',
      firstPageText: headRes.firstPageText,
      coverImageBase64: headRes.coverImageBase64,
      coverMimeType: headRes.coverMimeType,
      pdfSnippetBase64: headRes.pdfSnippetBase64,
      timeoutMs: 14_000,
    });

    const combinedText = [item.contentText || '', headRes.firstPageText || '']
      .filter(Boolean)
      .join('\n')
      .slice(0, 12000);

    const merged = mergeThreeSourceClassification({
      fileName: item.fileName || item.title,
      extractedText: combinedText,
      serverRead,
    });

    // If cover + first page + filename completed every required field cleanly -> auto-approve & move in Drive!
    if (!merged.needsReview && (merged.term === 'term1' || merged.term === 'term2')) {
      await handleApprovePendingReview(item, {
        stage: merged.stage,
        grade: merged.grade,
        subjectId: merged.subjectId,
        subjectName: merged.subjectName,
        term: merged.term,
        fileType: merged.fileType,
        series: merged.series,
        year: merged.year,
        scopeTag: merged.scopeTag === 'غير متوافق' ? 'عام' : merged.scopeTag,
      });
      return {
        ok: true,
        autoApproved: true,
        messageArabic: `تمت قراءة الغلاف وأول صفحة بنجاح ✓ ونُقل الملف تلقائياً إلى: ${merged.grade} / ${merged.subjectName} / ${
          merged.term === 'term1' ? 'الترم الأول' : 'الترم الثاني'
        } / ${merged.fileType}`,
      };
    }

    // Otherwise persist what was literally read and what is still missing
    const updatedContent = headRes.firstPageText
      ? `${(item.contentText || '').slice(0, 160000)}\n\n--- فحص الغلاف وأول صفحة ---\n${headRes.firstPageText}`.slice(
          0,
          180000
        )
      : item.contentText;
    const updatedReviewDoc: Partial<PendingReviewLibraryItem> = {
      stage: merged.stage,
      grade: merged.grade,
      subjectId: merged.subjectId,
      subjectName: merged.subjectName,
      term: merged.term,
      fileType: merged.fileType,
      series: merged.series,
      year: merged.year,
      confidence: merged.confidence,
      scopeTag: merged.scopeTag,
      reviewReason: merged.reviewReason.slice(0, 400),
      ...(merged.pageOneSummary ? { pageOneSummary: merged.pageOneSummary.slice(0, 950) } : {}),
      ...(merged.missingFields.length > 0
        ? { missingFields: merged.missingFields.slice(0, 10) }
        : {}),
      sourceAgreement: merged.sourceAgreement,
      contentText: updatedContent,
    };

    try {
      await updateDoc(doc(db, 'curriculum_pending_review', item.id), {
        stage: merged.stage,
        grade: merged.grade,
        subjectId: merged.subjectId,
        subjectName: merged.subjectName.slice(0, 80),
        term: merged.term,
        fileType: merged.fileType,
        series: merged.series.slice(0, 80),
        year: merged.year.slice(0, 40),
        confidence: Math.min(100, Math.max(0, Math.round(merged.confidence))),
        scopeTag: merged.scopeTag,
        reviewReason: merged.reviewReason.slice(0, 400),
        ...(merged.pageOneSummary ? { pageOneSummary: merged.pageOneSummary.slice(0, 950) } : {}),
        ...(merged.missingFields.length > 0
          ? { missingFields: merged.missingFields.slice(0, 10) }
          : {}),
        sourceAgreement: merged.sourceAgreement,
        contentText: updatedContent,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('Could not persist re-scanned pending review update:', err);
    }

    setPendingReviews((prev) =>
      prev.map((p) => (p.id === item.id ? { ...p, ...updatedReviewDoc } : p))
    );

    const summaryTail = merged.pageOneSummary
      ? ` — اللي اتقرأ: ${merged.pageOneSummary}`
      : serverRead.reasonArabic
      ? ` — (${serverRead.reasonArabic})`
      : '';
    return {
      ok: Boolean(serverRead.ok),
      autoApproved: false,
      messageArabic: `لسه محتاج تأكيد (${merged.reviewReason})${summaryTail}`,
    };
  };

  const handleDeleteCurriculumFile = async (file: CurriculumFileRecord) => {
    if (!isOwner) return;
    const token = getDriveAccessToken();
    if (file.driveFileId && token) {
      await deleteDriveFile(token, file.driveFileId);
    }
    setCurriculumFiles((prev) => prev.filter((f) => f.id !== file.id));
    if (firebaseUser && file.savedInFirebase) {
      try {
        await deleteDoc(doc(db, 'curriculum_files', file.id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `curriculum_files/${file.id}`);
      }
    }
    void refreshDriveQuota();
  };

  const handleExportLibraryBackup = async (saveToDrive = false): Promise<{
    payload: LibraryBackupPayload;
    driveWebViewLink?: string;
  }> => {
    if (!isOwner) {
      throw new Error(`النسخ الاحتياطي متاح لحساب المالك فقط (${SCHOOL_DRIVE_EMAIL}).`);
    }
    const payload: LibraryBackupPayload = {
      version: 'sonia_library_v1',
      exportedAt: new Date().toISOString(),
      schoolAccount: SCHOOL_DRIVE_EMAIL,
      filesCount: curriculumFiles.length,
      pendingCount: pendingReviews.length,
      files: curriculumFiles,
      pendingReviews,
    };
    let driveWebViewLink: string | undefined;
    if (saveToDrive) {
      const token = getDriveAccessToken();
      if (token) {
        const fname = `sonia-library-backup-${new Date().toISOString().slice(0, 10)}.json`;
        const res = await saveBackupFileToDrive(token, JSON.stringify(payload, null, 2), fname);
        driveWebViewLink = res.webViewLink;
      }
    }
    return { payload, driveWebViewLink };
  };

  const handleRestoreLibraryBackup = async (payload: LibraryBackupPayload): Promise<{
    restoredFiles: number;
    restoredPending: number;
    skippedDuplicates: number;
  }> => {
    if (!isOwner || !firebaseUser) {
      throw new Error(`استعادة النسخة متاحة لحساب المالك فقط (${SCHOOL_DRIVE_EMAIL}).`);
    }
    if (!payload || payload.version !== 'sonia_library_v1' || !Array.isArray(payload.files)) {
      throw new Error('ملف النسخة الاحتياطية غير صالح أو بصيغة غير مدعومة.');
    }

    const existingIds = new Set([...curriculumFiles.map((f) => f.id), ...pendingReviews.map((p) => p.id)]);
    const existingHashes = new Set(
      [...curriculumFiles.map((f) => f.fileHash), ...pendingReviews.map((p) => p.fileHash)].filter(Boolean)
    );

    let restoredFiles = 0;
    let restoredPending = 0;
    let skippedDuplicates = 0;
    const addedFiles: CurriculumFileRecord[] = [];
    const addedPending: PendingReviewLibraryItem[] = [];

    for (const f of payload.files) {
      if (existingIds.has(f.id) || (f.fileHash && existingHashes.has(f.fileHash))) {
        skippedDuplicates += 1;
        continue;
      }
      const grade = f.grade || 'الصف الثاني الإعدادي';
      const stage = f.stage || getStageForGrade(grade);
      await setDoc(doc(db, 'curriculum_files', f.id), {
        title: (f.title || f.fileName || 'ملف').slice(0, 200),
        stage,
        grade,
        subjectId: f.subjectId,
        subjectName: (f.subjectName || getSubjectById(f.subjectId).name).slice(0, 80),
        term: f.term === 'term2' ? 'term2' : 'term1',
        unit: (f.unit || 'الوحدة الأولى').slice(0, 120),
        lesson: (f.lesson || '').slice(0, 160),
        pageRange: (f.pageRange || 'PDF').slice(0, 60),
        fileType: normalizeCanonicalFileType(f.fileType),
        series: (f.series || 'كتاب الوزارة').slice(0, 80),
        year: (f.year || '2026/2027').slice(0, 40),
        confidence: typeof f.confidence === 'number' ? f.confidence : 100,
        fileHash: (f.fileHash || '').slice(0, 128),
        fileSizeBytes: Math.max(0, Math.round(f.fileSizeBytes || 0)),
        driveFileId: (f.driveFileId || '').slice(0, 180),
        driveFolderId: (f.driveFolderId || '').slice(0, 180),
        driveFolderPath: (f.driveFolderPath || '').slice(0, 400),
        scopeTag: f.scopeTag || 'عام',
        needsReview: false,
        reviewReason: (f.reviewReason || '').slice(0, 300),
        contentText: (f.contentText || '').slice(0, 180000),
        fileName: (f.fileName || '').slice(0, 180),
        fileSize: (f.fileSize || '-').slice(0, 40),
        downloadUrl: (f.downloadUrl || '#').slice(0, 1000),
        storagePath: (f.storagePath || '').slice(0, 400),
        ownerId: firebaseUser.uid,
        createdAt: serverTimestamp(),
      });
      existingIds.add(f.id);
      if (f.fileHash) existingHashes.add(f.fileHash);
      addedFiles.push({ ...f, stage, grade, ownerId: firebaseUser.uid, savedInFirebase: true });
      restoredFiles += 1;
    }

    for (const p of payload.pendingReviews || []) {
      if (existingIds.has(p.id) || (p.fileHash && existingHashes.has(p.fileHash))) {
        skippedDuplicates += 1;
        continue;
      }
      if (!p.driveFileId) {
        skippedDuplicates += 1;
        continue;
      }
      await setDoc(doc(db, 'curriculum_pending_review', p.id), {
        title: p.title.slice(0, 200),
        stage: p.stage || getStageForGrade(p.grade),
        grade: p.grade,
        subjectId: p.subjectId,
        subjectName: (p.subjectName || getSubjectById(p.subjectId).name).slice(0, 80),
        term: p.term === 'term2' ? 'term2' : p.term === 'term1' ? 'term1' : 'unknown',
        unit: (p.unit || 'الوحدة الأولى').slice(0, 120),
        lesson: (p.lesson || '').slice(0, 160),
        fileType: normalizeCanonicalFileType(p.fileType),
        series: (p.series || 'مذكرات المدرسين').slice(0, 80),
        year: (p.year || '2026/2027').slice(0, 40),
        confidence: typeof p.confidence === 'number' ? p.confidence : 50,
        fileHash: (p.fileHash || p.id).slice(0, 128),
        fileSizeBytes: Math.max(0, Math.round(p.fileSizeBytes || 0)),
        fileSize: (p.fileSize || '-').slice(0, 40),
        fileName: (p.fileName || '').slice(0, 180),
        driveFileId: p.driveFileId,
        driveFolderId: p.driveFolderId || '',
        driveFolderPath: (p.driveFolderPath || 'مكتبة سونيا / محتاج تأكيد').slice(0, 400),
        downloadUrl: (p.downloadUrl || '#').slice(0, 1000),
        scopeTag: p.scopeTag || 'عام',
        reviewReason: (p.reviewReason || 'مستعاد من نسخة احتياطية').slice(0, 400),
        contentText: (p.contentText || '').slice(0, 180000),
        ownerId: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      existingIds.add(p.id);
      if (p.fileHash) existingHashes.add(p.fileHash);
      addedPending.push({ ...p, ownerId: firebaseUser.uid });
      restoredPending += 1;
    }

    if (addedFiles.length > 0) setCurriculumFiles((prev) => [...addedFiles, ...prev]);
    if (addedPending.length > 0) setPendingReviews((prev) => [...addedPending, ...prev]);

    return { restoredFiles, restoredPending, skippedDuplicates };
  };

  const flushSyncQueue = useCallback(async () => {
    if (!firebaseUser || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    const queue = await loadPendingSyncQueue();
    if (queue.length === 0) {
      setPendingSyncCount(0);
      return;
    }
    for (const item of queue) {
      try {
        if (item.kind === 'answer') {
          await setDoc(doc(db, 'users', firebaseUser.uid, 'answers', item.docId), {
            ...item.payload,
            uid: firebaseUser.uid,
            createdAt: serverTimestamp(),
          });
          await markAnswerSyncedLocally(item.docId);
        } else if (item.kind === 'skill') {
          await setDoc(doc(db, 'users', firebaseUser.uid, 'skills', item.docId), {
            ...item.payload,
            uid: firebaseUser.uid,
            updatedAt: serverTimestamp(),
          });
          await markSkillSyncedLocally(item.docId);
        }
        await removeSyncQueueItem(item.id);
      } catch (err) {
        console.warn('Sync item deferred (will retry when online):', err);
      }
    }
    const [remaining, refreshedAns, refreshedSkills] = await Promise.all([
      loadPendingSyncQueue(),
      loadAllLocalAnswers(),
      loadAllLocalSkills(),
    ]);
    setPendingSyncCount(remaining.length);
    setAnswers(refreshedAns);
    setSkills(refreshedSkills);
  }, [firebaseUser]);

  // Auto-sync offline answers & skills whenever the device comes back online or signs in
  useEffect(() => {
    if (!firebaseUser) return;
    void flushSyncQueue();
    const handleOnline = () => {
      void flushSyncQueue();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [firebaseUser, flushSyncQueue]);

  const handleRecordAnswer = async (
    input: Omit<AnswerRecord, 'id' | 'createdAt' | 'syncedToFirestore'>
  ): Promise<SkillMastery> => {
    const id = `ans_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const record: AnswerRecord = {
      ...input,
      id,
      syncedToFirestore: false,
      createdAt: nowIso,
    };

    const existingSkill = skills.find((s) => s.skillKey === input.skillKey);
    const updatedSkill = updateSkillMastery(existingSkill, {
      subjectId: input.subjectId,
      term: input.term,
      unit: input.unit,
      lesson: input.lesson,
      skillKey: input.skillKey,
      skillLabel: input.skillLabel,
      phrasingKey: input.phrasingKey,
      outcome: input.outcome,
      attempts: input.attempts,
    });

    // 1. Always persist offline FIRST in IndexedDB
    await saveAnswerLocally(record);
    await saveSkillLocally(updatedSkill);

    const nextAnswers = [record, ...answers];
    const nextSkills = [updatedSkill, ...skills.filter((s) => s.skillKey !== updatedSkill.skillKey)];
    setAnswers(nextAnswers);
    setSkills(nextSkills);

    const nextBadges = evaluateEarnedBadges(nextAnswers, nextSkills, quizzes, student?.earnedBadges || []);
    if (student) {
      const nextPoints = (student.totalPoints || 0) + input.pointsEarned;
      setStudent({
        ...student,
        totalPoints: nextPoints,
        earnedBadges: nextBadges,
      });
    }

    // 2. Enqueue for Firestore sync (matching firestore.rules strict schema)
    await enqueueSyncItem({
      id: `q_ans_${id}`,
      kind: 'answer',
      docId: id,
      payload: {
        subjectId: record.subjectId,
        term: record.term,
        unit: record.unit.slice(0, 160),
        lesson: record.lesson.slice(0, 200),
        skillKey: record.skillKey.slice(0, 128),
        skillLabel: record.skillLabel.slice(0, 180),
        questionText: record.questionText.slice(0, 600),
        phrasingKey: record.phrasingKey.slice(0, 180),
        studentAnswer: record.studentAnswer.slice(0, 400),
        correctAnswer: record.correctAnswer.slice(0, 400),
        outcome: record.outcome,
        scoreEarned: Math.round(record.scoreEarned),
        pointsEarned: Math.round(record.pointsEarned),
        starsEarned: Math.min(5, Math.max(0, Math.round(record.starsEarned))),
        durationSeconds: Math.min(36000, Math.max(0, Math.round(record.durationSeconds))),
        attempts: Math.min(50, Math.max(1, Math.round(record.attempts))),
        hintUsed: Boolean(record.hintUsed),
      },
      createdAt: nowIso,
    });
    await enqueueSyncItem({
      id: `q_sk_${updatedSkill.skillKey}`,
      kind: 'skill',
      docId: updatedSkill.skillKey,
      payload: {
        skillKey: updatedSkill.skillKey.slice(0, 128),
        skillLabel: updatedSkill.skillLabel.slice(0, 180),
        subjectId: updatedSkill.subjectId,
        term: updatedSkill.term,
        unit: updatedSkill.unit.slice(0, 160),
        lesson: updatedSkill.lesson.slice(0, 200),
        masteryPercent: Math.round(updatedSkill.masteryPercent),
        level: updatedSkill.level,
        attemptsCount: Math.round(updatedSkill.attemptsCount),
        correctCount: Math.round(updatedSkill.correctCount),
        partialCount: Math.round(updatedSkill.partialCount),
        wrongCount: Math.round(updatedSkill.wrongCount),
        lastAnsweredAt: updatedSkill.lastAnsweredAt.slice(0, 60),
        nextReviewAt: updatedSkill.nextReviewAt.slice(0, 60),
        seenPhrasings: updatedSkill.seenPhrasings.slice(-40),
      },
      createdAt: nowIso,
    });

    const pending = await loadPendingSyncQueue();
    setPendingSyncCount(pending.length);

    // 3. Flush immediately if online & signed in
    if (firebaseUser && (typeof navigator === 'undefined' || navigator.onLine)) {
      await flushSyncQueue();
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          totalPoints: (student?.totalPoints || 0) + input.pointsEarned,
          earnedBadges: nextBadges.slice(0, 50),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // deferred safely
      }
    }

    return updatedSkill;
  };

  const handleSaveSessionReport = async (
    report: Omit<SessionReport, 'id' | 'createdAt' | 'savedInFirebase'>
  ) => {
    const id = `rep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const parentEmail = (report.parentEmail || student?.parentEmail || '')
      .trim()
      .toLowerCase()
      .slice(0, 160);
    const computedScore =
      report.scorePercent === null || report.scorePercent === undefined
        ? null
        : Math.min(100, Math.max(0, Math.round(report.scorePercent)));
    const computedStars =
      report.starsEarned !== undefined
        ? Math.min(5, Math.max(1, Math.round(report.starsEarned)))
        : computedScore !== null
          ? computeStarsFromPercent(computedScore)
          : Math.min(5, Math.max(1, report.questionsCount >= 3 ? 5 : report.questionsCount >= 1 ? 4 : 3));
    const computedPoints =
      report.pointsEarned !== undefined
        ? Math.max(0, Math.round(report.pointsEarned))
        : report.reportType === 'lesson'
          ? Math.max(10, report.questionsCount * 10)
          : 0;

    const sanitized: Omit<SessionReport, 'id' | 'createdAt' | 'savedInFirebase'> = {
      reportType: report.reportType === 'quiz' ? 'quiz' : 'lesson',
      studentName: (report.studentName || student?.name || 'طالب الصف الثاني الإعدادي').slice(0, 120),
      subjectId: report.subjectId,
      lessonTitle: (report.lessonTitle || getSubjectById(report.subjectId).name).slice(0, 200),
      durationSeconds: Math.min(36000, Math.max(0, Math.round(report.durationSeconds || 0))),
      questionsCount: Math.min(500, Math.max(0, Math.round(report.questionsCount || 0))),
      questionsSummary: (report.questionsSummary || []).slice(0, 30).map((q) => String(q).slice(0, 240)),
      scorePercent: computedScore,
      starsEarned: computedStars,
      pointsEarned: computedPoints,
      weakPoints: (report.weakPoints || []).slice(0, 20).map((w) => String(w).slice(0, 240)),
      summaryText: (report.summaryText || '').slice(0, 4000),
      parentEmail,
    };

    let savedInFirebase = false;
    if (firebaseUser) {
      try {
        await setDoc(doc(db, 'users', firebaseUser.uid, 'reports', id), {
          uid: firebaseUser.uid,
          ...sanitized,
          createdAt: serverTimestamp(),
        });
        savedInFirebase = true;
      } catch (err) {
        console.error('Failed saving session report to Firestore:', err);
        try {
          handleFirestoreError(err, OperationType.CREATE, `users/${firebaseUser.uid}/reports/${id}`);
        } catch {
          // keep local copy so the report is never lost
        }
      }
    }

    const full: SessionReport = {
      ...sanitized,
      id,
      savedInFirebase,
      createdAt: new Date().toISOString(),
    };
    setReports((prev) => [full, ...prev]);
  };

  const handleSaveQuizAttempt = async (attempt: Omit<QuizAttempt, 'id' | 'createdAt'>) => {
    const id = `q_${Date.now()}`;
    const starsEarned = attempt.starsEarned ?? computeStarsFromPercent(attempt.scorePercent);
    const pointsEarned = attempt.pointsEarned ?? attempt.correctCount * 20;
    const full: QuizAttempt = {
      ...attempt,
      starsEarned,
      pointsEarned,
      id,
      createdAt: new Date().toISOString(),
    };
    const nextQuizzes = [full, ...quizzes];
    setQuizzes(nextQuizzes);

    const prevProg = progress[attempt.subjectId];
    const nextProg: SubjectProgress = {
      subjectId: attempt.subjectId,
      percent: Math.max(prevProg?.percent || 0, attempt.scorePercent),
      lastTopic: attempt.title || getSubjectById(attempt.subjectId).name,
      lessonsCompleted: (prevProg?.lessonsCompleted || 0) + 1,
    };
    setProgress((prev) => ({ ...prev, [attempt.subjectId]: nextProg }));

    if (student) {
      const nextStars = (student.totalStars || 0) + starsEarned;
      const nextPoints = (student.totalPoints || 0) + (attempt.pointsEarned !== undefined ? 0 : pointsEarned);
      const nextCount = (student.completedQuizzesCount || 0) + 1;
      const nextBadges = evaluateEarnedBadges(answers, skills, nextQuizzes, student.earnedBadges || []);
      setStudent({
        ...student,
        totalStars: nextStars,
        totalPoints: nextPoints,
        earnedBadges: nextBadges,
        completedQuizzesCount: nextCount,
      });

      if (firebaseUser) {
        try {
          await setDoc(doc(db, 'users', firebaseUser.uid, 'quizzes', id), {
            uid: firebaseUser.uid,
            ...attempt,
            starsEarned,
            pointsEarned,
            createdAt: serverTimestamp(),
          });
          await setDoc(doc(db, 'users', firebaseUser.uid, 'progress', attempt.subjectId), {
            uid: firebaseUser.uid,
            ...nextProg,
            updatedAt: serverTimestamp(),
          });
          await updateDoc(doc(db, 'users', firebaseUser.uid), {
            totalStars: nextStars,
            totalPoints: nextPoints,
            earnedBadges: nextBadges.slice(0, 50),
            completedQuizzesCount: nextCount,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}/quizzes/${id}`);
        }
      }
    }

    // Automatically generate & save a parent-ready Quiz SessionReport including real weak skills
    const weakPoints: string[] = [];
    const weakSubjectSkills = skills
      .filter((s) => s.subjectId === attempt.subjectId && s.level === 'weak')
      .map((s) => `${s.skillLabel} (${s.masteryPercent}%)`);
    weakPoints.push(...weakSubjectSkills.slice(0, 5));
    if (attempt.intelligenceScore < 70) {
      weakPoints.push(`أسئلة الفهم والذكاء (${attempt.intelligenceScore}%)`);
    }
    if (attempt.memoryScore < 70) {
      weakPoints.push(`تذكر القواعد والمعلومات الأساسية (${attempt.memoryScore}%)`);
    }
    if (attempt.focusScore < 70) {
      weakPoints.push(`التركيز ودقة اختيار الإجابة (${attempt.focusScore}%)`);
    }
    if (attempt.scorePercent < 60 && weakPoints.length === 0) {
      weakPoints.push(`مراجعة درس: ${attempt.title || getSubjectById(attempt.subjectId).name}`);
    }

    const subjectName = getSubjectById(attempt.subjectId).name;
    await handleSaveSessionReport({
      reportType: 'quiz',
      studentName: student?.name || 'طالب الصف الثاني الإعدادي',
      subjectId: attempt.subjectId,
      lessonTitle: attempt.title || `اختبار ${subjectName}`,
      durationSeconds: attempt.durationSeconds,
      questionsCount: attempt.totalQuestions,
      questionsSummary: [
        `الإجابات الكاملة: ${attempt.correctCount} من ${attempt.totalQuestions}`,
        `الفهم والذكاء: ${attempt.intelligenceScore}% | التذكر: ${attempt.memoryScore}% | التركيز: ${attempt.focusScore}%`,
      ],
      scorePercent: attempt.scorePercent,
      starsEarned,
      pointsEarned,
      weakPoints: Array.from(new Set(weakPoints)).slice(0, 10),
      summaryText:
        attempt.scorePercent >= 85
          ? `أداء ممتاز في اختبار ${subjectName} بنسبة ${attempt.scorePercent}% (${starsEarned}/5 نجوم). استمر على هذا المستوى!`
          : attempt.scorePercent >= 65
            ? `أداء جيد في اختبار ${subjectName} بنسبة ${attempt.scorePercent}% (${starsEarned}/5 نجوم) مع مراجعة النقاط المقترحة.`
            : `يحتاج الطالب إلى مراجعة إضافية في ${subjectName} (حصل على ${attempt.scorePercent}%، ${starsEarned}/5 نجوم).`,
      parentEmail: student?.parentEmail || '',
    });
  };

  const handleAddHomework = async (item: Omit<HomeworkItem, 'id' | 'createdAt'>) => {
    const id = `hw_${Date.now()}`;
    const full: HomeworkItem = {
      ...item,
      id,
      createdAt: new Date().toISOString(),
    };
    setHomework((prev) => [full, ...prev]);

    if (firebaseUser) {
      try {
        await setDoc(doc(db, 'users', firebaseUser.uid, 'homework', id), {
          uid: firebaseUser.uid,
          ...item,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${firebaseUser.uid}/homework/${id}`);
      }
    }
  };

  const handleToggleHomework = async (id: string, completed: boolean, answer = '') => {
    setHomework((prev) =>
      prev.map((h) => (h.id === id ? { ...h, completed, studentAnswer: answer || h.studentAnswer } : h))
    );
    if (firebaseUser) {
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid, 'homework', id), {
          completed,
          studentAnswer: answer,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${firebaseUser.uid}/homework/${id}`);
      }
    }
  };

  const handleSavePronunciationLog = async (log: Omit<PronunciationLog, 'id' | 'createdAt'>) => {
    const id = `pr_${Date.now()}`;
    const full: PronunciationLog = {
      ...log,
      id,
      createdAt: new Date().toISOString(),
    };
    setPronunciationLogs((prev) => [full, ...prev]);

    if (firebaseUser) {
      try {
        await setDoc(doc(db, 'users', firebaseUser.uid, 'pronunciation', id), {
          uid: firebaseUser.uid,
          ...log,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${firebaseUser.uid}/pronunciation/${id}`);
      }
    }
  };

  // Core School Repair: Load & index full book pages (text + Arabic OCR on server)
  const handleLoadIndexedPages = useCallback(async (fileId: string): Promise<IndexedBookPage[]> => {
    if (!fileId) return [];
    try {
      const snap = await getDocs(collection(db, 'curriculum_files', fileId, 'pages'));
      const pages: IndexedBookPage[] = [];
      snap.forEach((d) => {
        const p = d.data();
        pages.push({
          fileId: String(p.fileId || fileId),
          filePageNumber: Number(p.filePageNumber || 1),
          printedPageNumber: String(p.printedPageNumber || 'unknown'),
          unitTitle: String(p.unitTitle || ''),
          lessonTitle: String(p.lessonTitle || ''),
          isCoverOrToc: Boolean(p.isCoverOrToc),
          bodyText: String(p.bodyText || ''),
          summaryPoints: Array.isArray(p.summaryPoints) ? p.summaryPoints.map(String) : [],
          questions: Array.isArray(p.questions)
            ? p.questions.map((q: any) => ({
                number: String(q?.number || '1'),
                text: String(q?.text || ''),
                options: Array.isArray(q?.options) ? q.options.map(String) : [],
                answerHint: String(q?.answerHint || ''),
                difficulty:
                  q?.difficulty === 'easy' || q?.difficulty === 'hard' ? q.difficulty : 'medium',
              }))
            : [],
        });
      });
      return pages.sort((a, b) => a.filePageNumber - b.filePageNumber);
    } catch {
      return [];
    }
  }, []);

  const handlePauseIndexBook = useCallback((fileId: string) => {
    indexPauseSetRef.current.add(fileId);
    setIndexingBooks((prev) => {
      const next = { ...prev };
      next[fileId] = 'جاري الإيقاف المؤقت بعد الصفحة الحالية...';
      return next;
    });
  }, []);

  const handleIndexBook = useCallback(
    async (file: CurriculumFileRecord) => {
      if (!isOwner || !firebaseUser) return;
      if (indexRunningRef.current.has(file.id)) return;

      indexRunningRef.current.add(file.id);
      indexPauseSetRef.current.delete(file.id);

      const patchLocalFile = (patch: Partial<CurriculumFileRecord>) => {
        setCurriculumFiles((prev) => {
          const updated = prev.map((f) => (f.id === file.id ? { ...f, ...patch } : f));
          curriculumFilesRef.current = updated;
          return updated;
        });
      };

      const pushIdxNotice = (text: string, kind: 'ready' | 'found' | 'warn') => {
        setAutoPipeline((prev) => {
          const next: AutoPipelineState = {
            ...prev,
            notices: [
              { id: `nt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text, kind, at: new Date().toISOString() },
              ...prev.notices.filter((n) => n.text !== text),
            ].slice(0, 6),
          };
          savePersistedPipelineState(next);
          return next;
        });
      };

      const pushIdxFailure = (id: string, title: string, reason: string) => {
        setAutoPipeline((prev) => {
          const next: AutoPipelineState = {
            ...prev,
            failedItems: [
              { id, title, reason: reason.slice(0, 260), at: new Date().toISOString() },
              ...prev.failedItems.filter((f) => f.id !== id),
            ].slice(0, 25),
          };
          savePersistedPipelineState(next);
          return next;
        });
      };

      const mapIndexStageLabel = (stage?: string): string => {
        switch (stage) {
          case 'drive_download':
            return 'تنزيل الملف من Drive';
          case 'pdf_parse':
            return 'قراءة PDF على الخادم';
          case 'text_layer':
            return 'نص PDF مدمج';
          case 'ocr':
            return 'OCR ذكي';
          case 'gemini_quota':
            return 'حد Gemini';
          case 'timeout':
            return 'مهلة الخادم (65 ث)';
          case 'network':
            return 'اتصال الخادم';
          case 'firestore':
            return 'حفظ في Firestore';
          default:
            return 'قراءة متوازية (نص مدمج / OCR)';
        }
      };

      try {
        // Case A: Text-only file (no Drive PDF) — index locally into subcollection
        if (!file.driveFileId) {
          const chunks = splitFileIntoPages(file);
          if (chunks.length === 0) {
            patchLocalFile({
              indexStatus: 'error',
              indexError: 'الملف بدون PDF أو نص كافٍ للفهرسة.',
            });
            return;
          }
          setIndexingBooks((prev) => ({
            ...prev,
            [file.id]: `جاري تقسيم النص (${chunks.length} صفحة)...`,
          }));
          const builtPages: IndexedBookPage[] = [];
          for (const ch of chunks) {
            const lessonTitle = (ch.lesson || file.lesson || file.title).slice(0, 200);
            const pagePayload = {
              fileId: file.id,
              filePageNumber: Math.max(1, Math.min(5000, Math.round(ch.pageNumber))),
              printedPageNumber: String(ch.pageNumber).slice(0, 24),
              unitTitle: (ch.unit || file.unit || '').slice(0, 180),
              lessonTitle,
              isCoverOrToc: false,
              bodyText: (ch.rawText || '').slice(0, 12000),
              summaryPoints: (ch.rawText || '')
                .split('\n')
                .map((l) => l.trim())
                .filter((l) => l.length >= 16)
                .slice(0, 6)
                .map((l) => l.slice(0, 300)),
              questions: [],
              ownerId: firebaseUser.uid,
              updatedAt: serverTimestamp(),
            };
            await setDoc(
              doc(db, 'curriculum_files', file.id, 'pages', `p_${pagePayload.filePageNumber}`),
              pagePayload
            );
            builtPages.push({
              fileId: file.id,
              filePageNumber: pagePayload.filePageNumber,
              printedPageNumber: pagePayload.printedPageNumber,
              unitTitle: pagePayload.unitTitle,
              lessonTitle: pagePayload.lessonTitle,
              isCoverOrToc: false,
              bodyText: pagePayload.bodyText,
              summaryPoints: pagePayload.summaryPoints,
              questions: [],
            });
          }
          const lessons = listUniqueLessonsFromPages(builtPages).slice(0, 160);
          const nowIso = new Date().toISOString();
          await updateDoc(doc(db, 'curriculum_files', file.id), {
            indexStatus: 'ready',
            indexedPagesCount: builtPages.length,
            totalPagesCount: builtPages.length,
            indexLessons: lessons,
            indexError: '',
            indexedAt: nowIso,
          });
          patchLocalFile({
            indexStatus: 'ready',
            indexedPagesCount: builtPages.length,
            totalPagesCount: builtPages.length,
            indexLessons: lessons,
            indexError: '',
            indexedAt: nowIso,
          });
          return;
        }

        // Case B: Drive PDF — call Railway server batch-by-batch with Arabic OCR
        let driveToken = getDriveAccessToken();
        if (!driveToken) {
          const silent = await refreshDriveTokenSilently();
          if (silent?.accessToken) driveToken = silent.accessToken;
        }
        if (!driveToken) {
          const msg = 'اربطي Google Drive المدرسة الأول من قسم المكتبة عشان نقدر نفهرس الكتاب.';
          patchLocalFile({ indexStatus: 'paused', indexError: msg });
          await updateDoc(doc(db, 'curriculum_files', file.id), {
            indexStatus: 'paused',
            indexError: msg,
          }).catch(() => {});
          return;
        }

        const idToken = await firebaseUser.getIdToken();
        const existingMissing = Array.isArray(file.missingPageNumbers)
          ? file.missingPageNumbers.filter((n) => Number.isFinite(n) && n >= 1)
          : [];
        const retryOnlyMode =
          existingMissing.length > 0 &&
          (file.indexStatus === 'partial' ||
            (file.indexStatus === 'ready' && existingMissing.length > 0));

        let nextPage =
          file.indexStatus === 'ready' && !retryOnlyMode
            ? 1
            : Math.max(1, (file.indexedPagesCount || 0) + 1);
        let totalPages = file.totalPagesCount || 0;
        let lastLessonTitle =
          file.indexLessons && file.indexLessons.length > 0
            ? file.indexLessons[file.indexLessons.length - 1]
            : '';
        let lastUnitTitle = '';
        const lessonsSet = new Set<string>(file.indexLessons || []);
        const missingPagesSet = new Set<number>(existingMissing);

        const bookStartAt = Date.now();
        let pagesDoneInRun = 0;
        let textLayerTotal = 0;
        let ocrTotal = 0;
        let lastProgressAt = Date.now();
        const batchRetries = new Map<string, number>();

        const computeMetrics = (currentPage: number) => {
          const elapsedMin = Math.max(0.05, (Date.now() - bookStartAt) / 60_000);
          const pagesPerMin = pagesDoneInRun > 0 ? pagesDoneInRun / elapsedMin : 0;
          const remaining =
            retryOnlyMode
              ? missingPagesSet.size
              : totalPages > 0
                ? Math.max(0, totalPages - Math.max(0, currentPage - 1)) + missingPagesSet.size
                : 0;
          const etaSeconds =
            pagesPerMin > 0 && remaining > 0 ? (remaining / pagesPerMin) * 60 : undefined;
          return { pagesPerMin, etaSeconds };
        };

        const emitLiveProgress = (opts: {
          page: number;
          stageLabel: string;
          stalled?: boolean;
          retryCount?: number;
          errorReason?: string;
        }) => {
          const { pagesPerMin, etaSeconds } = computeMetrics(opts.page);
          const missTxt = missingPagesSet.size > 0 ? ` · ناقص ${missingPagesSet.size}` : '';
          setIndexingBooks((prev) => ({
            ...prev,
            [file.id]: `${opts.stalled ? 'علقة: ' : ''}ص ${opts.page}${
              totalPages > 0 ? ` من ${totalPages}` : ''
            } (${opts.stageLabel}${missTxt})`,
          }));
          setAutoPipeline((prev) => ({
            ...prev,
            detail: `${file.title} — ص ${opts.page}${
              totalPages > 0 ? ` من ${totalPages}` : ''
            } (${opts.stageLabel}${missTxt})`,
            activeIndexProgress: {
              fileId: file.id,
              title: file.title,
              currentPage: opts.page,
              totalPages,
              stageLabel: opts.stageLabel,
              lastProgressAt,
              pagesPerMin,
              etaSeconds,
              textLayerCount: textLayerTotal,
              ocrCount: ocrTotal,
              missingCount: missingPagesSet.size,
              stalled: Boolean(opts.stalled),
              retryCount: opts.retryCount || 0,
              errorReason: opts.errorReason || '',
            },
          }));
        };

        const saveBatchPages = async (
          pages: Array<{
            filePageNumber: number;
            printedPageNumber: string;
            unitTitle: string;
            lessonTitle: string;
            isCoverOrToc: boolean;
            bodyText: string;
            summaryPoints: string[];
            questions: Array<{
              number: string;
              text: string;
              options: string[];
              answerHint: string;
              difficulty: 'easy' | 'medium' | 'hard';
            }>;
            extractionMethod?: 'text_layer' | 'ocr_gemini' | 'ocr_gemini_light' | 'missing';
            missing?: boolean;
            pageError?: string;
          }>
        ): Promise<string | null> => {
          for (const p of pages) {
            const pageNum = Math.max(1, Math.min(5000, Math.round(p.filePageNumber)));
            const safeQuestions = (p.questions || []).slice(0, 30).map((q) => ({
              number: String(q.number || '1').slice(0, 20),
              text: String(q.text || '').slice(0, 1200),
              options: (q.options || []).slice(0, 6).map((o) => String(o).slice(0, 250)),
              answerHint: String(q.answerHint || '').slice(0, 400),
              difficulty:
                q.difficulty === 'easy' || q.difficulty === 'hard' ? q.difficulty : 'medium',
            }));
            const safeLesson = String(p.lessonTitle || '').slice(0, 200);
            const bodyStr = String(p.bodyText || '').slice(0, 12000);
            const isActuallyMissing =
              Boolean(p.missing) ||
              p.extractionMethod === 'missing' ||
              (!p.isCoverOrToc && bodyStr.trim().length < 10 && safeQuestions.length === 0);

            if (!p.isCoverOrToc && safeLesson && safeLesson !== 'unknown') {
              lessonsSet.add(safeLesson);
            }
            if (p.extractionMethod === 'text_layer') textLayerTotal += 1;
            else if (
              p.extractionMethod === 'ocr_gemini' ||
              p.extractionMethod === 'ocr_gemini_light'
            ) {
              ocrTotal += 1;
            }

            if (isActuallyMissing) {
              missingPagesSet.add(pageNum);
              if (p.pageError) {
                pushIdxFailure(
                  `${file.id}_p${pageNum}`,
                  `${file.title} (ص ${pageNum})`,
                  `ناقص قراءة: ${p.pageError}`
                );
              }
            } else {
              missingPagesSet.delete(pageNum);
            }

            try {
              await setDoc(doc(db, 'curriculum_files', file.id, 'pages', `p_${pageNum}`), {
                fileId: file.id,
                filePageNumber: pageNum,
                printedPageNumber: String(p.printedPageNumber || 'unknown').slice(0, 24),
                unitTitle: String(p.unitTitle || '').slice(0, 180),
                lessonTitle: safeLesson,
                isCoverOrToc: Boolean(p.isCoverOrToc),
                bodyText: bodyStr,
                summaryPoints: (p.summaryPoints || [])
                  .slice(0, 20)
                  .map((s) => String(s).slice(0, 320)),
                questions: safeQuestions,
                extractionMethod: p.extractionMethod || (isActuallyMissing ? 'missing' : 'ocr_gemini'),
                ownerId: firebaseUser.uid,
                updatedAt: serverTimestamp(),
              });
              pagesDoneInRun += 1;
              lastProgressAt = Date.now();
            } catch (saveErr: any) {
              return `حفظ في Firestore: ${String(
                saveErr?.message || saveErr?.code || 'تعذر حفظ الصفحة'
              )}`;
            }
          }
          return null;
        };

        const runMissingRetryPass = async (
          targetList: number[],
          labelPrefix: string
        ): Promise<{ paused?: boolean; authOrQuotaErr?: string }> => {
          const sorted = Array.from(new Set(targetList)).sort((a, b) => a - b);
          for (let i = 0; i < sorted.length; i += 2) {
            if (indexPauseSetRef.current.has(file.id)) return { paused: true };
            const chunk = sorted.slice(i, i + 2);
            emitLiveProgress({
              page: chunk[0],
              stageLabel: `${labelPrefix} (ص ${chunk.join('، ')})`,
              retryCount: 1,
            });
            const rResp = await requestIndexBookBatch({
              idToken,
              driveAccessToken: driveToken!,
              fileId: file.id,
              driveFileId: file.driveFileId!,
              title: file.title,
              subjectId: file.subjectId,
              startPage: chunk[0],
              batchSize: chunk.length,
              targetPages: chunk,
              lightMode: true,
              lastLessonTitle,
              lastUnitTitle,
              timeoutMs: 65_000,
            });
            if (!rResp || (!rResp.ok && !rResp.pages?.length)) {
              if (rResp?.quotaExhausted || rResp?.authExpired) {
                return {
                  paused: true,
                  authOrQuotaErr: `${mapIndexStageLabel(rResp.stage)}: ${rResp.error || 'توقفت إعادة القراءة مؤقتاً.'}`,
                };
              }
              continue;
            }
            if (typeof rResp.totalPages === 'number' && rResp.totalPages > 0) {
              totalPages = Math.min(5000, Math.round(rResp.totalPages));
            }
            const saveErr = await saveBatchPages(rResp.pages || []);
            if (saveErr) {
              pushIdxFailure(file.id, file.title, saveErr);
              return { paused: true, authOrQuotaErr: saveErr };
            }
            if (rResp.quotaExhausted || rResp.authExpired) {
              return {
                paused: true,
                authOrQuotaErr: `${mapIndexStageLabel(rResp.stage)}: ${rResp.error || 'توقفت إعادة القراءة مؤقتاً.'}`,
              };
            }
          }
          return {};
        };

        const finalizeBookStatus = async (reachedPages: number) => {
          const nowIso = new Date().toISOString();
          const finalTotal = totalPages > 0 ? totalPages : reachedPages;
          const missingArr = Array.from(missingPagesSet).sort((a, b) => a - b).slice(0, 500);
          const lessonsArr = Array.from(lessonsSet).slice(0, 160);
          const finalStatus = missingArr.length > 0 ? 'partial' : 'ready';
          const errNote =
            missingArr.length > 0
              ? `جاهز ناقص ${missingArr.length} صفحة (ص ${missingArr.slice(0, 12).join('، ')})`
              : '';
          patchLocalFile({
            indexStatus: finalStatus,
            indexedPagesCount: finalTotal,
            totalPagesCount: finalTotal,
            indexLessons: lessonsArr,
            missingPageNumbers: missingArr,
            missingPagesCount: missingArr.length,
            indexError: errNote,
            indexedAt: nowIso,
          });
          await updateDoc(doc(db, 'curriculum_files', file.id), {
            indexStatus: finalStatus,
            indexedPagesCount: finalTotal,
            totalPagesCount: finalTotal,
            indexLessons: lessonsArr,
            missingPageNumbers: missingArr,
            missingPagesCount: missingArr.length,
            indexError: errNote,
            indexedAt: nowIso,
          }).catch(() => {});
          if (missingArr.length > 0) {
            pushIdxNotice(
              `«${file.title}» جاهز ناقص ${missingArr.length} صفحة — سيتم إعادة قراءتها تلقائياً`,
              'warn'
            );
          } else {
            pushIdxNotice(`«${file.title}» جاهز لسونيا بالكامل ✓`, 'ready');
          }
        };

        patchLocalFile({ indexStatus: 'indexing', indexError: '' });
        await updateDoc(doc(db, 'curriculum_files', file.id), {
          indexStatus: 'indexing',
          indexError: '',
        }).catch(() => {});

        // Fast targeted mode: if book already finished main pass and ONLY has missing/skipped pages, retry ONLY those!
        if (retryOnlyMode) {
          pushIdxNotice(
            `إعادة قراءة ${existingMissing.length} صفحة ناقصة في «${file.title}» (بدون إعادة الكتاب كله)`,
            'found'
          );
          const retryOutcome = await runMissingRetryPass(existingMissing, 'إعادة قراءة الناقص');
          if (retryOutcome.paused) {
            const missingArr = Array.from(missingPagesSet).sort((a, b) => a - b).slice(0, 500);
            const st = retryOutcome.authOrQuotaErr ? 'paused' : 'partial';
            patchLocalFile({
              indexStatus: st,
              missingPageNumbers: missingArr,
              missingPagesCount: missingArr.length,
              indexError: retryOutcome.authOrQuotaErr || '',
            });
            await updateDoc(doc(db, 'curriculum_files', file.id), {
              indexStatus: st,
              missingPageNumbers: missingArr,
              missingPagesCount: missingArr.length,
              indexError: retryOutcome.authOrQuotaErr || '',
            }).catch(() => {});
          } else {
            await finalizeBookStatus(file.indexedPagesCount || totalPages);
          }
          return;
        }

        if (nextPage > 1) {
          pushIdxNotice(`تم استئناف فهرسة «${file.title}» تلقائياً من صفحة ${nextPage}`, 'found');
        }

        // Main pass: bounded parallel batches (batchSize: 3; server extracts text layer first & runs OCR max 2 parallel)
        while (true) {
          if (indexPauseSetRef.current.has(file.id)) {
            const reached = Math.max(0, nextPage - 1);
            const lessonsArr = Array.from(lessonsSet).slice(0, 160);
            const missingArr = Array.from(missingPagesSet).sort((a, b) => a - b).slice(0, 500);
            patchLocalFile({
              indexStatus: 'paused',
              indexedPagesCount: reached,
              totalPagesCount: totalPages,
              indexLessons: lessonsArr,
              missingPageNumbers: missingArr,
              missingPagesCount: missingArr.length,
            });
            await updateDoc(doc(db, 'curriculum_files', file.id), {
              indexStatus: 'paused',
              indexedPagesCount: reached,
              totalPagesCount: totalPages,
              indexLessons: lessonsArr,
              missingPageNumbers: missingArr,
              missingPagesCount: missingArr.length,
            }).catch(() => {});
            break;
          }

          const batchKey = `b_${nextPage}`;
          const currentRetry = batchRetries.get(batchKey) || 0;
          emitLiveProgress({
            page: nextPage,
            stageLabel:
              currentRetry > 0
                ? 'إعادة محاولة الدفعة بإعدادات أخف'
                : 'قراءة متوازية (نص مدمج / OCR)',
            retryCount: currentRetry,
          });

          const resp = await requestIndexBookBatch({
            idToken,
            driveAccessToken: driveToken,
            fileId: file.id,
            driveFileId: file.driveFileId,
            title: file.title,
            subjectId: file.subjectId,
            startPage: nextPage,
            batchSize: currentRetry > 0 ? 1 : 3,
            lightMode: currentRetry > 0,
            lastLessonTitle,
            lastUnitTitle,
            timeoutMs: 65_000,
          });

          if (!resp || (!resp.ok && !resp.pages?.length)) {
            const reached = Math.max(0, nextPage - 1);
            const lessonsArr = Array.from(lessonsSet).slice(0, 160);
            const stageLabel = mapIndexStageLabel(resp?.stage);
            const rawErr = (
              resp?.error || 'توقفت الفهرسة عند هذه الدفعة بدون رد واضح من الخادم.'
            ).slice(0, 360);
            const fullErr = `${stageLabel}: ${rawErr}`;

            if (resp?.quotaExhausted || resp?.authExpired) {
              const missingArr = Array.from(missingPagesSet).sort((a, b) => a - b).slice(0, 500);
              patchLocalFile({
                indexStatus: 'paused',
                indexedPagesCount: reached,
                totalPagesCount: totalPages,
                indexLessons: lessonsArr,
                missingPageNumbers: missingArr,
                missingPagesCount: missingArr.length,
                indexError: fullErr,
              });
              await updateDoc(doc(db, 'curriculum_files', file.id), {
                indexStatus: 'paused',
                indexedPagesCount: reached,
                totalPagesCount: totalPages,
                indexLessons: lessonsArr,
                missingPageNumbers: missingArr,
                missingPagesCount: missingArr.length,
                indexError: fullErr,
              }).catch(() => {});
              pushIdxFailure(file.id, file.title, fullErr);
              break;
            }

            // Retry once with lighter single-page settings instead of dropping!
            if (currentRetry < 1) {
              batchRetries.set(batchKey, currentRetry + 1);
              emitLiveProgress({
                page: nextPage,
                stageLabel,
                stalled: true,
                retryCount: currentRetry + 1,
                errorReason: fullErr,
              });
              pushIdxNotice(`إعادة قراءة ص ${nextPage} بإعدادات أخف (${stageLabel})`, 'warn');
              await new Promise((r) => window.setTimeout(r, 1500));
              continue;
            }

            // Still failed: record page as missing so end-of-book retry pass re-tries it — never drop silently!
            missingPagesSet.add(nextPage);
            pushIdxFailure(`${file.id}_p${nextPage}`, `${file.title} (ص ${nextPage})`, fullErr);
            if (totalPages > 0 && nextPage < totalPages) {
              pushIdxNotice(
                `تأجيل ص ${nextPage} في «${file.title}» لنهاية الكتاب لإعادة قراءتها`,
                'warn'
              );
              nextPage += 1;
              lastProgressAt = Date.now();
              continue;
            }

            const missingArr = Array.from(missingPagesSet).sort((a, b) => a - b).slice(0, 500);
            patchLocalFile({
              indexStatus: 'error',
              indexedPagesCount: reached,
              totalPagesCount: totalPages,
              indexLessons: lessonsArr,
              missingPageNumbers: missingArr,
              missingPagesCount: missingArr.length,
              indexError: fullErr,
            });
            await updateDoc(doc(db, 'curriculum_files', file.id), {
              indexStatus: 'error',
              indexedPagesCount: reached,
              totalPagesCount: totalPages,
              indexLessons: lessonsArr,
              missingPageNumbers: missingArr,
              missingPagesCount: missingArr.length,
              indexError: fullErr,
            }).catch(() => {});
            pushIdxFailure(file.id, file.title, fullErr);
            break;
          }

          if (typeof resp.totalPages === 'number' && resp.totalPages > 0) {
            totalPages = Math.min(5000, Math.round(resp.totalPages));
          }
          if (resp.lastLessonTitle) lastLessonTitle = resp.lastLessonTitle;
          if (resp.lastUnitTitle) lastUnitTitle = resp.lastUnitTitle;

          emitLiveProgress({
            page: nextPage,
            stageLabel:
              (resp.textLayerCount || 0) > 0 && (resp.ocrCount || 0) === 0
                ? 'حفظ نص PDF مدمج في Firestore'
                : 'حفظ الدفعة في Firestore',
          });
          const firestoreSaveError = await saveBatchPages(resp.pages || []);

          if (firestoreSaveError) {
            const reached = Math.max(0, nextPage - 1);
            const lessonsArr = Array.from(lessonsSet).slice(0, 160);
            const missingArr = Array.from(missingPagesSet).sort((a, b) => a - b).slice(0, 500);
            patchLocalFile({
              indexStatus: 'error',
              indexedPagesCount: reached,
              totalPagesCount: totalPages,
              indexLessons: lessonsArr,
              missingPageNumbers: missingArr,
              missingPagesCount: missingArr.length,
              indexError: firestoreSaveError,
            });
            await updateDoc(doc(db, 'curriculum_files', file.id), {
              indexStatus: 'error',
              indexedPagesCount: reached,
              totalPagesCount: totalPages,
              indexLessons: lessonsArr,
              missingPageNumbers: missingArr,
              missingPagesCount: missingArr.length,
              indexError: firestoreSaveError,
            }).catch(() => {});
            pushIdxFailure(file.id, file.title, firestoreSaveError);
            break;
          }

          const newReached = Math.max(
            0,
            typeof resp.nextPage === 'number' ? resp.nextPage - 1 : nextPage
          );
          const lessonsArr = Array.from(lessonsSet).slice(0, 160);
          const missingArrNow = Array.from(missingPagesSet).sort((a, b) => a - b).slice(0, 500);

          if (resp.quotaExhausted || resp.authExpired) {
            const stageLabel = mapIndexStageLabel(
              resp.quotaExhausted ? 'gemini_quota' : 'drive_download'
            );
            const errMsg = `${stageLabel}: ${(
              resp.error ||
              (resp.quotaExhausted
                ? 'تم الوصول لحد الحصة مؤقتاً — استكملي غداً من حيث وقفنا.'
                : 'انتهت جلسة Drive — أعيدي ربط Drive واستكملي.')
            ).slice(0, 420)}`;
            patchLocalFile({
              indexStatus: 'paused',
              indexedPagesCount: newReached,
              totalPagesCount: totalPages,
              indexLessons: lessonsArr,
              missingPageNumbers: missingArrNow,
              missingPagesCount: missingArrNow.length,
              indexError: errMsg,
            });
            await updateDoc(doc(db, 'curriculum_files', file.id), {
              indexStatus: 'paused',
              indexedPagesCount: newReached,
              totalPagesCount: totalPages,
              indexLessons: lessonsArr,
              missingPageNumbers: missingArrNow,
              missingPagesCount: missingArrNow.length,
              indexError: errMsg,
            }).catch(() => {});
            pushIdxFailure(file.id, file.title, errMsg);
            break;
          }

          if (resp.done) {
            // End-of-book retry pass for ANY pages that failed/timed out during the main pass
            if (missingPagesSet.size > 0) {
              pushIdxNotice(
                `العودة لإعادة قراءة ${missingPagesSet.size} صفحة ناقصة في نهاية «${file.title}»`,
                'warn'
              );
              const retryOutcome = await runMissingRetryPass(
                Array.from(missingPagesSet),
                'إعادة محاولة آخر الكتاب'
              );
              if (retryOutcome.authOrQuotaErr) {
                const remArr = Array.from(missingPagesSet).sort((a, b) => a - b).slice(0, 500);
                patchLocalFile({
                  indexStatus: 'paused',
                  indexedPagesCount: totalPages > 0 ? totalPages : newReached,
                  totalPagesCount: totalPages > 0 ? totalPages : newReached,
                  indexLessons: lessonsArr,
                  missingPageNumbers: remArr,
                  missingPagesCount: remArr.length,
                  indexError: retryOutcome.authOrQuotaErr,
                });
                await updateDoc(doc(db, 'curriculum_files', file.id), {
                  indexStatus: 'paused',
                  indexedPagesCount: totalPages > 0 ? totalPages : newReached,
                  totalPagesCount: totalPages > 0 ? totalPages : newReached,
                  indexLessons: lessonsArr,
                  missingPageNumbers: remArr,
                  missingPagesCount: remArr.length,
                  indexError: retryOutcome.authOrQuotaErr,
                }).catch(() => {});
                break;
              }
            }
            await finalizeBookStatus(newReached);
            break;
          }

          patchLocalFile({
            indexStatus: 'indexing',
            indexedPagesCount: newReached,
            totalPagesCount: totalPages,
            indexLessons: lessonsArr,
            missingPageNumbers: missingArrNow,
            missingPagesCount: missingArrNow.length,
          });
          await updateDoc(doc(db, 'curriculum_files', file.id), {
            indexStatus: 'indexing',
            indexedPagesCount: newReached,
            totalPagesCount: totalPages,
            indexLessons: lessonsArr,
            missingPageNumbers: missingArrNow,
            missingPagesCount: missingArrNow.length,
          }).catch(() => {});

          nextPage = typeof resp.nextPage === 'number' ? resp.nextPage : nextPage + (resp.pages?.length || 1);
          emitLiveProgress({
            page: nextPage,
            stageLabel:
              resp.stage === 'text_layer' ? 'نص مدمج سريع' : 'تم حفظ الدفعة السابقة',
          });
        }
      } catch (err: any) {
        const errMsg = `خطأ فهرسة: ${String(err?.message || 'حدث خطأ أثناء فهرسة الكتاب.').slice(0, 440)}`;
        patchLocalFile({ indexStatus: 'error', indexError: errMsg });
        await updateDoc(doc(db, 'curriculum_files', file.id), {
          indexStatus: 'error',
          indexError: errMsg,
        }).catch(() => {});
        pushIdxFailure(file.id, file.title, errMsg);
      } finally {
        indexRunningRef.current.delete(file.id);
        indexPauseSetRef.current.delete(file.id);
        setIndexingBooks((prev) => {
          const next = { ...prev };
          delete next[file.id];
          return next;
        });
        setAutoPipeline((prev) => ({
          ...prev,
          activeIndexProgress:
            prev.activeIndexProgress?.fileId === file.id ? null : prev.activeIndexProgress,
        }));
      }
    },
    [firebaseUser, isOwner]
  );

  // Keep fresh refs for autonomous background pipeline loops
  useEffect(() => {
    curriculumFilesRef.current = curriculumFiles;
  }, [curriculumFiles]);
  useEffect(() => {
    pendingReviewsRef.current = pendingReviews;
  }, [pendingReviews]);
  useEffect(() => {
    uploadSessionsRef.current = uploadSessions;
  }, [uploadSessions]);

  const updatePipeline = useCallback((patch: Partial<AutoPipelineState>) => {
    setAutoPipeline((prev) => {
      const next: AutoPipelineState = { ...prev, ...patch };
      savePersistedPipelineState(next);
      return next;
    });
  }, []);

  const pushPipelineNotice = useCallback(
    (text: string, kind: 'ready' | 'found' | 'warn') => {
      setAutoPipeline((prev) => {
        const next: AutoPipelineState = {
          ...prev,
          notices: [
            { id: `nt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text, kind, at: new Date().toISOString() },
            ...prev.notices.filter((n) => n.text !== text),
          ].slice(0, 6),
        };
        savePersistedPipelineState(next);
        return next;
      });
    },
    []
  );

  const pushPipelineFailure = useCallback((id: string, title: string, reason: string) => {
    setAutoPipeline((prev) => {
      const next: AutoPipelineState = {
        ...prev,
        failedItems: [
          { id, title, reason: reason.slice(0, 260), at: new Date().toISOString() },
          ...prev.failedItems.filter((f) => f.id !== id),
        ].slice(0, 25),
      };
      savePersistedPipelineState(next);
      return next;
    });
  }, []);

  const dismissPipelineNotice = useCallback((id: string) => {
    setAutoPipeline((prev) => {
      const next: AutoPipelineState = {
        ...prev,
        notices: prev.notices.filter((n) => n.id !== id),
      };
      savePersistedPipelineState(next);
      return next;
    });
  }, []);

  // ONE authoritative unified ledger across Drive + Firestore + old curriculum manifest
  const unifiedLedger = React.useMemo(
    () =>
      buildUnifiedLibraryLedger({
        curriculumFiles,
        pendingReviews,
        driveFiles,
        manifestSlots: CURRICULUM_PLAN_SLOTS,
        indexingBooks,
        driveConnected: Boolean(getDriveAccessToken() && driveQuota?.isSchoolAccount),
      }),
    [curriculumFiles, pendingReviews, driveFiles, indexingBooks, driveQuota?.isSchoolAccount]
  );

  // Autonomous 7-stage background library pipeline
  const runAutoLibraryPipeline = useCallback(
    async (triggerReason: string, priorityBookId?: string) => {
      if (!isOwner || !firebaseUser) return;
      if (priorityBookId) {
        priorityBookIdRef.current = priorityBookId;
      }
      if (autoPipelineRunningRef.current) return;

      autoPipelineRunningRef.current = true;
      updatePipeline({
        running: true,
        stepIndex: 1,
        stepLabel: 'ربط Drive حساب المدرسة',
        detail: `جاري التحقق من ${SCHOOL_DRIVE_EMAIL} (${triggerReason})...`,
        progressPercent: 10,
      });

      try {
        // Stage 1: Connect / refresh School Drive silently
        let driveToken = getDriveAccessToken();
        if (!driveToken) {
          try {
            const silent = await refreshDriveTokenSilently();
            if (silent?.accessToken) driveToken = silent.accessToken;
          } catch {
            // Silent refresh requires user click if expired — do NOT block Firestore/manifest ledger!
          }
        }
        let schoolDriveVerified = false;
        if (driveToken) {
          try {
            const qInfo = await getDriveAccountAndQuota(driveToken);
            if (qInfo.isSchoolAccount) {
              setDriveQuota(qInfo);
              saveDriveSessionQuota(qInfo);
              schoolDriveVerified = true;
            }
          } catch (err: any) {
            pushPipelineFailure(
              'drive_auth',
              'Google Drive',
              err?.message || 'انتهت جلسة Drive — اضغطي ربط Drive للمتابعة.'
            );
          }
        }

        // Stage 2: Resume any stalled upload session that still holds a live File handle
        updatePipeline({
          stepIndex: 2,
          stepLabel: 'استئناف الرفع الواقف',
          detail: 'فحص طابور الرفع لاستكمال الملفات المتوقفة...',
          progressPercent: 22,
        });
        const stalled = uploadSessionsRef.current.filter(
          (s) =>
            (s.status === 'queued' || s.status === 'paused') &&
            liveUploadFilesRef.current.has(s.sessionId)
        );
        if (stalled.length > 0 && schoolDriveVerified) {
          for (const sess of stalled.slice(0, 3)) {
            try {
              handleResumeUploadSession(sess.sessionId);
            } catch (e: any) {
              pushPipelineFailure(sess.sessionId, sess.fileName, e?.message || 'تعذر استئناف الرفع');
            }
          }
        }

        // Stage 3: Reconcile all 3 sources & auto-create Firestore cards for orphan Drive files
        updatePipeline({
          stepIndex: 3,
          stepLabel: 'تجميع ومطابقة السجل الموحد',
          detail: schoolDriveVerified
            ? 'قراءة ملفات Drive وبطاقات Firestore وقائمة المنهج القديمة...'
            : 'تجميع بطاقات Firestore وقائمة المنهج القديمة (Drive غير متصل الآن)...',
          progressPercent: 36,
        });

        let latestDriveFiles: SchoolDriveFileItem[] = driveFiles;
        if (schoolDriveVerified && driveToken) {
          try {
            latestDriveFiles = await listSchoolLibraryDriveFiles(driveToken);
            setDriveFiles(latestDriveFiles);
          } catch (err: any) {
            pushPipelineFailure(
              'drive_list',
              'قائمة ملفات Drive',
              err?.message || 'تعذر قراءة قائمة ملفات Drive.'
            );
          }
        }

        const snapshot = buildUnifiedLibraryLedger({
          curriculumFiles: curriculumFilesRef.current,
          pendingReviews: pendingReviewsRef.current,
          driveFiles: latestDriveFiles,
          manifestSlots: CURRICULUM_PLAN_SLOTS,
          indexingBooks: {},
          driveConnected: schoolDriveVerified,
        });

        // Auto-create Firestore cards for orphan Drive files
        if (snapshot.orphanDriveFiles.length > 0) {
          const createdRecords: CurriculumFileRecord[] = [];
          for (const df of snapshot.orphanDriveFiles.slice(0, 12)) {
            try {
              const guess = classifyCurriculumFile({
                fileName: df.name,
                extractedText: df.folderPath || '',
              });
              const dec = isTrueOwnerDecision({
                scopeTag: guess.scopeTag,
                reviewReason: guess.reviewReason,
              });
              const newId = `drv_${df.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}`;
              const safeGrade = guess.grade || 'الصف الثاني الإعدادي';
              const safeStage = guess.stage || getStageForGrade(safeGrade);
              const safeTerm: 'term1' | 'term2' = guess.term === 'term2' ? 'term2' : 'term1';
              const safeType = normalizeCanonicalFileType(guess.fileType);
              const nowIso = new Date().toISOString();

              const rec: CurriculumFileRecord = {
                id: newId,
                title: (df.name.replace(/\.[^.]+$/, '').trim() || 'كتاب بدون عنوان').slice(0, 180),
                stage: safeStage,
                grade: safeGrade,
                subjectId: guess.subjectId || 'arabic',
                subjectName: guess.subjectName || getSubjectById(guess.subjectId || 'arabic').name,
                term: safeTerm,
                unit: '',
                lesson: '',
                pageRange: '-',
                fileType: safeType,
                series: guess.series || 'غير محدد',
                year: guess.year || '2026/2027',
                confidence: Math.max(0, Math.min(100, Math.round(guess.confidence || 70))),
                fileHash: df.md5Checksum || '',
                fileSizeBytes: df.sizeBytes,
                driveFileId: df.id,
                driveFolderId: df.parents[0] || '',
                driveFolderPath: df.folderPath || '',
                scopeTag: guess.scopeTag || 'عام',
                needsReview: dec.isDecision,
                reviewReason: dec.isDecision ? guess.reviewReason || 'قرار مالك مطلوب' : '',
                contentText: '',
                fileName: df.name.slice(0, 200),
                fileSize: df.sizeLabel,
                downloadUrl: df.webViewLink,
                storagePath: `gdrive://${df.id}`,
                ownerId: firebaseUser.uid,
                createdAt: nowIso,
                savedInFirebase: true,
                indexStatus: 'unindexed',
                indexedPagesCount: 0,
                totalPagesCount: 0,
                indexLessons: [],
              };

              await setDoc(doc(db, 'curriculum_files', newId), {
                title: rec.title,
                stage: rec.stage,
                grade: rec.grade,
                subjectId: rec.subjectId,
                subjectName: rec.subjectName,
                term: rec.term,
                unit: rec.unit,
                lesson: rec.lesson,
                pageRange: rec.pageRange,
                fileType: rec.fileType,
                series: rec.series,
                year: rec.year,
                confidence: rec.confidence,
                fileHash: rec.fileHash,
                fileSizeBytes: rec.fileSizeBytes,
                driveFileId: rec.driveFileId,
                driveFolderId: rec.driveFolderId,
                driveFolderPath: rec.driveFolderPath,
                scopeTag: rec.scopeTag,
                needsReview: rec.needsReview,
                reviewReason: rec.reviewReason,
                contentText: '',
                fileName: rec.fileName,
                fileSize: rec.fileSize,
                downloadUrl: rec.downloadUrl,
                storagePath: rec.storagePath,
                indexStatus: 'unindexed',
                indexedPagesCount: 0,
                totalPagesCount: 0,
                indexLessons: [],
                ownerId: firebaseUser.uid,
                createdAt: serverTimestamp(),
              });
              createdRecords.push(rec);
            } catch (e: any) {
              pushPipelineFailure(
                `card_${df.id}`,
                df.name,
                e?.message || 'تعذر إنشاء بطاقة تلقائية للملف الموجود في Drive.'
              );
            }
          }
          if (createdRecords.length > 0) {
            setCurriculumFiles((prev) => {
              const ids = new Set(prev.map((x) => x.id));
              const merged = [...createdRecords.filter((c) => !ids.has(c.id)), ...prev];
              curriculumFilesRef.current = merged;
              return merged;
            });
            pushPipelineNotice(`تم إنشاء ${createdRecords.length} بطاقة تلقائياً لملفات موجودة في Drive`, 'found');
          }
        }

        // Stage 4: Quick page-1 classification refinement for up to 2 low-confidence Drive cards
        updatePipeline({
          stepIndex: 4,
          stepLabel: 'تصنيف من الاسم وأول صفحة',
          detail: 'مراجعة التصنيف التلقائي بدون إزعاج المالك إلا عند التعارض أو الأزهري الصرف...',
          progressPercent: 52,
        });
        if (schoolDriveVerified && driveToken) {
          const toRefine = curriculumFilesRef.current
            .filter(
              (f) =>
                f.driveFileId &&
                (f.confidence ?? 100) < 75 &&
                f.fileName.toLowerCase().endsWith('.pdf') &&
                !autoPipelineSkippedIdsRef.current.has(`cls_${f.id}`)
            )
            .slice(0, 2);
          for (const rec of toRefine) {
            autoPipelineSkippedIdsRef.current.add(`cls_${rec.id}`);
            try {
              const slice = await downloadDriveFileHeadSlice(driveToken, rec.driveFileId!, 2 * 1024 * 1024);
              const headRes = await extractCoverImageAndHeadSlice(
                new File([slice], rec.fileName, { type: 'application/pdf' }),
                rec.fileName,
                { timeoutMs: 8_000 }
              );
              const idToken = await firebaseUser.getIdToken();
              const srv = await callServerClassifyFirstPage({
                backendBaseUrl: resolveBackendBaseUrl(),
                idToken,
                fileName: rec.fileName,
                firstPageText: headRes.firstPageText,
                coverImageBase64: headRes.coverImageBase64,
                coverMimeType: headRes.coverMimeType,
                pdfSnippetBase64: headRes.pdfSnippetBase64,
                timeoutMs: 14_000,
              });
              if (srv?.ok) {
                const merged = mergeThreeSourceClassification({
                  fileName: rec.fileName,
                  extractedText: headRes.firstPageText || rec.driveFolderPath || '',
                  serverRead: srv,
                });
                const dec = isTrueOwnerDecision({
                  scopeTag: merged.scopeTag,
                  sourceAgreement: merged.sourceAgreement,
                  reviewReason: merged.reviewReason,
                });
                const upd = {
                  title: rec.title,
                  grade: merged.grade || rec.grade,
                  stage: merged.stage || rec.stage,
                  subjectId: merged.subjectId || rec.subjectId,
                  subjectName: merged.subjectName || rec.subjectName,
                  term: merged.term === 'term2' ? ('term2' as const) : ('term1' as const),
                  fileType: normalizeCanonicalFileType(merged.fileType),
                  series: merged.series || rec.series,
                  year: merged.year || rec.year,
                  confidence: merged.confidence,
                  scopeTag: merged.scopeTag,
                  needsReview: dec.isDecision,
                  reviewReason: dec.isDecision ? merged.reviewReason : '',
                };
                await updateDoc(doc(db, 'curriculum_files', rec.id), upd).catch(() => {});
                setCurriculumFiles((prev) =>
                  prev.map((x) => (x.id === rec.id ? { ...x, ...upd } : x))
                );
              }
            } catch (e: any) {
              pushPipelineFailure(`cls_${rec.id}`, rec.title, e?.message || 'تعذرت قراءة أول صفحة');
            }
          }
        }

        // Stage 5: Discover any empty/skipped pages in previously indexed books & auto-reread them WITHOUT re-indexing the whole book
        updatePipeline({
          stepIndex: 5,
          stepLabel: 'فهرسة صفحة صفحة بالأولوية',
          detail: 'فحص الصفحات المتعدية سابقاً وترتيب الكتب بالأولوية...',
          progressPercent: 68,
        });
        if (schoolDriveVerified) {
          const toScanOld = curriculumFilesRef.current
            .filter(
              (f) =>
                Boolean(f.driveFileId) &&
                !f.needsReview &&
                (f.indexedPagesCount || 0) > 0 &&
                !autoPipelineMissingScanDoneRef.current.has(f.id)
            )
            .slice(0, 4);
          for (const rec of toScanOld) {
            autoPipelineMissingScanDoneRef.current.add(rec.id);
            try {
              const pSnap = await getDocs(collection(db, 'curriculum_files', rec.id, 'pages'));
              const discoveredEmpty: number[] = [];
              pSnap.forEach((pd) => {
                const p = pd.data();
                const pNum = Math.round(Number(p.filePageNumber || 0));
                const body = String(p.bodyText || '').trim();
                const qs = Array.isArray(p.questions) ? p.questions : [];
                if (
                  pNum >= 1 &&
                  !p.isCoverOrToc &&
                  (p.extractionMethod === 'missing' || (body.length < 10 && qs.length === 0))
                ) {
                  discoveredEmpty.push(pNum);
                }
              });
              if (discoveredEmpty.length > 0) {
                const mergedMissing = Array.from(
                  new Set([...(rec.missingPageNumbers || []), ...discoveredEmpty])
                )
                  .sort((a, b) => a - b)
                  .slice(0, 500);
                const updStatus =
                  rec.indexStatus === 'ready' ? ('partial' as const) : rec.indexStatus || 'partial';
                const errTxt = `جاهز ناقص ${mergedMissing.length} صفحة (ص ${mergedMissing
                  .slice(0, 12)
                  .join('، ')})`;
                await updateDoc(doc(db, 'curriculum_files', rec.id), {
                  indexStatus: updStatus,
                  missingPageNumbers: mergedMissing,
                  missingPagesCount: mergedMissing.length,
                  indexError: errTxt,
                }).catch(() => {});
                setCurriculumFiles((prev) => {
                  const updated = prev.map((x) =>
                    x.id === rec.id
                      ? {
                          ...x,
                          indexStatus: updStatus,
                          missingPageNumbers: mergedMissing,
                          missingPagesCount: mergedMissing.length,
                          indexError: errTxt,
                        }
                      : x
                  );
                  curriculumFilesRef.current = updated;
                  return updated;
                });
                pushPipelineNotice(
                  `اكتشفنا ${mergedMissing.length} صفحة متعدية في «${rec.title}» — ستدخل إعادة قراءة تلقائياً`,
                  'warn'
                );
              }
            } catch {
              // Non-fatal scan error
            }
          }
        }

        const queue = pickNextPriorityBooksToIndex(
          curriculumFilesRef.current,
          autoPipelineSkippedIdsRef.current,
          priorityBookIdRef.current
        );
        if (queue.length > 0 && schoolDriveVerified) {
          priorityBookIdRef.current = undefined;
          const batchTargets = queue.slice(0, 3);
          for (let i = 0; i < batchTargets.length; i++) {
            const target = batchTargets[i];
            const missingNow = target.missingPageNumbers || [];
            const startPageHint =
              target.indexStatus === 'partial' && missingNow.length > 0
                ? missingNow[0]
                : target.indexStatus === 'ready'
                  ? 1
                  : Math.max(1, (target.indexedPagesCount || 0) + 1);
            updatePipeline({
              stepIndex: 5,
              stepLabel: 'فهرسة صفحة صفحة بالأولوية',
              detail: `${target.title} — ص ${startPageHint}${
                target.totalPagesCount ? ` من ${target.totalPagesCount}` : ''
              } (متبقي ${Math.max(0, queue.length - i - 1)} كتاب)`,
              progressPercent: Math.min(84, 70 + i * 5),
            });
            try {
              await handleIndexBook(target);
              const after = curriculumFilesRef.current.find((f) => f.id === target.id);
              if (after?.indexStatus === 'ready') {
                pushPipelineNotice(`كتاب «${target.title}» بقى جاهز لسونيا بالكامل ✓`, 'ready');
              } else if (after?.indexStatus === 'partial') {
                autoPipelineSkippedIdsRef.current.add(target.id);
                const mc = after.missingPagesCount ?? (after.missingPageNumbers?.length || 0);
                pushPipelineNotice(
                  `«${target.title}» جاهز ناقص ${mc} صفحة — سيُعاد فحصها في الدورة القادمة`,
                  'warn'
                );
              } else if (after?.indexStatus === 'error') {
                autoPipelineSkippedIdsRef.current.add(target.id);
                pushPipelineFailure(target.id, target.title, after.indexError || 'فشلت الفهرسة');
                pushPipelineNotice(`تم تخطي «${target.title}» مؤقتاً والانتقال للكتاب التالي`, 'warn');
              } else if (after?.indexStatus === 'paused') {
                autoPipelineSkippedIdsRef.current.add(target.id);
                if (
                  after.indexError?.includes('حد Gemini') ||
                  after.indexError?.includes('انتهت جلسة')
                ) {
                  break;
                }
              }
            } catch (e: any) {
              autoPipelineSkippedIdsRef.current.add(target.id);
              pushPipelineFailure(target.id, target.title, e?.message || 'تعذرت فهرسة الكتاب');
            }
          }
        }

        // Stage 6: Silent real-source missing scan trigger on Railway (throttled every 10 min)
        updatePipeline({
          stepIndex: 6,
          stepLabel: 'بحث عن النواقص من مصادر حقيقية',
          detail: `النواقص الحالية في السجل الموحد: ${snapshot.counts.missing} خانة.`,
          progressPercent: 88,
        });
        if (
          snapshot.counts.missing > 0 &&
          Date.now() - autoPipelineLastScanRef.current > 10 * 60 * 1000
        ) {
          autoPipelineLastScanRef.current = Date.now();
          try {
            const backendBase = resolveBackendBaseUrl();
            const idToken = await firebaseUser.getIdToken();
            const resp = await fetch(`${backendBase}/api/owner/engine/start`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({ trigger: 'auto_pipeline' }),
            });
            if (resp.ok) {
              pushPipelineNotice(
                `بدأ البحث التلقائي عن ${snapshot.counts.missing} ناقص من المصادر الحقيقية`,
                'found'
              );
            }
          } catch {
            // Non-fatal: manual scan tab still shows full report
          }
        }

        // Stage 7: Final unified counts & single report line
        const finalSnap = buildUnifiedLibraryLedger({
          curriculumFiles: curriculumFilesRef.current,
          pendingReviews: pendingReviewsRef.current,
          driveFiles: latestDriveFiles,
          manifestSlots: CURRICULUM_PLAN_SLOTS,
          indexingBooks: {},
          driveConnected: schoolDriveVerified,
        });
        const summary = `موجود ${finalSnap.counts.existing} · جاهز ${finalSnap.counts.ready} · بيتجهز ${finalSnap.counts.preparing} · قرار ${finalSnap.counts.needsDecision} · ناقص ${finalSnap.counts.missing}`;
        updatePipeline({
          running: false,
          stepIndex: 7,
          stepLabel: 'اكتملت دورة المكتبة التلقائية',
          detail: summary,
          progressPercent: 100,
          lastRunAt: new Date().toISOString(),
          lastReportSummary: summary,
        });
      } catch (err: any) {
        pushPipelineFailure(
          'pipeline_top',
          'دورة المكتبة التلقائية',
          err?.message || 'حدث خطأ غير متوقع — ستتم إعادة المحاولة تلقائياً.'
        );
        updatePipeline({
          running: false,
          stepLabel: 'متوقفة مؤقتاً بعد خطأ',
          detail: err?.message || 'اضغطي تحديث للاستكمال من حيث وقفت.',
          progressPercent: 0,
        });
      } finally {
        autoPipelineRunningRef.current = false;
      }
    },
    [
      driveFiles,
      firebaseUser,
      handleIndexBook,
      handleResumeUploadSession,
      isOwner,
      pushPipelineFailure,
      pushPipelineNotice,
      updatePipeline,
    ]
  );

  // Priority hook invoked from Classroom when a student picks a lesson whose book isn't indexed yet
  const handlePrioritizeIndexBook = useCallback(
    (file: CurriculumFileRecord) => {
      if (!isOwner || !firebaseUser) return;
      priorityBookIdRef.current = file.id;
      autoPipelineSkippedIdsRef.current.delete(file.id);
      pushPipelineNotice(`أولوية فهرسة فورية: «${file.title}»`, 'found');
      void handleIndexBook(file);
    },
    [firebaseUser, handleIndexBook, isOwner, pushPipelineNotice]
  );

  // Auto-start autonomous library pipeline when owner opens Teacher Office!
  useEffect(() => {
    if (screen === 'office' && isOwner && firebaseUser) {
      if (!autoPipelineTriggeredForOfficeRef.current) {
        autoPipelineTriggeredForOfficeRef.current = true;
        const timer = window.setTimeout(() => {
          void runAutoLibraryPipeline('فتح مكتب المعلمة');
        }, 500);
        return () => window.clearTimeout(timer);
      }
    } else if (screen !== 'office') {
      autoPipelineTriggeredForOfficeRef.current = false;
    }
  }, [screen, isOwner, firebaseUser, runAutoLibraryPipeline]);

  const handleSignOut = async () => {
    clearDriveAccessToken(true);
    driveSilentErrShownRef.current = null;
    setDriveQuota(null);
    setDriveError(null);
    setPendingReviews([]);
    try {
      localStorage.removeItem(STORAGE_KEYS.pendingReviews);
    } catch {}
    try {
      if (firebaseUser) await signOut(auth);
    } catch {}
    setFirebaseUser(null);
    setParentInboxReports([]);
    clearPhase2LocalData();
    setMistakes([]);
    setPlacements([]);
    setLessonMastery([]);
    setDictations([]);
    setUtterances([]);
    setSafetyAlerts([]);
    setDailyChallenge(null);
    setNavStack([]);
    setScreen('register');
  };

  // Strict RBAC: Students see ONLY approved files belonging to their registered grade
  const studentVisibleFiles = React.useMemo(() => {
    const activeGrade = student?.grade || 'الصف الثاني الإعدادي';
    return curriculumFiles.filter(
      (f) => !f.needsReview && (f.grade || 'الصف الثاني الإعدادي') === activeGrade
    );
  }, [curriculumFiles, student?.grade]);

  return (
    <div className="min-h-[100dvh] bg-[#081834] flex flex-col" dir="rtl">
      {isOwner && student && uploadSessions.length > 0 && (
        <StickyUploadStatusBar
          sessions={uploadSessions}
          onPause={handlePauseUploadSession}
          onResume={handleResumeUploadSession}
          onCancel={handleCancelUploadSession}
          onReselectFile={handleReselectUploadSessionFile}
          onClearFinished={handleClearFinishedUploadSessions}
          pendingReviews={pendingReviews}
          onApprovePendingReview={handleApprovePendingReview}
          onDeletePendingReview={handleDeletePendingReview}
          onReclassifyPendingFromDrive={handleReclassifyPendingFromDrive}
          onOpenLibrary={() => {
            setOfficeTab('library');
            navigateTo('office');
          }}
        />
      )}
      {screen === 'register' || !student ? (
        <RegistrationScreen
          existingProfile={student}
          onStartLocal={handleStartLocal}
          onGoogleLogin={handleGoogleLogin}
          onFacebookLogin={handleFacebookLogin}
          authError={authError}
          authLoading={authLoading}
        />
      ) : screen === 'classroom' ? (
        <Classroom
          student={student}
          subjectId={selectedSubjectId}
          curriculumFiles={studentVisibleFiles}
          initialLessonPage={activeLessonPage}
          micAcquirePromiseRef={micAcquirePromiseRef}
          onClearInitialLessonPage={() => setActiveLessonPage(null)}
          onExplainPage={(lesson) => {
            void unlockAudioPlayback();
            setSelectedSubjectId(lesson.subjectId);
            setActiveLessonPage(lesson);
          }}
          onSaveSessionReport={handleSaveSessionReport}
          onOpenReports={() => {
            setOfficeTab('reports');
            navigateTo('office');
          }}
          onBack={goBack}
          onOpenAccount={() => navigateTo('account')}
          onOpenOffice={() => {
            if (isOwner) {
              setOfficeTab('subjects');
              navigateTo('office');
            } else {
              navigateTo('downloads');
            }
          }}
          onInstallPWA={handleInstallClick}
          isInstalled={isInstalled}
          isOwner={isOwner}
          ownerCorrections={ownerCorrections}
          dueMistakes={getDueMistakes(mistakes)}
          quotaStatus={quotaStatus}
          onQuotaChange={setQuotaStatus}
          onAddMistake={handleAddMistake}
          onLogUtterance={handleLogUtterance}
          onTriggerSafetyAlert={handleTriggerSafetyAlert}
          onSaveLessonMastery={handleSaveLessonMastery}
          onLoadIndexedPages={handleLoadIndexedPages}
          onPrioritizeIndexBook={handlePrioritizeIndexBook}
        />
      ) : screen === 'downloads' ? (
        <>
          <StudentSubjectsDownloads
            curriculumFiles={studentVisibleFiles}
            onBack={goBack}
            onOpenSubject={(subId) => {
              prepareMicForClassroom();
              setSelectedSubjectId(subId);
              navigateTo('classroom');
            }}
            onOpenSearch={(subId) => {
              setSelectedSubjectId(subId);
              setOfficeTab('search');
              navigateTo('office');
            }}
          />
          <BottomDock active="account" onSelect={handleDockSelect} isInstalled={isInstalled} />
        </>
      ) : screen === 'account' ? (
        <>
          <AccountScreen
            student={student}
            progress={progress}
            quizzes={quizzes}
            answers={answers}
            skills={skills}
            pendingSyncCount={pendingSyncCount}
            onSyncNow={flushSyncQueue}
            onBack={goBack}
            onOpenOffice={() => {
              if (isOwner) {
                setOfficeTab('library');
                navigateTo('office');
              } else {
                navigateTo('downloads');
              }
            }}
            onUpdateProfile={handleUpdateProfile}
            onOpenSubject={(subId) => {
              prepareMicForClassroom();
              setSelectedSubjectId(subId);
              navigateTo('classroom');
            }}
            onStartEvaluation={() => {
              setOfficeTab('exam');
              navigateTo('office');
            }}
            onOpenDownloads={() => navigateTo('downloads')}
            isFirebaseUser={Boolean(firebaseUser)}
            isOwner={isOwner}
            curriculumFiles={studentVisibleFiles}
            mistakes={mistakes}
            placements={placements}
            dictations={dictations}
            safetyAlerts={safetyAlerts}
            dailyChallenge={dailyChallenge}
            onUpdateMistake={handleUpdateMistake}
            onAddMistake={handleAddMistake}
            onSavePlacement={handleSavePlacement}
            onSaveDictation={handleSaveDictation}
            onSaveDailyChallenge={handleSaveDailyChallenge}
            onAwardBonus={handleAwardBonus}
          />
          <BottomDock active="account" onSelect={handleDockSelect} isInstalled={isInstalled} />
        </>
      ) : (
        <>
          <TeacherOffice
            initialTab={officeTab}
            student={student}
            selectedSubjectId={selectedSubjectId}
            curriculumFiles={isOwner ? curriculumFiles : studentVisibleFiles}
            pendingReviews={isOwner ? pendingReviews : []}
            driveQuota={driveQuota}
            driveError={driveError}
            driveConnecting={driveConnecting}
            onConnectSchoolDrive={handleConnectSchoolDrive}
            onRefreshDriveQuota={refreshDriveQuota}
            onDisconnectSchoolDrive={handleDisconnectSchoolDrive}
            onApprovePendingReview={handleApprovePendingReview}
            onDeletePendingReview={handleDeletePendingReview}
            onReclassifyPendingFromDrive={handleReclassifyPendingFromDrive}
            onExportLibraryBackup={handleExportLibraryBackup}
            onRestoreLibraryBackup={handleRestoreLibraryBackup}
            quizzes={quizzes}
            homework={homework}
            pronunciationLogs={pronunciationLogs}
            sessionReports={reports}
            parentInboxReports={parentInboxReports}
            skills={skills}
            isFirebaseUser={Boolean(firebaseUser)}
            isOwner={isOwner}
            onClose={() => navigateTo('classroom')}
            onBack={goBack}
            onSelectSubject={(id, enterClass) => {
              setSelectedSubjectId(id);
              if (enterClass) {
                prepareMicForClassroom();
                navigateTo('classroom');
              }
            }}
            onUpdateSecondStudent={handleUpdateSecondStudent}
            onAddCurriculumFile={handleAddCurriculumFile}
            onDeleteCurriculumFile={handleDeleteCurriculumFile}
            uploadSessions={uploadSessions}
            onEnqueueUploadFiles={enqueueUploadFiles}
            onPauseUploadSession={handlePauseUploadSession}
            onResumeUploadSession={handleResumeUploadSession}
            onCancelUploadSession={handleCancelUploadSession}
            onReselectUploadSessionFile={handleReselectUploadSessionFile}
            onClearFinishedUploadSessions={handleClearFinishedUploadSessions}
            onSaveQuizAttempt={handleSaveQuizAttempt}
            onRecordAnswer={handleRecordAnswer}
            onAddHomework={handleAddHomework}
            onToggleHomework={handleToggleHomework}
            onSavePronunciationLog={handleSavePronunciationLog}
            onInstallPWA={handleInstallClick}
            onSignOut={handleSignOut}
            onExplainPage={(lesson) => {
              prepareMicForClassroom();
              setSelectedSubjectId(lesson.subjectId);
              setActiveLessonPage(lesson);
              navigateTo('classroom');
            }}
            utterances={utterances}
            ownerCorrections={ownerCorrections}
            safetyAlerts={safetyAlerts}
            quotaStatus={quotaStatus}
            onAddOwnerCorrection={handleAddOwnerCorrection}
            onDeleteOwnerCorrection={handleDeleteOwnerCorrection}
            onAddMistake={handleAddMistake}
            indexingBooks={indexingBooks}
            onStartIndexBook={handleIndexBook}
            onPauseIndexBook={handlePauseIndexBook}
            unifiedEntries={unifiedLedger.entries}
            unifiedCounts={unifiedLedger.counts}
            autoPipeline={autoPipeline}
            onRunAutoPipelineNow={() => {
              autoPipelineSkippedIdsRef.current.clear();
              void runAutoLibraryPipeline('تحديث يدوي');
            }}
            onDismissPipelineNotice={dismissPipelineNotice}
            onLoadStudentConsents={handleLoadStudentConsents}
            onRevokeStudentConsent={handleRevokeStudentConsent}
            versionStatus={versionStatus}
            testingPage={testingPage}
            testDiagnosticResult={testDiagnosticResult}
            onTogglePipelineRunning={handleTogglePipelineRunning}
            onRunTestPageDiagnostic={handleRunTestPageDiagnostic}
            onSaveManualToken={handleSaveManualToken}
          />
          <BottomDock
            active={officeTab === 'exam' ? 'exam' : 'reports'}
            onSelect={handleDockSelect}
            isInstalled={isInstalled}
          />
        </>
      )}

      {/* Manual PWA Install Guide Modal (for iOS Safari / browsers without prompt) */}
      {showInstallGuide && (
        <div className="fixed inset-0 z-50 bg-[#081834]/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#fdfaf0] border-2 border-[#e0b94b] rounded-3xl p-5 text-[#0d254c] shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-full bg-[#0d254c] text-[#f3d77c] flex items-center justify-center">
                  <Smartphone className="w-5 h-5" />
                </span>
                <h3 className="text-sm font-black">تثبيت تطبيق المدرّسة سونيا</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallGuide(false)}
                className="p-1.5 rounded-full bg-slate-200 text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex justify-center py-1">
              <img
                src="/pwa-192x192.png"
                alt="أيقونة تطبيق سونيا"
                className="w-16 h-16 rounded-2xl border-2 border-[#e0b94b] shadow"
              />
            </div>

            {isIOS ? (
              <ol className="text-xs font-bold space-y-1.5 list-decimal pr-4 text-slate-700">
                <li>اضغط على زر <strong>المشاركة (Share)</strong> أسفل متصفح Safari.</li>
                <li>اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.</li>
                <li>سيظهر التطبيق بأيقونة الأستاذة سونيا ويفتح بملء الشاشة بدون متصفح.</li>
              </ol>
            ) : (
              <ol className="text-xs font-bold space-y-1.5 list-decimal pr-4 text-slate-700">
                <li>افتح قائمة المتصفح (الثلاث نقاط أعلى الشاشة).</li>
                <li>اختر <strong>تثبيت التطبيق / إضافة إلى الشاشة الرئيسية</strong>.</li>
                <li>سيظهر التطبيق بأيقونة الأستاذة سونيا ويفتح بملء الشاشة بدون شريط متصفح.</li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowInstallGuide(false)}
              className="w-full rounded-xl bg-[#0d254c] border border-[#e0b94b] text-[#f3d77c] py-2.5 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>فهمت</span>
            </button>
          </div>
        </div>
      )}

      {/* Phase 2: One-time Student & Parent Consent Gate (persisted in Firestore + localStorage) */}
      {student && !isConsentSatisfied(student, firebaseUser?.uid) && screen !== 'register' && (
        <ParentConsentGate
          studentName={student.name}
          parentEmail={student.parentEmail}
          consentVersion={CURRENT_CONSENT_VERSION}
          changeNote={getConsentChangeNotice(student, firebaseUser?.uid)}
          onAccept={handleAcceptConsent}
        />
      )}
    </div>
  );
}
