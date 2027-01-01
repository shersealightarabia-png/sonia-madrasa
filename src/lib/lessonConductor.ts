import {
  ActiveLessonPlan,
  CurriculumFileRecord,
  ExplanationStyle,
  IndexedBookPage,
  LessonAnswerEvaluation,
  LessonAssessmentQuestion,
  LessonPlanPoint,
  SubjectId,
} from '../types';
import { normalizeArabic } from './arabicSearch';
import { nextDifferentExplanationStyle } from './soniaTeachingEngine';

const PLAN_CACHE_KEY = 'sonia_cached_lesson_plans_v1';

// ---------------------------------------------------------------------------
// 1. Page & Lesson Lookup Helpers (Exact printed page + full lesson pages)
// ---------------------------------------------------------------------------

export function parseRequestedPageNumber(input: string): string | null {
  const norm = normalizeArabic(input);
  // Convert Arabic-Indic digits ٠-٩ to ASCII 0-9
  const ascii = norm.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const match = ascii.match(/(?:صفحه|ص|page|p)\s*[:#\-]?\s*(\d{1,4})\b/);
  return match ? match[1] : null;
}

export function asksForQuestions(input: string): boolean {
  const norm = normalizeArabic(input);
  return /(اسءل|سءال|تدريب|تمارين|اختبار|تقييم|امتحان|مسءل)/.test(norm);
}

export function findIndexedPageByNumber(
  pages: IndexedBookPage[],
  requestedNum: string
): IndexedBookPage | null {
  const target = requestedNum.trim();
  const byPrinted = pages.find(
    (p) => p.printedPageNumber && p.printedPageNumber.trim() === target
  );
  if (byPrinted) return byPrinted;
  const asInt = Number(target);
  if (Number.isFinite(asInt) && asInt > 0) {
    return pages.find((p) => p.filePageNumber === asInt) || null;
  }
  return null;
}

export function formatPageQuestionsReply(
  page: IndexedBookPage,
  bookTitle: string
): { reply: string; bullets: string[] } {
  const pageTag =
    page.printedPageNumber && page.printedPageNumber !== 'unknown'
      ? `ص ${page.printedPageNumber} (صفحة الملف ${page.filePageNumber})`
      : `صفحة الملف ${page.filePageNumber}`;

  if (!page.questions || page.questions.length === 0) {
    const bullets =
      page.summaryPoints.length > 0
        ? page.summaryPoints
        : [page.bodyText.slice(0, 220) || 'لا توجد أسئلة مطبوعة في هذه الصفحة.'];
    return {
      reply: `في كتاب «${bookTitle}» — ${pageTag}${page.lessonTitle ? ` (درس: ${page.lessonTitle})` : ''}: مفيش أسئلة مطبوعة في الصفحة دي، بس دي أهم النقط اللي فيها:\n${bullets.map((b, i) => `${i + 1}. ${b}`).join('\n')}`,
      bullets,
    };
  }

  const bullets = page.questions.map((q) => {
    const opts = q.options.length > 0 ? ` — (${q.options.join(' / ')})` : '';
    return `سؤال ${q.number}: ${q.text}${opts}`;
  });
  return {
    reply: `دي كل أسئلة ${pageTag} من كتاب «${bookTitle}»${page.lessonTitle ? ` — درس «${page.lessonTitle}»` : ''} بأرقامها:\n${bullets.join('\n')}\nاختار رقم سؤال نبدأ بيه أو أجاوبك أنا وأسألك!`,
    bullets: bullets.slice(0, 12),
  };
}

export function listUniqueLessonsFromPages(pages: IndexedBookPage[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of pages) {
    if (p.isCoverOrToc) continue;
    const t = (p.lessonTitle || '').trim();
    if (!t || t === 'unknown') continue;
    const key = normalizeArabic(t);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out;
}

export function findMatchingPagesForLesson(
  pages: IndexedBookPage[],
  lessonQuery: string
): IndexedBookPage[] {
  const qNorm = normalizeArabic(lessonQuery);
  if (!qNorm) return [];
  const words = qNorm.split(/\s+/).filter((w) => w.length >= 2);

  const exactLessonPages = pages.filter((p) => {
    if (p.isCoverOrToc) return false;
    const lNorm = normalizeArabic(p.lessonTitle || '');
    return lNorm && (lNorm.includes(qNorm) || qNorm.includes(lNorm));
  });
  if (exactLessonPages.length > 0) {
    return exactLessonPages.sort((a, b) => a.filePageNumber - b.filePageNumber);
  }

  const scored = pages
    .filter((p) => !p.isCoverOrToc)
    .map((p) => {
      const hay = normalizeArabic(`${p.lessonTitle} ${p.unitTitle} ${p.bodyText.slice(0, 1200)}`);
      const score = words.reduce((acc, w) => acc + (hay.includes(w) ? 1 : 0), 0);
      return { page: p, score };
    })
    .filter((x) => x.score >= Math.max(1, Math.ceil(words.length * 0.6)))
    .sort((a, b) => a.page.filePageNumber - b.page.filePageNumber);

  return scored.map((x) => x.page);
}

// ---------------------------------------------------------------------------
// 2. Lesson Plan Cache (Saves Gemini Quota Across Sessions!)
// ---------------------------------------------------------------------------

export function makeLessonPlanKey(fileId: string, lessonTitle: string): string {
  const clean = normalizeArabic(lessonTitle).replace(/[^a-z0-9\u0600-\u06ff]+/g, '_').slice(0, 48);
  return `lp_${fileId.slice(0, 24)}_${clean || 'lesson'}`;
}

export function loadCachedLessonPlan(planKey: string): ActiveLessonPlan | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PLAN_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, ActiveLessonPlan>;
    return map[planKey] || null;
  } catch {
    return null;
  }
}

export function saveCachedLessonPlan(plan: ActiveLessonPlan): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(PLAN_CACHE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, ActiveLessonPlan>) : {};
    map[plan.planKey] = plan;
    // Keep last 40 cached plans
    const keys = Object.keys(map);
    if (keys.length > 40) {
      for (const k of keys.slice(0, keys.length - 40)) delete map[k];
    }
    localStorage.setItem(PLAN_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Non-fatal
  }
}

// ---------------------------------------------------------------------------
// 3. Deterministic Local Lesson Plan Fallback (Zero Fabrication, Page-Cited!)
// ---------------------------------------------------------------------------

export function buildLocalLessonPlan(params: {
  file: CurriculumFileRecord;
  lessonTitle: string;
  lessonPages: IndexedBookPage[];
  extraBankQuestions?: Array<{ page: IndexedBookPage; qIdx: number }>;
}): ActiveLessonPlan {
  const sorted = [...params.lessonPages].sort((a, b) => a.filePageNumber - b.filePageNumber);
  const pageNumbers = sorted.map((p) =>
    p.printedPageNumber && p.printedPageNumber !== 'unknown'
      ? p.printedPageNumber
      : String(p.filePageNumber)
  );
  const sourceSummary =
    pageNumbers.length > 0
      ? `${params.file.title} — ص ${pageNumbers[0]}${pageNumbers.length > 1 ? ` إلى ص ${pageNumbers[pageNumbers.length - 1]}` : ''}`
      : params.file.title;

  const points: LessonPlanPoint[] = [];
  for (const p of sorted) {
    const pgLabel =
      p.printedPageNumber && p.printedPageNumber !== 'unknown'
        ? p.printedPageNumber
        : String(p.filePageNumber);
    const candidates =
      p.summaryPoints.length > 0
        ? p.summaryPoints
        : p.bodyText
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l.length >= 20)
            .slice(0, 3);

    for (const c of candidates) {
      if (points.length >= 8) break;
      const shortTitle = c.split(/[:.!؟]/)[0].trim().slice(0, 55) || `نقطة ${points.length + 1}`;
      points.push({
        index: points.length,
        title: shortTitle,
        pageNumber: pgLabel,
        sourceLabel: `${params.file.title} — ص ${pgLabel}`,
        explanation: `خلينا نفهم النقطة دي من ${params.file.title} (ص ${pgLabel}): ${c}`,
        checkQuestion: `بالملاوعة بقى: اشرح بكلامك أو قول أهم فكرة في «${shortTitle}» من غير ما تقرأها حرفياً!`,
        expectedAnswer: c,
        hint: `ركّز في الكلمة الأساسية: «${c.split(/\s+/).slice(0, 4).join(' ')}»`,
      });
    }
  }

  if (points.length === 0) {
    points.push({
      index: 0,
      title: params.lessonTitle,
      pageNumber: pageNumbers[0] || '1',
      sourceLabel: sourceSummary,
      explanation: `الدرس ده لسه محتواه مختصر في الفهرس — بس دي البداية من ${sourceSummary}.`,
      checkQuestion: `قولي إيه أكتر حاجة تعرفها عن «${params.lessonTitle}» لحد دلوقتي؟`,
      expectedAnswer: params.lessonTitle,
      hint: 'جاوب بكلامك البسيط.',
    });
  }

  // Pull real numbered questions from the lesson's pages (and any extra question-bank pages)
  const rawQuestions: LessonAssessmentQuestion[] = [];
  for (const p of sorted) {
    const pgLabel =
      p.printedPageNumber && p.printedPageNumber !== 'unknown'
        ? p.printedPageNumber
        : String(p.filePageNumber);
    for (const q of p.questions || []) {
      rawQuestions.push({
        id: `aq_${p.filePageNumber}_${q.number}`,
        numberLabel: `سؤال ${q.number}`,
        sourcePage: pgLabel,
        sourceLabel: `${params.file.title} — ص ${pgLabel}`,
        difficulty: q.difficulty,
        question: q.text,
        options: q.options || [],
        expectedAnswer: q.answerHint || p.summaryPoints[0] || q.text.slice(0, 80),
        hint: q.answerHint ? `تلميح من ص ${pgLabel}` : `ارجع لصفحة ${pgLabel} في ${params.file.title}`,
      });
    }
  }

  const diffRank = { easy: 0, medium: 1, hard: 2 };
  rawQuestions.sort((a, b) => diffRank[a.difficulty] - diffRank[b.difficulty]);

  const assessmentQuestions = rawQuestions.slice(0, 6);
  if (assessmentQuestions.length === 0) {
    // Generate tiered assessment directly from the lesson points themselves
    points.slice(0, 3).forEach((pt, idx) => {
      const diff: 'easy' | 'medium' | 'hard' =
        idx === 0 ? 'easy' : idx === 1 ? 'medium' : 'hard';
      assessmentQuestions.push({
        id: `gen_${idx}`,
        numberLabel: `تقييم ${idx + 1}`,
        sourcePage: pt.pageNumber,
        sourceLabel: pt.sourceLabel,
        difficulty: diff,
        question:
          diff === 'easy'
            ? `اذكر الفكرة الأساسية في: «${pt.title}» (${pt.sourceLabel})`
            : diff === 'medium'
              ? `إزاي تشرح «${pt.title}» لصاحبك بمثال من حياتك؟`
              : `تحدي ذكاء: لو غيّرنا أو شلنا فكرة «${pt.title}»، إيه اللي هيتأثر في الدرس؟`,
        options: [],
        expectedAnswer: pt.expectedAnswer,
        hint: pt.hint,
      });
    });
  }

  return {
    planKey: makeLessonPlanKey(params.file.id, params.lessonTitle),
    fileId: params.file.id,
    fileTitle: params.file.title,
    lessonTitle: params.lessonTitle,
    subjectId: params.file.subjectId as SubjectId,
    sourceSummary,
    pageNumbers,
    points,
    assessmentQuestions,
    finalSummaryPrompt: `وصلنا لآخر درس «${params.lessonTitle}»! لخّصلي بصوتك أو كتابة أهم 3 حاجات فهمتها من غير ما تبص في السبورة.`,
    createdAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 4. Local Answer Evaluator (Decides: advance vs re-teach in a different style!)
// ---------------------------------------------------------------------------

export function evaluateLocalAnswer(params: {
  studentAnswer: string;
  expectedAnswer: string;
  currentStyle: ExplanationStyle;
  attempt: number;
  pointTitle: string;
  sourceLabel: string;
}): LessonAnswerEvaluation {
  const sNorm = normalizeArabic(params.studentAnswer);
  const eNorm = normalizeArabic(params.expectedAnswer);

  if (sNorm.length < 3) {
    const nextStyle = nextDifferentExplanationStyle(params.currentStyle);
    return {
      verdict: 'wrong',
      score: 10,
      reasonArabic: 'الإجابة قصيرة أوي ومش واضحة — يلا نعيد النقطة بطريقة تانية أسهل!',
      memoryScore: 25,
      understandingScore: 20,
      intelligenceScore: 30,
      decision: 'reteach_different_style',
      nextExplanationStyle: nextStyle,
      reteachReply: `ولا يهمك! هعيدلك «${params.pointTitle}» من (${params.sourceLabel}) بأسلوب مختلف: ${params.expectedAnswer.slice(0, 180)}`,
    };
  }

  const targetWords = eNorm.split(/\s+/).filter((w) => w.length >= 3);
  const studentSet = new Set(sNorm.split(/\s+/).filter((w) => w.length >= 2));
  let hits = 0;
  for (const w of targetWords) {
    if (studentSet.has(w)) hits += 1;
  }
  const ratio = targetWords.length > 0 ? hits / targetWords.length : 0.4;

  // Also check if student clearly gave up / said didn't understand
  const gaveUp = /(مش عارف|مش فاهم|قوليلي|قولي|ناسي|تعبان|لخبط)/.test(sNorm);
  if (gaveUp) {
    const nextStyle = nextDifferentExplanationStyle(params.currentStyle);
    return {
      verdict: 'wrong',
      score: 15,
      reasonArabic: 'تمام إنك قولت مش فاهم — دي شجاعة! هنغير طريقة الشرح ونبسطها أكتر.',
      memoryScore: 30,
      understandingScore: 25,
      intelligenceScore: 40,
      decision: 'reteach_different_style',
      nextExplanationStyle: nextStyle,
      reteachReply: `بص بقى يا بطل هقولك «${params.pointTitle}» بطريقة جديدة تماماً (${params.sourceLabel}): تخيل الفكرة كأنها موقف يومي — ${params.expectedAnswer.slice(0, 220)}. جرب تجاوبني تاني بكلامك!`,
    };
  }

  if (ratio >= 0.42 || sNorm.length >= 35 && ratio >= 0.25) {
    const score = Math.min(100, Math.round(70 + ratio * 30));
    return {
      verdict: 'correct',
      score,
      reasonArabic: `برافو عليك! إجابتك صح وفاهم «${params.pointTitle}» (${params.sourceLabel}).`,
      memoryScore: Math.min(100, score),
      understandingScore: Math.min(100, score + 3),
      intelligenceScore: Math.min(100, Math.round(score * 0.95 + 5)),
      decision: 'advance',
    };
  }

  if (ratio >= 0.2 || params.attempt >= 2 && sNorm.length >= 12) {
    const nextStyle = nextDifferentExplanationStyle(params.currentStyle);
    return {
      verdict: 'partial',
      score: 58,
      reasonArabic: `إجابتك قريبة جداً ونصّها صح! بس ناقصك تكملة مهمة من ${params.sourceLabel}.`,
      memoryScore: 55,
      understandingScore: 52,
      intelligenceScore: 60,
      decision: params.attempt >= 2 ? 'advance' : 'reteach_different_style',
      nextExplanationStyle: nextStyle,
      reteachReply:
        params.attempt >= 2
          ? `شاطر إنك حاولت مرتين! الإجابة الكاملة هي: ${params.expectedAnswer.slice(0, 200)} — سجّلتها لك في دفتر الغلطات وهنراجعها بكرة، ويلا نكمل!`
          : `أنت قربت! التكملة اللي ناقصاك من ${params.sourceLabel}: ${params.expectedAnswer.slice(0, 200)}. جرب تقولها لي كاملة بطريقتك!`,
    };
  }

  const nextStyle = nextDifferentExplanationStyle(params.currentStyle);
  return {
    verdict: 'wrong',
    score: 28,
    reasonArabic: `الإجابة دي مش دقيقة — الصح حسب ${params.sourceLabel} هو: ${params.expectedAnswer.slice(0, 140)}`,
    memoryScore: 30,
    understandingScore: 28,
    intelligenceScore: 38,
    decision: 'reteach_different_style',
    nextExplanationStyle: nextStyle,
    reteachReply: `مفيش مشكلة خالص — مش هننقل غير لما تثبت! هشرحلك «${params.pointTitle}» بطريقة تانية (${params.sourceLabel}): ${params.expectedAnswer.slice(0, 220)}. يلا جاوبني تاني!`,
  };
}
