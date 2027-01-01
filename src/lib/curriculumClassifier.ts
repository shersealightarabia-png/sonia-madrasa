import {
  CurriculumFileType,
  EducationGrade,
  EducationStage,
  LibraryScopeTag,
  SubjectId,
} from '../types';
import {
  ALL_EGYPTIAN_GRADES,
  getStageForGrade,
  getSubjectById,
  normalizeCanonicalFileType,
} from '../data/curriculumData';

export interface ClassificationResult {
  stage: EducationStage;
  grade: EducationGrade;
  subjectId: SubjectId;
  subjectName: string;
  term: 'term1' | 'term2';
  fileType: CurriculumFileType;
  series: string;
  year: string;
  scopeTag: LibraryScopeTag;
  confidence: number;
  needsReview: boolean;
  reviewReason: string;
}

export function normalizeArabicClassifierText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/[ئى]/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsTokenKeyword(haystack: string, rawKeyword: string): boolean {
  const nk = normalizeArabicClassifierText(rawKeyword);
  if (!nk) return false;
  // Short alphanumeric Egyptian abbreviations (like "2ع", "1ب", "t1") must match full space-delimited tokens
  if (nk.length <= 4 && /\d/.test(nk)) {
    return ` ${haystack} `.includes(` ${nk} `);
  }
  return haystack.includes(nk);
}

const GRADE_RULES: Array<{ grade: EducationGrade; keywords: string[] }> = [
  {
    grade: 'الصف الأول الابتدائي',
    keywords: ['اولي ابتدائي', 'الاول الابتدائي', 'الصف الاول الابتدائى', '1 ابتدائي', '1ب', '1 ب', 'اولى ب', 'prim 1', 'primary 1', 'grade 1'],
  },
  {
    grade: 'الصف الثاني الابتدائي',
    keywords: ['تانية ابتدائي', 'ثانية ابتدائي', 'الثاني الابتدائي', '2 ابتدائي', '2ب', '2 ب', 'تانية ب', 'prim 2', 'primary 2', 'grade 2'],
  },
  {
    grade: 'الصف الثالث الابتدائي',
    keywords: ['تالتة ابتدائي', 'ثالثة ابتدائي', 'الثالث الابتدائي', '3 ابتدائي', '3ب', '3 ب', 'تالتة ب', 'prim 3', 'primary 3', 'grade 3'],
  },
  {
    grade: 'الصف الرابع الابتدائي',
    keywords: ['رابعة ابتدائي', 'الرابع الابتدائي', '4 ابتدائي', '4ب', '4 ب', 'رابعة ب', 'prim 4', 'primary 4', 'grade 4'],
  },
  {
    grade: 'الصف الخامس الابتدائي',
    keywords: ['خامسة ابتدائي', 'الخامس الابتدائي', '5 ابتدائي', '5ب', '5 ب', 'خامسة ب', 'prim 5', 'primary 5', 'grade 5'],
  },
  {
    grade: 'الصف السادس الابتدائي',
    keywords: ['سادسة ابتدائي', 'السادس الابتدائي', '6 ابتدائي', '6ب', '6 ب', 'سادسة ب', 'prim 6', 'primary 6', 'grade 6'],
  },
  {
    grade: 'الصف الأول الإعدادي',
    keywords: ['اولي اعدادي', 'الاول الاعدادي', '1 اعدادي', '1ع', '1 ع', 'اولي ع', 'prep 1', 'prep1', '1st prep', 'grade 7'],
  },
  {
    grade: 'الصف الثاني الإعدادي',
    keywords: ['تانية اعدادي', 'ثانية اعدادي', 'الثاني الاعدادي', '2 اعدادي', '2ع', '2 ع', 'تانية ع', 'ثانية ع', 'prep 2', 'prep2', '2nd prep', 'grade 8'],
  },
  {
    grade: 'الصف الثالث الإعدادي',
    keywords: ['تالتة اعدادي', 'ثالثة اعدادي', 'الثالث الاعدادي', 'الشهاده الاعداديه', '3 اعدادي', '3ع', '3 ع', 'تالتة ع', 'ثالثة ع', 'prep 3', 'prep3', '3rd prep', 'grade 9'],
  },
  {
    grade: 'الصف الأول الثانوي',
    keywords: ['اولي ثانوي', 'الاول الثانوي', '1 ثانوي', '1ث', '1 ث', 'اولي ث', 'sec 1', '1st sec', 'grade 10'],
  },
  {
    grade: 'الصف الثاني الثانوي',
    keywords: ['تانية ثانوي', 'ثانية ثانوي', 'الثاني الثانوي', '2 ثانوي', '2ث', '2 ث', 'تانية ث', 'ثانية ث', 'sec 2', '2nd sec', 'grade 11'],
  },
  {
    grade: 'الصف الثالث الثانوي',
    keywords: ['تالتة ثانوي', 'ثالثة ثانوي', 'الثالث الثانوي', 'الثانويه العامه', '3 ثانوي', '3ث', '3 ث', 'تالتة ث', 'ثالثة ث', 'sec 3', '3rd sec', 'grade 12'],
  },
];

const SUBJECT_RULES: Array<{
  subjectId: SubjectId;
  customName?: string;
  keywords: string[];
}> = [
  { subjectId: 'arabic', keywords: ['لغه عربيه', 'عربي', 'نحو', 'بلاغه', 'ادب', 'نصوص', 'قراءه', 'قصه', 'arabic'] },
  { subjectId: 'math', keywords: ['رياضيات', 'جبر', 'هندسه', 'حساب مثلثات', 'تفاضل', 'تكامل', 'استاتيكا', 'ديناميكا', 'حساب', 'math', 'algebra', 'geometry'] },
  { subjectId: 'science', customName: 'الفيزياء', keywords: ['فيزياء', 'physics'] },
  { subjectId: 'science', customName: 'الكيمياء', keywords: ['كيمياء', 'chemistry'] },
  { subjectId: 'science', customName: 'الأحياء', keywords: ['احياء', 'biology'] },
  { subjectId: 'science', keywords: ['علوم', 'ديسكفري', 'متعدد التخصصات', 'science'] },
  { subjectId: 'social', customName: 'التاريخ', keywords: ['تاريخ', 'history'] },
  { subjectId: 'social', customName: 'الجغرافيا', keywords: ['جغرافيا', 'geography'] },
  { subjectId: 'social', keywords: ['دراسات', 'دراسات اجتماعيه', 'وطننا العربي', 'فلسفه', 'علم نفس', 'social'] },
  { subjectId: 'english', keywords: ['انجليزي', 'لغه انجليزيه', 'english', 'hello', 'new hello', 'connect'] },
  { subjectId: 'religion', keywords: ['دين', 'تربيه دينيه', 'دين اسلامي', 'الاسلاميه', 'القران', 'الفرقان', 'مسيحيه', 'religion'] },
  { subjectId: 'art', keywords: ['فنيه', 'تربيه فنيه', 'رسم', 'تذوق فني', 'art'] },
  { subjectId: 'ict', keywords: ['حاسب', 'حاسب الي', 'كمبيوتر', 'تكنولوجيا المعلومات', 'ict', 'html', 'javascript'] },
];

const FILE_TYPE_RULES: Array<{ fileType: CurriculumFileType; keywords: string[] }> = [
  {
    fileType: 'كتاب الوزارة',
    keywords: ['كتاب الوزاره', 'كتاب المدرسه', 'الكتاب المدرسي', 'وزارة التربيه', 'التعليم الالكتروني', 'ministry'],
  },
  {
    fileType: 'مراجعات نهائية',
    keywords: ['مراجعه نهائيه', 'ليله الامتحان', 'مراجعة نهائية', 'مراجعه عامه', 'final review', 'revision'],
  },
  {
    fileType: 'بنك أسئلة',
    keywords: ['بنك اسئله', 'اسئله واجوبه', 'سؤال وجواب', 'تدريبات', 'تمارين', 'question bank'],
  },
  {
    fileType: 'امتحانات بالإجابات',
    keywords: ['امتحانات', 'نماذج امتحانات', 'نموذج امتحان', 'امتحان متوقع', 'محافظات', 'بالاجابات', 'نموذج اجابه', 'exams', 'exam'],
  },
  {
    fileType: 'ملخصات',
    keywords: ['ملخص', 'ملخصات', 'تلخيص', 'خلاصه', 'summary'],
  },
  {
    fileType: 'كتاب خارجي',
    keywords: ['الاضواء', 'الامتحان', 'المعاصر', 'سلاح التلميذ', 'قطر الندى', 'الشاطر', 'الاستاذ', 'المتفوق', 'الانقاذ', 'بكار', 'كتاب خارجي', 'ملحق'],
  },
  {
    fileType: 'مذكرات',
    keywords: ['مذكره', 'مذكرات', 'ملزمه', 'شرح', 'notes'],
  },
];

const SERIES_RULES: Array<{ series: string; keywords: string[] }> = [
  { series: 'كتاب الوزارة', keywords: ['كتاب الوزاره', 'كتاب المدرسه', 'الكتاب المدرسي', 'وزارة التربيه'] },
  { series: 'المعاصر', keywords: ['المعاصر', 'elmoasser'] },
  { series: 'الامتحان', keywords: ['الامتحان', 'elemtehan'] },
  { series: 'الأضواء', keywords: ['الاضواء', 'eladwaa'] },
  { series: 'سلاح التلميذ', keywords: ['سلاح التلميذ'] },
  { series: 'قطر الندى', keywords: ['قطر الندى'] },
  { series: 'الشاطر', keywords: ['الشاطر'] },
  { series: 'الأستاذ', keywords: ['الاستاذ'] },
  { series: 'المتفوق', keywords: ['المتفوق'] },
  { series: 'الإنقاذ', keywords: ['الانقاذ'] },
  { series: 'بكار', keywords: ['بكار'] },
];

const TERM1_KEYWORDS = [
  'ترم اول', 'الترم الاول', 'تيرم اول', 'ترم 1', 'تيرم 1', 'ت1',
  'فصل دراسي اول', 'الفصل الاول', 'نصف العام', 'ملحق 1', 'جزء 1', 'ج1',
  'term 1', 'term1', 't1',
].map(normalizeArabicClassifierText);

const TERM2_KEYWORDS = [
  'ترم تاني', 'ترم ثاني', 'الترم التاني', 'الترم الثاني', 'تيرم تاني', 'تيرم ثاني', 'ترم 2', 'تيرم 2', 'ت2',
  'فصل دراسي ثاني', 'الفصل الثاني', 'اخر العام', 'ملحق 2', 'جزء 2', 'ج2',
  'term 2', 'term2', 't2',
].map(normalizeArabicClassifierText);

const AZHAR_ONLY_KEYWORDS = [
  'القطاع الازهري',
  'المعاهد الازهريه',
  'الازهر الشريف',
  'ازهري',
  'فقه شافعي',
  'فقه حنفي',
  'فقه مالكي',
  'اصول الدين',
  'ازهر',
].map(normalizeArabicClassifierText);

const SHARED_GENERAL_AZHAR_KEYWORDS = [
  'عام وازهر',
  'عام و ازهر',
  'مشترك عام وازهر',
  'للتعليم العام والازهري',
  'العام والازهر',
].map(normalizeArabicClassifierText);

const NON_GOV_ARABIC_KEYWORDS = [
  'مدارس اللغات',
  'لغات',
  'تجريبي',
  'languages',
  'experimental',
  'international',
  'igcse',
  'sat',
  'فرنساوي لغه اولي',
].map(normalizeArabicClassifierText);

export function classifyCurriculumFile(input: {
  fileName: string;
  extractedText: string;
  overrideStage?: EducationStage;
  overrideGrade?: EducationGrade;
  overrideSubjectId?: SubjectId;
  overrideTerm?: 'term1' | 'term2';
  overrideFileType?: CurriculumFileType;
  overrideSeries?: string;
  defaultGrade?: EducationGrade;
}): ClassificationResult {
  const cleanFileName = input.fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  const combinedNorm = normalizeArabicClassifierText(
    `${cleanFileName} ${(input.extractedText || '').slice(0, 12000)}`
  );

  // 1. Scope detection (Rule #5: Accept Public Arabic + Shared Public/Azhar; route Azhar-only & Languages to Review Queue)
  const isSharedPublicAzhar = SHARED_GENERAL_AZHAR_KEYWORDS.some((k) => combinedNorm.includes(k));
  const isAzharMentioned = AZHAR_ONLY_KEYWORDS.some((k) => combinedNorm.includes(k));
  const isNonGovArabic = NON_GOV_ARABIC_KEYWORDS.some((k) => combinedNorm.includes(k));

  let scopeTag: LibraryScopeTag = 'عام';
  if (isSharedPublicAzhar) {
    scopeTag = 'مشترك عام وأزهر';
  } else if (isAzharMentioned) {
    scopeTag = 'أزهري صرف';
  } else if (isNonGovArabic) {
    scopeTag = 'غير متوافق';
  }

  // 2. Grade & Stage detection
  let detectedGrade: EducationGrade | null = input.overrideGrade || null;
  if (!detectedGrade) {
    for (const rule of GRADE_RULES) {
      if (rule.keywords.some((k) => containsTokenKeyword(combinedNorm, k))) {
        detectedGrade = rule.grade;
        break;
      }
    }
  }
  const hasExplicitGrade = Boolean(detectedGrade);
  const grade: EducationGrade =
    detectedGrade || input.defaultGrade || 'الصف الثاني الإعدادي';
  const stage: EducationStage =
    input.overrideStage || getStageForGrade(grade);

  // Also ensure grade belongs to valid list
  const validGradeEntry = ALL_EGYPTIAN_GRADES.find((g) => g.grade === grade);
  const resolvedStage = validGradeEntry ? validGradeEntry.stage : stage;

  // 3. Subject detection
  let detectedSubjectId: SubjectId | null = input.overrideSubjectId || null;
  let detectedSubjectName = detectedSubjectId ? getSubjectById(detectedSubjectId).name : '';
  if (!detectedSubjectId) {
    let bestHits = 0;
    for (const rule of SUBJECT_RULES) {
      let hits = 0;
      for (const kw of rule.keywords) {
        const nk = normalizeArabicClassifierText(kw);
        if (nk && combinedNorm.includes(nk)) hits += 1;
      }
      if (hits > bestHits) {
        bestHits = hits;
        detectedSubjectId = rule.subjectId;
        detectedSubjectName = rule.customName || getSubjectById(rule.subjectId).name;
      }
    }
  }
  const hasExplicitSubject = Boolean(detectedSubjectId);
  const subjectId: SubjectId = detectedSubjectId || 'arabic';
  const subjectName = detectedSubjectName || getSubjectById(subjectId).name;

  // 4. Term detection
  const hasT1 = TERM1_KEYWORDS.some((k) => containsTokenKeyword(combinedNorm, k));
  const hasT2 = TERM2_KEYWORDS.some((k) => containsTokenKeyword(combinedNorm, k));
  let detectedTerm: 'term1' | 'term2' | null = input.overrideTerm || null;
  if (!detectedTerm) {
    if (hasT1 && !hasT2) detectedTerm = 'term1';
    else if (hasT2 && !hasT1) detectedTerm = 'term2';
  }
  const hasExplicitTerm = Boolean(detectedTerm);
  const term: 'term1' | 'term2' = detectedTerm || 'term1';

  // 5. Series & File Type detection
  let detectedSeries = input.overrideSeries || '';
  if (!detectedSeries) {
    for (const rule of SERIES_RULES) {
      if (rule.keywords.some((k) => combinedNorm.includes(normalizeArabicClassifierText(k)))) {
        detectedSeries = rule.series;
        break;
      }
    }
  }

  let detectedFileType: CurriculumFileType | null = input.overrideFileType
    ? normalizeCanonicalFileType(input.overrideFileType)
    : null;
  if (!detectedFileType) {
    for (const rule of FILE_TYPE_RULES) {
      if (rule.keywords.some((k) => combinedNorm.includes(normalizeArabicClassifierText(k)))) {
        detectedFileType = rule.fileType;
        break;
      }
    }
  }
  const hasExplicitType = Boolean(detectedFileType);
  const fileType: CurriculumFileType =
    detectedFileType ||
    (detectedSeries && detectedSeries !== 'كتاب الوزارة' ? 'كتاب خارجي' : 'مذكرات');
  const series =
    detectedSeries || (fileType === 'كتاب الوزارة' ? 'كتاب الوزارة' : 'مذكرات المدرسين');

  // 6. Academic Year detection
  const yearMatch = combinedNorm.match(/\b(202[4-9](?:\s*[/\- ]\s*202[5-9])?)\b/);
  const year = yearMatch ? yearMatch[1].replace(/\s+/g, '/') : '2026/2027';

  // 7. Confidence score (0..100) + Needs Review decision
  let confidence = 0;
  if (hasExplicitGrade) confidence += 30;
  else if (input.overrideGrade) confidence += 30;

  if (hasExplicitSubject) confidence += 30;
  if (hasExplicitTerm) confidence += 20;
  if (hasExplicitType || Boolean(detectedSeries)) confidence += 15;
  if ((input.extractedText || '').trim().length >= 50) confidence += 5;

  confidence = Math.min(100, Math.max(0, confidence));

  const reviewReasons: string[] = [];
  if (scopeTag === 'أزهري صرف') {
    reviewReasons.push('ملف أزهري صرف (النطاق الافتراضي: عام أو مشترك عام وأزهر)');
  } else if (scopeTag === 'غير متوافق') {
    reviewReasons.push('ملف لغات/تجريبي خارج نطاق الحكومي العربي');
  }
  if (!hasExplicitGrade && !input.overrideGrade) {
    reviewReasons.push('الصف الدراسي غير واضح من الاسم أو الصفحات الأولى');
  }
  if (!hasExplicitSubject && !input.overrideSubjectId) {
    reviewReasons.push('المادة غير واضحة من الاسم أو الصفحات الأولى');
  }
  if (!hasExplicitTerm && !input.overrideTerm) {
    reviewReasons.push('الترم (الأول/الثاني) غير محدد بوضوح');
  }

  const needsReview =
    scopeTag === 'أزهري صرف' ||
    scopeTag === 'غير متوافق' ||
    confidence < 70 ||
    (!hasExplicitSubject && !input.overrideSubjectId) ||
    (!hasExplicitGrade && !input.overrideGrade);

  return {
    stage: resolvedStage,
    grade,
    subjectId,
    subjectName,
    term,
    fileType,
    series,
    year,
    scopeTag,
    confidence,
    needsReview,
    reviewReason:
      reviewReasons.length > 0
        ? reviewReasons.join(' · ')
        : 'تصنيف آلي عالي الثقة ✓',
  };
}
