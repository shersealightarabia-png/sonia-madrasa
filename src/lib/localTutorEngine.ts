import {
  CurriculumFileRecord,
  SubjectId,
  WhiteboardState,
} from '../types';
import { getSubjectById } from '../data/curriculumData';
import {
  normalizeArabic,
  searchOfflineInSubject,
  splitFileIntoPages,
} from './arabicSearch';

export interface LocalTutorReply {
  spokenText: string;
  board: WhiteboardState;
  nextCursor?: number;
}

export function splitPageIntoLines(text: string, maxLines = 6): string[] {
  const cleaned = (text || '')
    .replace(/\r/g, '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const lines: string[] = [];
  for (const block of cleaned) {
    if (block.length <= 115) {
      lines.push(block);
    } else {
      const parts = block
        .split(/(?<=[.؟!؛])\s+/)
        .map((p) => p.trim())
        .filter(Boolean);
      for (const p of parts) {
        if (p.length <= 130) {
          lines.push(p);
        } else {
          const words = p.split(/\s+/);
          for (let i = 0; i < words.length; i += 13) {
            lines.push(words.slice(i, i + 13).join(' '));
          }
        }
      }
    }
    if (lines.length >= maxLines) break;
  }
  return lines.slice(0, maxLines);
}

/**
 * Build the initial Classroom greeting & whiteboard state immediately (ZERO network/WS calls).
 */
export function buildInitialLocalLesson(params: {
  studentName: string;
  subjectId: SubjectId;
  curriculumFiles: CurriculumFileRecord[];
}): LocalTutorReply {
  const { studentName, subjectId, curriculumFiles } = params;
  const subject = getSubjectById(subjectId);
  const subFiles = curriculumFiles.filter((f) => f.subjectId === subjectId);
  const allPages = subFiles.flatMap((f) => splitFileIntoPages(f));

  if (allPages.length > 0) {
    const first = allPages[0];
    const previewLines = splitPageIntoLines(first.rawText, 4);
    return {
      spokenText: `أهلاً بيك يا ${studentName} في حصة ${subject.name}! فاتحين سوا دلوقتي ${first.lesson}، ${first.pageLabel} من الملفات اللي عندك. اتكلم معايا على طول وقولّي اسم الدرس اللي عايز نشرحه.`,
      board: {
        title: first.lesson || `حصة ${subject.name}`,
        subtitle: `${subject.name} • ${first.fileTitle} • ${first.pageLabel}`,
        bullets: [
          `أهلاً بيك يا ${studentName} في حصة ${subject.name}.`,
          ...previewLines.slice(0, 3),
          'اتكلم بصوتك على طول أو قول «كمّلي» عشان نروح للصفحة اللي بعدها.',
        ].slice(0, 5),
        sourceNote: `المصدر: ${first.fileTitle} (${allPages.length} صفحة متاحة محلياً)`,
        inCurriculum: true,
      },
      nextCursor: 0,
    };
  }

  // No uploaded files yet — show the real verified 2nd Prep syllabus units honestly
  return {
    spokenText: `أهلاً بيك يا ${studentName} في حصة ${subject.name}! لسه مفيش ملفات مرفوعة للمادة دي دلوقتي، بس نقدر نبدأ سوا من خطة الوحدات الرسمية بتاعة الترم الأول. قولّي اسم أي وحدة تحب نتكلم عنها.`,
    board: {
      title: `خطة منهج ${subject.name}`,
      subtitle: `${subject.name} • الصف الثاني الإعدادي — حكومي عربي`,
      bullets: [
        `أهلاً بيك يا ${studentName} في حصة ${subject.name}.`,
        ...subject.term1Units.slice(0, 3),
        'مفيش ملفات مرفوعة للمادة دي حالياً — تقدر تتصفح الوحدات الرسمية أو تطلب تحميلها.',
      ].slice(0, 5),
      sourceNote: 'الوحدات الرسمية 2026/2027 (لا توجد ملفات مرفوعة بعد)',
      inCurriculum: false,
    },
    nextCursor: 0,
  };
}

/**
 * Pure browser-local tutor response engine (ZERO /api, ZERO WebSocket, works 100% offline).
 * Strictly grounded in Firestore-synced / IndexedDB-downloaded curriculum files.
 */
export function generateLocalTutorReply(params: {
  studentName: string;
  subjectId: SubjectId;
  userText: string;
  curriculumFiles: CurriculumFileRecord[];
  currentCursor: number;
  currentBoard: WhiteboardState;
}): LocalTutorReply {
  const { studentName, subjectId, userText, curriculumFiles, currentCursor, currentBoard } = params;
  const raw = userText.trim();
  const norm = normalizeArabic(raw);
  const subject = getSubjectById(subjectId);
  const subFiles = curriculumFiles.filter((f) => f.subjectId === subjectId);
  const allPages = subFiles.flatMap((f) => splitFileIntoPages(f));

  if (!norm) {
    return {
      spokenText: `قولّي سؤالك يا ${studentName} في مادة ${subject.name} وأنا معاك على طول.`,
      board: currentBoard,
      nextCursor: currentCursor,
    };
  }

  // Friendly greetings
  if (/^(اهلا|السلام|سلام|ازيك|مرحبا|صباح|مساء)/.test(norm)) {
    return {
      spokenText: `أهلاً وسهلاً يا ${studentName}! منوّر حصة ${subject.name}. قولّي اسم الدرس أو الكلمة اللي عايز نفهمها سوا، أو قول «كمّلي» ونبدأ على طول.`,
      board: {
        title: `أهلاً يا ${studentName}`,
        subtitle: `${subject.name} • حصة مباشرة مع الأستاذة سونيا`,
        bullets: [
          `منوّر حصة ${subject.name} يا بطل.`,
          allPages.length > 0
            ? `عندنا دلوقتي ${allPages.length} صفحة جاهزة من ملفات ${subject.name}.`
            : `لسه مفيش ملفات مرفوعة لمادة ${subject.name} — بس متاح فهرس الوحدات الرسمية.`,
          'قول أي كلمة عشان نشرحها سوا، أو قول «كمّلي» أو «سؤال».',
        ],
        sourceNote: currentBoard.sourceNote,
        inCurriculum: allPages.length > 0,
      },
      nextCursor: currentCursor,
    };
  }

  // Thanks
  if (/^(شكرا|متشكر|جزاك|تمام|ماشي|ممتاز)/.test(norm)) {
    return {
      spokenText: `العفو يا ${studentName}! شاطر أوي. تحب نكمّل الصفحة اللي بعدها ولا في نقطة تانية عايز تسأل فيها؟`,
      board: currentBoard,
      nextCursor: currentCursor,
    };
  }

  // Repeat current board aloud
  if (/(عيد|كرر|اعيد|اقرئي|اقري تاني)/.test(norm)) {
    const joined = currentBoard.bullets.join('. ');
    return {
      spokenText: `${currentBoard.title}. ${joined}`,
      board: currentBoard,
      nextCursor: currentCursor,
    };
  }

  // Move to next page / continue lesson
  if (/(كمل|التالي|بعده|صفحه جديده|ابدا|ابدء|الدرس اللي بعده)/.test(norm)) {
    if (allPages.length > 0) {
      const nextIdx = (currentCursor + 1) % allPages.length;
      const page = allPages[nextIdx];
      const lines = splitPageIntoLines(page.rawText, 5);
      return {
        spokenText: `يلا نكمّل سوا يا ${studentName} من ${page.lesson}، ${page.pageLabel}: ${lines.slice(0, 3).join('. ')}`,
        board: {
          title: page.lesson || currentBoard.title,
          subtitle: `${subject.name} • ${page.fileTitle} • ${page.pageLabel}`,
          bullets: lines.length > 0 ? lines : [page.rawText.slice(0, 140)],
          trickQuestion: `سؤال سريع: لخّص الفكرة الأساسية من ${page.pageLabel} بكلامك؟`,
          sourceNote: `${page.unit} — ${page.pageLabel} (${nextIdx + 1}/${allPages.length})`,
          inCurriculum: true,
        },
        nextCursor: nextIdx,
      };
    }

    const fallbackUnits = [...subject.term1Units, ...subject.term2Units];
    const nextIdx = (currentCursor + 1) % Math.max(1, fallbackUnits.length);
    const unit = fallbackUnits[nextIdx] || subject.name;
    return {
      spokenText: `دي الوحدة اللي بعدها في منهج ${subject.name} الرسمي: ${unit}. ولو عايزني أشرحهالك صفحة بصفحة، خلّي المعلمة ترفع ملف المادة أو تحمّله على جهازك.`,
      board: {
        title: `الوحدة ${nextIdx + 1} — ${subject.name}`,
        subtitle: `${subject.name} • الخطة الرسمية 2026/2027`,
        bullets: [
          unit,
          'لسه مفيش ملف نصي أو PDF مرفوع للوحدة دي.',
          'أول ما ملف المادة يتحمّل على جهازك هشرحهولك كلمة بكلمة حتى من غير نت.',
        ],
        sourceNote: 'فهرس الوحدات الرسمي فقط',
        inCurriculum: false,
      },
      nextCursor: nextIdx,
    };
  }

  // Ask a quick practice question grounded strictly in current page
  if (/(سؤال|اختبر|امتحان|تمرين|تدريب)/.test(norm)) {
    if (allPages.length > 0) {
      const page = allPages[currentCursor % allPages.length];
      const firstLine = splitPageIntoLines(page.rawText, 2)[0] || page.lesson;
      return {
        spokenText: `جاهز يا بطل؟ خد السؤال السهل ده من ${page.lesson}، ${page.pageLabel}: إيه الفكرة المهمة اللي بتتكلم عنها الجملة دي: ${firstLine}؟`,
        board: {
          title: `سؤال سريع — ${page.pageLabel}`,
          subtitle: `${subject.name} • ${page.fileTitle}`,
          bullets: [
            `من درس: ${page.lesson}`,
            `النقطة: ${firstLine}`,
            'قول إجابتك بصوتك على طول أو اكتبها هنا.',
          ],
          trickQuestion: `قول أهم فكرة أو مثال من ${page.pageLabel}؟`,
          sourceNote: `${page.unit} — ${page.pageLabel}`,
          inCurriculum: true,
        },
        nextCursor: currentCursor,
      };
    }
    return {
      spokenText: `يا ${studentName}، لسه مفيش ملفات محمّلة لمادة ${subject.name} عشان أطلعلك سؤال منها من غير ما أخترع. حمّل المادة الأول وبعدين نسأل براحتنا.`,
      board: currentBoard,
      nextCursor: currentCursor,
    };
  }

  // Strip common Arabic question words to extract search keywords
  const cleanedQuery = raw
    .replace(/(اشرحي|اشرح|معنى|معني|يعني ايه|ايه هو|ايه هي|ما هو|ما هي|فين|ازاي|ممكن|يا استاذه|يا أستاذة|سونيا|لي|من فضلك|[؟?])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const effectiveQuery = cleanedQuery.length >= 2 ? cleanedQuery : raw;

  // Search strictly inside downloaded/indexed files for this subject!
  const { results, indexedFilesCount } = searchOfflineInSubject(
    curriculumFiles,
    subjectId,
    effectiveQuery
  );

  if (results.length > 0) {
    const top = results[0];
    const lines = splitPageIntoLines(top.pageText, 5);
    const extraPages =
      results.length > 1
        ? ` وكمان موجودة في ${results
            .slice(1, 3)
            .map((r) => r.pageLabel)
            .join(' و')}.`
        : '';

    return {
      spokenText: `بص يا ${studentName}، لقيت «${effectiveQuery}» في درس ${top.lesson}، ${top.pageLabel} من ${top.fileTitle}. يعني باختصار: ${lines.slice(0, 3).join('. ')}.${extraPages}`,
      board: {
        title: top.lesson || effectiveQuery,
        subtitle: `${subject.name} • ${top.fileTitle} • ${top.pageLabel}`,
        bullets: [
          ...lines,
          results.length > 1
            ? `موجودة أيضاً في: ${results
                .slice(1, 4)
                .map((r) => `${r.pageLabel}`)
                .join('، ')}`
            : `عدد مرات ظهور الكلمة في الصفحة: ${top.matchCount}`,
        ].slice(0, 6),
        trickQuestion: `راجع ${top.pageLabel} واكتب سؤالك لو في نقطة مش واضحة.`,
        sourceNote: `${top.unit} — ${top.pageLabel} (من الملفات المحملة بدون نت)`,
        inCurriculum: true,
      },
      nextCursor: currentCursor,
    };
  }

  // Also check if it matches any official verified unit title when no files match
  const allUnits = [...subject.term1Units, ...subject.term2Units];
  const normQ = normalizeArabic(effectiveQuery);
  const unitHit = allUnits.find((u) => normalizeArabic(u).includes(normQ));
  if (unitHit) {
    return {
      spokenText: `العنوان «${effectiveQuery}» موجود ضمن المنهج الرسمي لـ ${subject.name}: ${unitHit}. ولشرحه بالتفصيل صفحة بصفحة، محتاجين تحميل ملف الدرس في المكتبة.`,
      board: {
        title: effectiveQuery,
        subtitle: `${subject.name} • الخطة الرسمية 2026/2027`,
        bullets: [
          `موجود في الوحدة الرسمية: ${unitHit}`,
          indexedFilesCount === 0
            ? 'لا توجد ملفات مرفوعة للمادة حالياً على جهازك.'
            : 'النص التفصيلي للدرس مش موجود في الملفات المحملة حالياً.',
          'اضغط أيقونة البحث أعلى الشاشة أو حمّل المادة من «موادي وتحميلها بدون نت».',
        ],
        sourceNote: 'تطابق مع فهرس الوحدات الرسمي',
        inCurriculum: false,
      },
      nextCursor: currentCursor,
    };
  }

  // Honest "NOT FOUND" reply (ZERO hallucination!)
  return {
    spokenText:
      indexedFilesCount === 0
        ? `مفيش ملفات محملة لمادة ${subject.name} حالياً يا ${studentName}، فمش هقدر أخترع شرح من عندي. حمّل المادة من شاشة «موادي وتحميلها بدون نت» وبعدين اسألني عن «${effectiveQuery}».`
        : `الكلمة أو السؤال «${effectiveQuery}» مش موجود في الملفات المحملة لمادة ${subject.name} حالياً. جرّب كلمة تانية زي اسم الوحدة أو الدرس، أو اضغط «كملي» لتصفح الصفحات المتاحة.`,
    board: {
      title: `بحث: ${effectiveQuery}`,
      subtitle: `${subject.name} • غير موجود في المحمل`,
      bullets: [
        indexedFilesCount === 0
          ? `لا توجد ملفات محملة لمادة ${subject.name} على جهازك حالياً.`
          : `الكلمة «${effectiveQuery}» مش موجودة في الـ ${indexedFilesCount} ملف المحملين لمادة ${subject.name}.`,
        'الأستاذة سونيا لا تخترع أي معلومة خارج ملفات المنهج.',
        'اكتب «كملي» لتصفح الدروس المحملة أو استخدم أيقونة البحث بالأعلى.',
      ],
      sourceNote: `${subject.name} • بحث محلي بدون نت`,
      inCurriculum: false,
    },
    nextCursor: currentCursor,
  };
}
