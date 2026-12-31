import React from 'react';
import { PlaySquare, UserCircle2, Download, ClipboardCheck, Users } from 'lucide-react';

export type DockTarget = 'classroom' | 'account' | 'install' | 'exam' | 'reports';

interface BottomDockProps {
  active: 'classroom' | 'account' | 'exam' | 'reports';
  onSelect: (target: DockTarget) => void;
  isInstalled?: boolean;
}

export const BottomDock: React.FC<BottomDockProps> = ({ active, onSelect, isInstalled }) => {
  const itemClass = (isActive: boolean) =>
    `flex flex-col items-center justify-center gap-0.5 rounded-2xl px-2 py-1.5 text-[10px] font-extrabold transition min-w-[54px] cursor-pointer ${
      isActive
        ? 'border-[1.5px] border-[#e6c257] bg-gradient-to-b from-[#1a417f] to-[#0d254c] text-[#fbf0be] shadow-[inset_0_1px_0_rgba(255,243,196,0.45)]'
        : 'border border-transparent text-white/80 hover:text-[#f3d77c]'
    }`;

  return (
    <div className="fixed bottom-2.5 inset-x-2.5 z-40 flex justify-center pointer-events-none">
      <nav
        aria-label="التنقل السريع"
        className="pointer-events-auto w-full max-w-md navy-diamond-bg border-[1.5px] border-[#e6c257]/75 rounded-[22px] px-2 py-1.5 shadow-[0_14px_34px_rgba(4,14,32,0.6),inset_0_1px_0_rgba(255,243,196,0.3)] flex items-center justify-between gap-1 backdrop-blur-sm"
      >
        <button type="button" onClick={() => onSelect('classroom')} className={itemClass(active === 'classroom')}>
          <PlaySquare className="w-4.5 h-4.5" />
          <span>الحصة</span>
        </button>

        <button type="button" onClick={() => onSelect('account')} className={itemClass(active === 'account')}>
          <UserCircle2 className="w-4.5 h-4.5" />
          <span>حسابي</span>
        </button>

        <button
          type="button"
          onClick={() => onSelect('install')}
          className="flex flex-col items-center justify-center gap-0.5 rounded-2xl px-2.5 py-1.5 text-[10px] font-black transition min-w-[70px] border-[1.5px] border-[#e6c257] bg-gradient-to-b from-[#f5df8b] to-[#c89b3c] text-[#081834] hover:brightness-105 cursor-pointer shadow-md"
        >
          <Download className="w-4.5 h-4.5" />
          <span className="whitespace-nowrap">{isInstalled ? 'مُثبّت ✓' : 'تنزيل التطبيق'}</span>
        </button>

        <button type="button" onClick={() => onSelect('exam')} className={itemClass(active === 'exam')}>
          <ClipboardCheck className="w-4.5 h-4.5" />
          <span>التقييم</span>
        </button>

        <button type="button" onClick={() => onSelect('reports')} className={itemClass(active === 'reports')}>
          <Users className="w-4.5 h-4.5" />
          <span>ولي الأمر</span>
        </button>
      </nav>
    </div>
  );
};
