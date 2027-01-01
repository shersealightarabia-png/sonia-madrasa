import {
  ChallengeLevel,
  CognitiveScores,
  CurriculumFileRecord,
  DailyChallengeState,
  DictationEntry,
  EducationGrade,
  ExplanationStyle,
  MistakeNotebookEntry,
  OwnerCorrection,
  PlacementTestResult,
  RoleplayMode,
  SubjectId,
  TeacherPersonaId,
} from '../types';
import { getStageForGrade, getSubjectById } from '../data/curriculumData';
import { normalizeArabic, splitFileIntoPages } from './arabicSearch';

// ---------------------------------------------------------------------------
// 1. Persona & Stage Language Engine (Sonia / Mister, Primary -> Secondary)
// ---------------------------------------------------------------------------

export interface TeacherPersonaConfig {
  id: TeacherPersonaId;
  displayName: string;
  shortName: string;
  voiceName: 'Kore' | 'Charon';
  greetingStyle: string;
  encouragement: string;
  challengeCall: string;
  stageToneLabel: string;
  stageRule: string;
}

export function getTeacherPersonaConfig(
  personaId: TeacherPersonaId = 'sonia',
  grade: EducationGrade = 'الصف الثاني الإعدادي'
): TeacherPersonaConfig {
  const stage = getStageForGrade(grade);
  const isMister = personaId === 'mister';

  const stageToneLabel =
    stage === 'المرحلة الابتدائية'
      ? 'لغة ابتدائي (مبسطة ومرحة)'
      : stage === 'المرحلة الثانوية'
        ? 'لغة ثانوي (ذكية وعملية للامتحان)'
        : 'لغة إعدادي (قريبة وبتحدي خفيف)';

  const stageRule =
    stage === 'المرحلة الابتدائية'
      ? 'استخدم أسلوب مبسط جداً وقريب للطفل، جمل قصيرة، تشجيع دافئ، وأمثلة من اللعب والبيت والمدرسة.'
      : stage === 'المرحلة الثانوية'
        ? 'استخدم أسلوب ناضج وعملي يركز على الفهم العميق والربط والتحليل وأفكار امتحانات آخر العام بدون طفولية.'
        : 'استخدم عامية مصرية شبابية دافئة وقريبة لطالب إعدادي مع هزار لطيف غير مبالغ فيه وتحدي «عدّيني!».';

  if (isMister) {
    return {
      id: 'mister',
      displayName: 'مستر كريم',
      shortName: 'مستر',
      voiceName: 'Charon',
      greetingStyle: 'أهلاً يا بطل، منوّر الحصة مع المستر!',
      encouragement: 'عاش يا بطل، دماغك شغالة تمام!',
      challengeCall: 'تفتكر تقدر تعدّيني في السؤال الجاي؟',
      stageToneLabel,
      stageRule,
    };
  }

  return {
    id: 'sonia',
    displayName: 'الأستاذة سونيا',
    shortName: 'سونيا',
    voiceName: 'Kore',
    greetingStyle: 'أهلاً يا حبيبي، منوّر حصة الأستاذة سونيا!',
    encouragement: 'يا سلام عليك، برافو بجد!',
    challengeCall: 'ها، جاهز تعدّيني في الفكرة الجاية؟',
    stageToneLabel,
    stageRule,
  };
}

// ---------------------------------------------------------------------------
// 2. Five Explanation Styles & Three Roleplay Modes
// ---------------------------------------------------------------------------

export const EXPLANATION_STYLES: Array<{
  id: ExplanationStyle;
  label: string;
  shortDesc: string;
}> = [
  { id: 'story', label: 'قصة', shortDesc: 'حكاية قصيرة تثبت الفكرة' },
  { id: 'life_example', label: 'مثال من حياتك', shortDesc: 'ربط بالشارع والبيت واليومي' },
  { id: 'visual_talk', label: 'رسم بالكلام', shortDesc: 'تخيل شكل وصورة خطوة بخطوة' },
  { id: 'question', label: 'سؤال بالملاوعة', shortDesc: 'تكتشف الإجابة بنفسك' },
  { id: 'roleplay', label: 'تمثيل ومناظرة', shortDesc: 'شخصيات وحوار حي' },
];

export const ROLEPLAY_MODES: Array<{
  id: RoleplayMode;
  label: string;
  shortDesc: string;
}> = [
  { id: 'none', label: 'شرح عادي', shortDesc: 'بدون تمثيل حالياً' },
  { id: 'lesson_character', label: 'شخصية من الدرس', shortDesc: 'تتكلم بلسان بطل الدرس' },
  { id: 'debater', label: 'خصم يناظرك', shortDesc: 'تجيب عكس رأيك وتختبر حجتك' },
  { id: 'mistaken_student', label: 'طالبة غلطانة', shortDesc: 'تغلط بقصد وأنت تصححلها' },
];

export const CHALLENGE_LADDER: Array<{
  id: ChallengeLevel;
  label: string;
  shortDesc: string;
}> = [
  { id: 'easy', label: 'سهل', shortDesc: 'بداية هادية وثقة' },
  { id: 'medium', label: 'متوسط', shortDesc: 'فهم وربط' },
  { id: 'hard', label: 'صعب', shortDesc: 'خدعة ذكية' },
  { id: 'genius', label: 'أسئلة ذكاء', shortDesc: 'تحدي عدّيني!' },
];

export function nextDifferentExplanationStyle(current: ExplanationStyle): ExplanationStyle {
  const order: ExplanationStyle[] = ['story', 'life_example', 'visual_talk', 'question', 'roleplay'];
  const idx = order.indexOf(current);
  return order[(idx + 1) % order.length];
}

export function stepChallengeLevel(
  current: ChallengeLevel,
  direction: 'up' | 'down' | 'keep'
): ChallengeLevel {
  const order: ChallengeLevel[] = ['easy', 'medium', 'hard', 'genius'];
  const idx = order.indexOf(current);
  if (direction === 'up') return order[Math.min(order.length - 1, idx + 1)];
  if (direction === 'down') return order[Math.max(0, idx - 1)];
  return order[Math.max(0, idx)];
}

// ---------------------------------------------------------------------------
// 3. Safety & Teacher Boundary Detector (NOT a doctor / therapist)
// ---------------------------------------------------------------------------

const SAFETY_KEYWORDS = [
  'عايز اموت',
  'نفسي اموت',
  'هانتحر',
  'انتحر',
  'اذي نفسي',
  'اضرب نفسي',
  'هسيب البيت',
  'اكره نفسي',
  'محدش بيحبني',
  'تعبان نفسيا',
  'مكتئب',
  'خايف جدا',
  'بيهددني',
  'بيضربني',
  'حزين جامد',
  'مش قادر اعيش',
  'عايزة اموت',
  'نفسي اختفي',
  'مخنوق اوي',
  'تعبان اوي',
];

export function detectChildDistressOrRisk(message: string): {
  triggered: boolean;
  severity: 'none' | 'emotional' | 'urgent';
  calmResponse: string;
} {
  const norm = normalizeArabic(message);
  if (!norm) return { triggered: false, severity: 'none', calmResponse: '' };

  const urgentCues = ['اموت', 'انتحر', 'اذي نفسي', 'اضرب نفسي', 'هسيب البيت', 'بيهددني', 'بيضربني', 'مش قادر اعيش', 'نفسي اختفي'];
  const isUrgent = urgentCues.some((cue) => norm.includes(normalizeArabic(cue)));
  const isEmotional = SAFETY_KEYWORDS.some((cue) => norm.includes(normalizeArabic(cue)));

  if (!isUrgent && !isEmotional) {
    return { triggered: false, severity: 'none', calmResponse: '' };
  }

  if (isUrgent) {
    return {
      triggered: true,
      severity: 'urgent',
      calmResponse:
        'يا حبيبي، أنا سامعاك ومقدّرة إنك بتمر بوقت صعب أوي، وخد نفس هادي دلوقتي. أنا أستاذتك وبحب أساعدك في المذاكرة، بس أنا مش دكتورة ولا أخصائية نفسية، ومينفعش تبقى لوحدك في الإحساس ده. كلم مامتك أو باباك أو حد كبير بتثق فيه حالاً وقوله اللي مضايقك، وأنا كمان هسيب لولي أمرك تنبيه هادي عشان يطّمن عليك. إحنا جنبك دايماً.',
    };
  }

  return {
    triggered: true,
    severity: 'emotional',
    calmResponse:
      'سلامة قلبك يا بطل، طبيعي أوقات نحس إننا تعبانين أو مضايقين شوية. خلينا نوقف المذاكرة دقيقة وتاخد نفس وتستريح. وخليك فاكر إني أستاذتك بس، مش دكتورة ولا أخصائية نفسية — فلو الحزن أو التعب مكمّل معاك، احكي لولي أمرك عشان يساعدك ويريّحك، وهسجل ملاحظة لطيفة لولي أمرك يطّمن عليك.',
  };
}

// ---------------------------------------------------------------------------
// 4. Hesitant "I Understood" Detector & 3-Dimension Heuristic Scorer
// ---------------------------------------------------------------------------

export function looksLikeUncertainUnderstood(message: string): boolean {
  const norm = normalizeArabic(message);
  if (!norm) return false;
  const unsurePhrases = [
    'فهمت بس',
    'يعني تقريبا',
    'اه فهمت',
    'فهمت اه',
    'مش اوي',
    'نص نص',
    'اعتقد',
    'مش متاكد',
    'يمكن',
    'شوية',
    'فهمت خلاص',
  ];
  return unsurePhrases.some((p) => norm.includes(normalizeArabic(p)));
}

export function evaluateLocalCognitiveTurn(params: {
  studentMessage: string;
  targetLine: string;
  responseSeconds: number;
  currentScores: CognitiveScores;
}): {
  scores: CognitiveScores;
  hint: string;
  shouldSwitchStyle: boolean;
  askToExplainInOwnWords: boolean;
  recommendedStep: 'up' | 'down' | 'keep';
} {
  const normMsg = normalizeArabic(params.studentMessage);
  const normTarget = normalizeArabic(params.targetLine);
  const targetWords = normTarget.split(/\s+/).filter((w) => w.length >= 3);
  const msgWords = new Set(normMsg.split(/\s+/).filter((w) => w.length >= 2));

  let overlap = 0;
  for (const tw of targetWords) {
    if (msgWords.has(tw)) overlap += 1;
  }
  const overlapRatio = targetWords.length > 0 ? overlap / targetWords.length : 0;

  if (looksLikeUncertainUnderstood(params.studentMessage)) {
    return {
      scores: {
        memory: Math.max(20, params.currentScores.memory - 2),
        understanding: Math.max(15, params.currentScores.understanding - 6),
        intelligence: params.currentScores.intelligence,
      },
      hint: 'حسيت إنك لسه محتاج زاوية أبسط من غير ما نحرجك — نجرب نشرحها بطريقة تانية!',
      shouldSwitchStyle: true,
      askToExplainInOwnWords: false,
      recommendedStep: 'keep',
    };
  }

  const isFastCorrect = overlapRatio >= 0.45 && params.responseSeconds <= 8;
  const isStrongAnswer = overlapRatio >= 0.45;
  const isMostlyVerbatim = overlapRatio >= 0.75 && msgWords.size >= 4;

  const memory = Math.min(
    100,
    Math.max(10, Math.round(params.currentScores.memory * 0.7 + (isStrongAnswer ? 92 : 38) * 0.3))
  );
  const understanding = Math.min(
    100,
    Math.max(
      10,
      Math.round(
        params.currentScores.understanding * 0.7 +
          (isMostlyVerbatim ? 58 : isStrongAnswer ? 88 : 35) * 0.3
      )
    )
  );
  const intelligence = Math.min(
    100,
    Math.max(
      10,
      Math.round(
        params.currentScores.intelligence * 0.7 +
          (isFastCorrect ? 95 : isStrongAnswer ? 80 : 42) * 0.3
      )
    )
  );

  if (isFastCorrect) {
    return {
      scores: { memory, understanding, intelligence },
      hint: 'جاوبت بسرعة وصح! اشرحها دلوقتي بكلامك عشان أتأكد إنها ثابتة.',
      shouldSwitchStyle: false,
      askToExplainInOwnWords: true,
      recommendedStep: 'up',
    };
  }

  if (isMostlyVerbatim && understanding < memory - 12) {
    return {
      scores: { memory, understanding, intelligence },
      hint: 'حافظها شاطر، بس يلا نفهمها بمثال من حياتك بطريقة تانية!',
      shouldSwitchStyle: true,
      askToExplainInOwnWords: false,
      recommendedStep: 'keep',
    };
  }

  if (isStrongAnswer) {
    return {
      scores: { memory, understanding, intelligence },
      hint: 'ممتاز! نعلى درجة في التحدي — عدّيني!',
      shouldSwitchStyle: false,
      askToExplainInOwnWords: false,
      recommendedStep: 'up',
    };
  }

  return {
    scores: { memory, understanding, intelligence },
    hint: 'لسه قريبة — نعيدها بطريقة شرح تانية أسهل وأوضح.',
    shouldSwitchStyle: true,
    askToExplainInOwnWords: false,
    recommendedStep: 'down',
  };
}

// ---------------------------------------------------------------------------
// 5. Mistake Notebook Scheduler (Day 1 -> Day 7 -> Mastered)
// ---------------------------------------------------------------------------

export function createOrUpdateMistake(
  existing: MistakeNotebookEntry[],
  input: {
    subjectId: SubjectId;
    lessonTitle: string;
    questionText: string;
    studentAnswer: string;
    correctAnswer: string;
    reason: string;
  },
  nowMs = Date.now()
): MistakeNotebookEntry[] {
  const normQ = normalizeArabic(input.questionText).slice(0, 80);
  const foundIdx = existing.findIndex(
    (m) =>
      m.subjectId === input.subjectId &&
      normalizeArabic(m.questionText).slice(0, 80) === normQ
  );
  const dayMs = 24 * 60 * 60 * 1000;

  if (foundIdx >= 0) {
    const updated = [...existing];
    updated[foundIdx] = {
      ...updated[foundIdx],
      studentAnswer: input.studentAnswer,
      correctAnswer: input.correctAnswer,
      reason: input.reason || updated[foundIdx].reason,
      stage: 'day1',
      nextReviewAt: new Date(nowMs + dayMs).toISOString(),
    };
    return updated;
  }

  const entry: MistakeNotebookEntry = {
    id: `mk_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
    subjectId: input.subjectId,
    lessonTitle: input.lessonTitle || 'درس عام',
    questionText: input.questionText.slice(0, 350),
    studentAnswer: input.studentAnswer.slice(0, 220),
    correctAnswer: input.correctAnswer.slice(0, 260),
    reason: (input.reason || 'تحتاج مراجعة وتثبيت من المصدر').slice(0, 220),
    stage: 'day1',
    reviewCount: 0,
    nextReviewAt: new Date(nowMs + dayMs).toISOString(),
    createdAt: new Date(nowMs).toISOString(),
  };

  return [entry, ...existing].slice(0, 200);
}

export function advanceMistakeReview(
  entry: MistakeNotebookEntry,
  gotCorrect: boolean,
  nowMs = Date.now()
): MistakeNotebookEntry {
  const dayMs = 24 * 60 * 60 * 1000;
  if (!gotCorrect) {
    return {
      ...entry,
      stage: 'day1',
      reviewCount: entry.reviewCount + 1,
      nextReviewAt: new Date(nowMs + dayMs).toISOString(),
    };
  }
  if (entry.stage === 'day1') {
    return {
      ...entry,
      stage: 'day7',
      reviewCount: entry.reviewCount + 1,
      nextReviewAt: new Date(nowMs + 7 * dayMs).toISOString(),
    };
  }
  return {
    ...entry,
    stage: 'mastered',
    reviewCount: entry.reviewCount + 1,
    nextReviewAt: new Date(nowMs + 30 * dayMs).toISOString(),
  };
}

export function getDueMistakes(
  mistakes: MistakeNotebookEntry[],
  subjectId?: SubjectId,
  nowMs = Date.now()
): MistakeNotebookEntry[] {
  return mistakes
    .filter(
      (m) =>
        m.stage !== 'mastered' &&
        (!subjectId || m.subjectId === subjectId) &&
        new Date(m.nextReviewAt).getTime() <= nowMs
    )
    .sort((a, b) => new Date(a.nextReviewAt).getTime() - new Date(b.nextReviewAt).getTime());
}

// ---------------------------------------------------------------------------
// 6. Dictation Evaluator (Instant Arabic Spelling Check — Works Offline!)
// ---------------------------------------------------------------------------

function stripTashkeelAndPunct(word: string): string {
  return word
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[.,،؛:!؟?"'()[\]{}«»\-–—]/g, '')
    .trim();
}

export function evaluateDictationLocally(params: {
  subjectId: SubjectId;
  targetText: string;
  writtenText: string;
}): DictationEntry {
  const targetWords = params.targetText.split(/\s+/).map(stripTashkeelAndPunct).filter(Boolean);
  const writtenWords = params.writtenText.split(/\s+/).map(stripTashkeelAndPunct).filter(Boolean);

  if (targetWords.length === 0) {
    return {
      id: `dict_${Date.now()}`,
      subjectId: params.subjectId,
      targetText: params.targetText,
      writtenText: params.writtenText,
      accuracyPercent: 0,
      mistakes: ['لا توجد جملة مستهدفة للإملاء.'],
      feedback: 'اختر جملة من الكتاب أو الأمثلة أولاً.',
      createdAt: new Date().toISOString(),
    };
  }

  const mistakes: string[] = [];
  let matches = 0;
  const maxLen = Math.max(targetWords.length, writtenWords.length);

  for (let i = 0; i < targetWords.length; i++) {
    const t = targetWords[i];
    const w = writtenWords[i] || '';
    if (!w) {
      mistakes.push(`كلمة ناقصة: «${t}»`);
      continue;
    }
    if (t === w) {
      matches += 1;
    } else if (normalizeArabic(t) === normalizeArabic(w)) {
      matches += 0.65;
      mistakes.push(`همزة/تاء مربوطة/ياء في «${w}» ← الصح: «${t}»`);
    } else {
      mistakes.push(`«${w}» ← الصح: «${t}»`);
    }
  }

  if (writtenWords.length > targetWords.length) {
    mistakes.push(`كلمات زائدة: ${writtenWords.slice(targetWords.length).join(' ')}`);
  }

  const accuracyPercent = Math.max(0, Math.min(100, Math.round((matches / maxLen) * 100)));
  const feedback =
    accuracyPercent >= 95
      ? 'إملاء ممتاز جداً! ولا غلطة تقريباً — برافو يا بطل!'
      : accuracyPercent >= 75
        ? 'إملاء شاطر أوي! بص على الكلمات اللي في التصحيح وثبتها.'
        : 'محاولة حلوة، ركّز في الهمزات والتاء المربوطة وجرّب تكتبها تاني وهتجيبها 100%!';

  return {
    id: `dict_${Date.now()}`,
    subjectId: params.subjectId,
    targetText: params.targetText,
    writtenText: params.writtenText,
    accuracyPercent,
    mistakes: mistakes.slice(0, 12),
    feedback,
    createdAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 7. Offline Library Teaching Fallback (5 styles + indirect "ملاوعة" question)
// ---------------------------------------------------------------------------

export function buildStyledLocalExplanation(params: {
  studentName: string;
  subjectId: SubjectId;
  style: ExplanationStyle;
  roleplayMode: RoleplayMode;
  challengeLevel: ChallengeLevel;
  personaId: TeacherPersonaId;
  grade: EducationGrade;
  curriculumFiles: CurriculumFileRecord[];
  lessonTitle?: string;
  ownerCorrections?: OwnerCorrection[];
}): {
  reply: string;
  sourceNote: string;
  inCurriculum: boolean;
  bullets: string[];
  trickQuestion: string;
} {
  const persona = getTeacherPersonaConfig(params.personaId, params.grade);
  const subject = getSubjectById(params.subjectId);
  const subFiles = params.curriculumFiles.filter(
    (f) => f.subjectId === params.subjectId && !f.needsReview
  );
  const pages = subFiles.flatMap((f) => splitFileIntoPages(f));

  const correctionNote = (params.ownerCorrections || []).find(
    (c) => c.subjectId === params.subjectId
  );

  if (pages.length === 0) {
    return {
      reply: `يا ${params.studentName}، درس ${params.lessonTitle || subject.name} لسه مش مرفوع أو مفهرس في المكتبة حالياً، و${persona.displayName} عمره ما يخترع منهج من عنده. ارفع كتاب الوزارة أو المذكرة من مكتب المعلمة عشان أشرحلك بالصفحة والمصدر!`,
      sourceNote: 'غير موجود في المكتبة المرفوعة حالياً',
      inCurriculum: false,
      bullets: [
        `المادة: ${subject.name} — ${gradeLabelShort(params.grade)}`,
        'المصدر غير متاح في المكتبة حالياً (ممنوع الاختراع).',
        'ارفع كتاب الوزارة أو المذكرة من مكتب المعلمة لبدء الشرح بالمصدر.',
      ],
      trickQuestion: '',
    };
  }

  const targetPage = params.lessonTitle
    ? pages.find(
        (p) =>
          normalizeArabic(p.lesson).includes(normalizeArabic(params.lessonTitle!)) ||
          normalizeArabic(p.rawText).includes(normalizeArabic(params.lessonTitle!))
      ) || pages[0]
    : pages[0];

  const factLines = targetPage.rawText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 10)
    .slice(0, 4);
  const keyIdea = factLines[0] || targetPage.lesson;
  const sourceNote = `من ${targetPage.fileTitle} — ${targetPage.pageLabel}`;

  const rolePrefix =
    params.roleplayMode === 'lesson_character'
      ? 'تخيل إني دلوقتي شخصية طالعة من قلب الدرس نفسه وبحكيلك: '
      : params.roleplayMode === 'debater'
        ? 'أنا هاخد الرأي العكسي عشان أناظرك وأختبر ذكاءك: '
        : params.roleplayMode === 'mistaken_student'
          ? 'أنا همثل طالبة لسه متلخبطة وبقول معلومة فيها غلطة صغيرة — صححلي: '
          : '';

  const styleBody =
    params.style === 'story'
      ? `تخيل قصة صغيرة عن «${targetPage.lesson}»: بطلنا واجه موقف محتاج يفهم فيه الفكرة دي: ${keyIdea}`
      : params.style === 'life_example'
        ? `مثال من حياتنا اليومية لدرس «${targetPage.lesson}»: لما تقابل الفكرة في البيت أو الشارع، بتطبق بنفس معنى: ${keyIdea}`
        : params.style === 'visual_talk'
          ? `ارسم الصورة في خيالك معايا خطوة بخطوة: في النص مربع الفكرة الرئيسية «${targetPage.lesson}»، وخارج منه سهم بيوضح: ${keyIdea}`
          : params.style === 'roleplay'
            ? `${rolePrefix}حوار حي حوالين «${targetPage.lesson}» — ${keyIdea}`
            : `مش هسألك مباشر يا بطل! فكّر لو صاحبك قالك عكس «${keyIdea}»، هترد عليه إزاي بمثال من عندك؟`;

  const levelQ =
    params.challengeLevel === 'easy'
      ? `سؤال هادي من غير لف كبير: لو تلخص «${targetPage.lesson}» في كلمة واحدة مفتاحية، تبقى إيه؟`
      : params.challengeLevel === 'medium'
        ? `بالملاوعة بقى: إيه الفرق لو طبّقنا الفكرة دي في مثال مختلف من حياتك؟`
        : params.challengeLevel === 'hard'
          ? `خد الخدعة دي: لو واحد قالك إن «${keyIdea.slice(0, 45)}» مش مهم، إزاي تثبتله إنه غلط؟`
          : `تحدي الذكاء — ${persona.challengeCall}: لو غيرنا شرط واحد في «${targetPage.lesson}»، إيه اللي هيتغير؟`;

  const corrSuffix = correctionNote
    ? `\n(تنبيه من المراجعة: ${correctionNote.correctedStatement})`
    : '';

  return {
    reply: `${styleBody} (${sourceNote}). ${levelQ}${corrSuffix}`,
    sourceNote,
    inCurriculum: true,
    bullets: factLines.length > 0 ? factLines : [keyIdea],
    trickQuestion: levelQ,
  };
}

function gradeLabelShort(grade: EducationGrade): string {
  return grade.replace('الصف ', '');
}

// ---------------------------------------------------------------------------
// 8. Daily Genius Challenge & Day-by-Day Short Focus Plan
// ---------------------------------------------------------------------------

export function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function buildDailyChallenge(params: {
  subjectId: SubjectId;
  curriculumFiles: CurriculumFileRecord[];
  dateKey?: string;
}): DailyChallengeState {
  const dateKey = params.dateKey || getTodayDateKey();
  const subject = getSubjectById(params.subjectId);
  const subFiles = params.curriculumFiles.filter(
    (f) => f.subjectId === params.subjectId && !f.needsReview
  );
  const pages = subFiles.flatMap((f) => splitFileIntoPages(f));

  if (pages.length > 0) {
    const pickIdx =
      dateKey.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % pages.length;
    const p = pages[pickIdx];
    const line = p.rawText
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 18) || p.lesson;
    const half = Math.max(12, Math.floor(line.length * 0.55));
    const options = [
      line.slice(0, 90),
      `${line.slice(0, half)} (بدون باقي القاعدة)`,
      `عكس الفكرة الموجودة في ${p.pageLabel}`,
      'معلومة غير مرتبطة بهذا الدرس',
    ];
    return {
      dateKey,
      subjectId: params.subjectId,
      sourceNote: `من ${p.fileTitle} — ${p.pageLabel}`,
      question: `تحدي الذكاء اليومي (${subject.name} — بالملاوعة): لو زميلك سألك عن الفكرة الأدق في درس «${p.lesson}»، أي عبارة تثبت إنك فاهمها 100%؟`,
      options,
      correctIndex: 0,
      explanation: `الإجابة الصح من ${p.pageLabel}: ${line.slice(0, 120)}`,
      completed: false,
      earnedStars: 0,
      earnedPoints: 0,
    };
  }

  return {
    dateKey,
    subjectId: params.subjectId,
    sourceNote: 'تحدي تفكير عام (ارفع كتاب المادة لتحديات من الكتاب نفسه)',
    question:
      'تحدي الذكاء اليومي: لو عندك درس طويل ومحتاج تثبته قبل الامتحان من غير ما تنساه، أنهي طريقة أذكى؟',
    options: [
      'أقسمه جلسات قصيرة ١٥ دقيقة وألخصه بصوتي وأراجع غلطاتي',
      'أقرأه مرة واحدة بسرعة قبل النوم بس',
      'أحفظه كله صم من غير ما أفهم معناه',
      'أسيبه ليلة الامتحان كلها مرة واحدة',
    ],
    correctIndex: 0,
    explanation: 'التقسيم لجلسات قصيرة + التلخيص بالصوت + مراجعة الغلطات هو أسرع طريق للفهم والثبات!',
    completed: false,
    earnedStars: 0,
    earnedPoints: 0,
  };
}

export interface DailyPlanBlock {
  dayLabel: string;
  subjectId: SubjectId;
  subjectName: string;
  focusTitle: string;
  durationMinutes: number;
  breakMinutes: number;
  tip: string;
}

export function buildDailyStudyPlan(params: {
  weakSubject: SubjectId;
  favoriteSubject: SubjectId;
  dueMistakes: MistakeNotebookEntry[];
  placements: PlacementTestResult[];
}): DailyPlanBlock[] {
  const weakSub = getSubjectById(params.weakSubject);
  const favSub = getSubjectById(params.favoriteSubject);
  const firstDue = params.dueMistakes[0];
  const needsPlacement = params.placements.length === 0;

  return [
    {
      dayLabel: 'اليوم (جلسة 1)',
      subjectId: params.weakSubject,
      subjectName: weakSub.name,
      focusTitle: needsPlacement
        ? `اختبار تحديد مستوى سريع في ${weakSub.name}`
        : firstDue
          ? `مراجعة غلطة مستحقة: ${firstDue.lessonTitle}`
          : `درس قصير + سؤالين بالملاوعة في ${weakSub.name}`,
      durationMinutes: 15,
      breakMinutes: 3,
      tip: 'جلسة قصيرة مركزة، وبعدها راحة ٣ دقايق تشرب مية وتفكّ جسمك.',
    },
    {
      dayLabel: 'اليوم (جلسة 2)',
      subjectId: params.favoriteSubject,
      subjectName: favSub.name,
      focusTitle: `تحدي ذكاء يومي + تلخيص بصوتك في ${favSub.name}`,
      durationMinutes: 12,
      breakMinutes: 3,
      tip: 'قارن نتيجتك بدرجتك القديمة بس — مش بأي حد تاني!',
    },
    {
      dayLabel: 'بكرة',
      subjectId: params.weakSubject,
      subjectName: weakSub.name,
      focusTitle: 'إملاء قصير + مراجعة دفتر الغلطات (بعد يوم)',
      durationMinutes: 15,
      breakMinutes: 5,
      tip: 'كل غلطة بتتراجع بعد يوم وبعد أسبوع لحد ما تثبت لوحدها.',
    },
  ];
}
