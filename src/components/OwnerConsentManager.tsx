import React, { useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck, ShieldOff } from 'lucide-react';

export interface StudentConsentRow {
  uid: string;
  name: string;
  parentEmail: string;
  studentConsentAccepted: boolean;
  parentConsentAccepted: boolean;
  parentConsentAt: string;
  parentConsentVersion: string;
  consentRevokedAt: string;
}

export const OwnerConsentManager: React.FC<{
  onLoadConsents: () => Promise<StudentConsentRow[]>;
  onRevokeConsent: (uid: string) => Promise<{ ok: boolean; error?: string }>;
}> = ({ onLoadConsents, onRevokeConsent }) => {
  const [rows, setRows] = useState<StudentConsentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string>('');
  const [busyUid, setBusyUid] = useState<string>('');

  const refresh = async () => {
    setLoading(true);
    setMsg('');
    try {
      const list = await onLoadConsents();
      setRows(list);
    } catch (e: any) {
      setMsg(e?.message || 'تعذر قراءة قائمة الموافقات من Firestore.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRevoke = async (row: StudentConsentRow) => {
    setBusyUid(row.uid);
    setMsg('');
    try {
      const res = await onRevokeConsent(row.uid);
      if (!res.ok) {
        setMsg(res.error || 'تعذر إلغاء الموافقة.');
      } else {
        setMsg(`تم إلغاء موافقة «${row.name}» بنجاح — ستُطلب منه مرة أخرى عند الفتح التالي.`);
        await refresh();
      }
    } finally {
      setBusyUid('');
    }
  };

  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-4 space-y-2.5 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-black text-[#0d254c] flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-[#057a55]" />
          <span>موافقات الطلاب وأولياء الأمور ({rows.length})</span>
        </h3>
        <button
          type="button"
          disabled={loading}
          onClick={() => void refresh()}
          className="rounded-lg bg-slate-100 hover:bg-slate-200 px-2 py-1 text-[10px] font-bold text-[#0d254c] flex items-center gap-1 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث</span>
        </button>
      </div>

      {msg && (
        <p className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-1.5 text-[11px] font-bold text-amber-900">
          {msg}
        </p>
      )}

      {rows.length === 0 ? (
        <p className="text-[11px] font-semibold text-slate-500">
          {loading ? 'جاري تحميل الموافقات...' : 'لا توجد حسابات طلاب مسجلة بعد.'}
        </p>
      ) : (
        <div className="space-y-1.5 max-h-64 overflow-y-auto">
          {rows.map((r) => {
            const active =
              r.studentConsentAccepted && r.parentConsentAccepted && !r.consentRevokedAt;
            return (
              <div
                key={r.uid}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between gap-2 text-[10.5px]"
              >
                <div className="min-w-0">
                  <p className="font-black text-[#0d254c] truncate">
                    {r.name}{' '}
                    <span className={active ? 'text-emerald-700' : 'text-rose-700'}>
                      ({active ? 'موافق' : r.consentRevokedAt ? 'ملغاة' : 'غير مكتملة'})
                    </span>
                  </p>
                  <p className="text-[10px] text-slate-600 truncate">
                    {r.parentEmail || 'بدون بريد ولي أمر'} · نسخة {r.parentConsentVersion || '—'}
                    {r.parentConsentAt
                      ? ` · ${new Date(r.parentConsentAt).toLocaleString('ar-EG')}`
                      : ''}
                  </p>
                </div>
                {active && (
                  <button
                    type="button"
                    disabled={busyUid === r.uid}
                    onClick={() => void handleRevoke(r)}
                    className="shrink-0 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1 text-[10px] font-black text-rose-800 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <ShieldOff className="w-3 h-3" />
                    <span>{busyUid === r.uid ? '...' : 'إلغاء'}</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
