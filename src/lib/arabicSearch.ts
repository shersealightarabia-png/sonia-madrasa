import { CurriculumFileRecord, SubjectId } from '../types';

export interface IndexedPageChunk {
  fileId: string;
  fileTitle: string;
  fileType: CurriculumFileRecord['fileType'];
  series: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  unit: string;
  lesson: string;
  pageNumber: number;
  pageLabel: string;
  rawText: string;
  normalizedText: string;
}

export interface OfflineSearchResult {
  id: string;
  fileId: string;
  fileTitle: string;
  fileType: CurriculumFileRecord['fileType'];
  series: string;
  subjectId: SubjectId;
  term: 'term1' | 'term2';
  unit: string;
  lesson: string;
  pageNumber: number;
  pageLabel: string;
  pageText: string;
  snippet: string;
  matchCount: number;
}

/**
 * Normalize Arabic text so offline search matches reliably with or without
 * tashkeel (diacritics), hamza variants, tatweel, ta-marbuta/ha, and alef-maqsura/ya.
 */
export function normalizeArabic(input: string): string {
  return (input || '')
    .toLowerCase()
    // Remove Arabic diacritics (tashkeel) and tatweel
    .replace(/[\u0617-\u061A\u064B-\u0652\u0670\u0640]/g, '')
    // Normalize alef forms
    .replace(/[أإآٱ]/g, 'ا')
    // Normalize ya / alef maqsura
    .replace(/ى/g, 'ي')
    // Normalize ta marbuta / ha
    .replace(/ة/g, 'ه')
    // Normalize hamza carriers
    .replace(/[ؤئ]/g, 'ء')
    // Collapse whitespace
    .replace(/\s+/g, ' ')
    .trim();
}

function parseStartPage(pageRange?: string): number {
  if (!pageRange) return 1;
  const match = String(pageRange).match(/\d+/);
  return match ? Math.max(1, Number(match[0])) : 1;
}

/**
 * Split a curriculum file's contentText into indexed page chunks.
 * Respects explicit page markers like:
 *   [ص 12]  |  صفحة 12  |  --- ص 12 ---  |  form-feed (\f)
 * Otherwise splits cleanly by paragraph boundaries (~900 chars/page).
 */
export function splitFileIntoPages(file: CurriculumFileRecord): IndexedPageChunk[] {
  const text = (file.contentText || '').trim();
  if (!text) return [];

  const startPage = parseStartPage(file.pageRange);
  const chunks: IndexedPageChunk[] = [];

  // Check for explicit page markers first (supports both standalone line and inline "[ص 12] نص...")
  const markerRegex = /(?:^|\n)\s*(?:[-=]{2,}\s*)?(?:\[\s*(?:ص|صفحة|صفحه|page)\s*[:\-]?\s*(\d+)\s*\]|(?:ص|صفحة|صفحه|page)\s*[:\-]?\s*(\d+)(?=\s*(?:[-=]{2,})?\s*(?:\n|$|[:\-])))/gi;
  const parts: Array<{ pageNum: number; body: string }> = [];
  let lastIdx = 0;
  let currentPageNum = startPage;
  let foundMarker = false;
  let m: RegExpExecArray | null;

  while ((m = markerRegex.exec(text)) !== null) {
    const before = text.slice(lastIdx, m.index).trim();
    if (before) {
      parts.push({ pageNum: currentPageNum, body: before });
    }
    const parsedNum = Number(m[1] || m[2]);
    currentPageNum = Math.max(1, parsedNum || currentPageNum);
    foundMarker = true;
    lastIdx = markerRegex.lastIndex;
  }

  const tail = text.slice(lastIdx).trim();
  if (foundMarker) {
    if (tail) parts.push({ pageNum: currentPageNum, body: tail });
  } else if (text.includes('\f')) {
    // Form-feed separated pages (common in exported PDF text)
    text
      .split('\f')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((body, idx) => {
        parts.push({ pageNum: startPage + idx, body });
      });
  } else {
    // Paragraph chunking (~900 chars per virtual page)
    const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    let buffer = '';
    let pageOffset = 0;
    for (const para of paragraphs) {
      if (buffer && buffer.length + para.length > 900) {
        parts.push({ pageNum: startPage + pageOffset, body: buffer });
        pageOffset += 1;
        buffer = para;
      } else {
        buffer = buffer ? `${buffer}\n\n${para}` : para;
      }
    }
    if (buffer) {
      parts.push({ pageNum: startPage + pageOffset, body: buffer });
    }
  }

  for (const part of parts) {
    chunks.push({
      fileId: file.id,
      fileTitle: file.title,
      fileType: file.fileType,
      series: file.series,
      subjectId: file.subjectId,
      term: file.term,
      unit: file.unit || 'الوحدة الأولى',
      lesson: file.lesson || file.title,
      pageNumber: part.pageNum,
      pageLabel: `ص ${part.pageNum}`,
      rawText: part.body,
      normalizedText: normalizeArabic(part.body),
    });
  }

  return chunks;
}

/**
 * Extract a concise Arabic snippet centered around the matched keyword.
 */
function buildSnippet(rawText: string, query: string): string {
  const normQuery = normalizeArabic(query);
  if (!normQuery) return rawText.slice(0, 140);

  // Locate approximate position in rawText by checking lines first
  const lines = rawText.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (normalizeArabic(line).includes(normQuery)) {
      return line.length > 170 ? `${line.slice(0, 170)}...` : line;
    }
  }

  const fallback = rawText.replace(/\s+/g, ' ').trim();
  return fallback.length > 170 ? `${fallback.slice(0, 170)}...` : fallback;
}

/**
 * Pure offline search inside downloaded/indexed files for ONE subject.
 * Works 100% locally with ZERO network calls.
 */
export function searchOfflineInSubject(
  files: CurriculumFileRecord[],
  subjectId: SubjectId,
  query: string
): {
  results: OfflineSearchResult[];
  indexedFilesCount: number;
  indexedPagesCount: number;
} {
  const subjectFiles = files.filter((f) => f.subjectId === subjectId);
  const allPages = subjectFiles.flatMap((f) => splitFileIntoPages(f));

  const normQuery = normalizeArabic(query);
  if (!normQuery) {
    return {
      results: [],
      indexedFilesCount: subjectFiles.length,
      indexedPagesCount: allPages.length,
    };
  }

  const tokens = normQuery.split(' ').filter(Boolean);
  const results: OfflineSearchResult[] = [];

  const pageCountByFile = new Map<string, number>();
  for (const p of allPages) {
    pageCountByFile.set(p.fileId, (pageCountByFile.get(p.fileId) || 0) + 1);
  }

  for (const page of allPages) {
    const isSinglePageFile = (pageCountByFile.get(page.fileId) || 1) === 1;
    const metaNorm = normalizeArabic(`${page.fileTitle} ${page.unit} ${page.lesson}`);
    const targetNorm = isSinglePageFile ? `${metaNorm} ${page.normalizedText}` : page.normalizedText;

    const allMatch = tokens.every((tok) => targetNorm.includes(tok));
    if (!allMatch) continue;

    let matchCount = 0;
    for (const tok of tokens) {
      let pos = 0;
      let tokHits = 0;
      while ((pos = page.normalizedText.indexOf(tok, pos)) !== -1) {
        tokHits += 1;
        pos += tok.length;
      }
      if (tokHits === 0 && isSinglePageFile && metaNorm.includes(tok)) {
        tokHits = 1;
      }
      matchCount += tokHits;
    }

    results.push({
      id: `${page.fileId}_p${page.pageNumber}`,
      fileId: page.fileId,
      fileTitle: page.fileTitle,
      fileType: page.fileType,
      series: page.series,
      subjectId: page.subjectId,
      term: page.term,
      unit: page.unit,
      lesson: page.lesson,
      pageNumber: page.pageNumber,
      pageLabel: page.pageLabel,
      pageText: page.rawText,
      snippet: buildSnippet(page.rawText, query),
      matchCount: Math.max(1, matchCount),
    });
  }

  results.sort((a, b) => b.matchCount - a.matchCount || a.pageNumber - b.pageNumber);

  return {
    results,
    indexedFilesCount: subjectFiles.length,
    indexedPagesCount: allPages.length,
  };
}
