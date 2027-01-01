import {
  SubjectInfo,
  SubjectId,
  SubjectProgress,
  EducationStage,
  EducationGrade,
  CurriculumFileType,
} from '../types';

export const ALL_EGYPTIAN_STAGES: EducationStage[] = [
  'المرحلة الابتدائية',
  'المرحلة الإعدادية',
  'المرحلة الثانوية',
];

export const ALL_EGYPTIAN_GRADES: Array<{ grade: EducationGrade; stage: EducationStage }> = [
  { grade: 'الصف الأول الابتدائي', stage: 'المرحلة الابتدائية' },
  { grade: 'الصف الثاني الابتدائي', stage: 'المرحلة الابتدائية' },
  { grade: 'الصف الثالث الابتدائي', stage: 'المرحلة الابتدائية' },
  { grade: 'الصف الرابع الابتدائي', stage: 'المرحلة الابتدائية' },
  { grade: 'الصف الخامس الابتدائي', stage: 'المرحلة الابتدائية' },
  { grade: 'الصف السادس الابتدائي', stage: 'المرحلة الابتدائية' },
  { grade: 'الصف الأول الإعدادي', stage: 'المرحلة الإعدادية' },
  { grade: 'الصف الثاني الإعدادي', stage: 'المرحلة الإعدادية' },
  { grade: 'الصف الثالث الإعدادي', stage: 'المرحلة الإعدادية' },
  { grade: 'الصف الأول الثانوي', stage: 'المرحلة الثانوية' },
  { grade: 'الصف الثاني الثانوي', stage: 'المرحلة الثانوية' },
  { grade: 'الصف الثالث الثانوي', stage: 'المرحلة الثانوية' },
];

export function getStageForGrade(grade: EducationGrade): EducationStage {
  const found = ALL_EGYPTIAN_GRADES.find((g) => g.grade === grade);
  return found ? found.stage : 'المرحلة الإعدادية';
}

export const MARKET_SERIES = [
  'كتاب الوزارة',
  'الأستاذ',
  'الامتحان',
  'المعاصر',
  'الأضواء',
  'الشاطر',
  'المتفوق',
  'الإنقاذ',
  'سلاح التلميذ',
  'قطر الندى',
  'بكار',
  'مذكرات المدرسين',
] as const;

export const LIBRARY_FILE_TYPES: CurriculumFileType[] = [
  'كتاب الوزارة',
  'كتاب خارجي',
  'ملحق كتاب خارجي',
  'مذكرات',
  'ملخصات',
  'بنك أسئلة',
  'امتحانات بالإجابات',
  'مراجعات نهائية',
];

export const FILE_TYPES = [
  'كتاب الوزارة',
  'كتاب خارجي',
  'ملحق كتاب خارجي',
  'مذكرات',
  'ملخصات',
  'بنك أسئلة',
  'امتحانات بالإجابات',
  'مراجعات نهائية',
] as const;

export function normalizeCanonicalFileType(fileType: string): CurriculumFileType {
  const t = (fileType || '').trim();
  if (t === 'ملحق كتاب خارجي' || (t.includes('ملحق') && !t.includes('وزارة'))) return 'ملحق كتاب خارجي';
  if (t === 'مذكرة شرح' || t === 'مذكرات') return 'مذكرات';
  if (t === 'مراجعة نهائية' || t === 'مراجعات نهائية') return 'مراجعات نهائية';
  if (t === 'نموذج امتحان' || t === 'امتحانات بالإجابات') return 'امتحانات بالإجابات';
  if (t === 'كتاب الوزارة') return 'كتاب الوزارة';
  if (t === 'كتاب خارجي') return 'كتاب خارجي';
  if (t === 'ملخصات') return 'ملخصات';
  if (t === 'بنك أسئلة') return 'بنك أسئلة';
  return 'مذكرات';
}

export function areEquivalentFileTypes(a: string, b: string): boolean {
  if (a.trim() === b.trim()) return true;
  return normalizeCanonicalFileType(a) === normalizeCanonicalFileType(b);
}

// Strictly 8 subjects for 2nd Prep Egyptian Government Arabic (2026/2027)
// No languages schools, experimental, private, Azhari, or French.
export const GOVERNMENT_SUBJECTS: SubjectInfo[] = [
  {
    id: 'arabic',
    name: 'اللغة العربية',
    shortGlyph: 'ع',
    colorClass: 'text-[#0b5ec9]',
    badgeBg: 'bg-[#0b5ec9]',
    term1Units: [
      'الوحدة الأولى: القراءة والنصوص (نصائح غالية)',
      'الوحدة الثانية: عهد الطفولة وملك حفني ناصف',
      'الوحدة الثالثة: النحو (المعرب والمبني - النعت - العطف - الحال)',
      'قصة كفاح شعب مصر (الفصول 1 - 6)',
    ],
    term2Units: [
      'الوحدة الأولى: القراءة والنصوص (الخلق كنز لا يفنى)',
      'الوحدة الثانية: عالم من ذهب - اختراعات عربية',
      'الوحدة الثالثة: النحو (التمييز - كم الاستفهامية والخبرية - المجرد والمزيد)',
      'قصة كفاح شعب مصر (الفصول 7 - 13)',
    ],
  },
  {
    id: 'math',
    name: 'الرياضيات',
    shortGlyph: '±',
    colorClass: 'text-[#e06a00]',
    badgeBg: 'bg-[#e06a00]',
    term1Units: [
      'الجبر: الأعداد الحقيقية والجذور التربيعية والتكعيبية',
      'الجبر: الفترات والعمليات عليها والعلاقات والدوال الخطية',
      'الهندسة: متوسطات المثلث والمثلث المتساوي الساقين',
      'الهندسة: التباين ومقارنة أطوال أضلاع المثلث وزواياه',
    ],
    term2Units: [
      'الجبر: التحليل (الثلاثي - الفرق بين مربعين - مجموع وفرق مكعبين)',
      'الجبر: القوى الصحيحة غير السالبة والسالبة والمعادلات الأسية',
      'الهندسة: تساوي مساحتي متوازي أضلاع ومثلثين',
      'الهندسة: التشابه وعكس نظرية فيثاغورس وإقليدس',
    ],
  },
  {
    id: 'science',
    name: 'العلوم',
    shortGlyph: 'عـ',
    colorClass: 'text-[#0d8b56]',
    badgeBg: 'bg-[#0d8b56]',
    term1Units: [
      'الوحدة الأولى: دورية العناصر وخواصها (مندليف وموزلي والجدول الحديث)',
      'الوحدة الأولى: تدرج خواص العناصر والماء والمركبات',
      'الوحدة الثانية: طبقات الغلاف الجوي وتآكل طبقة الأوزون والاحترار العالمي',
      'الوحدة الثالثة: الحفريات وحماية الأنواع من الانقراض',
    ],
    term2Units: [
      'الوحدة الأولى: الحركة الدورية (الاهتزازية والموجية)',
      'الوحدة الثانية: الصوت والضوء (خصائص الموجات الصوتية وانعكاس وانكسار الضوء)',
      'الوحدة الثالثة: التكاثر واستمرار النوع في النبات والإنسان',
    ],
  },
  {
    id: 'social',
    name: 'الدراسات الاجتماعية',
    shortGlyph: 'ج',
    colorClass: 'text-[#b55a07]',
    badgeBg: 'bg-[#b55a07]',
    term1Units: [
      'جغرافيا: وطننا العربي (الموقع والمساحة والتضاريس والمناخ)',
      'جغرافيا: سكان وطننا العربي وتوزيعهم وخصائصهم',
      'تاريخ: أحوال شبه الجزيرة العربية ومولد وبعثة النبي ﷺ',
      'تاريخ: الهجرة وبناء الدولة الإسلامية والغزوات والخلفاء الراشدون',
    ],
    term2Units: [
      'جغرافيا: خيرات وطننا العربي (الزراعة والثروة الحيوانية والمعادن والصناعة والسياحة)',
      'تاريخ: الدولة الأموية والدولة العباسية',
      'تاريخ: الدولة الفاطمية والأيوبية والمملوكية وروائع الحضارة الإسلامية',
    ],
  },
  {
    id: 'english',
    name: 'اللغة الإنجليزية',
    shortGlyph: 'E',
    colorClass: 'text-[#6c3bb8]',
    badgeBg: 'bg-[#6c3bb8]',
    term1Units: [
      'Unit 1: Coming home',
      'Unit 2: How are you feeling?',
      'Unit 3: Great jobs',
      'Unit 4: Into the past',
      'Unit 5: Helping you, helping me',
      'Unit 6: Different environments',
    ],
    term2Units: [
      'Unit 7: Technology and the future',
      'Unit 8: You are what you eat',
      'Unit 9: Watch, listen and make',
      'Unit 10: We are what we wear',
      'Unit 11: The future of our planet',
      'Unit 12: Languages and learning',
    ],
  },
  {
    id: 'religion',
    name: 'التربية الدينية',
    shortGlyph: 'د',
    colorClass: 'text-[#0a6d49]',
    badgeBg: 'bg-[#0a6d49]',
    term1Units: [
      'القرآن الكريم: سورة الفرقان والتجويد وأحكام المد',
      'العقيدة: مفهوم الدين والتوحيد ونعم الله',
      'العبادات: الطهارة والصلاة وأهمية الجماعة',
      'السيرة والشخصيات: غزوتا بدر وأحد وأسامة بن زيد',
    ],
    term2Units: [
      'القرآن الكريم: تكملة سورة الفرقان',
      'العقيدة: الإيمان بالله ورسله وملائكته',
      'العبادات: مفهوم العبادة والعمل والإتقان',
      'السيرة والشخصيات: الخندق وفتح مكة وخالد بن الوليد',
    ],
  },
  {
    id: 'art',
    name: 'التربية الفنية',
    shortGlyph: 'ف',
    colorClass: 'text-[#c0366c]',
    badgeBg: 'bg-[#c0366c]',
    term1Units: [
      'الثقافة الفنية: الفن الإسلامي والزخرفة الهندسية والنباتية',
      'التعبير الفني: التكوين والظل والنور وتدرجات الألوان',
      'التصميم الفني والأشغال الفنية',
    ],
    term2Units: [
      'الثقافة الفنية: الفن الشعبي وتراث المحافظات المصرية',
      'الأشغال الفنية والتشكيل بالورق والمعادن والطين',
      'الخط العربي والزخارف التراثية',
    ],
  },
  {
    id: 'ict',
    name: 'الحاسب الآلي',
    shortGlyph: '💻',
    colorClass: 'text-[#0f5c8a]',
    badgeBg: 'bg-[#0f5c8a]',
    term1Units: [
      'الوحدة الأولى: مواقع الويب (صفحة الويب الثابتة والتفاعلية ومراحل التصميم)',
      'الوحدة الثانية: إنشاء ومعالجة ملفات الصوت والفيديو',
      'الوحدة الثالثة: إنشاء صفحات ويب بلغة HTML (النصوص والصور والروابط)',
    ],
    term2Units: [
      'الوحدة الأولى: تصميم موقع باستخدام لغة JavaScript',
      'الوحدة الثانية: التعامل مع الأحداث والدوال والتحقق من صحة البيانات',
      'الوحدة الثالثة: الأمان على الإنترنت وحماية البيانات الشخصية',
    ],
  },
];

export const PRONUNCIATION_SENTENCES = [
  'الْعِلْمُ نُورٌ يُضِيءُ طَرِيقَ الْإِنْسَانِ وَيَرْفَعُ شَأْنَ الْأَوْطَانِ.',
  'مَنْ جَدَّ وَجَدَ، وَمَنْ سَارَ عَلَى الدَّرْبِ وَصَلَ بِإِذْنِ اللَّهِ.',
  'مِصْرُ بَلَدُ الْحَضَارَةِ وَالتَّارِيخِ، نَحْمِيهَا بِالْعِلْمِ وَالْعَمَلِ وَالْإِخْلَاصِ.',
];

// Complete 2nd Prep Egyptian Government Arabic (2026/2027) automated download/index checklist
export interface CurriculumPlanSlot {
  id: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  series: string;
  unit: string;
  lesson: string;
  label: string;
  fileType: 'كتاب الوزارة' | 'مذكرة شرح' | 'مراجعة نهائية' | 'بنك أسئلة' | 'نموذج امتحان';
  staticOfficialUrl?: string;
}

// Fixed official MOE URLs saved directly in curriculum config (never triggers fresh search per book)
export const MINISTRY_STATIC_URLS: Record<string, string> = {
  arabic_term1: 'https://elearning.moe.gov.eg/',
  arabic_term2: 'https://elearning.moe.gov.eg/',
  math_term1: 'https://elearning.moe.gov.eg/',
  math_term2: 'https://elearning.moe.gov.eg/',
  science_term1: 'https://elearning.moe.gov.eg/',
  science_term2: 'https://elearning.moe.gov.eg/',
  social_term1: 'https://elearning.moe.gov.eg/',
  social_term2: 'https://elearning.moe.gov.eg/',
  english_term1: 'https://elearning.moe.gov.eg/',
  english_term2: 'https://elearning.moe.gov.eg/',
  religion_term1: 'https://elearning.moe.gov.eg/',
  religion_term2: 'https://elearning.moe.gov.eg/',
  art_term1: 'https://elearning.moe.gov.eg/',
  art_term2: 'https://elearning.moe.gov.eg/',
  ict_term1: 'https://elearning.moe.gov.eg/',
  ict_term2: 'https://elearning.moe.gov.eg/',
};

const COMMERCIAL_SERIES_BY_SUBJECT: Partial<Record<SubjectId, string[]>> = {
  arabic: ['الأستاذ', 'الأضواء', 'الامتحان', 'الشاطر'],
  math: ['المعاصر', 'الأضواء', 'الشاطر'],
  science: ['الامتحان', 'الأضواء', 'الشاطر'],
  social: ['الامتحان', 'الأضواء', 'الأستاذ'],
  english: ['المعاصر', 'الأضواء'],
};

const SERIES_ASCII_SLUG: Record<string, string> = {
  'الأستاذ': 'alostaz',
  'الامتحان': 'elemtehan',
  'المعاصر': 'elmoasser',
  'الأضواء': 'eladwaa',
  'الشاطر': 'elshater',
  'المتفوق': 'elmotafawik',
  'الإنقاذ': 'elinqaz',
};

export function toFirestoreSlotDocId(slotId: string): string {
  let out = slotId;
  for (const [ar, slug] of Object.entries(SERIES_ASCII_SLUG)) {
    out = out.replace(ar, slug);
  }
  return out
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
}

export const CURRICULUM_PLAN_SLOTS: CurriculumPlanSlot[] = GOVERNMENT_SUBJECTS.flatMap((sub) => {
  const slots: CurriculumPlanSlot[] = [];

  for (const term of ['term1', 'term2'] as const) {
    const termArabic = term === 'term1' ? 'الترم الأول' : 'الترم الثاني';
    const firstUnit = (term === 'term1' ? sub.term1Units[0] : sub.term2Units[0]) || 'الوحدة الأولى';

    // 1. Official Ministry Book (uses fixed static official URL — no repeated Google search)
    slots.push({
      id: `${sub.id}_${term}_ministry`,
      subjectId: sub.id,
      term,
      series: 'كتاب الوزارة',
      unit: firstUnit,
      lesson: 'الكتاب المدرسي الكامل',
      label: `كتاب الوزارة — ${sub.name} (${termArabic} 2026/2027)`,
      fileType: 'كتاب الوزارة',
      staticOfficialUrl: MINISTRY_STATIC_URLS[`${sub.id}_${term}`] || 'https://elearning.moe.gov.eg/',
    });

    // 2. Teacher notes / explanation summary
    slots.push({
      id: `${sub.id}_${term}_notes`,
      subjectId: sub.id,
      term,
      series: 'مذكرات المدرسين',
      unit: firstUnit,
      lesson: 'شرح وتلخيص شامل',
      label: `مذكرات المدرسين — ${sub.name} (${termArabic})`,
      fileType: 'مذكرة شرح',
    });

    // 3. Final revision & summary
    slots.push({
      id: `${sub.id}_${term}_revision`,
      subjectId: sub.id,
      term,
      series: 'مذكرات المدرسين',
      unit: 'المراجعة العامة',
      lesson: 'ملخص ومراجعة نهائية',
      label: `ملخص ومراجعة نهائية — ${sub.name} (${termArabic})`,
      fileType: 'مراجعة نهائية',
    });

    // 4. Question bank
    slots.push({
      id: `${sub.id}_${term}_bank`,
      subjectId: sub.id,
      term,
      series: 'مذكرات المدرسين',
      unit: 'بنك الأسئلة',
      lesson: 'تدريبات وأسئلة متنوعة',
      label: `بنك أسئلة — ${sub.name} (${termArabic})`,
      fileType: 'بنك أسئلة',
    });

    // 5. Solved Exam Models
    slots.push({
      id: `${sub.id}_${term}_exam`,
      subjectId: sub.id,
      term,
      series: 'مذكرات المدرسين',
      unit: 'نماذج الامتحانات',
      lesson: 'نماذج امتحانات بالإجابات',
      label: `نماذج امتحانات بالإجابات — ${sub.name} (${termArabic})`,
      fileType: 'نموذج امتحان',
    });

    // 6. External commercial series tracked explicitly for honest reporting (manual upload only)
    for (const ser of COMMERCIAL_SERIES_BY_SUBJECT[sub.id] || []) {
      slots.push({
        id: `${sub.id}_${term}_ser_${ser}`,
        subjectId: sub.id,
        term,
        series: ser,
        unit: firstUnit,
        lesson: 'كتاب خارجي ومراجعة',
        label: `كتاب ${ser} — ${sub.name} (${termArabic} 2026/2027)`,
        fileType: 'مذكرة شرح',
      });
    }
  }

  return slots;
});

export const COMMERCIAL_SERIES_SET = new Set<string>([
  'الأستاذ',
  'الامتحان',
  'المعاصر',
  'الأضواء',
  'سلاح التلميذ',
  'قطر الندى',
  'الشاطر',
  'المتفوق',
  'الإنقاذ',
  'بكار',
]);

export function getSlotDedupeKey(slot: {
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  fileType: string;
  series: string;
}): string {
  return `${slot.subjectId}::${slot.term}::${slot.fileType.trim()}::${slot.series.trim()}`;
}

export function isSlotFulfilled(
  slot: CurriculumPlanSlot,
  files: Array<{
    subjectId: SubjectId;
    term: 'term1' | 'term2' | 'unknown';
    fileType: string;
    series: string;
    grade?: string;
    needsReview?: boolean;
  }>
): boolean {
  const targetKey = getSlotDedupeKey(slot);
  return files.some((f) => {
    if (f.needsReview) return false;
    if (f.term !== 'term1' && f.term !== 'term2') return false;
    if (f.grade && f.grade !== 'الصف الثاني الإعدادي') return false;
    const fChecked = { ...f, term: f.term as 'term1' | 'term2' };
    if (getSlotDedupeKey(fChecked) === targetKey) return true;
    if (
      !COMMERCIAL_SERIES_SET.has(slot.series.trim()) &&
      !COMMERCIAL_SERIES_SET.has((f.series || '').trim()) &&
      f.subjectId === slot.subjectId &&
      f.term === slot.term &&
      areEquivalentFileTypes(f.fileType, slot.fileType)
    ) {
      return true;
    }
    if (
      COMMERCIAL_SERIES_SET.has(slot.series.trim()) &&
      f.series.trim() === slot.series.trim() &&
      f.subjectId === slot.subjectId &&
      f.term === slot.term &&
      f.fileType !== 'ملحق كتاب خارجي'
    ) {
      return true;
    }
    return false;
  });
}

export function createInitialProgress(): Record<SubjectId, SubjectProgress> {
  const result = {} as Record<SubjectId, SubjectProgress>;
  for (const sub of GOVERNMENT_SUBJECTS) {
    result[sub.id] = {
      subjectId: sub.id,
      percent: 0,
      lastTopic: 'اضغط لبدء الشرح مع الأستاذة سونيا',
      lessonsCompleted: 0,
    };
  }
  return result;
}

export function getSubjectById(id: SubjectId): SubjectInfo {
  return GOVERNMENT_SUBJECTS.find((s) => s.id === id) || GOVERNMENT_SUBJECTS[0];
}
