import {
  AnswerOutcome,
  AnswerRecord,
  BadgeDefinition,
  CurriculumFileRecord,
  QuizAttempt,
  QuizQuestion,
  SkillLevel,
  SkillMastery,
  SubjectId,
} from '../types';
import { getSubjectById } from '../data/curriculumData';
import { splitFileIntoPages } from './arabicSearch';

// Deterministic Firestore-safe ID hash (matches ^[a-zA-Z0-9_\-]+$)
export function stableSafeId(raw: string, prefix = 'sk'): string {
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}_${(h >>> 0).toString(36)}`;
}

export function makeSkillKey(
  subjectId: SubjectId,
  term: 'term1' | 'term2',
  unit: string,
  lesson: string,
  skillLabel: string
): string {
  const base = `${subjectId}|${term}|${unit.trim()}|${lesson.trim()}|${skillLabel.trim()}`;
  return stableSafeId(base, `${subjectId}_${term}`);
}

export function normalizePhrasingKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .slice(0, 120);
}

// ---------------------------------------------------------------------------
// Encouraging Arabic phrases & slogans (rotated so consecutive messages vary)
// ---------------------------------------------------------------------------
export const WRONG_PHRASES: Array<{ slogan: string; message: string }> = [
  { slogan: 'ولا يهمك، المحاولة شجاعة! 💪', message: 'كل بطل بيغلط في الأول عشان يفهم صح. خد التلميح وجرّب كمان مرة!' },
  { slogan: 'خطوة نحو الصح! 🌱', message: 'مش مشكلة خالص، فكّر بهدوء في التلميح ده وإنت هتجيبها صح.' },
  { slogan: 'المعلومة قربت جداً! ✨', message: 'العقل بيتعلم من المحاولة التانية أكتر بكتير. اقرأ التلميح وجرّب تاني.' },
  { slogan: 'أنت قدها وقدود! 🌟', message: 'بلاش إحباط أبداً، سونيا معاك لحد ما تتقنها 100%. خد الفرصة التانية!' },
  { slogan: 'الغلط بداية الفهم الصح! 🔑', message: 'ركز في الكلمة المفتاحية في التلميح واختار بثقة المرة دي.' },
];

export const PARTIAL_PHRASES: Array<{ slogan: string; message: string }> = [
  { slogan: 'برافو نص المشوار! 👏', message: 'إجابتك قريبة جداً وصحيحة جزئياً! كمّل الجزء الناقص ده عشان تبقى كاملة:' },
  { slogan: 'ممتاز ومحتاج لمسة أخيرة! ✨', message: 'أنت فاهم الفكرة الأساسية، بس ضيف الجزء البسيط ده للإجابة الكاملة:' },
  { slogan: 'هايل يا بطل، قرّبت من القمة! 🏔️', message: 'إجابة متوسطة حلوة، وعشان تاخد الدرجة الكاملة تذكّر التكملة دي:' },
  { slogan: 'شاطر جداً! فاضل تفصيلة صغيرة! 🧩', message: 'جميل إنك جبت جزء من المعلومة، وهنا الجزء الناقص عشان الصورة تكتمل:' },
];

export const CORRECT_PHRASES: Array<{ slogan: string; message: string }> = [
  { slogan: 'يا سلام عليك! إجابة كاملة وممتازة! 🎉', message: 'برافو يا بطل، إجابتك صح 100% وفهمك للنقطة دي رائع!' },
  { slogan: 'نجم تانية إعدادي بلا منازع! ⭐🏆', message: 'احتفال كبير! تركيزك عالي وإجابتك دقيقة جداً، كمّل التألق!' },
  { slogan: 'مبهر! عقل منوّر وذكاء واضح! 🚀', message: 'إجابة نموذجية تستاهل سقفه كبيرة! خد نقاطك ونجومك.' },
  { slogan: 'الله ينور عليك! إتقان ممتاز! 🎊', message: 'فهمت القاعدة وطبقّتها صح تماماً. استمر على نفس الحماس!' },
  { slogan: 'أحسنت! 100% إتقان وثقة! 👑', message: 'خطوة قوية جداً في رحلتك نحو التفوق مع الأستاذة سونيا!' },
];

export function pickEncouragementFeedback(
  outcome: AnswerOutcome,
  options: {
    seedIndex?: number;
    hint?: string;
    missingPart?: string;
    attempts?: number;
  } = {}
): { slogan: string; message: string; extra: string } {
  const idx = Math.abs(options.seedIndex ?? 0);
  if (outcome === 'wrong') {
    const pick = WRONG_PHRASES[idx % WRONG_PHRASES.length];
    return {
      slogan: pick.slogan,
      message: pick.message,
      extra: options.hint ? `تلميح: ${options.hint}` : 'تلميح: راجع الفكرة الرئيسية للدرس وجرّب مرة تانية.',
    };
  }
  if (outcome === 'partial') {
    const pick = PARTIAL_PHRASES[idx % PARTIAL_PHRASES.length];
    return {
      slogan: pick.slogan,
      message: pick.message,
      extra: options.missingPart
        ? `الجزء الناقص: ${options.missingPart}`
        : 'الجزء الناقص: راجع التكملة الكاملة للقاعدة لتصل إلى 100%.',
    };
  }
  const pick = CORRECT_PHRASES[idx % CORRECT_PHRASES.length];
  return {
    slogan: pick.slogan,
    message:
      (options.attempts ?? 1) >= 2
        ? 'رائع إنك ما استسلمتش وجبتها صح في المحاولة التانية! ' + pick.message
        : pick.message,
    extra: '🎉 +نقاط إضافية وخطوة أقرب لشارة الإتقان!',
  };
}

// ---------------------------------------------------------------------------
// Clear evaluation scoring (points + 1..5 stars + mastery classification)
// ---------------------------------------------------------------------------
export function computeStarsFromPercent(percent: number): number {
  const p = Math.max(0, Math.min(100, Math.round(percent)));
  if (p >= 90) return 5;
  if (p >= 75) return 4;
  if (p >= 60) return 3;
  if (p >= 40) return 2;
  return 1;
}

export function computePointsForOutcome(outcome: AnswerOutcome, attempts: number): number {
  if (outcome === 'correct') return attempts <= 1 ? 20 : 15;
  if (outcome === 'partial') return 10;
  return 2; // small encouragement effort point so the student never feels crushed
}

export function computeScoreForOutcome(outcome: AnswerOutcome, attempts: number): number {
  if (outcome === 'correct') return attempts <= 1 ? 100 : 85;
  if (outcome === 'partial') return 55;
  return 0;
}

export function classifySkillLevel(masteryPercent: number): SkillLevel {
  if (masteryPercent >= 80) return 'strong';
  if (masteryPercent >= 50) return 'medium';
  return 'weak';
}

export function getSkillLevelLabelArabic(level: SkillLevel): string {
  if (level === 'strong') return 'قوي';
  if (level === 'medium') return 'متوسط';
  return 'ضعيف';
}

export function updateSkillMastery(
  existing: SkillMastery | undefined,
  answer: {
    subjectId: SubjectId;
    term: 'term1' | 'term2';
    unit: string;
    lesson: string;
    skillKey: string;
    skillLabel: string;
    phrasingKey: string;
    outcome: AnswerOutcome;
    attempts: number;
  },
  nowMs: number = Date.now()
): SkillMastery {
  const outcomeScore =
    answer.outcome === 'correct'
      ? answer.attempts <= 1
        ? 100
        : 82
      : answer.outcome === 'partial'
        ? 58
        : 15;

  const prevPercent = existing?.masteryPercent;
  const nextPercent =
    prevPercent === undefined
      ? outcomeScore
      : Math.max(0, Math.min(100, Math.round(prevPercent * 0.45 + outcomeScore * 0.55)));

  const level = classifySkillLevel(nextPercent);

  // Spaced repetition review scheduling
  const delayMs =
    level === 'weak'
      ? 2 * 60 * 1000 // weak: revisit quickly (2 mins / next adaptive round)
      : level === 'medium'
        ? 24 * 60 * 60 * 1000 // medium: revisit after 1 day
        : 3 * 24 * 60 * 60 * 1000; // strong: revisit after 3 days for retention

  const seenSet = new Set(existing?.seenPhrasings || []);
  if (answer.phrasingKey) seenSet.add(answer.phrasingKey);

  return {
    skillKey: answer.skillKey,
    skillLabel: answer.skillLabel,
    subjectId: answer.subjectId,
    term: answer.term,
    unit: answer.unit,
    lesson: answer.lesson,
    masteryPercent: nextPercent,
    level,
    attemptsCount: (existing?.attemptsCount || 0) + 1,
    correctCount: (existing?.correctCount || 0) + (answer.outcome === 'correct' ? 1 : 0),
    partialCount: (existing?.partialCount || 0) + (answer.outcome === 'partial' ? 1 : 0),
    wrongCount: (existing?.wrongCount || 0) + (answer.outcome === 'wrong' ? 1 : 0),
    lastAnsweredAt: new Date(nowMs).toISOString(),
    nextReviewAt: new Date(nowMs + delayMs).toISOString(),
    seenPhrasings: Array.from(seenSet).slice(-40),
    syncedToFirestore: false,
  };
}

// ---------------------------------------------------------------------------
// Badges system (earned strictly from real student progress!)
// ---------------------------------------------------------------------------
export const BADGE_DEFINITIONS: BadgeDefinition[] = [
  {
    id: 'first_step',
    title: 'خطوة البداية',
    description: 'أجبت على أول سؤال وسجّلت بدايتك الحقيقية.',
    icon: 'sparkles',
  },
  {
    id: 'retry_hero',
    title: 'بطل الفرصة التانية',
    description: 'حوّلت محاولة خاطئة إلى إجابة صحيحة بالتلميح.',
    icon: 'target',
  },
  {
    id: 'five_star',
    title: 'نجم الخمس نجوم',
    description: 'حصلت على 5 نجوم في اختبار أو درس (90% فأكثر).',
    icon: 'star',
  },
  {
    id: 'skill_master',
    title: 'متقن المهارة',
    description: 'وصلت بمهارة واحدة على الأقل إلى مستوى قوي (80%+).',
    icon: 'trophy',
  },
  {
    id: 'streak_3',
    title: 'شعلة التفوق',
    description: 'حققت 3 إجابات كاملة متتالية.',
    icon: 'flame',
  },
  {
    id: 'dedicated_10',
    title: 'مثابر تانية إعدادي',
    description: 'سجّلت 10 إجابات تعليمية موثّقة.',
    icon: 'award',
  },
];

export function evaluateEarnedBadges(
  answers: AnswerRecord[],
  skills: SkillMastery[],
  quizzes: QuizAttempt[],
  existingBadges: string[] = []
): string[] {
  const earned = new Set(existingBadges);
  if (answers.length >= 1) earned.add('first_step');
  if (answers.some((a) => a.outcome === 'correct' && a.attempts >= 2)) earned.add('retry_hero');
  if (
    quizzes.some((q) => (q.starsEarned ?? computeStarsFromPercent(q.scorePercent)) >= 5 || q.scorePercent >= 90) ||
    answers.some((a) => a.starsEarned >= 5)
  ) {
    earned.add('five_star');
  }
  if (skills.some((s) => s.level === 'strong' && s.masteryPercent >= 80)) {
    earned.add('skill_master');
  }
  if (answers.length >= 10) earned.add('dedicated_10');

  // Check 3 consecutive correct answers (newest first or chronological)
  const sorted = [...answers].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
  let streak = 0;
  for (const a of sorted) {
    if (a.outcome === 'correct') {
      streak += 1;
      if (streak >= 3) {
        earned.add('streak_3');
        break;
      }
    } else {
      streak = 0;
    }
  }

  return Array.from(earned);
}

// ---------------------------------------------------------------------------
// Adaptive Question Generator (weak first → due spaced-rep → medium → strong)
// Never repeats identical question phrasing if an alternative template exists.
// ---------------------------------------------------------------------------
const PHRASING_TEMPLATES: Array<{
  tag: string;
  cognitive: 'intelligence' | 'memory' | 'focus';
  label: string;
  build: (lesson: string, pageLabel: string, fileTitle: string) => string;
}> = [
  {
    tag: 'recall',
    cognitive: 'memory',
    label: 'فهم وتذكر',
    build: (lesson, pageLabel, fileTitle) =>
      `في درس «${lesson}» (${fileTitle} - ${pageLabel}): أي عبارة مما يلي صحيحة ومذكورة بالنص؟`,
  },
  {
    tag: 'concept',
    cognitive: 'intelligence',
    label: 'تطبيق واستيعاب',
    build: (lesson, pageLabel) =>
      `إذا سألك زميلك عن الفكرة الأدق في «${lesson}» (${pageLabel})، أي إجابة تختار؟`,
  },
  {
    tag: 'focus',
    cognitive: 'focus',
    label: 'دقة وتركيز',
    build: (lesson, pageLabel) =>
      `اختبر تركيزك في «${lesson}» (${pageLabel}): ما العبارة التي تمثل القاعدة الكاملة بدون نقص؟`,
  },
  {
    tag: 'review',
    cognitive: 'memory',
    label: 'تثبيت ومراجعة',
    build: (lesson, pageLabel) =>
      `للتثبيت السريع لدرس «${lesson}» (${pageLabel}): حدّد المعلومة المكتملة والصحيحة تماماً:`,
  },
];

export interface AdaptiveQuestionBuildResult {
  title: string;
  questions: QuizQuestion[];
  prioritizedSkills: Array<{ skillLabel: string; reason: 'weak' | 'due_review' | 'medium' | 'new' | 'strong' }>;
}

export function buildAdaptiveQuestions(params: {
  subjectId: SubjectId;
  curriculumFiles: CurriculumFileRecord[];
  skills: SkillMastery[];
  seenPhrasings?: string[];
  count: number;
  nowMs?: number;
}): AdaptiveQuestionBuildResult | null {
  const { subjectId, curriculumFiles, skills, count, nowMs = Date.now() } = params;
  const sub = getSubjectById(subjectId);
  const files = curriculumFiles.filter((f) => f.subjectId === subjectId);
  const pages = files.flatMap((f) => splitFileIntoPages(f));

  if (pages.length === 0) return null;

  const skillMap = new Map<string, SkillMastery>();
  for (const s of skills) skillMap.set(s.skillKey, s);

  const globalSeen = new Set<string>(params.seenPhrasings || []);
  for (const s of skills) {
    for (const ph of s.seenPhrasings || []) globalSeen.add(ph);
  }

  const allUnits = [...sub.term1Units, ...sub.term2Units];

  // Build candidate items anchored to real curriculum pages
  type Candidate = {
    page: (typeof pages)[number];
    skillKey: string;
    skillLabel: string;
    priority: number;
    reason: 'weak' | 'due_review' | 'medium' | 'new' | 'strong';
    masteryPercent: number;
  };

  const candidates: Candidate[] = pages.map((page) => {
    const skillLabel = page.lesson || page.unit;
    const skillKey = makeSkillKey(subjectId, page.term, page.unit, page.lesson, skillLabel);
    const stat = skillMap.get(skillKey);

    let priority = 3; // new/unseen
    let reason: Candidate['reason'] = 'new';
    let masteryPercent = 0;

    if (stat) {
      masteryPercent = stat.masteryPercent;
      const isDue = new Date(stat.nextReviewAt).getTime() <= nowMs;
      if (stat.level === 'weak') {
        priority = 0; // Weakest skills FIRST
        reason = 'weak';
      } else if (isDue) {
        priority = 1; // Spaced-repetition due skills for retention
        reason = 'due_review';
      } else if (stat.level === 'medium') {
        priority = 2; // Medium skills next
        reason = 'medium';
      } else {
        priority = 4; // Strong recently-reviewed last
        reason = 'strong';
      }
    }

    return { page, skillKey, skillLabel, priority, reason, masteryPercent };
  });

  // Sort strictly by adaptive priority, then lowest mastery percent
  candidates.sort((a, b) => a.priority - b.priority || a.masteryPercent - b.masteryPercent);

  const targetCount = Math.min(Math.max(1, count), Math.max(1, candidates.length));
  const questions: QuizQuestion[] = [];
  const prioritizedSkills: AdaptiveQuestionBuildResult['prioritizedSkills'] = [];
  const usedInBatch = new Set<string>();

  for (let i = 0; i < targetCount; i++) {
    const cand = candidates[i % candidates.length];
    const page = cand.page;
    const lines = page.rawText
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 15 && !l.startsWith('المرجع') && !l.startsWith('ملاحظة'));

    const fullFact = (lines[0] || `${page.lesson}: ${page.unit}`).slice(0, 96);
    const splitPoint = Math.max(14, Math.floor(fullFact.length * 0.52));
    const spaceAfter = fullFact.indexOf(' ', splitPoint);
    const cutIdx = spaceAfter > 10 && spaceAfter < fullFact.length - 6 ? spaceAfter : splitPoint;

    const partialOptionText = `${fullFact.slice(0, cutIdx).trim()}...`;
    const missingPart = fullFact.slice(cutIdx).trim() || fullFact;

    const wrongA =
      allUnits.find((u) => u !== page.unit && !u.includes(page.lesson.slice(0, 8))) ||
      `مفهوم يخص وحدة أخرى غير ${page.unit}`;
    const wrongB =
      allUnits.find((u) => u !== page.unit && u !== wrongA && !u.includes(page.lesson.slice(0, 8))) ||
      `معلومة من خارج ${page.pageLabel}`;

    // Pick a template phrasing NOT seen before for this skill/globally
    let chosenTemplate = PHRASING_TEMPLATES[i % PHRASING_TEMPLATES.length];
    let questionText = '';
    let phrasingKey = '';

    for (let t = 0; t < PHRASING_TEMPLATES.length * 2; t++) {
      const candT = PHRASING_TEMPLATES[(i + t) % PHRASING_TEMPLATES.length];
      const baseText = candT.build(page.lesson || page.unit, page.pageLabel, page.fileTitle);
      const variantText = t >= PHRASING_TEMPLATES.length ? `${baseText} (صيغة مراجعة ${t - PHRASING_TEMPLATES.length + 2})` : baseText;
      const pKey = normalizePhrasingKey(`${cand.skillKey}_${candT.tag}_${variantText}`);
      if (!globalSeen.has(pKey) && !usedInBatch.has(pKey)) {
        chosenTemplate = candT;
        questionText = variantText;
        phrasingKey = pKey;
        usedInBatch.add(pKey);
        break;
      }
    }

    if (!questionText) {
      questionText = `${chosenTemplate.build(page.lesson || page.unit, page.pageLabel, page.fileTitle)} (محاولة جديدة)`;
      phrasingKey = normalizePhrasingKey(`${cand.skillKey}_${Date.now()}_${i}`);
    }

    const rawOptions: Array<{ text: string; kind: 'correct' | 'partial' | 'wrong' }> = [
      { text: fullFact, kind: 'correct' },
      { text: partialOptionText, kind: 'partial' },
      { text: wrongA.slice(0, 86), kind: 'wrong' },
      { text: wrongB.slice(0, 86), kind: 'wrong' },
    ];

    const shift = (i + cand.priority) % rawOptions.length;
    const rotated = rawOptions.map((_, idx) => rawOptions[(idx + shift) % rawOptions.length]);
    const correctIndex = rotated.findIndex((o) => o.kind === 'correct');
    const partialOptionIndex = rotated.findIndex((o) => o.kind === 'partial');

    const hintWords = fullFact.split(/\s+/).slice(0, 4).join(' ');
    const hint = `راجع ${page.pageLabel} — البداية المفتاحية: «${hintWords}...»`;

    questions.push({
      id: stableSafeId(`${cand.skillKey}_${phrasingKey}`, 'q'),
      subjectId,
      term: page.term,
      unit: page.unit,
      lesson: page.lesson,
      skillKey: cand.skillKey,
      skillLabel: cand.skillLabel,
      phrasingKey,
      question: questionText,
      options: rotated.map((o) => o.text),
      correctIndex,
      partialOptionIndex,
      missingPart,
      hint,
      explanation: `الإجابة الكاملة من ${page.pageLabel}: ${fullFact}`,
      skill: chosenTemplate.cognitive,
    });

    prioritizedSkills.push({ skillLabel: cand.skillLabel, reason: cand.reason });
  }

  return {
    title: `اختبار تكيفي — ${sub.name} (${questions.length} أسئلة حسب مستواك)`,
    questions,
    prioritizedSkills,
  };
}
