import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { GoogleGenAI } from '@google/genai';

export type SubjectId =
  | 'arabic'
  | 'math'
  | 'science'
  | 'social'
  | 'english'
  | 'religion'
  | 'art'
  | 'ict';

export type FileType =
  | 'كتاب الوزارة'
  | 'مذكرة شرح'
  | 'مراجعة نهائية'
  | 'بنك أسئلة'
  | 'نموذج امتحان';

export interface EngineSlotDef {
  id: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  fileType: FileType;
  series: string;
  label: string;
  dedupeKey: string;
}

export interface EngineSourceRecord {
  sourceId: string;
  name: string;
  baseUrl: string;
  seedUrls: string[];
  status: 'pending' | 'scanning' | 'completed' | 'error';
  pagesScanned: number;
  pdfLinksFound: number;
  lastError?: string;
  lastCrawledAt?: string;
  updatedAt: string;
}

export interface DiscoveredPdfLink {
  linkId: string;
  url: string;
  fileName: string;
  anchorText: string;
  sourceId: string;
  sourceName: string;
  expectedSubject: SubjectId | 'unknown';
  expectedTerm: 'term1' | 'term2' | 'unknown';
  expectedFileType: FileType | 'unknown';
  year: string;
  confidence: number;
  matchedSlotId: string;
  status:
    | 'discovered'
    | 'matched_high'
    | 'matched_medium'
    | 'unmatched'
    | 'probed_ok'
    | 'probed_failed'
    | 'uploaded'
    | 'rejected';
  failureReason?: string;
  updatedAt: string;
}

export interface MatchReviewItem {
  reviewId: string;
  linkId: string;
  slotId: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  fileType: FileType;
  slotLabel: string;
  candidateUrl: string;
  candidateTitle: string;
  sourceName: string;
  confidence: number;
  decision: 'pending' | 'accepted' | 'rejected';
  failureReason?: string;
  updatedAt: string;
}

export interface EngineJobRecord {
  jobId: string;
  kind: 'verify_job' | 'search_job';
  slotId: string;
  linkId?: string;
  sourceUrl?: string;
  confidence: number;
  status: 'queued' | 'verifying' | 'done' | 'failed' | 'needs_review';
  currentStep: string;
  failureReason?: string;
  updatedAt: string;
}

export interface StagedVerifiedPdf {
  stagedId: string;
  slotId: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  fileType: FileType;
  series: string;
  title: string;
  sourceUrl: string;
  fileName: string;
  fileSize: string;
  sizeBytes: number;
  diskPath: string;
  contentText: string;
  syncedToFirebase: boolean;
  createdAt: string;
}

export interface PersistedEngineState {
  engineEnabled: boolean;
  status: 'running' | 'stopped' | 'cooldown' | 'idle';
  currentTask: string;
  lastRunAt: string;
  cooldownUntil: number;
  lastSearchAt: number;
  sources: Record<string, EngineSourceRecord>;
  crawledPageUrls: Record<string, string>;
  links: Record<string, DiscoveredPdfLink>;
  reviews: Record<string, MatchReviewItem>;
  jobs: Record<string, EngineJobRecord>;
  stagedPdfs: Record<string, StagedVerifiedPdf>;
  fulfilledKeys: string[];
  searchedSlotIds: Record<string, string>;
  updatedAt: string;
}

export type ProbePdfFn = (
  url: string,
  timeoutMs?: number
) => Promise<{
  ok: boolean;
  status: number;
  contentType: string;
  sizeBytes: number;
  pdfBase64?: string;
  reason?: string;
  finalUrl?: string;
}>;

export type SafeFetchFn = (
  startUrl: string,
  timeoutMs: number,
  acceptHeader: string
) => Promise<{ resp?: Response; finalUrl: string; errorReason?: string }>;

export type IsSafeUrlFn = (rawUrl: string) => boolean;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'curriculum-engine-state.json');
const STAGED_PDF_DIR = path.join(DATA_DIR, 'staged-pdfs');
const CONCURRENCY_LIMIT = 3;
const SEARCH_INTERVAL_MS = 60_000;
const COOLDOWN_429_MS = 10 * 60 * 1000;
const MAX_PAGES_PER_SOURCE = 24;

const SUBJECT_NAMES: Record<SubjectId, string> = {
  arabic: 'اللغة العربية',
  math: 'الرياضيات',
  science: 'العلوم',
  social: 'الدراسات الاجتماعية',
  english: 'اللغة الإنجليزية',
  religion: 'التربية الدينية',
  art: 'التربية الفنية',
  ict: 'الحاسب الآلي',
};

const OPEN_FILE_TYPES: FileType[] = [
  'كتاب الوزارة',
  'مذكرة شرح',
  'مراجعة نهائية',
  'بنك أسئلة',
  'نموذج امتحان',
];

const TYPE_SLUG_SUFFIX: Record<FileType, string> = {
  'كتاب الوزارة': 'ministry',
  'مذكرة شرح': 'notes',
  'مراجعة نهائية': 'revision',
  'بنك أسئلة': 'bank',
  'نموذج امتحان': 'exam',
};

export const OPEN_PREP2_SLOTS: EngineSlotDef[] = (Object.keys(SUBJECT_NAMES) as SubjectId[]).flatMap(
  (subjectId) => {
    const subName = SUBJECT_NAMES[subjectId];
    const items: EngineSlotDef[] = [];
    for (const term of ['term1', 'term2'] as const) {
      const termAr = term === 'term1' ? 'الترم الأول' : 'الترم الثاني';
      for (const fileType of OPEN_FILE_TYPES) {
        const series = fileType === 'كتاب الوزارة' ? 'كتاب الوزارة' : 'مذكرات المدرسين';
        const suffix = TYPE_SLUG_SUFFIX[fileType];
        items.push({
          id: `${subjectId}_${term}_${suffix}`,
          subjectId,
          term,
          fileType,
          series,
          label: `${series === 'كتاب الوزارة' ? 'كتاب الوزارة' : fileType} — ${subName} (${termAr})`,
          dedupeKey: `${subjectId}::${term}::${fileType}::${series}`,
        });
      }
    }
    return items;
  }
);

const INITIAL_PUBLIC_SOURCES: Array<{
  sourceId: string;
  name: string;
  baseUrl: string;
  seedUrls: string[];
}> = [
  {
    sourceId: 'moe_elearning',
    name: 'بوابة التعليم الإلكتروني — وزارة التربية والتعليم',
    baseUrl: 'https://elearning.moe.gov.eg/',
    seedUrls: ['https://elearning.moe.gov.eg/', 'https://elearning.moe.gov.eg/sitemap.xml'],
  },
  {
    sourceId: 'moe_ellibrary',
    name: 'مكتبة وزارة التربية والتعليم الرقمية',
    baseUrl: 'https://ellibrary.moe.gov.eg/',
    seedUrls: ['https://ellibrary.moe.gov.eg/', 'https://ellibrary.moe.gov.eg/sitemap.xml'],
  },
  {
    sourceId: 'moe_portal',
    name: 'بوابة وزارة التربية والتعليم المصرية',
    baseUrl: 'https://moe.gov.eg/',
    seedUrls: ['https://moe.gov.eg/ar/elearning', 'https://moe.gov.eg/sitemap.xml'],
  },
  {
    sourceId: 'mlzmaty',
    name: 'موقع ملزمتي التعليمي العام',
    baseUrl: 'https://www.mlzmaty.com/',
    seedUrls: [
      'https://www.mlzmaty.com/',
      'https://www.mlzmaty.com/sitemap_index.xml',
      'https://www.mlzmaty.com/sitemap.xml',
    ],
  },
  {
    sourceId: 'zakroly',
    name: 'موقع ذاكرولي التعليمي العام',
    baseUrl: 'https://www.zakroly.com/',
    seedUrls: [
      'https://www.zakroly.com/',
      'https://www.zakroly.com/sitemap_index.xml',
      'https://www.zakroly.com/sitemap.xml',
    ],
  },
  {
    sourceId: 'modarsbook',
    name: 'موقع مدرس بوك للمذكرات العامة',
    baseUrl: 'https://www.modarsbook.com/',
    seedUrls: [
      'https://www.modarsbook.com/',
      'https://www.modarsbook.com/sitemap_index.xml',
    ],
  },
  {
    sourceId: 'shbabbek_edu',
    name: 'بوابة شبابيك التعليمية',
    baseUrl: 'https://shbabbek.com/',
    seedUrls: ['https://shbabbek.com/cat/edu', 'https://shbabbek.com/sitemap.xml'],
  },
  {
    sourceId: 'yallanzaker',
    name: 'منصة يلا نذاكر التعليمية العامة',
    baseUrl: 'https://www.yallanzaker.com/',
    seedUrls: ['https://www.yallanzaker.com/', 'https://www.yallanzaker.com/sitemap.xml'],
  },
];

// Smart Arabic normalization (ignores hamzas, taa marboota, alef maksura, diacritics, punctuation)
export function normalizeArabicText(raw: string): string {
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

const COMMERCIAL_BLOCK_KEYWORDS = [
  'الاضواء',
  'الامتحان',
  'المعاصر',
  'الشاطر',
  'الاستاذ',
  'المتفوق',
  'الانقاذ',
  'سلاح التلميذ',
  'بكار',
  'بيت باي بيت',
  'شراء الكتاب',
  'سعر الكتاب',
].map(normalizeArabicText);

const WRONG_GRADE_KEYWORDS = [
  'اولي اعدادي',
  'الأول الاعدادي',
  'الاول الاعدادي',
  'تالته اعدادي',
  'ثالثه اعدادي',
  'الثالث الاعدادي',
  'الشهاده الاعداديه',
  'ابتدائي',
  'ثانوي',
  'prep 1',
  'prep 3',
  '1 prep',
  '3 prep',
  '1st prep',
  '3rd prep',
  'لغات',
  'تجريبي',
  'ازهر',
  'ازهري',
  'languages',
  'experimental',
].map(normalizeArabicText);

const PREP2_CONFIRM_KEYWORDS = [
  'تانية اعدادي',
  'ثانية اعدادي',
  'الثاني الاعدادي',
  '2 اعدادي',
  '2 اعدادى',
  'تانية اعدادى',
  'الصف الثاني',
  'prep 2',
  'prep2',
  '2 prep',
  '2prep',
  '2nd prep',
].map(normalizeArabicText);

const SUBJECT_SYNONYMS: Record<SubjectId, string[]> = {
  arabic: ['عربي', 'لغه عربيه', 'نحو', 'نصوص', 'قراءه', 'كفاح شعب مصر', 'arabic'].map(
    normalizeArabicText
  ),
  math: ['رياضيات', 'جبر', 'هندسه', 'حساب', 'math', 'algebra', 'geometry'].map(normalizeArabicText),
  science: ['علوم', 'احياء', 'فيزياء', 'كيمياء', 'science'].map(normalizeArabicText),
  social: ['دراسات', 'دراسات اجتماعيه', 'جغرافيا', 'تاريخ', 'وطننا العربي', 'social'].map(
    normalizeArabicText
  ),
  english: ['انجليزي', 'لغه انجليزيه', 'english', 'new hello', 'hello'].map(normalizeArabicText),
  religion: ['دين', 'تربيه دينيه', 'دين اسلامي', 'اسلاميه', 'الفرقان', 'religion'].map(
    normalizeArabicText
  ),
  art: ['فنيه', 'تربيه فنيه', 'رسم', 'تذوق فني', 'art'].map(normalizeArabicText),
  ict: ['حاسب', 'حاسب الي', 'كمبيوتر', 'تكنولوجيا المعلومات', 'html', 'javascript', 'ict'].map(
    normalizeArabicText
  ),
};

const FILE_TYPE_SYNONYMS: Record<FileType, string[]> = {
  'كتاب الوزارة': [
    'كتاب الوزاره',
    'كتاب المدرسه',
    'الكتاب المدرسي',
    'وزارة التربيه',
    'moe gov eg',
    'التعليم الالكتروني',
    'ministry book',
  ].map(normalizeArabicText),
  'مذكرة شرح': ['مذكره', 'ملزمه', 'شرح', 'ملخص شرح', 'notes', 'explanation'].map(
    normalizeArabicText
  ),
  'مراجعة نهائية': [
    'مراجعه',
    'ليله الامتحان',
    'مراجعه نهائيه',
    'ملخص نهائي',
    'revision',
    'final review',
  ].map(normalizeArabicText),
  'بنك أسئلة': [
    'بنك اسئله',
    'اسئله واجوبه',
    'سؤال وجواب',
    'تدريبات',
    'تمارين',
    'questions',
    'question bank',
  ].map(normalizeArabicText),
  'نموذج امتحان': [
    'امتحان',
    'امتحانات',
    'نموذج امتحان',
    'نماذج امتحانات',
    'اختبار',
    'محافظات',
    'exam',
    'exams',
  ].map(normalizeArabicText),
};

const TERM1_KEYWORDS = [
  'ترم اول',
  'الترم الاول',
  'فصل دراسي اول',
  'الفصل الاول',
  'نصف العام',
  'term 1',
  'term1',
  't1',
].map(normalizeArabicText);

const TERM2_KEYWORDS = [
  'ترم تاني',
  'ترم ثاني',
  'الترم التاني',
  'الترم الثاني',
  'فصل دراسي ثاني',
  'الفصل الثاني',
  'اخر العام',
  'term 2',
  'term2',
  't2',
].map(normalizeArabicText);

function shortHashId(prefix: string, raw: string): string {
  const h = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 14);
  return `${prefix}_${h}`;
}

function decodeSafeUri(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

export function classifyDiscoveredLink(input: {
  url: string;
  fileName: string;
  anchorText: string;
  sourceName: string;
}): {
  expectedSubject: SubjectId | 'unknown';
  expectedTerm: 'term1' | 'term2' | 'unknown';
  expectedFileType: FileType | 'unknown';
  year: string;
  isCommercialBlocked: boolean;
  isWrongGrade: boolean;
  hasPrep2Signal: boolean;
} {
  const combinedNorm = normalizeArabicText(
    `${decodeSafeUri(input.url)} ${input.fileName} ${input.anchorText} ${input.sourceName}`
  );

  const isCommercialBlocked = COMMERCIAL_BLOCK_KEYWORDS.some((kw) => combinedNorm.includes(kw));
  const isWrongGrade = WRONG_GRADE_KEYWORDS.some((kw) => combinedNorm.includes(kw));
  const hasPrep2Signal = PREP2_CONFIRM_KEYWORDS.some((kw) => combinedNorm.includes(kw));

  let expectedSubject: SubjectId | 'unknown' = 'unknown';
  let bestSubHits = 0;
  for (const subId of Object.keys(SUBJECT_SYNONYMS) as SubjectId[]) {
    let hits = 0;
    for (const kw of SUBJECT_SYNONYMS[subId]) {
      if (combinedNorm.includes(kw)) hits += 1;
    }
    if (hits > bestSubHits) {
      bestSubHits = hits;
      expectedSubject = subId;
    }
  }

  let expectedTerm: 'term1' | 'term2' | 'unknown' = 'unknown';
  const hasT1 = TERM1_KEYWORDS.some((kw) => combinedNorm.includes(kw));
  const hasT2 = TERM2_KEYWORDS.some((kw) => combinedNorm.includes(kw));
  if (hasT1 && !hasT2) expectedTerm = 'term1';
  else if (hasT2 && !hasT1) expectedTerm = 'term2';

  let expectedFileType: FileType | 'unknown' = 'unknown';
  let bestTypeHits = 0;
  for (const ft of OPEN_FILE_TYPES) {
    let hits = 0;
    for (const kw of FILE_TYPE_SYNONYMS[ft]) {
      if (combinedNorm.includes(kw)) hits += 1;
    }
    if (hits > bestTypeHits) {
      bestTypeHits = hits;
      expectedFileType = ft;
    }
  }

  const yearMatch = combinedNorm.match(/\b(202[4-8](?:\s+202[5-9])?)\b/);
  const year = yearMatch ? yearMatch[1].replace(/\s+/, '/') : '2026/2027';

  return {
    expectedSubject,
    expectedTerm,
    expectedFileType,
    year,
    isCommercialBlocked,
    isWrongGrade,
    hasPrep2Signal,
  };
}

export function scoreLinkAgainstSlot(
  link: DiscoveredPdfLink,
  slot: EngineSlotDef
): number {
  const cls = classifyDiscoveredLink({
    url: link.url,
    fileName: link.fileName,
    anchorText: link.anchorText,
    sourceName: link.sourceName,
  });

  if (cls.isCommercialBlocked || cls.isWrongGrade) return 0;

  let score = 0;
  if (cls.expectedSubject === slot.subjectId) {
    score += 38;
  } else {
    return 0;
  }

  if (cls.expectedTerm === slot.term) {
    score += 24;
  } else if (cls.expectedTerm === 'unknown') {
    score += 8;
  } else {
    return 10; // explicit opposite term
  }

  if (cls.expectedFileType === slot.fileType) {
    score += 24;
  } else if (
    cls.expectedFileType === 'unknown' &&
    link.url.toLowerCase().includes('moe.gov.eg') &&
    slot.fileType === 'كتاب الوزارة'
  ) {
    score += 20;
  } else if (cls.expectedFileType !== 'unknown') {
    score += 6; // same subject & term, slightly different wording
  }

  if (cls.hasPrep2Signal) {
    score += 14;
  }
  if (link.year.includes('2026') || link.year.includes('2027')) {
    score += 4;
  }

  return Math.min(100, Math.max(0, score));
}

function normalizeDirectPdfUrl(rawHref: string, baseUrl: string): string | null {
  try {
    const abs = new URL(rawHref.trim(), baseUrl);
    if (abs.protocol !== 'https:' && abs.protocol !== 'http:') return null;
    abs.hash = '';
    // Normalize Google Drive share links into direct download endpoints
    if (abs.hostname.includes('drive.google.com')) {
      const m = abs.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      const idParam = m?.[1] || abs.searchParams.get('id');
      if (idParam) {
        return `https://drive.google.com/uc?export=download&id=${idParam}`;
      }
    }
    return abs.toString();
  } catch {
    return null;
  }
}

function looksLikePdfCandidate(urlStr: string, anchorText: string): boolean {
  const lower = urlStr.toLowerCase();
  if (/\.(pdf)(\?|$)/i.test(lower)) return true;
  if (lower.includes('drive.google.com/uc?export=download') || lower.includes('drive.google.com/file/d/')) {
    return true;
  }
  const norm = normalizeArabicText(anchorText);
  if (
    lower.includes('moe.gov.eg') &&
    (norm.includes('تحميل') || norm.includes('كتاب') || lower.includes('download'))
  ) {
    return true;
  }
  return false;
}

function isRelevantInternalPageUrl(urlStr: string, sourceBaseUrl: string, anchorText: string): boolean {
  try {
    const u = new URL(urlStr);
    const base = new URL(sourceBaseUrl);
    if (u.hostname !== base.hostname) return false;
    if (/\.(jpg|jpeg|png|gif|webp|svg|css|js|woff|woff2|mp4|mp3|zip|rar)$/i.test(u.pathname)) {
      return false;
    }
    const combined = normalizeArabicText(`${decodeSafeUri(u.pathname)} ${anchorText}`);
    if (WRONG_GRADE_KEYWORDS.some((kw) => combined.includes(kw))) return false;
    if (COMMERCIAL_BLOCK_KEYWORDS.some((kw) => combined.includes(kw))) return false;
    if (
      PREP2_CONFIRM_KEYWORDS.some((kw) => combined.includes(kw)) ||
      combined.includes('اعدادي') ||
      combined.includes('الترم') ||
      combined.includes('مذكرات') ||
      combined.includes('كتب الوزارة') ||
      combined.includes('مراجعه')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export class CurriculumBackgroundEngine {
  private state: PersistedEngineState;
  private isLoopActive = false;
  private timerHandle: ReturnType<typeof setTimeout> | null = null;
  private probePdf: ProbePdfFn;
  private safeFetch: SafeFetchFn;
  private isSafeUrl: IsSafeUrlFn;
  private getAi: () => GoogleGenAI | null;

  constructor(deps: {
    probePdf: ProbePdfFn;
    safeFetch: SafeFetchFn;
    isSafeUrl: IsSafeUrlFn;
    getAi: () => GoogleGenAI | null;
  }) {
    this.probePdf = deps.probePdf;
    this.safeFetch = deps.safeFetch;
    this.isSafeUrl = deps.isSafeUrl;
    this.getAi = deps.getAi;
    this.ensureDirs();
    this.state = this.loadStateFromDisk();
  }

  private ensureDirs() {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      if (!fs.existsSync(STAGED_PDF_DIR)) fs.mkdirSync(STAGED_PDF_DIR, { recursive: true });
    } catch (err) {
      console.warn('[CurriculumEngine] Failed creating data dirs:', err);
    }
  }

  private buildInitialState(): PersistedEngineState {
    const now = new Date().toISOString();
    const sources: Record<string, EngineSourceRecord> = {};
    for (const src of INITIAL_PUBLIC_SOURCES) {
      sources[src.sourceId] = {
        sourceId: src.sourceId,
        name: src.name,
        baseUrl: src.baseUrl,
        seedUrls: src.seedUrls,
        status: 'pending',
        pagesScanned: 0,
        pdfLinksFound: 0,
        updatedAt: now,
      };
    }
    return {
      engineEnabled: false,
      status: 'idle',
      currentTask: 'جاهز للتشغيل في الخلفية على Railway',
      lastRunAt: '',
      cooldownUntil: 0,
      lastSearchAt: 0,
      sources,
      crawledPageUrls: {},
      links: {},
      reviews: {},
      jobs: {},
      stagedPdfs: {},
      fulfilledKeys: [],
      searchedSlotIds: {},
      updatedAt: now,
    };
  }

  private loadStateFromDisk(): PersistedEngineState {
    try {
      if (fs.existsSync(STATE_FILE)) {
        const raw = fs.readFileSync(STATE_FILE, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedEngineState>;
        const base = this.buildInitialState();
        const mergedSources = { ...base.sources, ...(parsed.sources || {}) };
        // Ensure any new default public sources exist without erasing existing scanned sources
        for (const src of INITIAL_PUBLIC_SOURCES) {
          if (!mergedSources[src.sourceId]) {
            mergedSources[src.sourceId] = base.sources[src.sourceId];
          }
        }
        return {
          ...base,
          ...parsed,
          sources: mergedSources,
          crawledPageUrls: parsed.crawledPageUrls || {},
          links: parsed.links || {},
          reviews: parsed.reviews || {},
          jobs: parsed.jobs || {},
          stagedPdfs: parsed.stagedPdfs || {},
          fulfilledKeys: Array.isArray(parsed.fulfilledKeys) ? parsed.fulfilledKeys : [],
          searchedSlotIds: parsed.searchedSlotIds || {},
        };
      }
    } catch (err) {
      console.warn('[CurriculumEngine] Could not load persisted state, initializing fresh:', err);
    }
    return this.buildInitialState();
  }

  private saveState() {
    try {
      this.ensureDirs();
      this.state.updatedAt = new Date().toISOString();
      const tmp = `${STATE_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state), 'utf8');
      fs.renameSync(tmp, STATE_FILE);
    } catch (err) {
      console.warn('[CurriculumEngine] Failed saving state to disk:', err);
    }
  }

  private isSlotFulfilled(slot: EngineSlotDef): boolean {
    if (this.state.fulfilledKeys.includes(slot.dedupeKey)) return true;
    return Object.values(this.state.stagedPdfs).some(
      (s) => s.slotId === slot.id || (s.subjectId === slot.subjectId && s.term === slot.term && s.fileType === slot.fileType)
    );
  }

  private mergeFulfilledKeys(keys?: string[]) {
    if (!Array.isArray(keys) || keys.length === 0) return;
    const set = new Set(this.state.fulfilledKeys);
    let added = false;
    for (const k of keys) {
      const clean = String(k || '').trim();
      if (clean && !set.has(clean)) {
        set.add(clean);
        added = true;
      }
    }
    if (added) {
      this.state.fulfilledKeys = Array.from(set);
      // Mark any pending jobs/reviews for newly fulfilled slots cleanly as done
      for (const slot of OPEN_PREP2_SLOTS) {
        if (this.isSlotFulfilled(slot)) {
          for (const rev of Object.values(this.state.reviews)) {
            if (rev.slotId === slot.id && rev.decision === 'pending') {
              rev.decision = 'rejected';
              rev.failureReason = 'تم استيفاء المطلوب مسبقاً';
            }
          }
          for (const job of Object.values(this.state.jobs)) {
            if (job.slotId === slot.id && (job.status === 'queued' || job.status === 'needs_review')) {
              job.status = 'done';
              job.currentStep = 'موجود مسبقاً — تم التخطي';
            }
          }
        }
      }
      this.saveState();
    }
  }

  public getMissingOpenSlots(): EngineSlotDef[] {
    return OPEN_PREP2_SLOTS.filter((slot) => !this.isSlotFulfilled(slot));
  }

  public getSnapshot(fulfilledKeysFromClient?: string[]) {
    if (fulfilledKeysFromClient) {
      this.mergeFulfilledKeys(fulfilledKeysFromClient);
    }

    const sourcesList = Object.values(this.state.sources);
    const linksList = Object.values(this.state.links);
    const reviewsList = Object.values(this.state.reviews);
    const missingOpen = this.getMissingOpenSlots();
    const stagedList = Object.values(this.state.stagedPdfs);

    const sourcesScanned = sourcesList.filter((s) => s.status === 'completed' || s.status === 'error').length;
    const linksCollected = linksList.length;
    const highMatchesCount =
      linksList.filter((l) => l.status === 'matched_high' || l.status === 'uploaded' || l.status === 'probed_ok')
        .length;
    const pendingReviews = reviewsList.filter((r) => r.decision === 'pending');
    const uploadedCount = stagedList.length;
    const cooldownSecondsLeft =
      this.state.cooldownUntil > Date.now()
        ? Math.ceil((this.state.cooldownUntil - Date.now()) / 1000)
        : 0;

    return {
      ok: true,
      engineEnabled: this.state.engineEnabled,
      status:
        this.state.status === 'cooldown' && cooldownSecondsLeft <= 0
          ? this.state.engineEnabled
            ? 'running'
            : 'idle'
          : this.state.status,
      currentTask: this.state.currentTask,
      lastRunAt: this.state.lastRunAt,
      cooldownUntil: this.state.cooldownUntil,
      cooldownSecondsLeft,
      metrics: {
        sourcesTotal: sourcesList.length,
        sourcesScanned,
        linksCollected,
        highMatchesCount,
        mediumReviewCount: pendingReviews.length,
        uploadedCount,
        remainingCount: missingOpen.length,
      },
      sources: sourcesList,
      pdfLinksSample: linksList.slice(0, 150),
      pendingReviews,
      allReviews: reviewsList.slice(0, 100),
      recentJobs: Object.values(this.state.jobs)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 60),
      stagedUploads: stagedList
        .filter((s) => !s.syncedToFirebase)
        .map(({ diskPath: _d, ...rest }) => rest),
      updatedAt: this.state.updatedAt,
    };
  }

  public getStagedPdfWithBase64(stagedId: string): {
    staged: Omit<StagedVerifiedPdf, 'diskPath'>;
    pdfBase64: string;
  } | null {
    const item = this.state.stagedPdfs[stagedId];
    if (!item || !fs.existsSync(item.diskPath)) return null;
    const bytes = fs.readFileSync(item.diskPath);
    const { diskPath: _d, ...meta } = item;
    return {
      staged: meta,
      pdfBase64: bytes.toString('base64'),
    };
  }

  public markStagedSynced(stagedId: string, slotId?: string) {
    const item = this.state.stagedPdfs[stagedId];
    if (item) {
      item.syncedToFirebase = true;
      try {
        if (item.diskPath && fs.existsSync(item.diskPath)) {
          fs.unlinkSync(item.diskPath);
        }
      } catch {}
    }
    if (slotId) {
      const slot = OPEN_PREP2_SLOTS.find((s) => s.id === slotId);
      if (slot && !this.state.fulfilledKeys.includes(slot.dedupeKey)) {
        this.state.fulfilledKeys.push(slot.dedupeKey);
      }
    }
    this.saveState();
  }

  public handleOwnerReviewDecision(
    reviewId: string,
    decision: 'accepted' | 'rejected'
  ): { ok: boolean; review?: MatchReviewItem; reason?: string } {
    const rev = this.state.reviews[reviewId];
    if (!rev) {
      return { ok: false, reason: 'عنصر المراجعة غير موجود.' };
    }
    const now = new Date().toISOString();
    rev.decision = decision;
    rev.updatedAt = now;

    const link = this.state.links[rev.linkId];
    if (decision === 'rejected') {
      if (link) {
        link.status = 'rejected';
        link.failureReason = 'تم رفض المطابقة بواسطة المالك';
        link.updatedAt = now;
      }
      this.saveState();
      return { ok: true, review: rev };
    }

    // Accepted by owner -> upgrade link confidence & enqueue immediately for 3-parallel %PDF- verification
    if (link) {
      link.status = 'matched_high';
      link.matchedSlotId = rev.slotId;
      link.confidence = Math.max(link.confidence, 85);
      link.updatedAt = now;
    }
    const jobId = shortHashId('job', `${rev.slotId}::${rev.candidateUrl}`);
    this.state.jobs[jobId] = {
      jobId,
      kind: 'verify_job',
      slotId: rev.slotId,
      linkId: rev.linkId,
      sourceUrl: rev.candidateUrl,
      confidence: Math.max(rev.confidence, 85),
      status: 'queued',
      currentStep: 'مؤكد من المالك — في انتظار فحص %PDF-',
      updatedAt: now,
    };

    // Start verification worker even if engine was idle so owner's accepted link uploads right away
    this.state.engineEnabled = true;
    this.saveState();
    this.triggerWorker();
    return { ok: true, review: rev };
  }

  public start(opts?: { fulfilledKeys?: string[]; forceRescan?: boolean }) {
    if (opts?.fulfilledKeys) {
      this.mergeFulfilledKeys(opts.fulfilledKeys);
    }
    if (opts?.forceRescan) {
      const now = new Date().toISOString();
      for (const src of Object.values(this.state.sources)) {
        src.status = 'pending';
        src.lastError = undefined;
        src.updatedAt = now;
      }
      this.state.crawledPageUrls = {};
    }
    this.state.engineEnabled = true;
    this.state.status = 'running';
    this.state.currentTask = 'بدأ المحرك الخلفي مسح المصادر التعليمية...';
    this.state.lastRunAt = new Date().toISOString();
    this.saveState();
    this.triggerWorker();
  }

  public stop() {
    this.state.engineEnabled = false;
    this.state.status = 'stopped';
    this.state.currentTask = 'متوقف بناءً على طلب المالك';
    if (this.timerHandle) {
      clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
    this.saveState();
  }

  public resumeOnStartupIfNeeded() {
    // Clean any half-finished 'scanning' or 'verifying' states left by a sudden restart/sleep
    const now = new Date().toISOString();
    let recovered = false;
    for (const src of Object.values(this.state.sources)) {
      if (src.status === 'scanning') {
        src.status = 'pending';
        src.updatedAt = now;
        recovered = true;
      }
    }
    for (const job of Object.values(this.state.jobs)) {
      if (job.status === 'verifying') {
        job.status = 'queued';
        job.currentStep = 'استئناف بعد إعادة تشغيل السيرفر';
        job.updatedAt = now;
        recovered = true;
      }
    }

    const hasPendingSources = Object.values(this.state.sources).some((s) => s.status === 'pending');
    const hasPendingJobs = Object.values(this.state.jobs).some((j) => j.status === 'queued');
    const hasPendingWork = hasPendingSources || hasPendingJobs || this.getMissingOpenSlots().length > 0;

    if (this.state.engineEnabled && hasPendingWork) {
      console.log('[CurriculumEngine] Auto-resuming incomplete background work on server boot...');
      this.state.status = this.state.cooldownUntil > Date.now() ? 'cooldown' : 'running';
      this.state.currentTask =
        this.state.cooldownUntil > Date.now()
          ? 'استكمال فترة تهدئة البحث (429) تلقائياً بعد تشغيل السيرفر...'
          : 'استئناف إكمال المنهج تلقائياً بعد تشغيل السيرفر...';
      if (recovered) this.saveState();
      this.triggerWorker();
    } else if (recovered) {
      this.saveState();
    }
  }

  private triggerWorker() {
    if (this.isLoopActive || !this.state.engineEnabled) return;
    if (this.timerHandle) {
      clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
    this.timerHandle = setTimeout(() => {
      this.timerHandle = null;
      void this.runBackgroundCycle();
    }, 50);
  }

  private async runBackgroundCycle() {
    if (this.isLoopActive) return;
    this.isLoopActive = true;

    try {
      while (this.state.engineEnabled) {
        this.state.lastRunAt = new Date().toISOString();

        // Phase 1: Crawl next pending public source (depth <= 2, delta-only)
        const nextSource = Object.values(this.state.sources).find((s) => s.status === 'pending');
        if (nextSource) {
          this.state.status = 'running';
          this.state.currentTask = `مسح عمق 0..2: ${nextSource.name}`;
          this.saveState();
          await this.crawlSourceTwoLevels(nextSource);
          await this.runLocalArabicMatching();
          this.saveState();
          continue;
        }

        // Ensure local matching ran on all collected links
        await this.runLocalArabicMatching();

        // Phase 3: Probe & Download up to 3 concurrent high-confidence matches
        const queuedJobs = Object.values(this.state.jobs).filter((j) => {
          if (j.status !== 'queued') return false;
          const slot = OPEN_PREP2_SLOTS.find((s) => s.id === j.slotId);
          return Boolean(slot && !this.isSlotFulfilled(slot));
        });

        if (queuedJobs.length > 0) {
          const batch = queuedJobs.slice(0, CONCURRENCY_LIMIT);
          this.state.status = 'running';
          this.state.currentTask = `فحص %PDF- ورفع متوازي (${batch.length} ملفات)...`;
          this.saveState();
          await Promise.all(batch.map((job) => this.executeVerifyAndStageJob(job)));
          this.saveState();
          continue;
        }

        // Phase 4: Fallback General Search ONLY for remaining unmatched missing slots (max 1 req/min, 10 min cooldown on 429)
        const unsearchedMissingSlot = this.getMissingOpenSlots().find(
          (slot) => !this.state.searchedSlotIds[slot.id]
        );
        if (unsearchedMissingSlot) {
          if (this.state.cooldownUntil > Date.now()) {
            this.state.status = 'cooldown';
            const waitMs = this.state.cooldownUntil - Date.now();
            const mins = Math.ceil(waitMs / 60_000);
            this.state.currentTask = `مستني تهدئة البحث بعد HTTP 429 (${mins} دقيقة متبقية) — سيكمل لوحده`;
            this.saveState();
            this.scheduleWakeup(Math.min(waitMs + 500, 15_000));
            return;
          }

          const sinceLastSearch = Date.now() - (this.state.lastSearchAt || 0);
          if (sinceLastSearch < SEARCH_INTERVAL_MS) {
            const waitMs = SEARCH_INTERVAL_MS - sinceLastSearch;
            this.state.status = 'cooldown';
            this.state.currentTask = `تهدئة البحث الاحتياطي (${Math.ceil(waitMs / 1000)} ثانية)...`;
            this.saveState();
            this.scheduleWakeup(waitMs + 300);
            return;
          }

          this.state.status = 'running';
          this.state.currentTask = `بحث عام احتياطي (1/دقيقة): ${unsearchedMissingSlot.label}`;
          this.saveState();
          await this.runFallbackSearchForSlot(unsearchedMissingSlot);
          this.saveState();
          continue;
        }

        // No more work remaining
        this.state.engineEnabled = false;
        this.state.status = 'idle';
        this.state.currentTask =
          this.getMissingOpenSlots().length === 0
            ? 'اكتملت جميع ملفات المنهج المفتوحة بنجاح ✅'
            : 'انتهى المسح والمطابقة — المتبقي في انتظار المراجعة أو الرابط المباشر';
        this.saveState();
        break;
      }
    } catch (err: any) {
      console.error('[CurriculumEngine] Cycle error:', err);
      this.state.currentTask = `خطأ مؤقت في الخلفية: ${err?.message || 'CYCLE_ERROR'}`;
      this.saveState();
      if (this.state.engineEnabled) {
        this.scheduleWakeup(10_000);
      }
    } finally {
      this.isLoopActive = false;
    }
  }

  private scheduleWakeup(delayMs: number) {
    if (!this.state.engineEnabled) return;
    if (this.timerHandle) clearTimeout(this.timerHandle);
    this.timerHandle = setTimeout(() => {
      this.timerHandle = null;
      void this.runBackgroundCycle();
    }, Math.max(500, delayMs));
  }

  private recordDiscoveredPdfLink(url: string, anchorText: string, source: EngineSourceRecord) {
    if (!this.isSafeUrl(url)) return;
    const linkId = shortHashId('lnk', url);
    if (this.state.links[linkId]) return; // delta-only: never overwrite already probed/discovered URL

    let fileName = 'document.pdf';
    try {
      const parsed = new URL(url);
      const base = decodeSafeUri(path.basename(parsed.pathname || ''));
      if (base && base.length > 2) fileName = base.slice(0, 200);
    } catch {}

    const cls = classifyDiscoveredLink({
      url,
      fileName,
      anchorText,
      sourceName: source.name,
    });

    if (cls.isCommercialBlocked || cls.isWrongGrade) {
      // Do not pollute catalog with commercial books or 1st/3rd prep/secondary/azhar links
      return;
    }

    this.state.links[linkId] = {
      linkId,
      url: url.slice(0, 1000),
      fileName,
      anchorText: anchorText.slice(0, 220),
      sourceId: source.sourceId,
      sourceName: source.name.slice(0, 140),
      expectedSubject: cls.expectedSubject,
      expectedTerm: cls.expectedTerm,
      expectedFileType: cls.expectedFileType,
      year: cls.year,
      confidence: 0,
      matchedSlotId: '',
      status: 'discovered',
      updatedAt: new Date().toISOString(),
    };
    source.pdfLinksFound += 1;
  }

  private async crawlSourceTwoLevels(source: EngineSourceRecord) {
    const now = new Date().toISOString();
    source.status = 'scanning';
    source.updatedAt = now;

    // BFS queue strictly limited to depth <= 2
    const queue: Array<{ url: string; depth: number; isSitemap?: boolean }> = [];
    for (const seed of source.seedUrls) {
      if (!this.state.crawledPageUrls[seed] && this.isSafeUrl(seed)) {
        queue.push({ url: seed, depth: 0, isSitemap: seed.endsWith('.xml') });
      }
    }

    let pagesThisSource = 0;
    let firstError = '';

    while (queue.length > 0 && pagesThisSource < MAX_PAGES_PER_SOURCE) {
      if (!this.state.engineEnabled) break;
      const item = queue.shift()!;
      if (this.state.crawledPageUrls[item.url]) continue;

      this.state.crawledPageUrls[item.url] = new Date().toISOString();
      pagesThisSource += 1;
      source.pagesScanned += 1;

      const res = await this.safeFetch(
        item.url,
        7500,
        item.isSitemap
          ? 'application/xml,text/xml,text/html,*/*;q=0.7'
          : 'text/html,application/xhtml+xml,*/*;q=0.7'
      );
      if (!res.resp) {
        if (!firstError) firstError = res.errorReason || 'تعذر الوصول للمصدر';
        continue;
      }

      const resp = res.resp;
      if (!resp.ok) {
        if (!firstError) firstError = `HTTP ${resp.status} (${item.url})`;
        try {
          await resp.body?.cancel();
        } catch {}
        continue;
      }

      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/pdf')) {
        try {
          await resp.body?.cancel();
        } catch {}
        this.recordDiscoveredPdfLink(res.finalUrl, source.name, source);
        continue;
      }

      if (!ct.includes('html') && !ct.includes('xml') && !ct.includes('text')) {
        try {
          await resp.body?.cancel();
        } catch {}
        continue;
      }

      let body = '';
      try {
        body = (await resp.text()).slice(0, 260000);
      } catch {
        continue;
      }

      if (item.isSitemap || ct.includes('xml')) {
        const locRegex = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
        let locMatch: RegExpExecArray | null;
        while ((locMatch = locRegex.exec(body)) !== null) {
          const foundUrl = normalizeDirectPdfUrl(locMatch[1], res.finalUrl);
          if (!foundUrl || !this.isSafeUrl(foundUrl)) continue;
          if (looksLikePdfCandidate(foundUrl, '')) {
            this.recordDiscoveredPdfLink(foundUrl, decodeSafeUri(path.basename(foundUrl)), source);
          } else if (foundUrl.endsWith('.xml') && item.depth === 0 && queue.length < 30) {
            if (!this.state.crawledPageUrls[foundUrl]) {
              queue.push({ url: foundUrl, depth: 1, isSitemap: true });
            }
          } else if (
            item.depth < 2 &&
            queue.length < 35 &&
            isRelevantInternalPageUrl(foundUrl, source.baseUrl, '')
          ) {
            if (!this.state.crawledPageUrls[foundUrl]) {
              queue.push({ url: foundUrl, depth: item.depth + 1 });
            }
          }
        }
        continue;
      }

      // Extract anchor hrefs & titles
      const anchorRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = anchorRegex.exec(body)) !== null) {
        const rawHref = match[1];
        const anchorText = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        const abs = normalizeDirectPdfUrl(rawHref, res.finalUrl);
        if (!abs || !this.isSafeUrl(abs)) continue;

        if (looksLikePdfCandidate(abs, anchorText)) {
          this.recordDiscoveredPdfLink(abs, anchorText, source);
        } else if (
          item.depth < 2 &&
          queue.length < 40 &&
          isRelevantInternalPageUrl(abs, source.baseUrl, anchorText) &&
          !this.state.crawledPageUrls[abs]
        ) {
          queue.push({ url: abs, depth: item.depth + 1 });
        }
      }

      // Also capture inline iframe/embed or plain URLs pointing to .pdf
      const rawPdfRegex = /https?:\/\/[^\s"'<>]+\.pdf(?:\?[^\s"'<>]*)?/gi;
      let pdfMatch: RegExpExecArray | null;
      while ((pdfMatch = rawPdfRegex.exec(body)) !== null) {
        const abs = normalizeDirectPdfUrl(pdfMatch[0], res.finalUrl);
        if (abs && this.isSafeUrl(abs)) {
          this.recordDiscoveredPdfLink(abs, '', source);
        }
      }
    }

    source.lastCrawledAt = new Date().toISOString();
    source.status = pagesThisSource === 0 && firstError ? 'error' : 'completed';
    if (firstError) source.lastError = firstError.slice(0, 400);
    source.updatedAt = source.lastCrawledAt;
  }

  private async runLocalArabicMatching() {
    const missingSlots = this.getMissingOpenSlots();
    if (missingSlots.length === 0) return;

    const now = new Date().toISOString();
    const linksToMatch = Object.values(this.state.links).filter(
      (l) => l.status === 'discovered' || l.status === 'unmatched'
    );

    for (const link of linksToMatch) {
      let bestSlot: EngineSlotDef | null = null;
      let bestScore = 0;

      for (const slot of missingSlots) {
        const sc = scoreLinkAgainstSlot(link, slot);
        if (sc > bestScore) {
          bestScore = sc;
          bestSlot = slot;
        }
      }

      link.confidence = bestScore;
      link.matchedSlotId = bestSlot ? bestSlot.id : '';
      link.updatedAt = now;

      if (bestSlot && bestScore >= 75) {
        link.status = 'matched_high';
        const jobId = shortHashId('job', `${bestSlot.id}::${link.url}`);
        if (!this.state.jobs[jobId]) {
          this.state.jobs[jobId] = {
            jobId,
            kind: 'verify_job',
            slotId: bestSlot.id,
            linkId: link.linkId,
            sourceUrl: link.url,
            confidence: bestScore,
            status: 'queued',
            currentStep: 'مطابقة عربية عالية الثقة — في انتظار فحص %PDF-',
            updatedAt: now,
          };
        }
      } else if (bestSlot && bestScore >= 45) {
        link.status = 'matched_medium';
        const reviewId = shortHashId('rev', `${bestSlot.id}::${link.url}`);
        if (!this.state.reviews[reviewId]) {
          this.state.reviews[reviewId] = {
            reviewId,
            linkId: link.linkId,
            slotId: bestSlot.id,
            subjectId: bestSlot.subjectId,
            term: bestSlot.term,
            fileType: bestSlot.fileType,
            slotLabel: bestSlot.label,
            candidateUrl: link.url,
            candidateTitle: link.anchorText || link.fileName || link.url,
            sourceName: link.sourceName,
            confidence: bestScore,
            decision: 'pending',
            updatedAt: now,
          };
        }
      } else {
        link.status = 'unmatched';
      }
    }
  }

  private async executeVerifyAndStageJob(job: EngineJobRecord) {
    const slot = OPEN_PREP2_SLOTS.find((s) => s.id === job.slotId);
    if (!slot || this.isSlotFulfilled(slot)) {
      job.status = 'done';
      job.currentStep = 'موجود مسبقاً — تم التخطي';
      job.updatedAt = new Date().toISOString();
      return;
    }

    const url = job.sourceUrl || '';
    if (!url) {
      job.status = 'failed';
      job.failureReason = 'رابط غير صالح';
      job.updatedAt = new Date().toISOString();
      return;
    }

    job.status = 'verifying';
    job.currentStep = `فحص %PDF- والحجم: ${url}`;
    job.updatedAt = new Date().toISOString();

    const probe = await this.probePdf(url, 16000);
    const doneAt = new Date().toISOString();
    const link = job.linkId ? this.state.links[job.linkId] : undefined;

    if (!probe.ok || !probe.pdfBase64) {
      const reason = probe.reason || `HTTP ${probe.status || 404} — فشل فحص %PDF-`;
      job.status = 'failed';
      job.failureReason = reason;
      job.currentStep = 'مرفوض بعد الفحص';
      job.updatedAt = doneAt;
      if (link) {
        link.status = 'probed_failed';
        link.failureReason = reason;
        link.updatedAt = doneAt;
      }
      for (const rev of Object.values(this.state.reviews)) {
        if (rev.candidateUrl === url && rev.decision === 'accepted') {
          rev.failureReason = reason;
          rev.updatedAt = doneAt;
        }
      }
      return;
    }

    // Verified %PDF- -> write safely to ./data/staged-pdfs/ for automatic curriculum/prep_2 sync
    this.ensureDirs();
    const stagedId = shortHashId('stg', `${slot.id}::${url}`);
    const fileName = `${slot.id}.pdf`;
    const diskPath = path.join(STAGED_PDF_DIR, `${stagedId}.pdf`);
    try {
      const bytes = Buffer.from(probe.pdfBase64, 'base64');
      fs.writeFileSync(diskPath, bytes);
    } catch (ioErr: any) {
      job.status = 'failed';
      job.failureReason = `تعذر حفظ الملف المؤقت على القرص: ${ioErr?.message || 'IO_ERROR'}`;
      job.updatedAt = doneAt;
      return;
    }

    const sizeMB = probe.sizeBytes / (1024 * 1024);
    const fileSize =
      sizeMB >= 0.1 ? `${sizeMB.toFixed(2)} MB` : `${Math.max(1, Math.round(probe.sizeBytes / 1024))} KB`;
    const subName = SUBJECT_NAMES[slot.subjectId];
    const termAr = slot.term === 'term1' ? 'الترم الأول' : 'الترم الثاني';

    this.state.stagedPdfs[stagedId] = {
      stagedId,
      slotId: slot.id,
      subjectId: slot.subjectId,
      term: slot.term,
      fileType: slot.fileType,
      series: slot.series,
      title: slot.label,
      sourceUrl: probe.finalUrl || url,
      fileName,
      fileSize,
      sizeBytes: probe.sizeBytes,
      diskPath,
      contentText:
        `[ملف PDF تم التحقق من توقيعه %PDF- وفحصه تلقائياً عبر المحرك الخلفي]\n` +
        `المادة: ${subName} — ${termAr} (${slot.fileType})\n` +
        `العنوان: ${slot.label}\n` +
        `الملف: ${fileName} (${fileSize})\n` +
        `المصدر الموثق: ${probe.finalUrl || url}`,
      syncedToFirebase: false,
      createdAt: doneAt,
    };

    if (!this.state.fulfilledKeys.includes(slot.dedupeKey)) {
      this.state.fulfilledKeys.push(slot.dedupeKey);
    }
    job.status = 'done';
    job.currentStep = `تم التحقق %PDF- والحفظ (${fileSize}) ✅`;
    job.updatedAt = doneAt;
    if (link) {
      link.status = 'uploaded';
      link.updatedAt = doneAt;
    }
  }

  private async runFallbackSearchForSlot(slot: EngineSlotDef) {
    const now = new Date().toISOString();
    this.state.searchedSlotIds[slot.id] = now;
    this.state.lastSearchAt = Date.now();

    const subName = SUBJECT_NAMES[slot.subjectId];
    const termAr = slot.term === 'term1' ? 'الترم الأول' : 'الترم الثاني';
    const q = `${slot.fileType} ${subName} الصف الثاني الإعدادي ${termAr} pdf مصر`;

    const candidates: Array<{ url: string; title: string; provider: string }> = [];
    let hit429 = false;

    const braveKey = (process.env.BRAVE_SEARCH_API_KEY || '').trim();
    const tavilyKey = (process.env.TAVILY_API_KEY || '').trim();

    if (braveKey) {
      try {
        const resp = await fetch(
          `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=5`,
          {
            headers: {
              Accept: 'application/json',
              'X-Subscription-Token': braveKey,
            },
          }
        );
        if (resp.status === 429) {
          hit429 = true;
        } else if (resp.ok) {
          const data: any = await resp.json();
          for (const item of data?.web?.results || []) {
            if (item?.url && this.isSafeUrl(item.url)) {
              candidates.push({ url: item.url, title: String(item.title || item.url), provider: 'Brave' });
            }
          }
        }
      } catch {}
    } else if (tavilyKey) {
      try {
        const resp = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: tavilyKey,
            query: q,
            max_results: 5,
            search_depth: 'basic',
          }),
        });
        if (resp.status === 429) {
          hit429 = true;
        } else if (resp.ok) {
          const data: any = await resp.json();
          for (const item of data?.results || []) {
            if (item?.url && this.isSafeUrl(item.url)) {
              candidates.push({ url: item.url, title: String(item.title || item.url), provider: 'Tavily' });
            }
          }
        }
      } catch {}
    } else {
      const ai = this.getAi();
      if (ai) {
        try {
          const interaction = await ai.interactions.create({
            model: 'gemini-helium',
            input: `ابحث عن رابط PDF مباشر مجاني ومفتوح لـ "${q}" بدون كتب خارجية تجارية.`,
            tools: [{ type: 'google_search' }],
            store: false,
          });
          for (const step of interaction.steps ?? []) {
            if (step.type === 'model_output') {
              for (const block of step.content ?? []) {
                if (block.type === 'text') {
                  for (const ann of block.annotations ?? []) {
                    if (ann.type === 'url_citation' && ann.url && this.isSafeUrl(ann.url)) {
                      candidates.push({
                        url: ann.url,
                        title: String(ann.title || ann.url),
                        provider: 'GeminiSearch',
                      });
                    }
                  }
                }
              }
            }
          }
        } catch (err: any) {
          const msg = String(err?.message || '');
          if (err?.status === 429 || msg.includes('429')) {
            hit429 = true;
          }
        }
      }
    }

    if (hit429) {
      delete this.state.searchedSlotIds[slot.id]; // allow retry after cooldown
      this.state.cooldownUntil = Date.now() + COOLDOWN_429_MS;
      this.state.status = 'cooldown';
      this.state.currentTask = 'HTTP 429 — فترة تهدئة 10 دقائق للبحث الاحتياطي وسيكمل المحرك تلقائياً';
      return;
    }

    if (candidates.length === 0) return;

    const searchSource: EngineSourceRecord = {
      sourceId: 'fallback_search',
      name: candidates[0].provider,
      baseUrl: 'https://moe.gov.eg/',
      seedUrls: [],
      status: 'completed',
      pagesScanned: 1,
      pdfLinksFound: 0,
      updatedAt: now,
    };

    for (const cand of candidates.slice(0, 3)) {
      const normalized = normalizeDirectPdfUrl(cand.url, cand.url) || cand.url;
      this.recordDiscoveredPdfLink(normalized, cand.title, searchSource);
    }
    await this.runLocalArabicMatching();
  }
}
