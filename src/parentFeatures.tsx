// =====================================================================
// TÍNH NĂNG PHỤ HUYNH PHÍA GVCN
//   • Chuẩn hóa / đối chiếu / nhập hàng loạt SĐT phụ huynh (Excel, CSV, dán)
//   • Sửa SĐT phụ huynh ngay trên dòng (inline edit)
//   • Soạn tin báo vi phạm + mở Zalo phụ huynh (1 click)
//   • Hộp thư "Tin nhắn Phụ huynh" realtime + đếm tin chưa đọc
//   • Thông báo góc màn hình (toast)
// Cần chạy UPDATE_SUPABASE_ZALO.sql trước khi dùng.
// =====================================================================
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { supabase } from './supabaseClient';

export const PARENT_PORTAL_URL = 'https://webchunhiem.vercel.app/phu-huynh';

// Kiểu tối thiểu dùng chung với interface Student trong App.tsx
export interface ParentLinkStudent {
  id: string;
  code: string;
  full_name: string;
  parent_name?: string | null;
  parent_phone?: string | null;
}

export interface ParentMessage {
  id: string;
  teacher_id: string;
  student_id: string;
  sender_role: 'teacher' | 'parent';
  sender_name: string;
  content: string;
  is_read: boolean;
  created_at: string;
}

// ==================== TIỆN ÍCH CHUNG ====================

/** Chuẩn hóa SĐT VN: bỏ dấu cách/chấm/gạch/ngoặc, +84 / 84 → 0. Trả '' nếu rỗng. */
export function normalizePhone(raw: unknown): string {
  let v = String(raw ?? '').replace(/[^0-9+]/g, '');
  if (v.startsWith('+84')) v = '0' + v.slice(3);
  else if (v.startsWith('84') && v.length >= 11) v = '0' + v.slice(2);
  v = v.replace(/\+/g, '');
  // Excel hay làm mất số 0 đầu (912345678) → bù lại
  if (v.length === 9 && !v.startsWith('0')) v = '0' + v;
  return v;
}

/** SĐT di động/cố định VN hợp lệ: 10 số (hoặc 11 số máy bàn cũ), bắt đầu bằng 0 */
export function isValidPhone(v: string): boolean {
  return /^0\d{9,10}$/.test(v);
}

/** Bỏ dấu tiếng Việt, viết thường, gộp khoảng trắng — để so tên */
export function normalizeName(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatDateVN(d?: string | null): string {
  if (!d) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return d;
}

/** Copy vào Clipboard, có phương án dự phòng cho trình duyệt cũ */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // chuyển sang cách dự phòng bên dưới
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function portalLink(studentCode: string, classCode?: string | null): { link: string; codes: string } {
  const link = classCode
    ? `${PARENT_PORTAL_URL}?lop=${encodeURIComponent(classCode)}&hs=${encodeURIComponent(studentCode)}`
    : PARENT_PORTAL_URL;
  const codes = classCode ? `Mã lớp: ${classCode}, Mã HS: ${studentCode}` : `Mã HS: ${studentCode}`;
  return { link, codes };
}

export function buildViolationMessage(p: {
  studentName: string;
  date?: string | null;
  content: string;
  points: number;
  studentCode: string;
  classCode?: string | null;
  type?: 'violation' | 'commendation';
}): string {
  const dateText = formatDateVN(p.date) || formatDateVN(new Date().toISOString().slice(0, 10));
  const { link, codes } = portalLink(p.studentCode, p.classCode);
  const sign = p.type === 'commendation' ? '+' : '-';
  return (
    `Chào anh/chị, GVCN xin thông báo tình hình nề nếp của em ${p.studentName} ngày ${dateText}: ` +
    `${p.content} (${sign}${Math.abs(p.points)} điểm). ` +
    `Anh/chị xem chi tiết điểm thi đua của con tại: ${link} (${codes}; đăng nhập bằng 4 số cuối SĐT phụ huynh). Trân trọng!`
  );
}

/** Tin nhắn tổng hợp nhiều ghi nhận (VD: cả tuần) của 1 học sinh — dùng khi tái phạm nhiều lần. */
export function buildRecordsSummaryMessage(p: {
  studentName: string;
  studentCode: string;
  classCode?: string | null;
  periodLabel: string; // VD: "tuần 12"
  records: { content: string; points: number; type: 'violation' | 'commendation'; record_date?: string | null }[];
}): string {
  const { link, codes } = portalLink(p.studentCode, p.classCode);
  const lines = p.records.map(r =>
    `- ${formatDateVN(r.record_date) || ''} ${r.content}: ${r.type === 'violation' ? '-' : '+'}${Math.abs(Number(r.points))}đ`.replace(/^- {2}/, '- ')
  );
  const minus = p.records.filter(r => r.type === 'violation').reduce((s, r) => s + Math.abs(Number(r.points)), 0);
  const plus = p.records.filter(r => r.type === 'commendation').reduce((s, r) => s + Math.abs(Number(r.points)), 0);
  return (
    `Chào anh/chị, GVCN xin thông báo tình hình nề nếp ${p.periodLabel} của em ${p.studentName}:\n` +
    lines.join('\n') +
    `\nTổng: -${minus}đ / +${plus}đ.\n` +
    `Chi tiết tại: ${link} (${codes}; đăng nhập bằng 4 số cuối SĐT phụ huynh). Trân trọng!`
  );
}

/**
 * SĐT dùng cho đường link Zalo: 0912345678 → 84912345678.
 * (Số hiển thị/lưu trong hệ thống vẫn giữ dạng gốc 09xx.)
 */
export function toZaloPhone(raw: unknown): string {
  const v = normalizePhone(raw);
  if (!v) return '';
  return v.startsWith('0') ? '84' + v.slice(1) : v;
}

export function zaloLink(raw: unknown): string {
  return `https://zalo.me/${toZaloPhone(raw)}`;
}

export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(ua)
    || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua)); // iPadOS báo là Macintosh
}

/**
 * 1 click: copy nội dung → báo toast → mở Zalo phụ huynh.
 *  • Điện thoại: chuyển trang bằng window.location.href (không bị chặn popup,
 *    hệ điều hành tự mở app Zalo nếu đã cài).
 *  • Máy tính: mở sẵn 1 tab trống NGAY trong sự kiện click (để không bị chặn),
 *    copy xong mới gán địa chỉ Zalo cho tab đó.
 * Trả về true nếu copy được; false thì nơi gọi nên hiện nội dung để cô copy tay.
 */
export async function openZaloWithMessage(
  phone: string,
  message: string,
  notify?: (title: string, body?: string) => void,
): Promise<boolean> {
  const url = zaloLink(phone);
  const mobile = isMobileDevice();
  let popup: Window | null = null;
  if (!mobile) {
    popup = window.open('', '_blank');
    if (popup) popup.opener = null;
  }

  const copied = await copyText(message);
  if (copied) {
    notify?.('Đã sao chép nội dung, đang mở Zalo...', 'Trong khung chat Zalo, giữ ô nhập → Dán (hoặc Ctrl+V) rồi Gửi.');
  } else {
    // Không copy tự động được: cho cô copy tay TRƯỚC khi rời trang
    window.prompt('Trình duyệt không cho copy tự động. Cô copy nội dung dưới đây, bấm OK để mở Zalo:', message);
  }

  // Chờ một nhịp để toast kịp hiện trước khi rời trang
  await new Promise(r => setTimeout(r, mobile ? 700 : 150));

  if (mobile) {
    window.location.href = url;
  } else if (popup && !popup.closed) {
    popup.location.href = url;
  } else {
    // Trình duyệt chặn tab mới → mở ngay trong tab hiện tại
    window.location.href = url;
  }
  return copied;
}

// ==================== THÔNG BÁO GÓC MÀN HÌNH (TOAST) ====================

export interface ToastItem {
  id: number;
  title: string;
  body?: string;
  tone?: 'rose' | 'indigo' | 'emerald';
}

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = (id: number) => setToasts(prev => prev.filter(t => t.id !== id));

  const push = (t: Omit<ToastItem, 'id'>) => {
    counter.current += 1;
    const id = counter.current;
    setToasts(prev => [...prev.slice(-3), { ...t, id }]);
    window.setTimeout(() => dismiss(id), 9000);
  };

  return { toasts, push, dismiss };
}

export function ToastStack({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: number) => void }) {
  if (toasts.length === 0) return null;
  const toneClass: Record<string, string> = {
    rose: 'border-rose-300 bg-rose-50 text-rose-900',
    indigo: 'border-indigo-300 bg-indigo-50 text-indigo-900',
    emerald: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  };
  return (
    <div className="fixed bottom-4 right-4 z-[100] space-y-2 w-80 max-w-[calc(100vw-2rem)]">
      {toasts.map(t => (
        <div key={t.id} className={`border rounded-2xl shadow-lg p-3 text-xs ${toneClass[t.tone || 'indigo']}`}>
          <div className="flex justify-between items-start gap-2">
            <p className="font-extrabold">{t.title}</p>
            <button onClick={() => onDismiss(t.id)} className="text-slate-400 hover:text-slate-700 font-bold" aria-label="Đóng">✕</button>
          </div>
          {t.body && <p className="mt-1 leading-relaxed">{t.body}</p>}
        </div>
      ))}
    </div>
  );
}

// ==================== SỬA SĐT PHỤ HUYNH TRÊN DÒNG ====================

export function ParentPhoneCell({
  student,
  onSaved,
}: {
  student: ParentLinkStudent;
  onSaved: (studentId: string, phone: string | null, parentName: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState(student.parent_phone || '');
  const [name, setName] = useState(student.parent_name || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) {
      setPhone(student.parent_phone || '');
      setName(student.parent_name || '');
    }
  }, [student.parent_phone, student.parent_name, editing]);

  const save = async () => {
    const normalized = normalizePhone(phone);
    if (normalized && !isValidPhone(normalized)) {
      alert(`SĐT "${phone}" không hợp lệ (cần 10 số, bắt đầu bằng 0).`);
      return;
    }
    setSaving(true);
    const payload = { parent_phone: normalized || null, parent_name: name.trim() || null };
    const { error } = await supabase.from('students').update(payload).eq('id', student.id);
    setSaving(false);
    if (error) {
      alert('Lỗi lưu SĐT phụ huynh: ' + error.message);
      return;
    }
    onSaved(student.id, payload.parent_phone, payload.parent_name);
    setEditing(false);
  };

  if (!editing) {
    return (
      <button
        onClick={() => setEditing(true)}
        title="Bấm để sửa SĐT phụ huynh"
        className="text-left w-full hover:bg-indigo-50 rounded-lg px-1.5 py-1 group"
      >
        {student.parent_phone ? (
          <>
            <span className="font-mono font-bold text-slate-800">{student.parent_phone}</span>
            {student.parent_name && <span className="block text-[10px] text-slate-500">{student.parent_name}</span>}
          </>
        ) : (
          <span className="text-slate-400 italic group-hover:text-indigo-600">+ Thêm SĐT</span>
        )}
      </button>
    );
  }

  return (
    <div className="space-y-1 min-w-[150px]">
      <input
        autoFocus
        value={phone}
        onChange={e => setPhone(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false); }}
        placeholder="SĐT phụ huynh"
        className="w-full p-1.5 border rounded-lg font-mono"
      />
      <input
        value={name}
        onChange={e => setName(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false); }}
        placeholder="Tên phụ huynh (không bắt buộc)"
        className="w-full p-1.5 border rounded-lg"
      />
      <div className="flex gap-1">
        <button onClick={save} disabled={saving} className="flex-1 bg-indigo-600 text-white rounded-lg py-1 font-bold disabled:opacity-60">
          {saving ? '...' : 'Lưu'}
        </button>
        <button onClick={() => setEditing(false)} className="flex-1 bg-slate-100 rounded-lg py-1 font-bold">Hủy</button>
      </div>
    </div>
  );
}

// ==================== NHẬP SĐT PHỤ HUYNH HÀNG LOẠT ====================

type PreviewStatus = 'ok' | 'nomatch' | 'ambiguous' | 'badphone' | 'nophone';

interface PreviewRow {
  line: number;
  identity: string;
  rawPhone: string;
  phone: string;
  parentName: string;
  student?: ParentLinkStudent;
  status: PreviewStatus;
}

const STATUS_TEXT: Record<PreviewStatus, string> = {
  ok: 'Khớp',
  nomatch: 'Không tìm thấy HS',
  ambiguous: 'Trùng tên, hãy dùng MSHS',
  badphone: 'SĐT không hợp lệ',
  nophone: 'Thiếu SĐT',
};

/** Tách dữ liệu dán từ Excel (Tab) hoặc CSV (dấu phẩy / chấm phẩy) thành bảng */
export function parsePastedText(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      if (line.includes('\t')) return line.split('\t');
      if (line.includes(';')) return line.split(';');
      // Dấu phẩy: chỉ tách khi không làm vỡ tên (tên VN không chứa dấu phẩy)
      if (line.includes(',')) return line.split(',');
      // 2 cột cách nhau bởi nhiều dấu cách: "Nguyễn Văn An   0912 345 678"
      const m = /^(.*?[^\d\s+.])\s+([+\d][\d\s.\-]{7,})$/.exec(line);
      return m ? [m[1], m[2]] : [line];
    })
    .map(cells => cells.map(c => c.trim()));
}

function looksLikePhone(cell: string): boolean {
  const digits = cell.replace(/\D/g, '');
  return digits.length >= 9 && digits.length <= 12 && /^[+\d\s.\-()]+$/.test(cell);
}

export function buildPreview(rows: string[][], students: ParentLinkStudent[]): PreviewRow[] {
  const byCode = new Map(students.map(s => [s.code.trim().toUpperCase(), s]));
  const byName = new Map<string, ParentLinkStudent[]>();
  students.forEach(s => {
    const k = normalizeName(s.full_name);
    byName.set(k, [...(byName.get(k) || []), s]);
  });

  const result: PreviewRow[] = [];
  rows.forEach((cells, idx) => {
    const nonEmpty = cells.filter(c => c !== '');
    if (nonEmpty.length === 0) return;

    let phoneIdx = cells.findIndex(looksLikePhone);
    // Ô toàn chữ số nhưng sai độ dài vẫn coi là SĐT (để báo "SĐT không hợp lệ")
    if (phoneIdx < 0) phoneIdx = cells.findIndex(c => /\d/.test(c) && /^[+\d\s.\-()]+$/.test(c));
    const textCells = cells.filter((c, i) => i !== phoneIdx && c !== '');

    // Bỏ dòng tiêu đề (không có SĐT và chứa chữ "họ tên"/"sđt"/"mã")
    if (phoneIdx < 0 && /(họ|ho ten|sđt|sdt|điện thoại|dien thoai|mã|mshs)/i.test(nonEmpty.join(' '))) return;

    // Cột định danh: ưu tiên ô trùng MSHS, nếu không lấy ô chữ đầu tiên
    let identity = textCells.find(c => byCode.has(c.toUpperCase())) || textCells[0] || '';
    // Ô chữ còn lại (nếu có) coi là Tên phụ huynh
    const parentName = textCells.find(c => c !== identity && !byCode.has(c.toUpperCase()) && normalizeName(c) !== normalizeName(identity)) || '';

    const rawPhone = phoneIdx >= 0 ? cells[phoneIdx] : '';
    const phone = normalizePhone(rawPhone);

    let student: ParentLinkStudent | undefined;
    let status: PreviewStatus = 'ok';

    const codeHit = byCode.get(identity.toUpperCase());
    if (codeHit) {
      student = codeHit;
    } else {
      const nameHits = byName.get(normalizeName(identity)) || [];
      if (nameHits.length === 1) student = nameHits[0];
      else if (nameHits.length > 1) status = 'ambiguous';
      else status = 'nomatch';
    }

    if (status === 'ok') {
      if (!rawPhone) status = 'nophone';
      else if (!isValidPhone(phone)) status = 'badphone';
    }

    result.push({ line: idx + 1, identity, rawPhone, phone, parentName, student, status });
  });
  return result;
}

export function ParentPhoneImportPanel({
  students,
  onSaved,
}: {
  students: ParentLinkStudent[];
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const okRows = useMemo(() => (preview || []).filter(r => r.status === 'ok' && r.student), [preview]);
  const duplicateTargets = useMemo(() => {
    const seen = new Map<string, number>();
    okRows.forEach(r => seen.set(r.student!.id, (seen.get(r.student!.id) || 0) + 1));
    return new Set([...seen.entries()].filter(([, n]) => n > 1).map(([id]) => id));
  }, [okRows]);

  const handlePreviewPaste = () => {
    if (!pasteText.trim()) {
      alert('Vui lòng dán dữ liệu (2 cột: Họ tên hoặc MSHS và SĐT phụ huynh).');
      return;
    }
    setPreview(buildPreview(parsePastedText(pasteText), students));
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array', raw: false });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
      const asText = rows.map(r => (r as unknown[]).map(c => String(c ?? '').trim()));
      setPreview(buildPreview(asText, students));
    } catch (err: any) {
      alert('Không đọc được file: ' + (err?.message || err));
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSave = async () => {
    if (okRows.length === 0) return;
    // Nếu 1 HS xuất hiện nhiều dòng → lấy dòng cuối
    const finalMap = new Map<string, PreviewRow>();
    okRows.forEach(r => finalMap.set(r.student!.id, r));

    setSaving(true);
    const results = await Promise.all(
      [...finalMap.values()].map(r => {
        const payload: Record<string, string> = { parent_phone: r.phone };
        if (r.parentName) payload.parent_name = r.parentName;
        return supabase.from('students').update(payload).eq('id', r.student!.id);
      })
    );
    setSaving(false);

    const failed = results.filter((res: any) => res.error);
    if (failed.length > 0) {
      alert(`Đã lưu ${results.length - failed.length}/${results.length} học sinh. Lỗi: ${(failed[0] as any).error.message}`);
    } else {
      alert(`Đã lưu SĐT phụ huynh cho ${results.length} học sinh.`);
      setPreview(null);
      setPasteText('');
      setOpen(false);
    }
    onSaved();
  };

  const missingCount = students.filter(s => !s.parent_phone).length;

  return (
    <div className="bg-white p-5 rounded-2xl border shadow-sm space-y-3">
      <div className="flex justify-between items-center flex-wrap gap-3">
        <div>
          <h2 className="font-bold text-slate-800 text-sm">📞 Cập Nhật SĐT Phụ Huynh Hàng Loạt</h2>
          <p className="text-slate-500 text-[11px] mt-1">
            Còn <strong className={missingCount > 0 ? 'text-rose-600' : 'text-emerald-600'}>{missingCount}</strong>/{students.length} em chưa có SĐT phụ huynh.
            Có thể sửa từng em ở cột "SĐT Phụ Huynh" trong bảng bên dưới.
          </p>
        </div>
        <button onClick={() => setOpen(o => !o)} className="bg-sky-600 hover:bg-sky-700 text-white px-4 py-2 rounded-xl font-bold shadow">
          {open ? 'Đóng' : '📋 Nhập SĐT Phụ Huynh'}
        </button>
      </div>

      {open && (
        <div className="space-y-3 border-t pt-3">
          <div className="grid md:grid-cols-2 gap-3">
            <div className="space-y-2">
              <label className="font-bold text-slate-700 block">Cách 1 — Dán trực tiếp từ Excel</label>
              <textarea
                value={pasteText}
                onChange={e => setPasteText(e.target.value)}
                rows={7}
                placeholder={'Bôi đen 2 cột trong Excel rồi Ctrl+V vào đây, ví dụ:\nNguyễn Văn An\t0912 345 678\nHS002\t+84 987.654.321\n(Có thể thêm cột thứ 3: Tên phụ huynh)'}
                className="w-full p-2 border rounded-xl font-mono text-[11px]"
              />
              <button onClick={handlePreviewPaste} className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl font-bold">
                Xem trước & đối chiếu
              </button>
            </div>
            <div className="space-y-2">
              <label className="font-bold text-slate-700 block">Cách 2 — Tải file Excel / CSV</label>
              <p className="text-slate-500 text-[11px]">
                File có 2 cột: <strong>Họ tên</strong> (hoặc <strong>MSHS</strong>) và <strong>SĐT phụ huynh</strong>; cột thứ 3 "Tên phụ huynh" không bắt buộc.
                Hệ thống tự bỏ dấu cách, dấu chấm, đổi +84 thành 0 và tự đối chiếu theo MSHS hoặc Họ tên.
              </p>
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleFile} className="hidden" id="parent-phone-file" />
              <label htmlFor="parent-phone-file" className="inline-block bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl font-bold cursor-pointer">
                📤 Chọn file .xlsx / .csv
              </label>
            </div>
          </div>

          {preview && (
            <div className="space-y-2">
              <div className="flex justify-between items-center flex-wrap gap-2">
                <p className="font-bold text-slate-700">
                  Xem trước: <span className="text-emerald-700">{okRows.length} dòng khớp</span>
                  {' • '}
                  <span className="text-rose-600">{preview.length - okRows.length} dòng lỗi</span>
                  {duplicateTargets.size > 0 && <span className="text-amber-700"> • {duplicateTargets.size} HS lặp lại (lấy dòng cuối)</span>}
                </p>
                <div className="flex gap-2">
                  <button onClick={() => setPreview(null)} className="bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-xl font-bold">Hủy</button>
                  <button
                    onClick={handleSave}
                    disabled={saving || okRows.length === 0}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl font-bold disabled:opacity-50"
                  >
                    {saving ? 'Đang lưu...' : `💾 Lưu vào hệ thống (${okRows.length})`}
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto max-h-80 overflow-y-auto border rounded-xl">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 font-bold border-b sticky top-0">
                    <tr>
                      <th className="p-2 border-r">Dòng</th>
                      <th className="p-2 border-r">Dữ liệu dán</th>
                      <th className="p-2 border-r">Học sinh khớp</th>
                      <th className="p-2 border-r">SĐT gốc</th>
                      <th className="p-2 border-r">SĐT chuẩn hóa</th>
                      <th className="p-2 border-r">Tên PH</th>
                      <th className="p-2">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {preview.map(r => {
                      const ok = r.status === 'ok';
                      return (
                        <tr key={r.line} className={ok ? 'bg-emerald-50/60' : 'bg-rose-50/70'}>
                          <td className="p-2 border-r text-center">{r.line}</td>
                          <td className="p-2 border-r">{r.identity || <em className="text-slate-400">trống</em>}</td>
                          <td className="p-2 border-r font-semibold">{r.student ? `${r.student.full_name} (${r.student.code})` : '—'}</td>
                          <td className="p-2 border-r font-mono">{r.rawPhone}</td>
                          <td className="p-2 border-r font-mono font-bold">{r.phone}</td>
                          <td className="p-2 border-r">{r.parentName}</td>
                          <td className={`p-2 font-bold ${ok ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {ok ? '✓ ' : '✗ '}{STATUS_TEXT[r.status]}
                            {ok && r.student?.parent_phone && r.student.parent_phone !== r.phone && (
                              <span className="block text-[10px] text-amber-700 font-semibold">Thay số cũ {r.student.parent_phone}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ==================== ĐẾM TIN NHẮN PHỤ HUYNH CHƯA ĐỌC (REALTIME) ====================

export function useParentUnreadCount(
  teacherId: string,
  onNewParentMessage?: (m: ParentMessage) => void
): number {
  const [count, setCount] = useState(0);
  const cbRef = useRef(onNewParentMessage);
  useEffect(() => {
    cbRef.current = onNewParentMessage;
  }, [onNewParentMessage]);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const { count: c, error } = await supabase
        .from('parent_messages')
        .select('id', { count: 'exact', head: true })
        .eq('teacher_id', teacherId)
        .eq('sender_role', 'parent')
        .eq('is_read', false);
      if (active && !error) setCount(c || 0);
    };
    refresh();

    const channel = supabase
      .channel(`parent-unread-${teacherId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'parent_messages', filter: `teacher_id=eq.${teacherId}` },
        (payload: any) => {
          if (payload.eventType === 'INSERT' && payload.new?.sender_role === 'parent') {
            cbRef.current?.(payload.new as ParentMessage);
          }
          refresh();
        }
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [teacherId]);

  return count;
}

// ==================== TAB "TIN NHẮN PHỤ HUYNH" CỦA GVCN ====================

export function ParentMessagesTab({
  teacher,
  students,
  onOpenZalo,
}: {
  teacher: { id: string; full_name: string };
  students: ParentLinkStudent[];
  /** Mở hộp thoại "Nhắn Zalo gửi phụ huynh" (tổng hợp vi phạm của đúng em đang chọn) */
  onOpenZalo?: (studentId: string) => void;
}) {
  const [messages, setMessages] = useState<ParentMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string>('');
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [search, setSearch] = useState('');
  const { toasts: chatToasts, push: pushChatToast, dismiss: dismissChatToast } = useToasts();
  const bottomRef = useRef<HTMLDivElement>(null);

  const studentMap = useMemo(() => new Map(students.map(s => [s.id, s])), [students]);

  useEffect(() => {
    let active = true;
    (async () => {
      const { data, error } = await supabase
        .from('parent_messages')
        .select('*')
        .eq('teacher_id', teacher.id)
        .order('created_at', { ascending: true })
        .limit(2000);
      if (!active) return;
      if (error) alert('Lỗi tải tin nhắn phụ huynh: ' + error.message + '\n(Cô đã chạy file UPDATE_SUPABASE_ZALO.sql chưa?)');
      setMessages((data || []) as ParentMessage[]);
      setLoading(false);
    })();

    const channel = supabase
      .channel(`parent-messages-tab-${teacher.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'parent_messages', filter: `teacher_id=eq.${teacher.id}` },
        (payload: any) => {
          if (payload.eventType === 'INSERT') {
            const m = payload.new as ParentMessage;
            setMessages(prev => (prev.some(x => x.id === m.id) ? prev : [...prev, m]));
          } else if (payload.eventType === 'UPDATE') {
            const m = payload.new as ParentMessage;
            setMessages(prev => prev.map(x => (x.id === m.id ? m : x)));
          } else if (payload.eventType === 'DELETE') {
            setMessages(prev => prev.filter(x => x.id !== payload.old?.id));
          }
        }
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [teacher.id]);

  // Danh sách hội thoại: em nào có tin mới nhất lên đầu
  const threads = useMemo(() => {
    const map = new Map<string, { studentId: string; last: ParentMessage; unread: number }>();
    messages.forEach(m => {
      const cur = map.get(m.student_id);
      const unread = (cur?.unread || 0) + (m.sender_role === 'parent' && !m.is_read ? 1 : 0);
      map.set(m.student_id, { studentId: m.student_id, last: m, unread });
    });
    return [...map.values()].sort((a, b) => b.last.created_at.localeCompare(a.last.created_at));
  }, [messages]);

  const threadMessages = useMemo(() => messages.filter(m => m.student_id === selectedId), [messages, selectedId]);
  const selectedStudent = studentMap.get(selectedId);

  // Mở hội thoại → đánh dấu tin của phụ huynh là đã đọc
  useEffect(() => {
    if (!selectedId) return;
    const unreadIds = messages.filter(m => m.student_id === selectedId && m.sender_role === 'parent' && !m.is_read).map(m => m.id);
    if (unreadIds.length === 0) return;
    setMessages(prev => prev.map(m => (unreadIds.includes(m.id) ? { ...m, is_read: true } : m)));
    supabase.from('parent_messages').update({ is_read: true }).in('id', unreadIds).then(({ error }: any) => {
      if (error) console.error('Lỗi đánh dấu đã đọc:', error.message);
    });
  }, [selectedId, messages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [threadMessages.length, selectedId]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !reply.trim()) return;
    setSending(true);
    const { data, error } = await supabase
      .from('parent_messages')
      .insert([{ teacher_id: teacher.id, student_id: selectedId, sender_role: 'teacher', sender_name: teacher.full_name, content: reply.trim() }])
      .select()
      .single();
    setSending(false);
    if (error) {
      alert('Lỗi gửi tin: ' + error.message);
      return;
    }
    if (data) setMessages(prev => (prev.some(x => x.id === (data as ParentMessage).id) ? prev : [...prev, data as ParentMessage]));
    setReply('');
  };

  const threadIds = new Set(threads.map(t => t.studentId));
  const otherStudents = students
    .filter(s => !threadIds.has(s.id))
    .filter(s => !search || normalizeName(s.full_name).includes(normalizeName(search)) || s.code.toUpperCase().includes(search.toUpperCase()));

  return (
    <div className="bg-white rounded-2xl border shadow-sm grid md:grid-cols-[280px_1fr] min-h-[520px] overflow-hidden">
      <ToastStack toasts={chatToasts} onDismiss={dismissChatToast} />
      {/* DANH SÁCH HỘI THOẠI */}
      <div className="border-r flex flex-col max-h-[640px]">
        <div className="p-3 border-b space-y-2">
          <h2 className="font-bold text-slate-800 text-sm">💬 Tin Nhắn Phụ Huynh</h2>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Tìm học sinh để nhắn mới..." className="w-full p-2 border rounded-xl" />
        </div>
        <div className="overflow-y-auto flex-1 divide-y">
          {loading && <p className="p-3 text-slate-400 italic">Đang tải...</p>}
          {!loading && threads.length === 0 && <p className="p-3 text-slate-400 italic">Chưa có tin nhắn nào từ phụ huynh.</p>}
          {threads
            .filter(t => {
              if (!search) return true;
              const s = studentMap.get(t.studentId);
              return s && (normalizeName(s.full_name).includes(normalizeName(search)) || s.code.toUpperCase().includes(search.toUpperCase()));
            })
            .map(t => {
              const s = studentMap.get(t.studentId);
              return (
                <button
                  key={t.studentId}
                  onClick={() => setSelectedId(t.studentId)}
                  className={`w-full text-left p-3 hover:bg-indigo-50 ${selectedId === t.studentId ? 'bg-indigo-50' : ''}`}
                >
                  <div className="flex justify-between items-center gap-2">
                    <span className="font-bold text-slate-800 truncate">{s?.full_name || 'Học sinh đã xóa'}</span>
                    {t.unread > 0 && <span className="bg-rose-600 text-white rounded-full px-1.5 text-[10px] font-extrabold">{t.unread}</span>}
                  </div>
                  <p className="text-[11px] text-slate-500 truncate">
                    {t.last.sender_role === 'teacher' ? 'Cô: ' : `${t.last.sender_name}: `}{t.last.content}
                  </p>
                </button>
              );
            })}
          {search && otherStudents.length > 0 && (
            <div className="p-2 bg-slate-50">
              <p className="text-[10px] font-bold text-slate-500 px-1 pb-1">BẮT ĐẦU HỘI THOẠI MỚI</p>
              {otherStudents.slice(0, 8).map(s => (
                <button key={s.id} onClick={() => { setSelectedId(s.id); setSearch(''); }} className="w-full text-left p-2 rounded-lg hover:bg-white">
                  {s.full_name} <span className="text-slate-400 font-mono">({s.code})</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* KHUNG CHAT */}
      <div className="flex flex-col max-h-[640px]">
        {!selectedId ? (
          <div className="flex-1 flex items-center justify-center text-slate-400 italic p-6 text-center">
            Chọn 1 hội thoại bên trái, hoặc gõ tên học sinh vào ô tìm kiếm để nhắn tin mới cho phụ huynh.
          </div>
        ) : (
          <>
            <div className="p-3 border-b flex justify-between items-center gap-2 flex-wrap">
              <div>
                <p className="font-bold text-slate-800">PH em {selectedStudent?.full_name} <span className="font-mono text-slate-400">({selectedStudent?.code})</span></p>
                <p className="text-[11px] text-slate-500">
                  {selectedStudent?.parent_name || 'Phụ huynh'} • {selectedStudent?.parent_phone || 'chưa có SĐT'}
                </p>
              </div>
              {selectedStudent?.parent_phone && (
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenZalo) { onOpenZalo(selectedStudent.id); return; }
                    const lastTeacherMsg = [...threadMessages].reverse().find(m => m.sender_role === 'teacher');
                    const text = reply.trim() || lastTeacherMsg?.content || `Chào anh/chị, em là GVCN của em ${selectedStudent.full_name}.`;
                    openZaloWithMessage(selectedStudent.parent_phone || '', text, (title, body) => pushChatToast({ tone: 'emerald', title, body }));
                  }}
                  title={`Copy nội dung đang soạn (hoặc tin cô gửi gần nhất) rồi mở Zalo ${selectedStudent.parent_phone}`}
                  className="bg-sky-600 hover:bg-sky-700 text-white px-3 py-1.5 rounded-xl font-bold"
                >
                  Nhắn Zalo PH
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-slate-50">
              {threadMessages.length === 0 && <p className="text-slate-400 italic text-center">Chưa có tin nhắn. Cô có thể gửi tin đầu tiên.</p>}
              {threadMessages.map(m => (
                <div key={m.id} className={`flex ${m.sender_role === 'teacher' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[75%] rounded-2xl px-3 py-2 shadow-sm ${m.sender_role === 'teacher' ? 'bg-indigo-600 text-white' : 'bg-white border'}`}>
                    {m.sender_role === 'parent' && <p className="text-[10px] font-bold text-indigo-700">{m.sender_name}</p>}
                    <p className="whitespace-pre-wrap break-words">{m.content}</p>
                    <p className={`text-[9px] mt-0.5 ${m.sender_role === 'teacher' ? 'text-indigo-200' : 'text-slate-400'}`}>
                      {new Date(m.created_at).toLocaleString('vi-VN')}
                      {m.sender_role === 'teacher' && (m.is_read ? ' • Đã xem' : '')}
                    </p>
                  </div>
                </div>
              ))}
              <div ref={bottomRef} />
            </div>
            <form onSubmit={handleSend} className="p-3 border-t flex gap-2">
              <textarea
                value={reply}
                onChange={e => setReply(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(e as unknown as React.FormEvent); } }}
                rows={2}
                placeholder="Nhập tin nhắn cho phụ huynh (Enter để gửi, Shift+Enter xuống dòng)"
                className="flex-1 p-2 border rounded-xl resize-none"
              />
              <button type="submit" disabled={sending || !reply.trim()} className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 rounded-xl font-bold disabled:opacity-50">
                {sending ? '...' : 'Gửi'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
