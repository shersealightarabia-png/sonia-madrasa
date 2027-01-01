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

export type EducationStage =
  | 'المرحلة الابتدائية'
  | 'المرحلة الإعدادية'
  | 'المرحلة الثانوية';

export type EducationGrade =
  | 'الصف الأول الابتدائي'
  | 'الصف الثاني الابتدائي'
  | 'الصف الثالث الابتدائي'
  | 'الصف الرابع الابتدائي'
  | 'الصف الخامس الابتدائي'
  | 'الصف السادس الابتدائي'
  | 'الصف الأول الإعدادي'
  | 'الصف الثاني الإعدادي'
  | 'الصف الثالث الإعدادي'
  | 'الصف الأول الثانوي'
  | 'الصف الثاني الثانوي'
  | 'الصف الثالث الثانوي';

export type LibraryScopeTag =
  | 'عام'
  | 'مشترك عام وأزهر'
  | 'أزهري صرف'
  | 'غير متوافق';

export interface StudentProfile {
  uid?: string;
  name: string;
  age: number;
  schoolName: string;
  governorate: string;
  grade: EducationGrade;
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
  teacherPersona?: TeacherPersonaId;
  personaLocked?: boolean;
  parentConsentAccepted?: boolean;
  studentConsentAccepted?: boolean;
  parentConsentAt?: string;
  parentConsentVersion?: string;
  consentRevokedAt?: string;
  dailySessionMinutes?: number;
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
  | 'كتاب خارجي'
  | 'ملحق كتاب خارجي'
  | 'مذكرات'
  | 'ملخصات'
  | 'بنك أسئلة'
  | 'امتحانات بالإجابات'
  | 'مراجعات نهائية'
  | 'مذكرة شرح'
  | 'مراجعة نهائية'
  | 'نموذج امتحان';

export interface CurriculumFileRecord {
  id: string;
  title: string;
  stage?: EducationStage;
  grade?: EducationGrade;
  subjectId: SubjectId;
  subjectName?: string;
  term: 'term1' | 'term2';
  unit: string;
  lesson: string;
  pageRange: string;
  fileType: CurriculumFileType;
  series: string;
  year?: string;
  confidence?: number;
  fileHash?: string;
  fileSizeBytes?: number;
  driveFileId?: string;
  driveFolderId?: string;
  driveFolderPath?: string;
  scopeTag?: LibraryScopeTag;
  needsReview?: boolean;
  reviewReason?: string;
  contentText: string;
  fileName: string;
  fileSize: string;
  downloadUrl: string;
  storagePath: string;
  ownerId: string;
  createdAt: string;
  savedInFirebase: boolean;
  indexStatus?: BookIndexStatus;
  indexedPagesCount?: number;
  totalPagesCount?: number;
  indexLessons?: string[];
  indexError?: string;
  indexedAt?: string;
  missingPageNumbers?: number[];
  missingPagesCount?: number;
}

export interface PendingReviewLibraryItem {
  id: string;
  title: string;
  stage: EducationStage;
  grade: EducationGrade;
  subjectId: SubjectId;
  subjectName: string;
  term: 'term1' | 'term2' | 'unknown';
  unit: string;
  lesson: string;
  fileType: CurriculumFileType;
  series: string;
  year: string;
  confidence: number;
  fileHash: string;
  fileSizeBytes: number;
  fileSize: string;
  fileName: string;
  driveFileId: string;
  driveFolderId: string;
  driveFolderPath: string;
  downloadUrl: string;
  scopeTag: LibraryScopeTag;
  reviewReason: string;
  pageOneSummary?: string;
  missingFields?: string[];
  sourceAgreement?: 'high' | 'conflict' | 'incomplete';
  contentText: string;
  ownerId: string;
  createdAt: string;
}

export interface DriveQuotaInfo {
  email: string;
  displayName?: string;
  limitBytes: number;
  usageBytes: number;
  freeBytes: number;
  isSchoolAccount: boolean;
}

export interface UploadBatchFailureItem {
  fileName: string;
  reason: string;
}

export type FileUploadStage =
  | 'queued'
  | 'hashing'
  | 'classifying'
  | 'uploading'
  | 'paused'
  | 'awaiting_reselect'
  | 'saving_card'
  | 'done'
  | 'needs_review'
  | 'duplicate'
  | 'cancelled'
  | 'failed';

export type ResumableUploadStatus =
  | 'queued'
  | 'hashing'
  | 'classifying'
  | 'uploading'
  | 'paused'
  | 'awaiting_reselect'
  | 'saving_card'
  | 'done'
  | 'needs_review'
  | 'duplicate'
  | 'cancelled'
  | 'failed';

export interface UploadSessionClassification {
  title: string;
  stage: EducationStage;
  grade: EducationGrade;
  subjectId: SubjectId;
  subjectName: string;
  term: 'term1' | 'term2' | 'unknown';
  unit: string;
  lesson: string;
  pageRange: string;
  fileType: CurriculumFileType;
  series: string;
  year: string;
  scopeTag: LibraryScopeTag;
  confidence: number;
  needsReview: boolean;
  reviewReason: string;
  pageOneSummary?: string;
  missingFields?: string[];
  sourceAgreement?: 'high' | 'conflict' | 'incomplete';
  contentText?: string;
}

export interface UploadSessionRecord {
  sessionId: string;
  fileName: string;
  fileSizeBytes: number;
  fileSizeLabel: string;
  lastModified: number;
  fileHash: string;
  autoClassify: boolean;
  overrideGrade?: EducationGrade;
  overrideStage?: EducationStage;
  manualDefaults?: {
    title?: string;
    subjectId?: SubjectId;
    term?: 'term1' | 'term2';
    fileType?: CurriculumFileType;
    series?: string;
    year?: string;
    unit?: string;
    lesson?: string;
    pageRange?: string;
    contentText?: string;
  };
  classification?: UploadSessionClassification;
  linkedReviewId?: string;
  driveSessionUri?: string;
  driveFolderId?: string;
  driveFolderPath?: string;
  uploadedBytes: number;
  percent: number;
  status: ResumableUploadStatus;
  stepLabel: string;
  stepStartedAt?: string;
  completedAt?: string;
  classificationNotice?: string;
  errorReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BatchFileProgressItem {
  key: string;
  fileName: string;
  fileSizeBytes: number;
  fileSizeLabel: string;
  stage: FileUploadStage;
  stageLabel: string;
  percent: number;
  reason?: string;
}

export interface IngestStageProgress {
  stage: 'hashing' | 'classifying' | 'uploading' | 'saving_card';
  percent: number | null;
  stageLabel: string;
}

export interface UploadBatchReport {
  totalSelected: number;
  uploadedCount: number;
  autoClassifiedCount: number;
  needsReviewCount: number;
  duplicateCount: number;
  failedCount: number;
  failures: UploadBatchFailureItem[];
  finishedAt: string;
}

export interface LibraryBackupPayload {
  version: 'sonia_library_v1';
  exportedAt: string;
  schoolAccount: string;
  filesCount: number;
  pendingCount: number;
  files: CurriculumFileRecord[];
  pendingReviews: PendingReviewLibraryItem[];
}

export interface AddCurriculumFileResult {
  savedInFirebase: boolean;
  storageUploaded: boolean;
  storageNote?: string;
  needsReview?: boolean;
  reviewReason?: string;
  driveFileId?: string;
  driveFolderPath?: string;
  fileHash?: string;
  confidence?: number;
  detectedStage?: EducationStage;
  detectedGrade?: EducationGrade;
  detectedSubjectId?: SubjectId;
  detectedTerm?: 'term1' | 'term2' | 'unknown';
  detectedFileType?: CurriculumFileType;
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
  explanationStyle?: ExplanationStyle;
  roleplayMode?: RoleplayMode;
  sourceFile?: string;
  sourcePage?: string;
  cognitiveHint?: string;
  lessonMapPoints?: string[];
  challengeLevel?: ChallengeLevel;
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

// ===========================================================================
// Phase 2: "سونيا تعلم" — Core Pedagogical & Safety Types
// ===========================================================================

export type TeacherPersonaId = 'sonia' | 'mister';

export type ExplanationStyle =
  | 'story'
  | 'life_example'
  | 'visual_talk'
  | 'question'
  | 'roleplay';

export type RoleplayMode =
  | 'none'
  | 'lesson_character'
  | 'debater'
  | 'mistaken_student';

export type ChallengeLevel = 'easy' | 'medium' | 'hard' | 'genius';

export interface CognitiveScores {
  memory: number;
  understanding: number;
  intelligence: number;
}

export interface MistakeNotebookEntry {
  id: string;
  subjectId: SubjectId;
  lessonTitle: string;
  questionText: string;
  studentAnswer: string;
  correctAnswer: string;
  reason: string;
  stage: 'day1' | 'day7' | 'mastered';
  reviewCount: number;
  nextReviewAt: string;
  createdAt: string;
}

export interface PlacementTestResult {
  subjectId: SubjectId;
  level: 'foundation' | 'on_track' | 'advanced';
  scorePercent: number;
  memoryScore: number;
  understandingScore: number;
  intelligenceScore: number;
  summary: string;
  completedAt: string;
}

export interface LessonMasteryItem {
  lessonKey: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  unit: string;
  lessonTitle: string;
  points: string[];
  mastered: boolean;
  quizScorePercent: number;
  studentSummary?: string;
  summaryFeedback?: string;
  updatedAt: string;
}

export interface DictationEntry {
  id: string;
  subjectId: SubjectId;
  targetText: string;
  writtenText: string;
  accuracyPercent: number;
  mistakes: string[];
  feedback: string;
  createdAt: string;
}

export interface OwnerCorrection {
  id: string;
  subjectId: SubjectId;
  lessonTitle: string;
  wrongStatement: string;
  correctedStatement: string;
  note?: string;
  createdAt: string;
}

export interface SoniaUtteranceLog {
  id: string;
  subjectId: SubjectId;
  lessonTitle: string;
  studentMessage: string;
  soniaReply: string;
  explanationStyle?: ExplanationStyle;
  sourceNote?: string;
  createdAt: string;
}

export interface SafetyAlertEntry {
  id: string;
  studentName: string;
  subjectId: SubjectId;
  studentMessage: string;
  calmResponse: string;
  parentEmail: string;
  parentNotified: boolean;
  createdAt: string;
}

export interface DailyChallengeState {
  dateKey: string;
  subjectId: SubjectId;
  sourceNote: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  completed: boolean;
  selectedIndex?: number;
  earnedStars: number;
  earnedPoints: number;
}

export interface QuotaStatus {
  dateKey: string;
  callsUsed?: number;
  dailyLimit?: number;
  level: 'ok' | 'near_limit' | 'exhausted';
  fallbackActive: boolean;
  messageArabic?: string;
}

export interface LessonResumeState {
  subjectId: SubjectId;
  lessonTitle: string;
  sourceNote: string;
  pageLabel?: string;
  explanationStyle: ExplanationStyle;
  roleplayMode: RoleplayMode;
  challengeLevel: ChallengeLevel;
  pausedBullet?: string;
  cursor: number;
  savedAt: string;
}

// ===========================================================================
// Core School Repair: Full-Book Page-by-Page Indexing & Sonia-Led Lesson Flow
// ===========================================================================

export type BookIndexStatus = 'unindexed' | 'indexing' | 'paused' | 'partial' | 'ready' | 'error';

export type PageExtractionMethod = 'text_layer' | 'ocr_gemini' | 'ocr_gemini_light' | 'missing';

export interface BookPageQuestion {
  number: string;
  text: string;
  options: string[];
  answerHint: string;
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface IndexedBookPage {
  fileId: string;
  filePageNumber: number;
  printedPageNumber: string;
  unitTitle: string;
  lessonTitle: string;
  isCoverOrToc: boolean;
  bodyText: string;
  summaryPoints: string[];
  questions: BookPageQuestion[];
  extractionMethod?: PageExtractionMethod;
  updatedAt?: string;
}

export interface LessonPlanPoint {
  index: number;
  title: string;
  pageNumber: string;
  sourceLabel: string;
  explanation: string;
  checkQuestion: string;
  expectedAnswer: string;
  hint: string;
}

export interface LessonAssessmentQuestion {
  id: string;
  numberLabel: string;
  sourcePage: string;
  sourceLabel: string;
  difficulty: 'easy' | 'medium' | 'hard';
  question: string;
  options: string[];
  expectedAnswer: string;
  hint: string;
}

export interface ActiveLessonPlan {
  planKey: string;
  fileId: string;
  fileTitle: string;
  lessonTitle: string;
  subjectId: SubjectId;
  sourceSummary: string;
  pageNumbers: string[];
  points: LessonPlanPoint[];
  assessmentQuestions: LessonAssessmentQuestion[];
  finalSummaryPrompt: string;
  createdAt: string;
}

export interface LessonAnswerEvaluation {
  verdict: 'correct' | 'partial' | 'wrong';
  score: number;
  reasonArabic: string;
  memoryScore: number;
  understandingScore: number;
  intelligenceScore: number;
  decision: 'advance' | 'reteach_different_style' | 'ask_explain_own_words';
  nextExplanationStyle?: ExplanationStyle;
  reteachReply?: string;
}

export type ConductorPhase =
  | 'idle'
  | 'loading_plan'
  | 'awaiting_point_answer'
  | 'awaiting_reteach_answer'
  | 'awaiting_assessment_answer'
  | 'awaiting_student_summary'
  | 'completed';

// ===========================================================================
// Unified Library Ledger & Autonomous Background Pipeline
// ===========================================================================

export type UnifiedEntryStatus = 'ready' | 'preparing' | 'needs_decision' | 'missing_file';

export type UnifiedEntrySource =
  | 'drive_and_card'
  | 'drive_only'
  | 'card_only'
  | 'pending_review'
  | 'manifest_only';

export interface SchoolDriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sizeLabel: string;
  md5Checksum?: string;
  parents: string[];
  folderPath: string;
  webViewLink: string;
  downloadUrl: string;
  createdTime?: string;
}

export interface UnifiedLibraryEntry {
  key: string;
  title: string;
  grade: EducationGrade;
  stage: EducationStage;
  subjectId: SubjectId;
  subjectName: string;
  term: 'term1' | 'term2' | 'unknown';
  fileType: CurriculumFileType;
  series: string;
  sizeBytes: number;
  sizeLabel: string;
  status: UnifiedEntryStatus;
  statusLabel: string;
  reason?: string;
  source: UnifiedEntrySource;
  decisionKind?: 'azhari_only' | 'conflict' | 'other';
  fileId?: string;
  driveFileId?: string;
  downloadUrl?: string;
  indexedPagesCount: number;
  totalPagesCount: number;
  fileRecord?: CurriculumFileRecord;
  pendingReview?: PendingReviewLibraryItem;
  driveFile?: SchoolDriveFileItem;
  duplicateCount: number;
  priorityRank: number;
}

export interface UnifiedLibraryCounts {
  total: number;
  existing: number;
  ready: number;
  preparing: number;
  needsDecision: number;
  missing: number;
  orphanDriveCount: number;
  duplicateMergedCount: number;
}

export interface AutoPipelineFailure {
  id: string;
  title: string;
  reason: string;
  at: string;
}

export interface AutoPipelineNotice {
  id: string;
  text: string;
  kind: 'ready' | 'found' | 'warn';
  at: string;
}

export interface BookIndexLiveProgress {
  fileId: string;
  title: string;
  currentPage: number;
  totalPages: number;
  stageLabel: string;
  lastProgressAt: number;
  pagesPerMin: number;
  etaSeconds?: number;
  textLayerCount?: number;
  ocrCount?: number;
  missingCount?: number;
  stalled: boolean;
  retryCount: number;
  errorReason?: string;
}

export interface AutoPipelineState {
  running: boolean;
  stepIndex: number;
  totalSteps: number;
  stepLabel: string;
  detail: string;
  progressPercent: number;
  failedItems: AutoPipelineFailure[];
  notices: AutoPipelineNotice[];
  lastRunAt: string;
  lastReportSummary: string;
  priorityBookId?: string;
  activeIndexProgress?: BookIndexLiveProgress | null;
}
