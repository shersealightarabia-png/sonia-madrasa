import {
  CurriculumFileType,
  EducationGrade,
  EducationStage,
  LibraryScopeTag,
  SubjectId,
} from '../types';
import {
  ALL_EGYPTIAN_GRADES,
  COMMERCIAL_SERIES_SET,
  getStageForGrade,
  getSubjectById,
  normalizeCanonicalFileType,
} from '../data/curriculumData';

export type ClassificationTerm = 'term1' | 'term2' | 'unknown';
export type SourceAgreement = 'high' | 'conflict' | 'incomplete';

export interface ServerExtractedSource {
  stage?: string;
  grade?: string;
  subjectId?: string;
  term?: string;
  fileType?: string;
  series?: string;
  year?: string;
  rawReadText?: string;
}

export interface ServerFirstPageClassificationResponse {
  ok: boolean;
  hasVisualRead?: boolean;
  fromCover?: ServerExtractedSource | null;
  fromFirstPage?: ServerExtractedSource | null;
  scopeTag?: LibraryScopeTag;
  pageOneSummary?: string;
  reasonArabic?: string;
}

export interface ClassificationResult {
  stage: EducationStage;
  grade: EducationGrade;
  subjectId: SubjectId;
  subjectName: string;
  term: ClassificationTerm;
  fileType: CurriculumFileType;
  series: string;
  year: string;
  scopeTag: LibraryScopeTag;
  confidence: number;
  needsReview: boolean;
  reviewReason: string;
  hasExplicitGrade: boolean;
  hasExplicitSubject: boolean;
  hasExplicitTerm: boolean;
  hasExplicitType: boolean;
  detectedSeries: string;
  missingFields: string[];
  sourceAgreement: SourceAgreement;
  pageOneSummary?: string;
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

function containsTokenKeyword(haystack: string, rawKeyword: string, forceWholeToken = false): boolean {
  const nk = normalizeArabicClassifierText(rawKeyword);
  if (!nk) return false;
  // Short alphanumeric Egyptian abbreviations (like "2ع", "1ب", "t1") or short roots (like "سلاح") match full tokens
  if (forceWholeToken || (nk.length <= 4 && /\d/.test(nk))) {
    return ` ${haystack} `.includes(` ${nk} `);
  }
  return haystack.includes(nk);
}

const VALID_GRADE_SET = new Set<string>(ALL_EGYPTIAN_GRADES.map((g) => g.grade));
const VALID_SUBJECT_SET = new Set<string>([
  'arabic',
  'math',
  'science',
  'social',
  'english',
  'religion',
  'art',
  'ict',
]);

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

const SERIES_RULES: Array<{ series: string; keywords: string[]; exactTokenKeywords?: string[] }> = [
  { series: 'كتاب الوزارة', keywords: ['كتاب الوزاره', 'كتاب المدرسه', 'الكتاب المدرسي', 'وزارة التربيه', 'التعليم الالكتروني', 'ministry'] },
  { series: 'المعاصر', keywords: ['المعاصر', 'elmoasser', 'moasser'] },
  { series: 'الامتحان', keywords: ['الامتحان', 'elemtehan', 'emtehan'] },
  { series: 'الأضواء', keywords: ['الاضواء', 'eladwaa', 'adwaa'] },
  { series: 'سلاح التلميذ', keywords: ['سلاح التلميذ', 'سلاح تلميذ', 'selah eltelmez', 'selah'], exactTokenKeywords: ['سلاح'] },
  { series: 'قطر الندى', keywords: ['قطر الندى', 'قطر ندى', 'qatr elnada'] },
  { series: 'الشاطر', keywords: ['الشاطر', 'elshater'] },
  { series: 'الأستاذ', keywords: ['الاستاذ', 'elostaz'] },
  { series: 'المتفوق', keywords: ['المتفوق', 'elmotafawok'] },
  { series: 'الإنقاذ', keywords: ['الانقاذ', 'elenqaz'] },
  { series: 'بكار', keywords: ['بكار', 'bakkar'] },
];

const SUPPLEMENT_KEYWORDS = [
  'ملحق',
  'كراسه تدريبات',
  'كراسه الامتحانات',
  'كراسه المراجعه',
  'كراسه التسميع',
  'supplement',
  'workbook',
].map(normalizeArabicClassifierText);

const FILE_TYPE_RULES: Array<{ fileType: CurriculumFileType; keywords: string[] }> = [
  {
    fileType: 'كتاب الوزارة',
    keywords: ['كتاب الوزاره', 'كتاب المدرسه', 'الكتاب المدرسي', 'وزارة التربيه', 'التعليم الالكتروني', 'ministry'],
  },
  {
    fileType: 'ملحق كتاب خارجي',
    keywords: ['ملحق', 'كراسه تدريبات', 'كراسه الامتحانات', 'كراسه المراجعه', 'supplement', 'workbook'],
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
    keywords: ['الاضواء', 'الامتحان', 'المعاصر', 'سلاح التلميذ', 'سلاح تلميذ', 'قطر الندى', 'الشاطر', 'الاستاذ', 'المتفوق', 'الانقاذ', 'بكار', 'كتاب خارجي'],
  },
  {
    fileType: 'مذكرات',
    keywords: ['مذكره', 'مذكرات', 'ملزمه', 'شرح', 'notes'],
  },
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

function isCommercialSeriesName(series: string): boolean {
  const clean = String(series || '').trim();
  if (!clean || clean === 'كتاب الوزارة' || clean === 'مذكرات المدرسين') return false;
  if (COMMERCIAL_SERIES_SET.has(clean)) return true;
  const norm = normalizeArabicClassifierText(clean);
  for (const s of COMMERCIAL_SERIES_SET) {
    if (norm === normalizeArabicClassifierText(s)) return true;
  }
  return false;
}

function enforceCommercialFileTypeRule(
  detectedType: CurriculumFileType | null,
  series: string,
  hasSupplementSignal: boolean
): CurriculumFileType {
  const isMinistry = series === 'كتاب الوزارة' || detectedType === 'كتاب الوزارة';
  if (hasSupplementSignal && !isMinistry) {
    return 'ملحق كتاب خارجي';
  }
  if (isCommercialSeriesName(series)) {
    if (detectedType === 'ملحق كتاب خارجي') return 'ملحق كتاب خارجي';
    return 'كتاب خارجي';
  }
  if (detectedType) {
    return normalizeCanonicalFileType(detectedType);
  }
  return 'مذكرات';
}

function termArabicLabel(t: ClassificationTerm): string {
  if (t === 'term1') return 'الترم الأول';
  if (t === 'term2') return 'الترم الثاني';
  return 'غير محدد';
}

export function classifyCurriculumFile(input: {
  fileName: string;
  extractedText: string;
  overrideStage?: EducationStage;
  overrideGrade?: EducationGrade;
  overrideSubjectId?: SubjectId;
  overrideTerm?: ClassificationTerm;
  overrideFileType?: CurriculumFileType;
  overrideSeries?: string;
  defaultGrade?: EducationGrade;
}): ClassificationResult {
  const cleanFileName = input.fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  const combinedNorm = normalizeArabicClassifierText(
    `${cleanFileName} ${(input.extractedText || '').slice(0, 12000)}`
  );

  // 1. Scope detection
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

  // 4. Term detection — NEVER guess term1 when missing!
  const hasT1 = TERM1_KEYWORDS.some((k) => containsTokenKeyword(combinedNorm, k));
  const hasT2 = TERM2_KEYWORDS.some((k) => containsTokenKeyword(combinedNorm, k));
  let detectedTerm: 'term1' | 'term2' | null =
    input.overrideTerm === 'term1' || input.overrideTerm === 'term2' ? input.overrideTerm : null;
  if (!detectedTerm) {
    if (hasT1 && !hasT2) detectedTerm = 'term1';
    else if (hasT2 && !hasT1) detectedTerm = 'term2';
  }
  const hasExplicitTerm = Boolean(detectedTerm);
  const term: ClassificationTerm = detectedTerm || 'unknown';

  // 5. Series & File Type detection (strict commercial series + supplement rules)
  let detectedSeries = input.overrideSeries && input.overrideSeries !== 'unknown' ? input.overrideSeries : '';
  if (!detectedSeries) {
    for (const rule of SERIES_RULES) {
      const matched =
        rule.keywords.some((k) => combinedNorm.includes(normalizeArabicClassifierText(k))) ||
        (rule.exactTokenKeywords || []).some((k) => containsTokenKeyword(combinedNorm, k, true));
      if (matched) {
        detectedSeries = rule.series;
        break;
      }
    }
  }

  const hasSupplementSignal = SUPPLEMENT_KEYWORDS.some((k) => combinedNorm.includes(k));
  let detectedFileType: CurriculumFileType | null = input.overrideFileType
    ? normalizeCanonicalFileType(input.overrideFileType)
    : null;
  if (!detectedFileType) {
    if (hasSupplementSignal && detectedSeries !== 'كتاب الوزارة') {
      detectedFileType = 'ملحق كتاب خارجي';
    } else if (isCommercialSeriesName(detectedSeries)) {
      detectedFileType = 'كتاب خارجي';
    } else {
      for (const rule of FILE_TYPE_RULES) {
        if (rule.keywords.some((k) => combinedNorm.includes(normalizeArabicClassifierText(k)))) {
          detectedFileType = rule.fileType;
          break;
        }
      }
    }
  }

  const fileType = enforceCommercialFileTypeRule(detectedFileType, detectedSeries, hasSupplementSignal);
  const hasExplicitType = Boolean(detectedFileType || isCommercialSeriesName(detectedSeries) || hasSupplementSignal);
  const series =
    detectedSeries || (fileType === 'كتاب الوزارة' ? 'كتاب الوزارة' : 'مذكرات المدرسين');

  // 6. Academic Year detection
  const yearMatch = combinedNorm.match(/\b(202[4-9](?:\s*[/\- ]\s*202[5-9])?)\b/);
  const year = yearMatch ? yearMatch[1].replace(/\s+/g, '/') : '2026/2027';

  // 7. Confidence score & missing fields (strict: missing term => needsReview!)
  let confidence = 0;
  if (hasExplicitGrade) confidence += 30;
  if (hasExplicitSubject) confidence += 30;
  if (hasExplicitTerm) confidence += 20;
  if (hasExplicitType || Boolean(detectedSeries)) confidence += 15;
  if ((input.extractedText || '').trim().length >= 50) confidence += 5;
  confidence = Math.min(100, Math.max(0, confidence));

  const missingFields: string[] = [];
  const reviewReasons: string[] = [];
  if (scopeTag === 'أزهري صرف') {
    reviewReasons.push('ملف أزهري صرف (النطاق الافتراضي: عام أو مشترك عام وأزهر)');
  } else if (scopeTag === 'غير متوافق') {
    reviewReasons.push('ملف لغات/تجريبي خارج نطاق الحكومي العربي');
  }
  if (!hasExplicitGrade) {
    missingFields.push('الصف الدراسي');
    reviewReasons.push('الصف الدراسي غير محدد');
  }
  if (!hasExplicitSubject) {
    missingFields.push('المادة');
    reviewReasons.push('المادة غير محددة');
  }
  if (!hasExplicitTerm) {
    missingFields.push('الترم (الأول/الثاني)');
    reviewReasons.push('الترم غير محدد (ممنوع التخمين)');
  }

  const needsReview =
    scopeTag === 'أزهري صرف' ||
    scopeTag === 'غير متوافق' ||
    !hasExplicitGrade ||
    !hasExplicitSubject ||
    !hasExplicitTerm ||
    confidence < 75;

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
    hasExplicitGrade,
    hasExplicitSubject,
    hasExplicitTerm,
    hasExplicitType,
    detectedSeries,
    missingFields,
    sourceAgreement: needsReview ? 'incomplete' : 'high',
  };
}

interface NormalizedPartialSource {
  sourceLabel: string;
  grade: EducationGrade | null;
  subjectId: SubjectId | null;
  term: 'term1' | 'term2' | null;
  fileType: CurriculumFileType | null;
  series: string;
  hasSupplement: boolean;
  year: string;
  rawReadText: string;
}

function normalizeServerSource(
  sourceLabel: string,
  src?: ServerExtractedSource | null
): NormalizedPartialSource | null {
  if (!src || typeof src !== 'object') return null;

  const rawGrade = String(src.grade || '').trim();
  const grade = VALID_GRADE_SET.has(rawGrade) ? (rawGrade as EducationGrade) : null;

  const rawSubject = String(src.subjectId || '').trim().toLowerCase();
  const subjectId = VALID_SUBJECT_SET.has(rawSubject) ? (rawSubject as SubjectId) : null;

  const rawTerm = String(src.term || '').trim().toLowerCase();
  const term = rawTerm === 'term1' ? 'term1' : rawTerm === 'term2' ? 'term2' : null;

  const rawSeriesStr = String(src.series || '').trim();
  let series = rawSeriesStr && rawSeriesStr !== 'unknown' ? rawSeriesStr : '';
  const rawTextNorm = normalizeArabicClassifierText(String(src.rawReadText || ''));

  if (!series && rawTextNorm) {
    for (const rule of SERIES_RULES) {
      const matched =
        rule.keywords.some((k) => rawTextNorm.includes(normalizeArabicClassifierText(k))) ||
        (rule.exactTokenKeywords || []).some((k) => containsTokenKeyword(rawTextNorm, k, true));
      if (matched) {
        series = rule.series;
        break;
      }
    }
  } else if (series) {
    const sNorm = normalizeArabicClassifierText(series);
    if (sNorm === 'سلاح' || sNorm === 'سلاح تلميذ') {
      series = 'سلاح التلميذ';
    }
  }

  const rawTypeStr = String(src.fileType || '').trim();
  const hasSupplement =
    rawTypeStr === 'ملحق كتاب خارجي' ||
    rawTypeStr.includes('ملحق') ||
    SUPPLEMENT_KEYWORDS.some((k) => rawTextNorm.includes(k));

  let fileType: CurriculumFileType | null = null;
  if (rawTypeStr && rawTypeStr !== 'unknown') {
    const allowedTypes = new Set<string>([
      'كتاب الوزارة',
      'كتاب خارجي',
      'ملحق كتاب خارجي',
      'مذكرات',
      'ملخصات',
      'بنك أسئلة',
      'امتحانات بالإجابات',
      'مراجعات نهائية',
      'مذكرة شرح',
      'مراجعة نهائية',
      'نموذج امتحان',
    ]);
    if (allowedTypes.has(rawTypeStr)) {
      fileType = normalizeCanonicalFileType(rawTypeStr as CurriculumFileType);
    } else if (rawTypeStr.includes('ملحق')) {
      fileType = 'ملحق كتاب خارجي';
    }
  }

  const rawYear = String(src.year || '').trim();
  const year = /\b202[4-9]\b/.test(rawYear) ? rawYear : '';

  const rawReadText =
    src.rawReadText && src.rawReadText !== 'unknown' ? String(src.rawReadText).trim().slice(0, 260) : '';

  return {
    sourceLabel,
    grade,
    subjectId,
    term,
    fileType,
    series,
    hasSupplement,
    year,
    rawReadText,
  };
}

function resolveFieldWithConflictCheck<T extends string>(
  label: string,
  candidates: Array<{ sourceLabel: string; value: T | null }>,
  formatValue: (v: T) => string
): { value: T | null; conflictReason: string | null } {
  const present = candidates.filter((c): c is { sourceLabel: string; value: T } => Boolean(c.value));
  if (present.length === 0) return { value: null, conflictReason: null };
  const distinct = Array.from(new Set(present.map((c) => c.value)));
  if (distinct.length > 1) {
    const desc = present.map((p) => `${p.sourceLabel}: ${formatValue(p.value)}`).join(' ≠ ');
    return {
      value: present[present.length - 1].value, // display latest cover/first-page value in editor
      conflictReason: `تعارض في ${label} (${desc})`,
    };
  }
  return { value: distinct[0], conflictReason: null };
}

/**
 * Merges 3 independent classification sources:
 * 1) Filename
 * 2) First Page (local text + Railway OCR)
 * 3) Cover (Railway Arabic Vision/OCR)
 *
 * Rules:
 * - Agreement + complete (grade + subject + term != 'unknown') -> auto-classify (needsReview: false)
 * - Conflict between sources -> needsReview: true, sourceAgreement: 'conflict'
 * - Any required field missing after reading cover/page 1 -> needsReview: true, sourceAgreement: 'incomplete'
 * - Commercial series are ALWAYS 'كتاب خارجي' (or 'ملحق كتاب خارجي' when supplement), NEVER 'مذكرات'.
 */
export function mergeThreeSourceClassification(input: {
  fileName: string;
  extractedText?: string;
  serverRead?: ServerFirstPageClassificationResponse | null;
  overrideStage?: EducationStage;
  overrideGrade?: EducationGrade;
  overrideSubjectId?: SubjectId;
  overrideTerm?: ClassificationTerm;
  overrideFileType?: CurriculumFileType;
  overrideSeries?: string;
  defaultGrade?: EducationGrade;
}): ClassificationResult {
  const fromNameRes = classifyCurriculumFile({
    fileName: input.fileName,
    extractedText: '',
    defaultGrade: input.defaultGrade,
  });

  const fromName: NormalizedPartialSource = {
    sourceLabel: 'اسم الملف',
    grade: fromNameRes.hasExplicitGrade ? fromNameRes.grade : null,
    subjectId: fromNameRes.hasExplicitSubject ? fromNameRes.subjectId : null,
    term: fromNameRes.term !== 'unknown' ? fromNameRes.term : null,
    fileType: fromNameRes.hasExplicitType ? fromNameRes.fileType : null,
    series: fromNameRes.detectedSeries,
    hasSupplement:
      fromNameRes.fileType === 'ملحق كتاب خارجي' ||
      SUPPLEMENT_KEYWORDS.some((k) =>
        normalizeArabicClassifierText(input.fileName).includes(k)
      ),
    year: '',
    rawReadText: input.fileName,
  };

  const localTextRes =
    input.extractedText && input.extractedText.trim().length > 10
      ? classifyCurriculumFile({
          fileName: '',
          extractedText: input.extractedText,
          defaultGrade: input.defaultGrade,
        })
      : null;

  const serverPage = normalizeServerSource('أول صفحة', input.serverRead?.fromFirstPage);
  const serverCover = normalizeServerSource('الغلاف', input.serverRead?.fromCover);

  // Combine server first-page extraction with local PDF text extraction (when server lacks a field)
  const fromFirstPage: NormalizedPartialSource = {
    sourceLabel: 'أول صفحة',
    grade: serverPage?.grade || (localTextRes?.hasExplicitGrade ? localTextRes.grade : null),
    subjectId: serverPage?.subjectId || (localTextRes?.hasExplicitSubject ? localTextRes.subjectId : null),
    term: serverPage?.term || (localTextRes && localTextRes.term !== 'unknown' ? localTextRes.term : null),
    fileType: serverPage?.fileType || (localTextRes?.hasExplicitType ? localTextRes.fileType : null),
    series: serverPage?.series || localTextRes?.detectedSeries || '',
    hasSupplement: Boolean(
      serverPage?.hasSupplement ||
        (localTextRes && localTextRes.fileType === 'ملحق كتاب خارجي')
    ),
    year: serverPage?.year || '',
    rawReadText: serverPage?.rawReadText || '',
  };

  const activeSources: NormalizedPartialSource[] = [fromName, fromFirstPage];
  if (serverCover) activeSources.push(serverCover);

  const gradeCheck = resolveFieldWithConflictCheck(
    'الصف الدراسي',
    activeSources.map((s) => ({ sourceLabel: s.sourceLabel, value: s.grade })),
    (g) => g
  );
  const subjectCheck = resolveFieldWithConflictCheck(
    'المادة',
    activeSources.map((s) => ({ sourceLabel: s.sourceLabel, value: s.subjectId })),
    (id) => getSubjectById(id).name
  );
  const termCheck = resolveFieldWithConflictCheck(
    'الترم',
    activeSources.map((s) => ({ sourceLabel: s.sourceLabel, value: s.term })),
    (t) => termArabicLabel(t)
  );

  // Explicit overrides take precedence over auto sources
  const resolvedGradeVal: EducationGrade | null = input.overrideGrade || gradeCheck.value;
  const resolvedSubjectVal: SubjectId | null = input.overrideSubjectId || subjectCheck.value;
  const resolvedTermVal: ClassificationTerm =
    input.overrideTerm === 'term1' || input.overrideTerm === 'term2'
      ? input.overrideTerm
      : termCheck.value || 'unknown';

  const hasExplicitGrade = Boolean(resolvedGradeVal);
  const hasExplicitSubject = Boolean(resolvedSubjectVal);
  const hasExplicitTerm = resolvedTermVal === 'term1' || resolvedTermVal === 'term2';

  const grade: EducationGrade =
    resolvedGradeVal || input.defaultGrade || 'الصف الثاني الإعدادي';
  const stage: EducationStage = input.overrideStage || getStageForGrade(grade);
  const subjectId: SubjectId = resolvedSubjectVal || 'arabic';
  const subjectName = getSubjectById(subjectId).name;

  // Merge series & file type (preferring cover/first-page/override, enforcing commercial series rule)
  const detectedSeries =
    (input.overrideSeries && input.overrideSeries !== 'unknown' ? input.overrideSeries : '') ||
    serverCover?.series ||
    fromFirstPage.series ||
    fromName.series ||
    '';
  const hasSupplementSignal = Boolean(
    input.overrideFileType === 'ملحق كتاب خارجي' ||
      serverCover?.hasSupplement ||
      fromFirstPage.hasSupplement ||
      fromName.hasSupplement
  );
  const candidateType =
    (input.overrideFileType ? normalizeCanonicalFileType(input.overrideFileType) : null) ||
    serverCover?.fileType ||
    fromFirstPage.fileType ||
    fromName.fileType ||
    null;

  const fileType = enforceCommercialFileTypeRule(candidateType, detectedSeries, hasSupplementSignal);
  const hasExplicitType = Boolean(
    candidateType || isCommercialSeriesName(detectedSeries) || hasSupplementSignal
  );
  const series =
    detectedSeries || (fileType === 'كتاب الوزارة' ? 'كتاب الوزارة' : 'مذكرات المدرسين');

  const yearMatchFromName = normalizeArabicClassifierText(input.fileName).match(
    /\b(202[4-9](?:\s*[/\- ]\s*202[5-9])?)\b/
  );
  const year =
    serverCover?.year ||
    fromFirstPage.year ||
    (yearMatchFromName ? yearMatchFromName[1].replace(/\s+/g, '/') : '') ||
    '2026/2027';

  // Scope tag (combine filename + local text + server vision result)
  let scopeTag: LibraryScopeTag = fromNameRes.scopeTag;
  if (scopeTag === 'عام' && localTextRes && localTextRes.scopeTag !== 'عام') {
    scopeTag = localTextRes.scopeTag;
  }
  if (scopeTag === 'عام' && input.serverRead?.scopeTag && input.serverRead.scopeTag !== 'عام') {
    scopeTag = input.serverRead.scopeTag;
  }

  // Conflicts (ignore conflicts on overridden fields)
  const conflictReasons: string[] = [];
  if (!input.overrideGrade && gradeCheck.conflictReason) conflictReasons.push(gradeCheck.conflictReason);
  if (!input.overrideSubjectId && subjectCheck.conflictReason) conflictReasons.push(subjectCheck.conflictReason);
  if (!(input.overrideTerm === 'term1' || input.overrideTerm === 'term2') && termCheck.conflictReason) {
    conflictReasons.push(termCheck.conflictReason);
  }

  const missingFields: string[] = [];
  if (!hasExplicitGrade) missingFields.push('الصف الدراسي');
  if (!hasExplicitSubject) missingFields.push('المادة');
  if (!hasExplicitTerm) missingFields.push('الترم (الأول/الثاني)');

  const scopeReviewReasons: string[] = [];
  if (scopeTag === 'أزهري صرف') {
    scopeReviewReasons.push('ملف أزهري صرف (النطاق الافتراضي: عام أو مشترك عام وأزهر)');
  } else if (scopeTag === 'غير متوافق') {
    scopeReviewReasons.push('ملف لغات/تجريبي خارج نطاق الحكومي العربي');
  }

  const pageOneSummaryParts: string[] = [];
  if (input.serverRead?.pageOneSummary) {
    pageOneSummaryParts.push(input.serverRead.pageOneSummary);
  } else {
    if (serverCover?.rawReadText) pageOneSummaryParts.push(`الغلاف: ${serverCover.rawReadText}`);
    if (fromFirstPage.rawReadText) pageOneSummaryParts.push(`أول صفحة: ${fromFirstPage.rawReadText}`);
  }
  if (pageOneSummaryParts.length === 0 && input.extractedText && input.extractedText.trim().length > 15) {
    pageOneSummaryParts.push(`مقتطف نصي: ${input.extractedText.replace(/\s+/g, ' ').trim().slice(0, 220)}`);
  }
  if (pageOneSummaryParts.length === 0 && input.serverRead?.reasonArabic) {
    pageOneSummaryParts.push(input.serverRead.reasonArabic);
  }
  const pageOneSummary = pageOneSummaryParts.join(' | ').slice(0, 950) || undefined;

  const hasConflict = conflictReasons.length > 0;
  const isIncomplete = missingFields.length > 0 || scopeReviewReasons.length > 0;
  const needsReview = hasConflict || isIncomplete;
  const sourceAgreement: SourceAgreement = hasConflict
    ? 'conflict'
    : isIncomplete
    ? 'incomplete'
    : 'high';

  let confidence = 0;
  if (hasConflict) {
    confidence = 55;
  } else {
    if (hasExplicitGrade) confidence += 30;
    if (hasExplicitSubject) confidence += 30;
    if (hasExplicitTerm) confidence += 20;
    if (hasExplicitType || Boolean(detectedSeries)) confidence += 12;
    const agreedCount =
      (serverCover && (serverCover.grade || serverCover.subjectId || serverCover.term) ? 1 : 0) +
      (fromFirstPage.grade || fromFirstPage.subjectId || fromFirstPage.term ? 1 : 0) +
      (fromName.grade || fromName.subjectId || fromName.term ? 1 : 0);
    if (agreedCount >= 2) confidence += 6;
    if (input.serverRead?.ok && input.serverRead.hasVisualRead) confidence += 2;
    confidence = Math.min(98, Math.max(0, confidence));
  }

  const reviewReasonParts: string[] = [...scopeReviewReasons, ...conflictReasons];
  if (missingFields.length > 0) {
    reviewReasonParts.push(`ناقص: ${missingFields.join('، ')}`);
  }
  const reviewReason =
    reviewReasonParts.length > 0
      ? reviewReasonParts.join(' · ')
      : input.serverRead?.ok && input.serverRead.hasVisualRead
      ? 'تصنيف آلي عالي الثقة (تطابق اسم الملف والغلاف وأول صفحة) ✓'
      : 'تصنيف آلي عالي الثقة ✓';

  return {
    stage,
    grade,
    subjectId,
    subjectName,
    term: resolvedTermVal,
    fileType,
    series,
    year,
    scopeTag,
    confidence,
    needsReview,
    reviewReason,
    hasExplicitGrade,
    hasExplicitSubject,
    hasExplicitTerm,
    hasExplicitType,
    detectedSeries,
    missingFields,
    sourceAgreement,
    pageOneSummary,
  };
}
