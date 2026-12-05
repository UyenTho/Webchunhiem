// =====================================================================
// NHẮN ZALO GỬI PHỤ HUYNH — TỔNG HỢP VI PHẠM TỪ ĐẦU NĂM ĐẾN NAY
//   • Lọc CHÍNH XÁC theo student_id (so sánh dạng chuỗi, tránh lệch kiểu)
//   • Bảng: Ngày (DD/MM/YYYY) – Tên lỗi – Số lần – Điểm trừ + dòng tổng kết
//   • 2 tùy chọn gửi: Tổng hợp từ đầu năm (mặc định) / Chỉ tuần gần nhất
//   • Lời dẫn sư phạm tự soạn, GVCN sửa được trước khi gửi
//   • Bấm gửi: copy vào Clipboard → thông báo → mở https://zalo.me/84xxxxxxxxx
// =====================================================================
import { useEffect, useMemo, useState } from 'react';
import { copyText, isMobileDevice, normalizePhone, toZaloPhone, zaloLink } from './parentFeatures';

export interface NoticeStudent {
  id: string;
  code: string;
  full_name: string;
  parent_name?: string | null;
  parent_phone?: string | null;
}

export interface NoticeRecord {
  id: string;
  student_id: string;
  week_number: number;
  type: 'violation' | 'commendation';
  content: string;
  points: number;
  record_date?: string | null;
  created_at?: string | null;
  parent_notified_at?: string | null;
}

export interface ViolationRow {
  id: string;
  dateISO: string;     // YYYY-MM-DD (để sắp xếp)
  dateVN: string;      // DD/MM/YYYY
  label: string;       // tên lỗi (đã bỏ phần "(xN lần)")
  times: number;       // số lần
  points: number;      // tổng điểm trừ của bản ghi (dương)
  week: number;
}

export type NoticeScope = 'year' | 'latest_week';

const sameId = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '');

export function toDateVN(iso?: string | null): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export function todayVN(): string {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/** "Nói chuyện riêng (x5 lần)" → { label: "Nói chuyện riêng", times: 5 } */
export function parseTimes(content: string): { label: string; times: number } {
  const m = /^(.*?)\s*\((?:x|×)\s*(\d+)\s*lần\)\s*$/i.exec(content.trim());
  if (m) return { label: m[1].trim(), times: Math.max(1, Number(m[2])) };
  return { label: content.trim(), times: 1 };
}

/** Tất cả vi phạm của ĐÚNG 1 học sinh, sắp theo thời gian tăng dần */
export function violationRowsOf(studentId: string, records: NoticeRecord[]): ViolationRow[] {
  return records
    .filter(r => sameId(r.student_id, studentId) && r.type === 'violation')
    .map(r => {
      const iso = (r.record_date || r.created_at || '').slice(0, 10);
      const { label, times } = parseTimes(r.content || '');
      return {
        id: String(r.id), dateISO: iso, dateVN: toDateVN(iso), label, times,
        points: Math.abs(Number(r.points) || 0), week: Number(r.week_number) || 0,
      };
    })
    .sort((a, b) => (a.dateISO === b.dateISO ? a.week - b.week : a.dateISO < b.dateISO ? -1 : 1));
}

export function filterScope(rows: ViolationRow[], scope: NoticeScope): ViolationRow[] {
  if (scope === 'year' || rows.length === 0) return rows;
  const latest = Math.max(...rows.map(r => r.week));
  return rows.filter(r => r.week === latest);
}

export function totalsOf(rows: ViolationRow[]) {
  return {
    times: rows.reduce((s, r) => s + r.times, 0),
    points: rows.reduce((s, r) => s + r.points, 0),
  };
}

/** Lời dẫn chuẩn mực sư phạm */
export function buildNoticeMessage(p: {
  studentName: string;
  className: string;
  teacherTitle: string; // VD: "Cô Uyên Thơ"
  rows: ViolationRow[];
  scope: NoticeScope;
}): string {
  const t = totalsOf(p.rows);
  const today = todayVN();
  const period = p.scope === 'year'
    ? `tính từ đầu năm học đến ngày ${today}`
    : `trong tuần ${p.rows[0]?.week ?? ''} (cập nhật ngày ${today})`;
  const lines = p.rows.map(r => `- Ngày ${r.dateVN || '(chưa ghi ngày)'}: ${r.label} (${r.times} lần – trừ ${r.points} điểm)`);
  const totalLabel = p.scope === 'year' ? 'Tổng cộng từ đầu năm đến nay' : 'Tổng cộng trong tuần';
  const body = lines.length > 0
    ? `${lines.join('\n')}\n👉 ${totalLabel}: ${t.times} lần vi phạm (Tổng điểm trừ thi đua: -${t.points} điểm).`
    : '- Em chưa có vi phạm nào được ghi nhận. Cô xin chúc mừng và mong gia đình tiếp tục động viên em.';
  return (
    `Kính chào Quý phụ huynh em ${p.studentName},\n` +
    `${p.teacherTitle} – Giáo viên chủ nhiệm lớp ${p.className} xin gửi tới Quý phụ huynh bảng tổng hợp tình hình nề nếp, vi phạm của em ${p.studentName} ${period} để gia đình cùng nắm bắt và phối hợp nhắc nhở em:\n\n` +
    `${body}\n\n` +
    `Rất mong Quý phụ huynh quan tâm, trao đổi và động viên để em khắc phục, tiến bộ hơn trong thời gian tới. Trân trọng cảm ơn Quý phụ huynh!`
  );
}

// ==================== BẢNG TỔNG HỢP (dùng lại ở hồ sơ HS) ====================

export function ViolationYearTable({ rows }: { rows: ViolationRow[] }) {
  const t = totalsOf(rows);
  if (rows.length === 0) return <p className="text-slate-400 italic p-2">Chưa có vi phạm nào được ghi nhận.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse text-xs">
        <thead className="bg-slate-50 font-bold border-b text-slate-700">
          <tr>
            <th className="p-2 border-r text-center">STT</th>
            <th className="p-2 border-r text-center">Ngày</th>
            <th className="p-2 border-r">Tên lỗi vi phạm</th>
            <th className="p-2 border-r text-center">Số lần</th>
            <th className="p-2 text-center">Điểm trừ</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r, i) => (
            <tr key={r.id}>
              <td className="p-2 border-r text-center">{i + 1}</td>
              <td className="p-2 border-r text-center font-mono">{r.dateVN || '—'}</td>
              <td className="p-2 border-r">{r.label}</td>
              <td className="p-2 border-r text-center font-bold">×{r.times} lần</td>
              <td className="p-2 text-center font-bold text-rose-600">-{r.points} điểm</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="bg-rose-50 font-extrabold border-t-2 border-rose-200">
            <td className="p-2 border-r" colSpan={3}>Tổng cộng từ đầu năm đến nay</td>
            <td className="p-2 border-r text-center">{t.times} lần</td>
            <td className="p-2 text-center text-rose-700">-{t.points} điểm</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ==================== HỘP THOẠI NHẮN ZALO ====================

const LS_TITLE = 'zalo_notice_teacher_title';
const LS_CLASS = 'zalo_notice_class_name';
const lsGet = (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* bỏ qua */ } };

function defaultTeacherTitle(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (/uyên\s+thơ/i.test(fullName)) return 'Cô Uyên Thơ';
  return parts.length ? `Cô ${parts.slice(-2).join(' ')}` : 'Cô';
}

export function ZaloParentNoticeModal({
  student,
  records,
  teacher,
  onClose,
  onSent,
  onEditRecord,
}: {
  student: NoticeStudent;
  records: NoticeRecord[];
  teacher: { full_name: string; class_code?: string | null };
  onClose: () => void;
  onSent: (recordIds: string[]) => void;
  onEditRecord?: (recordId: string) => void;
}) {
  const [scope, setScope] = useState<NoticeScope>('year');
  const [teacherTitle, setTeacherTitle] = useState(() => lsGet(LS_TITLE) || defaultTeacherTitle(teacher.full_name || ''));
  const [className, setClassName] = useState(() => lsGet(LS_CLASS) || teacher.class_code || '');
  const [message, setMessage] = useState('');
  const [edited, setEdited] = useState(false);
  const [phase, setPhase] = useState<'compose' | 'copied'>('compose');
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState(0);

  const allRows = useMemo(() => violationRowsOf(student.id, records), [student.id, records]);
  const rows = useMemo(() => filterScope(allRows, scope), [allRows, scope]);
  const phone = normalizePhone(student.parent_phone);
  const zaloPhone = toZaloPhone(student.parent_phone);

  // Soạn lại lời dẫn khi đổi tùy chọn (nếu cô chưa tự sửa nội dung)
  useEffect(() => {
    if (!edited) setMessage(buildNoticeMessage({ studentName: student.full_name, className: className || '…', teacherTitle, rows, scope }));
  }, [rows, scope, teacherTitle, className, student.full_name, edited]);

  useEffect(() => { lsSet(LS_TITLE, teacherTitle); }, [teacherTitle]);
  useEffect(() => { lsSet(LS_CLASS, className); }, [className]);

  // ESC để đóng
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const openZalo = () => {
    setCountdown(0);
    const url = zaloLink(student.parent_phone);
    if (isMobileDevice()) window.location.href = url;
    else {
      const w = window.open(url, '_blank');
      if (!w) window.location.href = url;
    }
  };

  // Điện thoại: tự mở Zalo sau 3 giây (cô bấm "Mở Zalo ngay" để đi luôn)
  useEffect(() => {
    if (countdown <= 0) return;
    const id = window.setTimeout(() => {
      if (countdown === 1) openZalo(); else setCountdown(c => c - 1);
    }, 1000);
    return () => window.clearTimeout(id);
  }, [countdown]);

  const handleSend = async () => {
    if (!phone) { alert(`Em ${student.full_name} chưa có SĐT phụ huynh. Cô thêm ở tab "Danh Sách Học Sinh" (cột SĐT Phụ Huynh).`); return; }
    // Máy tính: mở sẵn tab trống NGAY trong cú bấm (không bị chặn popup)
    const mobile = isMobileDevice();
    const popup = mobile ? null : window.open('', '_blank');
    if (popup) popup.opener = null;
    const ok = await copyText(message);
    setCopied(ok);
    setPhase('copied');
    onSent(rows.map(r => r.id));
    if (mobile) { if (ok) setCountdown(3); }
    else if (popup && !popup.closed) {
      if (ok) window.setTimeout(() => { popup.location.href = zaloLink(student.parent_phone); }, 800);
      else popup.close();
    }
  };

  const handleRecopy = async () => setCopied(await copyText(message));

  return (
    <div className="fixed inset-0 z-[90] bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div
        className="bg-white w-full sm:max-w-3xl max-h-[95vh] overflow-y-auto p-4 sm:p-5 space-y-4 text-xs"
        style={{ border: '2px solid #1E293B', borderRadius: 20, boxShadow: '5px 5px 0px #1E293B' }}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-label={`Nhắn Zalo gửi phụ huynh em ${student.full_name}`}
      >
        <div className="flex justify-between items-start gap-3">
          <div>
            <h2 className="text-base font-extrabold" style={{ color: '#E14D2A' }}>📲 Nhắn Zalo gửi phụ huynh</h2>
            <p className="text-slate-600 mt-0.5">
              Em <b>{student.full_name}</b> ({student.code}) • PH: {student.parent_name || '—'} •{' '}
              {phone ? <span className="font-mono">{phone}</span> : <span className="text-rose-600 font-bold">chưa có SĐT</span>}
              {zaloPhone && <span className="text-slate-400"> (Zalo: {zaloPhone})</span>}
            </p>
          </div>
          <button onClick={onClose} className="font-black text-slate-500 hover:text-slate-800 text-lg leading-none" aria-label="Đóng">✕</button>
        </div>

        <section className="space-y-2">
          <h3 className="font-extrabold text-sm" style={{ color: '#1E293B' }}>Tổng hợp vi phạm từ đầu năm học đến nay</h3>
          <ViolationYearTable rows={allRows} />
          {onEditRecord && allRows.length > 0 && (
            <p className="text-[11px] text-slate-500">Cần sửa 1 dòng? Bấm vào tên lỗi trong danh sách dưới để sửa nhanh:{' '}
              {allRows.map(r => (
                <button key={r.id} onClick={() => onEditRecord(r.id)} className="underline text-indigo-700 mr-2">{r.dateVN} {r.label}</button>
              ))}
            </p>
          )}
        </section>

        {phase === 'compose' ? (
          <>
            <section className="space-y-2">
              <span className="font-bold block">Nội dung gửi:</span>
              <div className="flex flex-col sm:flex-row gap-2">
                <label className={`flex-1 flex items-center gap-2 p-2 rounded-xl border-2 cursor-pointer ${scope === 'year' ? 'bg-amber-50' : ''}`} style={{ borderColor: '#1E293B' }}>
                  <input type="radio" checked={scope === 'year'} onChange={() => { setScope('year'); setEdited(false); }} />
                  <span><b>Tổng hợp toàn bộ từ đầu năm đến nay</b> (mặc định)</span>
                </label>
                <label className={`flex-1 flex items-center gap-2 p-2 rounded-xl border-2 cursor-pointer ${scope === 'latest_week' ? 'bg-amber-50' : ''}`} style={{ borderColor: '#1E293B' }}>
                  <input type="radio" checked={scope === 'latest_week'} onChange={() => { setScope('latest_week'); setEdited(false); }} />
                  <span>Chỉ vi phạm tuần gần nhất{allRows.length > 0 ? ` (tuần ${Math.max(...allRows.map(r => r.week))})` : ''}</span>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1"><span className="font-semibold block">Xưng hô GVCN</span>
                  <input value={teacherTitle} onChange={e => { setTeacherTitle(e.target.value); setEdited(false); }} className="w-full p-2 border rounded-xl" /></label>
                <label className="space-y-1"><span className="font-semibold block">Tên lớp</span>
                  <input value={className} onChange={e => { setClassName(e.target.value); setEdited(false); }} placeholder="VD: 10A1" className="w-full p-2 border rounded-xl" /></label>
              </div>
            </section>

            <section className="space-y-1">
              <div className="flex justify-between items-center">
                <span className="font-bold">Xem trước tin nhắn (sửa trực tiếp được):</span>
                {edited && <button onClick={() => setEdited(false)} className="underline text-indigo-700">Soạn lại tự động</button>}
              </div>
              <textarea
                value={message}
                onChange={e => { setMessage(e.target.value); setEdited(true); }}
                rows={10}
                className="w-full p-3 border-2 rounded-xl leading-relaxed"
                style={{ borderColor: '#94A3B8' }}
              />
            </section>

            <button
              onClick={handleSend}
              disabled={!phone}
              className="w-full py-3 text-sm font-extrabold text-white disabled:opacity-50"
              style={{ background: '#0284C7', border: '2px solid #1E293B', borderRadius: 14, boxShadow: '3px 3px 0px #1E293B' }}
            >
              📲 Nhắn Zalo gửi phụ huynh
            </button>
          </>
        ) : (
          <section className="space-y-3 p-3 rounded-2xl" style={{ border: '2px dashed #94A3B8', background: copied ? '#ECFDF5' : '#FFF7ED' }}>
            {copied ? (
              <p className="font-bold text-emerald-800 text-sm leading-relaxed">
                ✅ Đã tự động sao chép toàn bộ nội dung tổng hợp vi phạm của em {student.full_name}. Hệ thống đang mở Zalo phụ huynh, Thầy/Cô chỉ cần bấm Dán (Ctrl+V hoặc chạm giữ → Dán) và Gửi!
                {countdown > 0 && <span className="block text-xs font-semibold mt-1">Tự mở Zalo sau {countdown} giây…</span>}
              </p>
            ) : (
              <div className="space-y-1">
                <p className="font-bold text-amber-800">Trình duyệt không cho sao chép tự động. Cô bôi đen và sao chép nội dung dưới đây, rồi bấm "Mở Zalo ngay":</p>
                <textarea readOnly value={message} rows={6} className="w-full p-2 border rounded-xl" onFocus={e => e.currentTarget.select()} />
              </div>
            )}
            <div className="flex gap-2 flex-wrap">
              <button onClick={openZalo} className="flex-1 py-2.5 font-extrabold text-white" style={{ background: '#0284C7', border: '2px solid #1E293B', borderRadius: 12 }}>
                Mở Zalo ngay
              </button>
              <button onClick={handleRecopy} className="flex-1 py-2.5 font-extrabold" style={{ background: '#fff', border: '2px solid #1E293B', borderRadius: 12 }}>
                Sao chép lại nội dung
              </button>
              <button onClick={() => { setPhase('compose'); setCountdown(0); }} className="py-2.5 px-3 font-bold text-slate-600 underline">Quay lại sửa</button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
