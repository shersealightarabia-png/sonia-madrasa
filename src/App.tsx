import React, { useState, useEffect, useCallback } from 'react';
import { X, Download, Smartphone } from 'lucide-react';
import {
  StudentProfile,
  SubjectId,
  SubjectProgress,
  CurriculumFileRecord,
  LessonPageContext,
  QuizAttempt,
  HomeworkItem,
  PronunciationLog,
  SessionReport,
  AnswerRecord,
  SkillMastery,
  ScreenRoute,
  OfficeTab,
} from './types';
import { createInitialProgress, getSubjectById } from './data/curriculumData';
import { usePWAInstall } from './hooks/usePWAInstall';
import { unlockAudioPlayback } from './lib/audioUnlock';
import { wakeUpSoniaBackend } from './lib/koreVoiceClient';
import { MicAcquireResult, requestMicStreamOnGesture } from './lib/micPermission';
import { loadOfflineFiles, syncOfflineFiles } from './lib/offlineSearchDB';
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
import { AddCurriculumFileResult } from './components/BatchCurriculumDownloader';
import { StudentSubjectsDownloads } from './components/StudentSubjectsDownloads';
import { BottomDock, DockTarget } from './components/BottomDock';
import {
  auth,
  db,
  storage,
  googleProvider,
  facebookProvider,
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
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
  OperationType,
  handleFirestoreError,
  User,
} from './lib/firebase';

const STORAGE_KEYS = {
  profile: 'sonia_v2_profile',
  progress: 'sonia_v2_progress',
  files: 'sonia_v2_files',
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
  const storageUnavailableRef = React.useRef<string | null>(null);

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

  const [screen, setScreen] = useState<ScreenRoute>(() => (student ? 'account' : 'register'));
  const [navStack, setNavStack] = useState<ScreenRoute[]>([]);
  const [officeTab, setOfficeTab] = useState<OfficeTab>('subjects');
  const [selectedSubjectId, setSelectedSubjectId] = useState<SubjectId>('arabic');
  const [activeLessonPage, setActiveLessonPage] = useState<LessonPageContext | null>(null);
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const micAcquirePromiseRef = React.useRef<Promise<MicAcquireResult> | null>(null);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.files, JSON.stringify(curriculumFiles));
    void syncOfflineFiles(curriculumFiles);
  }, [curriculumFiles]);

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
            authProvider:
              firebaseUser.providerData[0]?.providerId === 'facebook.com' ? 'facebook' : 'google',
            savedInFirebase: true,
          });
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

        // Load shared curriculum files
        const filesSnap = await getDocs(
          query(
            collection(db, 'curriculum_files'),
            where('subjectId', 'in', ['arabic', 'math', 'science', 'social', 'english', 'religion', 'art', 'ict']),
            limit(250)
          )
        );
        if (!cancelled) {
          const list: CurriculumFileRecord[] = [];
          filesSnap.forEach((d) => {
            const f = d.data();
            list.push({
              id: d.id,
              title: f.title || '',
              subjectId: f.subjectId as SubjectId,
              term: f.term === 'term2' ? 'term2' : 'term1',
              unit: f.unit || '',
              lesson: f.lesson || '',
              pageRange: f.pageRange || '-',
              fileType: f.fileType || 'مذكرة شرح',
              series: f.series || 'كتاب الوزارة',
              contentText: f.contentText || '',
              fileName: f.fileName || '',
              fileSize: f.fileSize || '-',
              downloadUrl: f.downloadUrl || '#',
              storagePath: f.storagePath || '',
              ownerId: f.ownerId || '',
              createdAt: f.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
              savedInFirebase: true,
            });
          });
          setCurriculumFiles(list);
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
          grade: 'الصف الثاني الإعدادي',
          educationType: 'حكومي عربي',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    }
  };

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

  const handleAddCurriculumFile = async (
    data: Omit<CurriculumFileRecord, 'id' | 'ownerId' | 'createdAt' | 'downloadUrl' | 'storagePath' | 'savedInFirebase'>,
    rawFile: File | null,
    fallbackDownloadUrl?: string
  ): Promise<AddCurriculumFileResult> => {
    if (!isOwner) {
      throw new Error('هذه الميزة متاحة لحساب المالك فقط (soniaalmodaresa@gmail.com).');
    }
    const fileId = `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    let downloadUrl =
      fallbackDownloadUrl && /^https?:\/\//i.test(fallbackDownloadUrl)
        ? fallbackDownloadUrl.slice(0, 1000)
        : '#';
    let storagePath = '';
    let savedInFirebase = false;
    let storageUploaded = false;
    let storageNote: string | undefined;

    if (firebaseUser) {
      if (rawFile) {
        if (storageUnavailableRef.current) {
          storageNote = storageUnavailableRef.current;
        } else {
          try {
            storagePath = `curriculum/prep_2/${data.subjectId}/${data.term}/${fileId}_${rawFile.name}`;
            const storageRef = ref(storage, storagePath);
            await Promise.race([
              uploadBytes(storageRef, rawFile),
              new Promise<never>((_, reject) =>
                window.setTimeout(() => reject(new Error('STORAGE_TIMEOUT')), 6500)
              ),
            ]);
            downloadUrl = await getDownloadURL(storageRef);
            storageUploaded = true;
          } catch (storageErr: any) {
            const code = storageErr?.code || storageErr?.message || 'STORAGE_UNAVAILABLE';
            storagePath = '';
            storageNote = `تنبيه Firebase Storage (${code}): رفع ملفات PDF إلى Storage قد يتطلب خطة Blaze في المشاريع الجديدة. تم تفعيل البديل المجاني تلقائياً: حفظ النصوص والفهارس في Firestore (خطة Spark مجانية بدون كارت) وتعمل للطالب بدون نت.`;
            if (
              String(code).includes('bucket-not-found') ||
              String(code).includes('unauthorized') ||
              String(code).includes('STORAGE_TIMEOUT') ||
              String(code).includes('retry-limit')
            ) {
              storageUnavailableRef.current = storageNote;
            }
          }
        }
      }

      const path = `curriculum_files/${fileId}`;
      try {
        await setDoc(doc(db, 'curriculum_files', fileId), {
          title: data.title.slice(0, 200),
          subjectId: data.subjectId,
          term: data.term,
          unit: data.unit.slice(0, 120),
          lesson: data.lesson.slice(0, 160),
          pageRange: data.pageRange.slice(0, 60),
          fileType: data.fileType,
          series: data.series.slice(0, 80),
          contentText: data.contentText.slice(0, 180000),
          fileName: data.fileName.slice(0, 180),
          fileSize: data.fileSize.slice(0, 40),
          downloadUrl,
          storagePath,
          ownerId: firebaseUser.uid,
          createdAt: serverTimestamp(),
        });
        savedInFirebase = true;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    }

    const record: CurriculumFileRecord = {
      ...data,
      id: fileId,
      ownerId: firebaseUser?.uid || 'local',
      downloadUrl,
      storagePath,
      createdAt: new Date().toISOString(),
      savedInFirebase,
    };
    setCurriculumFiles((prev) => [record, ...prev]);
    return { savedInFirebase, storageUploaded, storageNote };
  };

  const handleDeleteCurriculumFile = async (file: CurriculumFileRecord) => {
    if (!isOwner) return;
    setCurriculumFiles((prev) => prev.filter((f) => f.id !== file.id));
    if (firebaseUser && file.savedInFirebase) {
      if (file.storagePath) {
        try {
          await deleteObject(ref(storage, file.storagePath));
        } catch {}
      }
      try {
        await deleteDoc(doc(db, 'curriculum_files', file.id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `curriculum_files/${file.id}`);
      }
    }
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

  const handleSignOut = async () => {
    try {
      if (firebaseUser) await signOut(auth);
    } catch {}
    setFirebaseUser(null);
    setParentInboxReports([]);
    setNavStack([]);
    setScreen('register');
  };

  return (
    <div className="min-h-[100dvh] bg-[#081834]" dir="rtl">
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
          curriculumFiles={curriculumFiles}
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
        />
      ) : screen === 'downloads' ? (
        <>
          <StudentSubjectsDownloads
            curriculumFiles={curriculumFiles}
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
          />
          <BottomDock active="account" onSelect={handleDockSelect} isInstalled={isInstalled} />
        </>
      ) : (
        <>
          <TeacherOffice
            initialTab={officeTab}
            student={student}
            selectedSubjectId={selectedSubjectId}
            curriculumFiles={curriculumFiles}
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
    </div>
  );
}
