export type SubjectId =
  | 'arabic'
  | 'math'
  | 'science'
  | 'social'
  | 'english'
  | 'religion'
  | 'art'
  | 'ict';

export type ScreenRoute = 'register' | 'classroom' | 'account' | 'office' | 'downloads';

export type OfficeTab =
  | 'subjects'
  | 'plan'
  | 'library'
  | 'search'
  | 'exam'
  | 'homework'
  | 'reports'
  | 'settings';

export interface StudentProfile {
  uid?: string;
  name: string;
  age: number;
  schoolName: string;
  governorate: string;
  grade: 'الصف الثاني الإعدادي';
  educationType: 'حكومي عربي';
  academicYear: '2026 / 2027';
  favoriteSubject: SubjectId;
  weakSubject: SubjectId;
  totalStars: number;
  completedQuizzesCount: number;
  secondStudentName?: string;
  secondStudentStars?: number;
  authProvider?: 'google' | 'facebook' | 'local';
  savedInFirebase?: boolean;
}

export interface SubjectInfo {
  id: SubjectId;
  name: string;
  shortGlyph: string;
  colorClass: string;
  badgeBg: string;
  term1Units: string[];
  term2Units: string[];
}

export interface SubjectProgress {
  subjectId: SubjectId;
  percent: number;
  lastTopic: string;
  lessonsCompleted: number;
}

export type CurriculumFileType =
  | 'كتاب الوزارة'
  | 'مذكرة شرح'
  | 'مراجعة نهائية'
  | 'بنك أسئلة'
  | 'نموذج امتحان';

export interface CurriculumFileRecord {
  id: string;
  title: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  unit: string;
  lesson: string;
  pageRange: string;
  fileType: CurriculumFileType;
  series: string;
  contentText: string;
  fileName: string;
  fileSize: string;
  downloadUrl: string;
  storagePath: string;
  ownerId: string;
  createdAt: string;
  savedInFirebase: boolean;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  skill: 'intelligence' | 'memory' | 'focus';
}

export interface QuizAttempt {
  id: string;
  subjectId: SubjectId;
  title: string;
  totalQuestions: number;
  correctCount: number;
  scorePercent: number;
  intelligenceScore: number;
  memoryScore: number;
  focusScore: number;
  durationSeconds: number;
  quizType: 'lesson' | 'monthly' | 'subject' | 'timed';
  createdAt: string;
}

export interface HomeworkItem {
  id: string;
  subjectId: SubjectId;
  title: string;
  instructions: string;
  completed: boolean;
  studentAnswer: string;
  createdAt: string;
}

export interface PronunciationLog {
  id: string;
  targetSentence: string;
  spokenText: string;
  accuracyPercent: number;
  feedback: string;
  createdAt: string;
}

export interface WhiteboardState {
  title: string;
  subtitle: string;
  bullets: string[];
  trickQuestion?: string;
  sourceNote?: string;
  inCurriculum?: boolean;
}

export interface LessonPageContext {
  subjectId: SubjectId;
  fileTitle: string;
  fileType: CurriculumFileType;
  series: string;
  term: 'term1' | 'term2';
  unit: string;
  lesson: string;
  pageNumber: number;
  pageLabel: string;
  pageText: string;
  query: string;
}
