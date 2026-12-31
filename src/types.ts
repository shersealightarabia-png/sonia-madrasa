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
  totalPoints?: number;
  earnedBadges?: string[];
  completedQuizzesCount: number;
  completedLessonsCount?: number;
  secondStudentName?: string;
  secondStudentStars?: number;
  parentEmail?: string;
  parentEmailConfirmed?: boolean;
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

export type AnswerOutcome = 'wrong' | 'partial' | 'correct';
export type SkillLevel = 'weak' | 'medium' | 'strong';

export interface QuizQuestion {
  id?: string;
  subjectId?: SubjectId;
  term?: 'term1' | 'term2';
  unit?: string;
  lesson?: string;
  skillKey?: string;
  skillLabel?: string;
  phrasingKey?: string;
  question: string;
  options: string[];
  correctIndex: number;
  partialOptionIndex?: number;
  missingPart?: string;
  hint?: string;
  explanation: string;
  skill: 'intelligence' | 'memory' | 'focus';
}

export interface AnswerRecord {
  id: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  unit: string;
  lesson: string;
  skillKey: string;
  skillLabel: string;
  questionText: string;
  phrasingKey: string;
  studentAnswer: string;
  correctAnswer: string;
  outcome: AnswerOutcome;
  scoreEarned: number;
  pointsEarned: number;
  starsEarned: number;
  durationSeconds: number;
  attempts: number;
  hintUsed: boolean;
  syncedToFirestore: boolean;
  createdAt: string;
}

export interface SkillMastery {
  skillKey: string;
  skillLabel: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  unit: string;
  lesson: string;
  masteryPercent: number;
  level: SkillLevel;
  attemptsCount: number;
  correctCount: number;
  partialCount: number;
  wrongCount: number;
  lastAnsweredAt: string;
  nextReviewAt: string;
  seenPhrasings: string[];
  syncedToFirestore: boolean;
}

export interface BadgeDefinition {
  id: string;
  title: string;
  description: string;
  icon: 'star' | 'trophy' | 'flame' | 'target' | 'award' | 'sparkles';
}

export interface QuizAttempt {
  id: string;
  subjectId: SubjectId;
  title: string;
  totalQuestions: number;
  correctCount: number;
  scorePercent: number;
  starsEarned?: number;
  pointsEarned?: number;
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

export interface SessionReport {
  id: string;
  reportType: 'lesson' | 'quiz';
  studentName: string;
  subjectId: SubjectId;
  lessonTitle: string;
  durationSeconds: number;
  questionsCount: number;
  questionsSummary: string[];
  scorePercent: number | null;
  starsEarned?: number;
  pointsEarned?: number;
  weakPoints: string[];
  summaryText: string;
  parentEmail: string;
  savedInFirebase: boolean;
  createdAt: string;
}
