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
      spokenText: `أهلاً بك يا ${studentName} في حصة ${subject.name}. فاتحين الآن ${first.lesson} (${first.pageLabel}) من ملفات المنهج المحملة على جهازك. اكتب أو اسأل أي كلمة زي اسم الدرس وهشرحلك من الملف مباشرة.`,
      board: {
        title: first.lesson || `حصة ${subject.name}`,
        subtitle: `${subject.name} • ${first.fileTitle} • ${first.pageLabel}`,
        bullets: [
          `أهلاً بك يا ${studentName} في حصة ${subject.name}.`,
          ...previewLines.slice(0, 3),
          'اكتب أو اسأل بالمايك عن أي كلمة أو اكتب «كملي» للانتقال للصفحة التالية.',
        ].slice(0, 5),
        sourceNote: `المصدر: ${first.fileTitle} (${allPages.length} صفحة متاحة محلياً)`,
        inCurriculum: true,
      },
      nextCursor: 0,
    };
  }

  // No uploaded files yet — show the real verified 2nd Prep syllabus units honestly
  return {
    spokenText: `أهلاً بك يا ${studentName} في حصة ${subject.name}. لسه مفيش ملفات مرفوعة أو محملة للمادة دي، لكن تقدر تبدأ معايا بخطة الوحدات الرسمية للترم الأول وتكتب اسم أي وحدة أو تطلب من المعلمة تحميل ملفات المادة.`,
    board: {
      title: `خطة منهج ${subject.name}`,
      subtitle: `${subject.name} • الصف الثاني الإعدادي — حكومي عربي`,
      bullets: [
        `أهلاً بك يا ${studentName} في حصة ${subject.name}.`,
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
      spokenText: `اكتب أو قول سؤالك يا ${studentName} في مادة ${subject.name} وأنا هرد عليك فوراً من المنهج.`,
      board: currentBoard,
      nextCursor: currentCursor,
    };
  }

  // Friendly greetings
  if (/^(اهلا|السلام|سلام|ازيك|مرحبا|صباح|مساء)/.test(norm)) {
    return {
      spokenText: `أهلاً وسهلاً يا ${studentName}! منور حصة ${subject.name}. اكتبلي اسم الدرس أو الكلمة اللي عايز نشرحها، أو اكتب «كملي» عشان نبدأ أول صفحة محملة.`,
      board: {
        title: `أهلاً يا ${studentName}`,
        subtitle: `${subject.name} • حصة تفاعلية بالمتصفح`,
        bullets: [
          `منور حصة ${subject.name} يا بطل.`,
          allPages.length > 0
            ? `متاح حالياً ${allPages.length} صفحة مفهرسة من ملفات ${subject.name}.`
            : `لا توجد ملفات مرفوعة بعد لمادة ${subject.name} — متاح فهرس الوحدات الرسمية.`,
          'اكتب أي كلمة للبحث والشرح، أو اكتب «كملي» أو «سؤال».',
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
      spokenText: `العفو يا ${studentName}! شاطر جداً. تحب نكمل الصفحة اللي بعدها ولا عندك سؤال تاني؟`,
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
        spokenText: `نكمل يا ${studentName} من ${page.lesson}، ${page.pageLabel}: ${lines.slice(0, 3).join('. ')}`,
        board: {
          title: page.lesson || currentBoard.title,
          subtitle: `${subject.name} • ${page.fileTitle} • ${page.pageLabel}`,
          bullets: lines.length > 0 ? lines : [page.rawText.slice(0, 140)],
          trickQuestion: `سؤال سريع: لخّص الفكرة الأساسية من ${page.pageLabel} بكلماتك؟`,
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
      spokenText: `دي الوحدة التالية في منهج ${subject.name} الرسمي: ${unit}. لو عايز أشرحها صفحة بصفحة، اطلب من المعلمة رفع أو تحميل ملف المادة.`,
      board: {
        title: `الوحدة ${nextIdx + 1} — ${subject.name}`,
        subtitle: `${subject.name} • الخطة الرسمية 2026/2027`,
        bullets: [
          unit,
          'مفيش ملف نصي/PDF مرفوع للوحدة دي حالياً.',
          'بمجرد تحميل ملف المادة على جهازك هشرحه لك كلمة بكلمة بدون نت.',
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
        spokenText: `جاهز يا ${studentName}؟ سؤالي من ${page.lesson}، ${page.pageLabel}: إيه المعلومة المهمة اللي بتتكلم عنها الجملة دي: ${firstLine}؟`,
        board: {
          title: `سؤال سريع — ${page.pageLabel}`,
          subtitle: `${subject.name} • ${page.fileTitle}`,
          bullets: [
            `من درس: ${page.lesson}`,
            `النقطة: ${firstLine}`,
            'اكتب إجابتك هنا أو انطقها بالمايك.',
          ],
          trickQuestion: `اذكر أهم فكرة أو مثال من ${page.pageLabel}؟`,
          sourceNote: `${page.unit} — ${page.pageLabel}`,
          inCurriculum: true,
        },
        nextCursor: currentCursor,
      };
    }
    return {
      spokenText: `يا ${studentName}، لسه مفيش ملفات محملة لمادة ${subject.name} عشان أعملك سؤال دقيق منها بدون اختراع. حمّل المادة الأول أو افتح تبويب الامتحان بعد رفع الملف.`,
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
      spokenText: `لقيت «${effectiveQuery}» في ${top.lesson}، ${top.pageLabel} من ${top.fileTitle}. ${lines.slice(0, 3).join('. ')}.${extraPages}`,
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
        'المعلمة سونيا لا تخترع أي معلومة خارج ملفات المنهج.',
        'اكتب «كملي» لتصفح الدروس المحملة أو استخدم أيقونة البحث بالأعلى.',
      ],
      sourceNote: `${subject.name} • بحث محلي بدون نت`,
      inCurriculum: false,
    },
    nextCursor: currentCursor,
  };
}
