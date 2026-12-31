import { CurriculumFileRecord, QuizQuestion, SessionReport, SubjectId } from '../types';
import { getSubjectById } from '../data/curriculumData';
import { splitFileIntoPages } from './arabicSearch';

export function formatDurationArabic(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} ثانية`;
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${mins} دقيقة و${rem} ثانية` : `${mins} دقيقة`;
}

export function buildReportPlainText(report: SessionReport): string {
  const subject = getSubjectById(report.subjectId);
  const typeLabel = report.reportType === 'quiz' ? 'تقرير اختبار' : 'تقرير حصة';
  const scoreLine =
    report.scorePercent === null
      ? 'الدرجة: حصة شرح ومتابعة (بدون اختبار)'
      : `الدرجة: ${report.scorePercent}%`;
  const starsLine =
    report.starsEarned !== undefined
      ? `التقييم: ${'⭐'.repeat(Math.max(1, Math.min(5, report.starsEarned)))} (${report.starsEarned} من 5 نجوم)${
          report.pointsEarned !== undefined ? ` | النقاط: +${report.pointsEarned}` : ''
        }`
      : null;
  const questionsBlock =
    report.questionsSummary.length > 0
      ? `الأسئلة / النقاط:\n- ${report.questionsSummary.join('\n- ')}`
      : `عدد الأسئلة / المشاركات: ${report.questionsCount}`;
  const weakBlock =
    report.weakPoints.length > 0
      ? `نقاط الضعف المقترح مراجعتها:\n- ${report.weakPoints.join('\n- ')}`
      : 'نقاط الضعف: لا توجد نقاط ضعف مسجلة في هذه الجلسة.';

  return [
    `${typeLabel} — تطبيق المدرّسة سونيا (الصف الثاني الإعدادي — حكومي عربي)`,
    `اسم الطالب: ${report.studentName}`,
    `المادة: ${subject.name}`,
    `الدرس: ${report.lessonTitle}`,
    `المدة: ${formatDurationArabic(report.durationSeconds)}`,
    scoreLine,
    ...(starsLine ? [starsLine] : []),
    questionsBlock,
    weakBlock,
    `الملخص: ${report.summaryText}`,
    `التاريخ: ${new Date(report.createdAt).toLocaleString('ar-EG')}`,
  ].join('\n\n');
}

export function buildParentMailtoUrl(report: SessionReport, parentEmail?: string): string {
  const subject = getSubjectById(report.subjectId);
  const typeLabel = report.reportType === 'quiz' ? 'تقرير اختبار' : 'تقرير حصة';
  const to = (parentEmail || report.parentEmail || '').trim();
  const title = `${typeLabel}: ${report.studentName} - ${subject.name} (${report.lessonTitle})`;
  const body = buildReportPlainText(report);
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

export function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/**
 * Pure local browser quiz builder (ZERO /api/sonia-quiz calls!)
 * Generates honest practice questions directly from the subject's uploaded/indexed pages.
 */
export function buildLocalQuizFromCurriculum(params: {
  subjectId: SubjectId;
  curriculumFiles: CurriculumFileRecord[];
  count: number;
}): { title: string; questions: QuizQuestion[] } | null {
  const { subjectId, curriculumFiles, count } = params;
  const sub = getSubjectById(subjectId);
  const files = curriculumFiles.filter((f) => f.subjectId === subjectId);
  const pages = files.flatMap((f) => splitFileIntoPages(f));

  if (pages.length === 0) return null;

  const allUnits = [...sub.term1Units, ...sub.term2Units];
  const questions: QuizQuestion[] = [];
  const skills: Array<'intelligence' | 'memory' | 'focus'> = ['intelligence', 'memory', 'focus'];
  const maxQ = Math.min(Math.max(1, count), Math.max(3, pages.length));

  for (let i = 0; i < maxQ; i++) {
    const page = pages[i % pages.length];
    const cleanLine =
      page.rawText
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 15 && !l.startsWith('المرجع') && !l.startsWith('ملاحظة')) ||
      page.unit;

    const correctOpt = cleanLine.slice(0, 72);
    const distractors: string[] = [];
    for (const u of allUnits) {
      if (u !== page.unit && !u.includes(correctOpt.slice(0, 12)) && distractors.length < 3) {
        distractors.push(u.slice(0, 72));
      }
    }
    while (distractors.length < 3) {
      distractors.push(`موضوع آخر من خارج ${page.pageLabel} (${distractors.length + 1})`);
    }

    const options = [correctOpt, ...distractors.slice(0, 3)];
    const shift = i % options.length;
    const rotated = options.map((_, idx) => options[(idx + shift) % options.length]);
    const correctIndex = rotated.indexOf(correctOpt);

    questions.push({
      question: `من ${page.fileTitle} (${page.pageLabel}): أي عبارة مما يلي وردت ضمن هذه الصفحة / الوحدة؟`,
      options: rotated,
      correctIndex,
      explanation: `الإجابة الصحيحة من ${page.pageLabel}: ${correctOpt}`,
      skill: skills[i % skills.length],
    });
  }

  return {
    title: `اختبار ${sub.name} (${questions.length} أسئلة من المنهج المحمل)`,
    questions,
  };
}
