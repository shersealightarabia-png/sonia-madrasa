export interface VoiceLike {
  name: string;
  lang: string;
  voiceURI: string;
  localService?: boolean;
  default?: boolean;
}

export type VoiceSelectionReason =
  | 'manual'
  | 'ar-EG'
  | 'egyptian-name'
  | 'fallback-non-egyptian'
  | 'none';

export interface VoiceSelectionResult<T extends VoiceLike = VoiceLike> {
  voice: T | null;
  isEgyptian: boolean;
  reason: VoiceSelectionReason;
  displayLabel: string;
  warningArabic: string | null;
}

export const PREFERRED_VOICE_STORAGE_KEY = 'sonia_preferred_voice_uri';

export function isArabicVoice(v: VoiceLike): boolean {
  return /^ar\b/i.test(v.lang) || /arabic|عربي|مصري|egypt|salma|shakir|hoda|naayf|tarik|maged|laila|zeina/i.test(v.name);
}

export function isEgyptianVoice(v: VoiceLike): boolean {
  return (
    /^ar[-_]EG/i.test(v.lang) ||
    /\begypt\b|egyptian|مصر|مصري|\bsalma\b|\bshakir\b|\bhoda\b/i.test(v.name)
  );
}

export function listArabicVoices<T extends VoiceLike>(allVoices: T[]): T[] {
  const ar = (allVoices || []).filter(isArabicVoice);
  // Sort: ar-EG first, then other Egyptian by name, then remaining Arabic
  return [...ar].sort((a, b) => {
    const score = (v: VoiceLike) => {
      if (/^ar[-_]EG/i.test(v.lang)) return 0;
      if (isEgyptianVoice(v)) return 1;
      return 2;
    };
    return score(a) - score(b) || a.name.localeCompare(b.name);
  });
}

export function pickBestArabicVoice<T extends VoiceLike>(
  allVoices: T[],
  preferredVoiceURI?: string | null
): VoiceSelectionResult<T> {
  const arabicVoices = listArabicVoices(allVoices || []);

  if (preferredVoiceURI) {
    const manual = arabicVoices.find((v) => v.voiceURI === preferredVoiceURI);
    if (manual) {
      const egyptian = isEgyptianVoice(manual);
      return {
        voice: manual,
        isEgyptian: egyptian,
        reason: 'manual',
        displayLabel: `${manual.name} (${manual.lang})`,
        warningArabic: egyptian
          ? null
          : `الصوت المختار حالياً (${manual.name} — ${manual.lang}) ليس باللهجة المصرية.`,
      };
    }
  }

  const egLang = arabicVoices.find((v) => /^ar[-_]EG/i.test(v.lang));
  if (egLang) {
    return {
      voice: egLang,
      isEgyptian: true,
      reason: 'ar-EG',
      displayLabel: `${egLang.name} (${egLang.lang})`,
      warningArabic: null,
    };
  }

  const egName = arabicVoices.find((v) => isEgyptianVoice(v));
  if (egName) {
    return {
      voice: egName,
      isEgyptian: true,
      reason: 'egyptian-name',
      displayLabel: `${egName.name} (${egName.lang})`,
      warningArabic: null,
    };
  }

  const fallback = arabicVoices[0] || null;
  if (fallback) {
    return {
      voice: fallback,
      isEgyptian: false,
      reason: 'fallback-non-egyptian',
      displayLabel: `${fallback.name} (${fallback.lang})`,
      warningArabic: `مفيش صوت عربي مصري متاح على جهازك حالياً. التطبيق شغال بصوت بديل (${fallback.name} — ${fallback.lang}) وهو مش مصري.`,
    };
  }

  return {
    voice: null,
    isEgyptian: false,
    reason: 'none',
    displayLabel: 'لا يوجد صوت عربي على الجهاز',
    warningArabic: 'مفيش أي صوت عربي منزّل على جهازك حالياً. تقدر تقرأ الرد مكتوب أو تنزّل صوت عربي مصري من إعدادات الموبايل.',
  };
}

export const EGYPTIAN_VOICE_INSTALL_STEPS: string[] = [
  'افتح «الإعدادات» (Settings) على الموبايل.',
  'ادخل «الإدارة العامة» ← «تحويل النص إلى كلام» (Text-to-Speech).',
  'اضغط على علامة الترس بجانب محرك الصوت (Speech Services by Google).',
  'اختر «تثبيت البيانات الصوتية» ← «العربية (مصر)» ونزّل الصوت، وبعدين اقفل الحصة وافتحها تاني.',
];
