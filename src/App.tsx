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
  ScreenRoute,
  OfficeTab,
} from './types';
import { createInitialProgress, getSubjectById } from './data/curriculumData';
import { usePWAInstall } from './hooks/usePWAInstall';
import { unlockAudioPlayback } from './lib/audioUnlock';
import { loadOfflineFiles, syncOfflineFiles } from './lib/offlineSearchDB';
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

  const [screen, setScreen] = useState<ScreenRoute>(() => (student ? 'account' : 'register'));
  const [navStack, setNavStack] = useState<ScreenRoute[]>([]);
  const [officeTab, setOfficeTab] = useState<OfficeTab>('subjects');
  const [selectedSubjectId, setSelectedSubjectId] = useState<SubjectId>('arabic');
  const [activeLessonPage, setActiveLessonPage] = useState<LessonPageContext | null>(null);
  const [showInstallGuide, setShowInstallGuide] = useState(false);

  // Persist local cache cleanly
  useEffect(() => {
    if (student) localStorage.setItem(STORAGE_KEYS.profile, JSON.stringify(student));
    else localStorage.removeItem(STORAGE_KEYS.profile);
  }, [student]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.progress, JSON.stringify(progress));
  }, [progress]);

  // Hydrate offline files from IndexedDB on startup if localStorage was empty
  useEffect(() => {
    if (curriculumFiles.length === 0) {
      loadOfflineFiles().then((cached) => {
        if (cached.length > 0) setCurriculumFiles(cached);
      });
    }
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

  // Startup connection check & Auth state listener
  useEffect(() => {
    testConnection();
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
            completedQuizzesCount: Number(data.completedQuizzesCount) || 0,
            secondStudentName: data.secondStudentName || '',
            secondStudentStars: Number(data.secondStudentStars) || 0,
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

        // Load shared curriculum files
        const filesSnap = await getDocs(
          query(
            collection(db, 'curriculum_files'),
            where('subjectId', 'in', ['arabic', 'math', 'science', 'social', 'english', 'religion', 'art', 'ict']),
            limit(100)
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
      void unlockAudioPlayback();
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
    void unlockAudioPlayback();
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
    const merged: StudentProfile = {
      ...student,
      ...updates,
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
    rawFile: File | null
  ): Promise<AddCurriculumFileResult> => {
    if (!isOwner) {
      throw new Error('هذه الميزة متاحة لحساب المالك فقط (soniaalmodaresa@gmail.com).');
    }
    const fileId = `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    let downloadUrl = '#';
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

  const handleSaveQuizAttempt = async (attempt: Omit<QuizAttempt, 'id' | 'createdAt'>) => {
    const id = `q_${Date.now()}`;
    const full: QuizAttempt = {
      ...attempt,
      id,
      createdAt: new Date().toISOString(),
    };
    setQuizzes((prev) => [full, ...prev]);

    const earnedStars = attempt.scorePercent >= 85 ? 3 : attempt.scorePercent >= 65 ? 2 : 1;
    const prevProg = progress[attempt.subjectId];
    const nextProg: SubjectProgress = {
      subjectId: attempt.subjectId,
      percent: Math.max(prevProg?.percent || 0, attempt.scorePercent),
      lastTopic: attempt.title || getSubjectById(attempt.subjectId).name,
      lessonsCompleted: (prevProg?.lessonsCompleted || 0) + 1,
    };
    setProgress((prev) => ({ ...prev, [attempt.subjectId]: nextProg }));

    if (student) {
      const nextStars = (student.totalStars || 0) + earnedStars;
      const nextCount = (student.completedQuizzesCount || 0) + 1;
      setStudent({
        ...student,
        totalStars: nextStars,
        completedQuizzesCount: nextCount,
      });

      if (firebaseUser) {
        try {
          await setDoc(doc(db, 'users', firebaseUser.uid, 'quizzes', id), {
            uid: firebaseUser.uid,
            ...attempt,
            createdAt: serverTimestamp(),
          });
          await setDoc(doc(db, 'users', firebaseUser.uid, 'progress', attempt.subjectId), {
            uid: firebaseUser.uid,
            ...nextProg,
            updatedAt: serverTimestamp(),
          });
          await updateDoc(doc(db, 'users', firebaseUser.uid), {
            totalStars: nextStars,
            completedQuizzesCount: nextCount,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}/quizzes/${id}`);
        }
      }
    }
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
          onClearInitialLessonPage={() => setActiveLessonPage(null)}
          onExplainPage={(lesson) => {
            void unlockAudioPlayback();
            setSelectedSubjectId(lesson.subjectId);
            setActiveLessonPage(lesson);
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
              void unlockAudioPlayback();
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
              void unlockAudioPlayback();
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
            isFirebaseUser={Boolean(firebaseUser)}
            isOwner={isOwner}
            onClose={() => navigateTo('classroom')}
            onBack={goBack}
            onSelectSubject={(id, enterClass) => {
              setSelectedSubjectId(id);
              if (enterClass) {
                void unlockAudioPlayback();
                navigateTo('classroom');
              }
            }}
            onUpdateSecondStudent={handleUpdateSecondStudent}
            onAddCurriculumFile={handleAddCurriculumFile}
            onDeleteCurriculumFile={handleDeleteCurriculumFile}
            onSaveQuizAttempt={handleSaveQuizAttempt}
            onAddHomework={handleAddHomework}
            onToggleHomework={handleToggleHomework}
            onSavePronunciationLog={handleSavePronunciationLog}
            onInstallPWA={handleInstallClick}
            onSignOut={handleSignOut}
            onExplainPage={(lesson) => {
              void unlockAudioPlayback();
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
