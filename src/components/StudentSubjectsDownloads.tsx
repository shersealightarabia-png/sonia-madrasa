import React, { useState, useEffect } from 'react';
import {
  ArrowRight,
  Download,
  CheckCircle2,
  BookOpen,
  Search,
  WifiOff,
  Loader2,
  Play,
} from 'lucide-react';
import { CurriculumFileRecord, SubjectId } from '../types';
import { GOVERNMENT_SUBJECTS } from '../data/curriculumData';
import {
  getOfflinePageCountForSubject,
  loadOfflineFiles,
  saveOfflineSubjectFiles,
} from '../lib/offlineSearchDB';

interface StudentSubjectsDownloadsProps {
  curriculumFiles: CurriculumFileRecord[];
  onBack: () => void;
  onOpenSubject: (subjectId: SubjectId) => void;
  onOpenSearch: (subjectId: SubjectId) => void;
}

export const StudentSubjectsDownloads: React.FC<StudentSubjectsDownloadsProps> = ({
  curriculumFiles,
  onBack,
  onOpenSubject,
  onOpenSearch,
}) => {
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(new Set());
  const [pageCounts, setPageCounts] = useState<Record<string, number>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'info'; text: string } | null>(null);

  const refreshLocalCounts = async () => {
    const localFiles = await loadOfflineFiles();
    setDownloadedIds(new Set(localFiles.map((f) => f.id)));
    const nextCounts: Record<string, number> = {};
    for (const s of GOVERNMENT_SUBJECTS) {
      nextCounts[s.id] = await getOfflinePageCountForSubject(s.id);
    }
    setPageCounts(nextCounts);
  };

  useEffect(() => {
    void refreshLocalCounts();
  }, [curriculumFiles.length]);

  const handleDownloadScope = async (
    subjectId: SubjectId,
    subjectName: string,
    term: 'all' | 'term1' | 'term2'
  ) => {
    const scopeKey = `${subjectId}_${term}`;
    const targetFiles = curriculumFiles.filter(
      (f) => f.subjectId === subjectId && (term === 'all' || f.term === term)
    );

    if (targetFiles.length === 0) {
      const termLabel = term === 'term1' ? 'الترم الأول' : term === 'term2' ? 'الترم الثاني' : 'الترمين';
      setNotice({
        type: 'info',
        text: `لا توجد ملفات مرفوعة بعد لمادة ${subjectName} (${termLabel}). ستظهر هنا تلقائياً فور رفعها من الأستاذة سونيا.`,
      });
      return;
    }

    setBusyKey(scopeKey);
    setNotice(null);
    try {
      const res = await saveOfflineSubjectFiles(targetFiles);
      await refreshLocalCounts();
      const termLabel = term === 'term1' ? 'الترم الأول' : term === 'term2' ? 'الترم الثاني' : 'المادة كاملة';
      setNotice({
        type: 'ok',
        text: `تم تحميل ${termLabel} لـ ${subjectName} على جهازك (${res.savedFiles} ملف / ${res.savedPages} صفحة) — جاهزة الآن بدون نت ✅`,
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      className="min-h-[100dvh] w-full max-w-md mx-auto ivory-pattern-bg pb-24 shadow-2xl overflow-x-hidden"
      dir="rtl"
    >
      <header className="navy-diamond-bg px-3 pt-3 pb-5 rounded-b-[28px] border-b-[3px] border-[#d4af37]">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-1.5 rounded-full border border-[#e0b94b] bg-[#081834]/80 px-3.5 py-1.5 text-xs font-extrabold text-[#f3d77c] cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            <span>رجوع</span>
          </button>

          <div className="text-center">
            <h1 className="text-[15px] font-black text-[#fbf0be]">موادي وتحميلها بدون نت</h1>
            <p className="text-[10px] font-bold text-[#e6c257]/90">
              الصف الثاني الإعدادي — حكومي عربي 2026/2027
            </p>
          </div>

          <span className="w-9 h-9 rounded-full border border-[#e0b94b]/60 bg-[#081834]/80 flex items-center justify-center text-[#f3d77c]">
            <WifiOff className="w-4 h-4" />
          </span>
        </div>
      </header>

      <main className="px-3 pt-3 space-y-3">
        {notice && (
          <div
            className={`rounded-2xl px-3 py-2.5 text-xs font-bold flex items-start gap-2 border ${
              notice.type === 'ok'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-amber-50 border-amber-300 text-amber-900'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{notice.text}</span>
          </div>
        )}

        <div className="luxury-card rounded-2xl p-3 text-[11.5px] font-bold text-[#0c2246] leading-relaxed flex items-start gap-2.5">
          <BookOpen className="w-5 h-5 text-[#c89b3c] shrink-0 mt-0.5" />
          <p>
            اختر مادتك واضغط على <strong>تحميل الترم الأول</strong> أو{' '}
            <strong>تحميل الترم الثاني</strong> أو <strong>المادة كاملة</strong> لحفظها على
            تليفونك أو التابلت وتذاكر وتبحث فيها في أي وقت من غير نت.
          </p>
        </div>

        <div className="space-y-2.5">
          {GOVERNMENT_SUBJECTS.map((sub) => {
            const subFiles = curriculumFiles.filter((f) => f.subjectId === sub.id);
            const t1Files = subFiles.filter((f) => f.term === 'term1');
            const t2Files = subFiles.filter((f) => f.term === 'term2');
            const savedCount = subFiles.filter((f) => downloadedIds.has(f.id)).length;
            const localPages = pageCounts[sub.id] || 0;
            const allSaved = subFiles.length > 0 && savedCount === subFiles.length;

            return (
              <section key={sub.id} className="luxury-card rounded-3xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-10 h-10 rounded-2xl flex items-center justify-center text-white text-sm font-black shrink-0 shadow ${sub.badgeBg}`}
                    >
                      {sub.shortGlyph}
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-[14px] font-black text-[#0c2246] truncate">{sub.name}</h2>
                      <p className="text-[10.5px] font-bold text-slate-600">
                        المتاح: {subFiles.length} ملف (ترم1: {t1Files.length} • ترم2: {t2Files.length})
                      </p>
                    </div>
                  </div>

                  {allSaved ? (
                    <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-800 px-2.5 py-0.5 text-[10px] font-black">
                      <CheckCircle2 className="w-3 h-3" />
                      محفوظة
                    </span>
                  ) : localPages > 0 ? (
                    <span className="shrink-0 rounded-full bg-amber-100 border border-amber-300 text-amber-900 px-2.5 py-0.5 text-[10px] font-black">
                      {localPages} ص
                    </span>
                  ) : null}
                </div>

                {/* Download choices for student: Term 1 / Term 2 / Whole Subject */}
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    disabled={busyKey === `${sub.id}_term1`}
                    onClick={() => handleDownloadScope(sub.id, sub.name, 'term1')}
                    className="rounded-xl border border-[#d4af37]/70 bg-[#fdf9ec] hover:bg-[#fbf0be] py-2 px-1 text-[10.5px] font-black text-[#0c2246] flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    {busyKey === `${sub.id}_term1` ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Download className="w-3 h-3 text-[#9b6e19]" />
                    )}
                    <span>ترم 1 ({t1Files.length})</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyKey === `${sub.id}_term2`}
                    onClick={() => handleDownloadScope(sub.id, sub.name, 'term2')}
                    className="rounded-xl border border-[#d4af37]/70 bg-[#fdf9ec] hover:bg-[#fbf0be] py-2 px-1 text-[10.5px] font-black text-[#0c2246] flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    {busyKey === `${sub.id}_term2` ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Download className="w-3 h-3 text-[#9b6e19]" />
                    )}
                    <span>ترم 2 ({t2Files.length})</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyKey === `${sub.id}_all`}
                    onClick={() => handleDownloadScope(sub.id, sub.name, 'all')}
                    className="rounded-xl bg-[#0c2246] border border-[#e6c257] py-2 px-1 text-[10.5px] font-black text-[#fbf0be] flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    {busyKey === `${sub.id}_all` ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Download className="w-3 h-3 text-[#f3d77c]" />
                    )}
                    <span>المادة كلها</span>
                  </button>
                </div>

                {/* Open Lesson & Offline Search */}
                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onOpenSubject(sub.id)}
                    className="flex-1 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white py-2 text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>ادخل الحصة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenSearch(sub.id)}
                    className="flex-1 rounded-xl border border-[#0c2246]/30 bg-white hover:bg-slate-50 text-[#0c2246] py-2 text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Search className="w-3.5 h-3.5 text-[#9b6e19]" />
                    <span>بحث بدون نت</span>
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      </main>
    </div>
  );
};
