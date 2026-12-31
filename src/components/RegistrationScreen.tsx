import React, { useState } from 'react';
import { ArrowLeft, BookOpen, GraduationCap, Heart, CheckCircle2, AlertCircle } from 'lucide-react';
import { StudentProfile } from '../types';

interface RegistrationScreenProps {
  existingProfile: StudentProfile | null;
  onStartLocal: (studentName: string) => void;
  onGoogleLogin: () => Promise<void>;
  onFacebookLogin: () => Promise<void>;
  authError: string | null;
  authLoading: boolean;
}

export const RegistrationScreen: React.FC<RegistrationScreenProps> = ({
  existingProfile,
  onStartLocal,
  onGoogleLogin,
  onFacebookLogin,
  authError,
  authLoading,
}) => {
  const [studentName, setStudentName] = useState(existingProfile?.name || '');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleStart = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleaned = studentName.trim();
    if (!cleaned) {
      if (existingProfile?.name) {
        onStartLocal(existingProfile.name);
        return;
      }
      setLocalError('من فضلك اكتب اسم الطالب أولاً للبدء');
      return;
    }
    setLocalError(null);
    onStartLocal(cleaned);
  };

  return (
    <div
      className="h-[100dvh] w-full max-w-md mx-auto flex flex-col overflow-hidden ivory-pattern-bg shadow-2xl relative select-none"
      dir="rtl"
    >
      {/* Royal Sapphire Diamond Header with Logo + Ornamental Prayer */}
      <div className="navy-diamond-bg relative shrink-0 px-3 pt-3 pb-4 rounded-b-[28px] border-b-[3px] border-[#e6c257] shadow-[0_10px_28px_rgba(6,20,44,0.35)]">
        <div className="flex items-center justify-between gap-2.5">
          {/* Prayer Box */}
          <div className="flex-1 rounded-2xl border-[1.5px] border-[#e6c257]/75 bg-[#051126]/70 px-3 py-2 text-center shadow-[inset_0_2px_10px_rgba(0,0,0,0.35)]">
            <p className="font-serif text-[#fbf0be] text-[12.5px] sm:text-[13.5px] leading-[1.48] font-bold">
              بَارَكَ اللَّهُ فِي مُعَلِّمَتِنَا،
              <br />
              وَجَعَلَ الْعِلْمَ عَلَى يَدَيْهَا نُوراً
              <br />
              لِقُلُوبِنَا وَطَرِيقاً لِنَجَاحِنَا
            </p>
          </div>

          {/* Authentic Logo Crest */}
          <div className="gold-frame-outer p-[2.5px] rounded-2xl shrink-0">
            <div className="w-[68px] h-[80px] rounded-[13px] overflow-hidden bg-[#06152f]">
              <img
                src="/images/sonia-logo.png"
                alt="شعار المدرسة سونيا"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Main Content Area — Fits 100% in ONE mobile viewport with zero scrolling */}
      <form
        onSubmit={handleStart}
        className="flex-1 flex flex-col items-center justify-between px-4 py-2.5 min-h-0"
      >
        {/* Sonia Real Portrait inside Square Golden Frame */}
        <div className="flex flex-col items-center shrink-0">
          <div className="gold-frame-outer p-[4px] rounded-[22px]">
            <div className="w-[152px] h-[152px] sm:w-[168px] sm:h-[168px] rounded-[18px] overflow-hidden bg-[#0d254c] border border-[#0d254c]/40">
              <img
                src="/images/sonia-portrait-v3.jpg"
                alt="الأستاذة سونيا"
                className="w-full h-full object-cover object-top"
              />
            </div>
          </div>
        </div>

        {/* Welcome & Compact Student Name + Fixed Grade */}
        <div className="w-full space-y-1.5 shrink-0">
          <h1 className="text-center text-[15px] font-black text-[#0d254c] leading-tight">
            أهلاً وسهلاً بكم في تطبيق المدرسة سونيا
          </h1>

          <div className="grid grid-cols-12 gap-1.5">
            <input
              type="text"
              value={studentName}
              onChange={(e) => {
                setStudentName(e.target.value);
                if (localError) setLocalError(null);
              }}
              placeholder="اكتب اسم الطالب هنا..."
              aria-label="اسم الطالب"
              className="col-span-7 bg-white/95 border border-[#c89b3c]/70 rounded-xl px-2.5 py-1.5 text-[12px] font-bold text-[#0d254c] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#c89b3c]"
            />
            <div
              className="col-span-5 bg-[#0d254c]/8 border border-[#0d254c]/25 rounded-xl px-2 py-1.5 text-[10px] font-extrabold text-[#0d254c] flex items-center justify-center text-center leading-tight"
              title="التعليم الحكومي العربي حصرياً"
            >
              تانية إعدادي
              <br />
              حكومي عربي
            </div>
          </div>

          {(localError || authError) && (
            <div className="flex items-center gap-1.5 bg-red-50 border border-red-200 text-red-800 text-[10.5px] font-bold rounded-lg px-2.5 py-1">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{localError || authError}</span>
            </div>
          )}
        </div>

        {/* Primary CTA Button */}
        <button
          type="submit"
          disabled={authLoading}
          className="gold-button-navy w-full rounded-full py-2.5 px-5 flex items-center justify-center gap-3 text-white font-black text-[18px] active:scale-[0.98] transition cursor-pointer shrink-0 disabled:opacity-60"
        >
          <span>ابدأ مع سونيا</span>
          <span className="w-8 h-8 rounded-full border-2 border-[#e0b94b] bg-[#081834] flex items-center justify-center text-[#f3d77c]">
            <ArrowLeft className="w-4 h-4" />
          </span>
        </button>

        {/* Three Feature Icons Row */}
        <div className="w-full grid grid-cols-3 divide-x divide-x-reverse divide-[#c89b3c]/35 shrink-0 py-0.5">
          <div className="flex flex-col items-center gap-1 px-1">
            <div className="w-9 h-9 rounded-full bg-gradient-to-b from-[#173d78] to-[#081834] border-[1.8px] border-[#e6c257] flex items-center justify-center text-[#fbf0be] shadow-md">
              <BookOpen className="w-4 h-4" />
            </div>
            <span className="text-[11px] font-extrabold text-[#0c2246]">دروس تفاعلية</span>
          </div>
          <div className="flex flex-col items-center gap-1 px-1">
            <div className="w-9 h-9 rounded-full bg-gradient-to-b from-[#173d78] to-[#081834] border-[1.8px] border-[#e6c257] flex items-center justify-center text-[#fbf0be] shadow-md">
              <GraduationCap className="w-4 h-4" />
            </div>
            <span className="text-[11px] font-extrabold text-[#0c2246]">متابعة المستوى</span>
          </div>
          <div className="flex flex-col items-center gap-1 px-1">
            <div className="w-9 h-9 rounded-full bg-gradient-to-b from-[#173d78] to-[#081834] border-[1.8px] border-[#e6c257] flex items-center justify-center text-[#fbf0be] shadow-md">
              <Heart className="w-4 h-4" />
            </div>
            <span className="text-[11px] font-extrabold text-[#0c2246]">تعلم بمتعة</span>
          </div>
        </div>

        {/* Quick Social Login Buttons — ALWAYS visible even if signed in */}
        <div className="w-full space-y-1 shrink-0 pb-1">
          <div className="flex items-center gap-2 justify-center text-[10px] font-extrabold text-[#8f6314]">
            <span className="gold-divider flex-1" />
            <span>التسجيل السريع</span>
            <span className="gold-divider flex-1" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={authLoading}
              onClick={onGoogleLogin}
              className="luxury-card rounded-xl py-2 px-2.5 flex items-center justify-center gap-1.5 active:scale-[0.98] transition cursor-pointer disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
              </svg>
              <span className="text-[11px] font-extrabold text-[#0d254c] whitespace-nowrap">Google</span>
            </button>

            <button
              type="button"
              disabled={authLoading}
              onClick={onFacebookLogin}
              className="luxury-card rounded-xl py-2 px-2.5 flex items-center justify-center gap-1.5 active:scale-[0.98] transition cursor-pointer disabled:opacity-60"
            >
              <span className="w-4 h-4 rounded-full bg-[#1877F2] text-white flex items-center justify-center shrink-0">
                <svg className="w-2.5 h-2.5 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M15.12 5.32H17V2.14A26.11 26.11 0 0 0 14.26 2c-2.72 0-4.58 1.66-4.58 4.7v2.62H6.61v3.56h3.07V22h3.68v-9.12h3.06l.46-3.56h-3.52V7.05c0-1.05.29-1.73 1.76-1.73z" />
                </svg>
              </span>
              <span className="text-[11px] font-extrabold text-[#0d254c] whitespace-nowrap">Facebook</span>
            </button>
          </div>

          {existingProfile && (
            <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-emerald-700 pt-0.5">
              <CheckCircle2 className="w-3 h-3" />
              <span>الحساب الحالي: {existingProfile.name}</span>
            </div>
          )}
        </div>
      </form>
    </div>
  );
};
