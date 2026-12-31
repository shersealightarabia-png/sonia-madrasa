import React, { useState, useMemo } from 'react';
import {
  Search,
  BookOpen,
  WifiOff,
  FileText,
  ArrowRight,
  Sparkles,
  AlertCircle,
  X,
} from 'lucide-react';
import {
  CurriculumFileRecord,
  LessonPageContext,
  SubjectId,
} from '../types';
import { GOVERNMENT_SUBJECTS, getSubjectById } from '../data/curriculumData';
import {
  normalizeArabic,
  OfflineSearchResult,
  searchOfflineInSubject,
} from '../lib/arabicSearch';

interface OfflineSubjectSearchProps {
  files: CurriculumFileRecord[];
  initialSubjectId: SubjectId;
  onExplainPage: (lesson: LessonPageContext) => void;
  onClose?: () => void;
  onGoToLibrary?: () => void;
  compact?: boolean;
}

const SAMPLE_KEYWORDS_BY_SUBJECT: Partial<Record<SubjectId, string[]>> = {
  arabic: ['المد', 'القواعد', 'النعت', 'المعرب', 'المبني'],
  math: ['الجذر', 'المثلث', 'المعادلة', 'التحليل'],
  science: ['الذرة', 'الموجات', 'الأوزون', 'الصوت'],
  social: ['الوطن العربي', 'الهجرة', 'التضاريس'],
  english: ['past', 'future', 'technology'],
  religion: ['المد', 'الفرقان', 'الصلاة', 'التوحيد'],
  art: ['الزخرفة', 'الألوان'],
  ict: ['HTML', 'JavaScript', 'الويب'],
};

function renderHighlighted(text: string, query: string) {
  const normQ = normalizeArabic(query);
  if (!normQ) return text;
  const tokens = normQ.split(' ').filter((t) => t.length > 0);
  if (tokens.length === 0) return text;

  const words = text.split(/(\s+)/);
  return words.map((part, idx) => {
    if (/^\s+$/.test(part)) return part;
    const normPart = normalizeArabic(part);
    const hit = tokens.some((tok) => normPart.includes(tok));
    if (!hit) return part;
    return (
      <mark
        key={idx}
        className="bg-[#f5d36b]/90 text-[#051126] font-black rounded px-0.5"
      >
        {part}
      </mark>
    );
  });
}

export const OfflineSubjectSearch: React.FC<OfflineSubjectSearchProps> = ({
  files,
  initialSubjectId,
  onExplainPage,
  onClose,
  onGoToLibrary,
  compact,
}) => {
  const [subjectId, setSubjectId] = useState<SubjectId>(initialSubjectId);
  const [query, setQuery] = useState('');
  const [selectedResult, setSelectedResult] = useState<OfflineSearchResult | null>(null);

  const subject = getSubjectById(subjectId);
  const sampleChips = SAMPLE_KEYWORDS_BY_SUBJECT[subjectId] || [];

  const { results, indexedFilesCount, indexedPagesCount } = useMemo(
    () => searchOfflineInSubject(files, subjectId, query),
    [files, subjectId, query]
  );

  const trimmedQuery = query.trim();
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  const handleOpenResult = (item: OfflineSearchResult) => {
    setSelectedResult(item);
  };

  const handleExplainNow = (item: OfflineSearchResult) => {
    onExplainPage({
      subjectId: item.subjectId,
      fileTitle: item.fileTitle,
      fileType: item.fileType,
      series: item.series,
      term: item.term,
      unit: item.unit,
      lesson: item.lesson,
      pageNumber: item.pageNumber,
      pageLabel: item.pageLabel,
      pageText: item.pageText,
      query: trimmedQuery,
    });
  };

  // Page Reader View (opens directly inside the app when tapping any result)
  if (selectedResult) {
    return (
      <div className="space-y-3" dir="rtl">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSelectedResult(null)}
            className="flex items-center gap-1 rounded-full border border-[#d4af37] bg-[#0c2246] px-3 py-1.5 text-xs font-black text-[#fbf0be] cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>العودة للنتائج</span>
          </button>

          <span className="rounded-full bg-amber-100 border border-[#d4af37]/60 text-[#0c2246] px-2.5 py-1 text-[10.5px] font-black">
            {selectedResult.pageLabel}
          </span>
        </div>

        <div className="gold-frame-outer p-[2.5px] rounded-[24px]">
          <div className="ivory-parchment-board rounded-[21px] p-4 space-y-3">
            <div className="border-b border-[#d4af37]/50 pb-2">
              <p className="text-[10.5px] font-extrabold text-[#1c417a]">
                {getSubjectById(selectedResult.subjectId).name} •{' '}
                {selectedResult.term === 'term1' ? 'الترم الأول' : 'الترم الثاني'} •{' '}
                {selectedResult.fileType}
              </p>
              <h3 className="text-[15px] font-black text-[#091d3f] mt-0.5 leading-snug">
                {selectedResult.lesson}
              </h3>
              <p className="text-[10.5px] font-bold text-[#8f6314] mt-0.5">
                {selectedResult.fileTitle} — {selectedResult.unit} — {selectedResult.pageLabel}
              </p>
            </div>

            <div className="max-h-[340px] overflow-y-auto text-[13.5px] font-bold text-[#0c2246] leading-[1.85] whitespace-pre-line pl-1">
              {renderHighlighted(selectedResult.pageText, trimmedQuery)}
            </div>

            <button
              type="button"
              onClick={() => handleExplainNow(selectedResult)}
              className="w-full gold-button-navy rounded-2xl py-3 px-4 text-xs sm:text-sm font-black text-[#fbf0be] flex items-center justify-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-[#f3d77c]" />
              <span>اشرحي الصفحة دي يا أستاذة سونيا</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3" dir="rtl">
      {/* Header Banner */}
      <div className="luxury-card rounded-3xl p-3.5 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#0c2246] text-[#fbf0be] px-2.5 py-0.5 text-[10px] font-black">
                <WifiOff className="w-3 h-3 text-[#f3d77c]" />
                <span>بدون نت</span>
              </span>
              <span className="text-[10px] font-extrabold text-[#057a55]">
                {isOffline ? 'أنت الآن بدون إنترنت — البحث المحلي يعمل' : 'من ملفات الجهاز مباشرة'}
              </span>
            </div>
            <h2 className="text-[15px] font-black text-[#0c2246] mt-1">
              النوع التاني: بحث جوه المادة (بدون نت)
            </h2>
            <p className="text-[11px] font-semibold text-slate-600 leading-snug">
              اكتب أي كلمة (زي «المد» أو «القواعد» أو أي درس) وهتظهرلك كل الصفحات والدروس اللي فيها
              الكلمة من الكتب والمذكرات والامتحانات المحملة على جهازك.
            </p>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق البحث"
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-[#0c2246] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Subject Selector (All 8 Government Arabic subjects) */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {GOVERNMENT_SUBJECTS.map((s) => {
            const active = s.id === subjectId;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setSubjectId(s.id);
                  setSelectedResult(null);
                }}
                className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-black border transition cursor-pointer ${
                  active
                    ? 'bg-[#0c2246] text-[#fbf0be] border-[#e6c257]'
                    : 'bg-white text-[#0c2246] border-slate-200 hover:border-[#d4af37]'
                }`}
              >
                {s.name}
              </button>
            );
          })}
        </div>

        {/* Search Box */}
        <div className="relative">
          <Search className="w-4 h-4 text-[#9b6e19] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`ابحث في ملفات ${subject.name} بدون نت (مثال: المد)...`}
            aria-label="كلمة البحث"
            className="w-full rounded-2xl border-[1.8px] border-[#d4af37]/80 bg-white pr-10 pl-9 py-2.5 text-[13px] font-extrabold text-[#0c2246] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#d4af37]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="مسح البحث"
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Quick Search Chips */}
        {sampleChips.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] font-bold text-slate-500">كلمات سريعة:</span>
            {sampleChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setQuery(chip)}
                className="rounded-full bg-[#fbf0be]/70 border border-[#d4af37]/60 px-2.5 py-0.5 text-[10px] font-black text-[#0c2246] hover:bg-[#f3d77c] cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>
        )}

        {/* Honest Indexed Device Stats */}
        <div className="flex items-center justify-between text-[10.5px] font-extrabold text-slate-600 pt-0.5">
          <span>
            محفوظ على جهازك لـ {subject.name}:{' '}
            <strong className="text-[#0c2246]">{indexedFilesCount} ملف</strong> ({indexedPagesCount} صفحة مفهرسة)
          </span>
          {trimmedQuery && (
            <span className="text-[#057a55]">النتائج: {results.length}</span>
          )}
        </div>
      </div>

      {/* Results Area */}
      <div className={`space-y-2.5 ${compact ? 'max-h-[340px] overflow-y-auto pl-0.5' : ''}`}>
        {!trimmedQuery ? (
          <div className="rounded-2xl border border-dashed border-[#d4af37]/60 bg-white/80 p-5 text-center space-y-1.5">
            <BookOpen className="w-7 h-7 text-[#c89b3c] mx-auto" />
            <p className="text-xs font-black text-[#0c2246]">
              اكتب كلمة للبحث داخل ملفات {subject.name} المحملة
            </p>
            <p className="text-[10.5px] font-semibold text-slate-500">
              البحث يشتغل بالكامل على تليفونك أو التابلت من غير نت ويدعم الكلمات بالتشكيل أو بدونه.
            </p>
          </div>
        ) : indexedFilesCount === 0 ? (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-center space-y-2">
            <AlertCircle className="w-6 h-6 text-amber-700 mx-auto" />
            <p className="text-xs font-black text-[#0c2246]">
              الكلمة «{trimmedQuery}» مش موجودة في المادة المحملة
            </p>
            <p className="text-[11px] font-semibold text-amber-900">
              لا توجد ملفات أو نصوص محملة لمادة {subject.name} على جهازك حالياً. ارفع كتاب أو مذكرة المادة من المكتبة أو اضغط «تحميل الكل».
            </p>
            {onGoToLibrary && (
              <button
                type="button"
                onClick={onGoToLibrary}
                className="rounded-xl bg-[#057a55] text-white px-4 py-2 text-xs font-black cursor-pointer"
              >
                فتح المكتبة وتحميل الملفات
              </button>
            )}
          </div>
        ) : results.length === 0 ? (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-center space-y-1">
            <AlertCircle className="w-6 h-6 text-amber-700 mx-auto" />
            <p className="text-xs font-black text-[#0c2246]">
              الكلمة «{trimmedQuery}» مش موجودة في المادة المحملة
            </p>
            <p className="text-[10.5px] font-semibold text-amber-900">
              تم البحث في {indexedFilesCount} ملف ({indexedPagesCount} صفحة) من مادة {subject.name} ولم يتم العثور على هذه الكلمة.
            </p>
          </div>
        ) : (
          results.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleOpenResult(item)}
              className="w-full text-right luxury-card rounded-2xl p-3 space-y-1.5 hover:border-[#d4af37] transition cursor-pointer"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-black text-[#0c2246] truncate">{item.lesson}</p>
                  <p className="text-[10px] font-bold text-[#1c417a] flex items-center gap-1 mt-0.5 truncate">
                    <FileText className="w-3 h-3 shrink-0" />
                    <span>
                      {item.fileTitle} • {item.term === 'term1' ? 'ترم 1' : 'ترم 2'} • {item.unit}
                    </span>
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-[#0c2246] text-[#fbf0be] border border-[#e6c257] px-2.5 py-0.5 text-[10px] font-black">
                  {item.pageLabel}
                </span>
              </div>

              <p className="text-[11.5px] font-semibold text-slate-700 leading-relaxed line-clamp-2">
                {renderHighlighted(item.snippet, trimmedQuery)}
              </p>

              <div className="flex items-center justify-between pt-1 border-t border-[#d4af37]/25 text-[10px] font-extrabold text-[#057a55]">
                <span>اضغط لفتح الصفحة وشرحها مع الأستاذة سونيا</span>
                <span>{item.matchCount} تطابق</span>
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
};
