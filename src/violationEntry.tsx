// =====================================================================
// NHẬP VI PHẠM / KHEN THƯỞNG THEO HỆ SỐ LẦN (×1 … ×n)
//   • Chọn nhanh 1 hoặc nhiều học sinh
//   • Chọn lỗi (điểm đơn vị) + số lần → Tổng = điểm đơn vị × số lần
//   • Lưu log dạng "Nói chuyện riêng (x5 lần)", điểm = 10
//   • Dùng chung cho GVCN (ghi trực tiếp), Lớp trưởng (RPC leader_add_record)
//     và Tổ trưởng (RPC group_leader_add_record) — mỗi học sinh 1 bản ghi
//   • GVCN thêm/sửa/xóa danh mục lỗi & điểm gốc (bảng violation_catalog)
// Cần chạy fix_supabase_zalo.sql để có bảng danh mục.
// Nếu chưa chạy SQL: vẫn dùng được với danh mục mặc định.
// =====================================================================
import { useEffect, useMemo, useState } from 'react';
import { supabase } from './supabaseClient';
import { normalizeName } from './parentFeatures';

export type RecordKind = 'violation' | 'commendation';

export interface CatalogItem {
  id?: string;
  label: string;
  type: RecordKind;
  points: number; // điểm đơn vị (luôn dương; dấu do type quyết định)
  sort_order?: number;
}

export interface EntryStudent {
  id: string;
  code: string;
  full_name: string;
  group_number?: number;
}

export interface EntryRecord {
  id: string;
  student_id: string;
  week_number: number;
  type: RecordKind;
  content: string;
  points: number;
  record_date?: string;
}

export const DEFAULT_CATALOG: CatalogItem[] = [
  { label: 'Nói chuyện riêng', type: 'violation', points: 2 },
  { label: 'Đi học muộn', type: 'violation', points: 3 },
  { label: 'Không làm bài tập', type: 'violation', points: 3 },
  { label: 'Vi phạm đồng phục/tác phong', type: 'violation', points: 2 },
  { label: 'Quên mang dụng cụ học tập', type: 'violation', points: 1 },
  { label: 'Khen thưởng/Phát biểu tích cực', type: 'commendation', points: 2 },
];

/** "Nói chuyện riêng" × 5 → "Nói chuyện riêng (x5 lần)"; ×1 giữ nguyên tên lỗi */
export function buildRecordContent(label: string, times: number): string {
  return times > 1 ? `${label} (x${times} lần)` : label;
}

const NEO = {
  ink: '#1E293B',
  card: { background: '#FFFFFF', border: '2px solid #1E293B', borderRadius: 20, boxShadow: '4px 4px 0px #1E293B' } as const,
  chip: { border: '2px solid #1E293B', borderRadius: 999, boxShadow: '2px 2px 0px #1E293B' } as const,
};

// ==================== DANH MỤC LỖI ====================

/**
 * Tải danh mục lỗi của lớp (bảng violation_catalog, đọc công khai theo teacher_id).
 * Lỗi/rỗng (chưa chạy SQL hoặc chưa cấu hình) → dùng DEFAULT_CATALOG.
 */
export function useViolationCatalog(teacherId?: string) {
  const [items, setItems] = useState<CatalogItem[]>(DEFAULT_CATALOG);
  const [fromDb, setFromDb] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!teacherId) return;
    let cancelled = false;
    (async () => {
      const res = await supabase.from('violation_catalog').select('*').eq('teacher_id', teacherId).order('sort_order', { ascending: true });
      if (cancelled) return;
      if (!res.error && Array.isArray(res.data) && res.data.length > 0) {
        setItems((res.data as any[]).map(r => ({ id: r.id, label: r.label, type: r.type, points: Math.abs(Number(r.points)) || 1, sort_order: r.sort_order })));
        setFromDb(true);
      } else {
        setItems(DEFAULT_CATALOG);
        setFromDb(false);
      }
    })();
    return () => { cancelled = true; };
  }, [teacherId, version]);

  return { items, fromDb, reload: () => setVersion(v => v + 1) };
}

// ==================== FORM NHẬP NHANH ====================

export function ViolationMultiplierForm({
  students,
  records,
  mode,
  studentAuth,
  teacherId,
  defaultWeek,
  onSaved,
}: {
  students: EntryStudent[];
  records: EntryRecord[];
  mode: 'teacher' | 'class_leader' | 'group_leader';
  studentAuth?: { id: string; password?: string };
  teacherId: string;
  defaultWeek: number;
  onSaved: () => void;
}) {
  const { items: catalog } = useViolationCatalog(teacherId);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [itemIndex, setItemIndex] = useState<number>(0);
  const [times, setTimes] = useState<number>(1);
  const [weekNumber, setWeekNumber] = useState<number>(defaultWeek || 1);
  const [recordDate, setRecordDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<string>('');

  useEffect(() => { if (defaultWeek) setWeekNumber(defaultWeek); }, [defaultWeek]);
  useEffect(() => { if (itemIndex >= catalog.length) setItemIndex(0); }, [catalog.length, itemIndex]);

  const item = catalog[itemIndex] || catalog[0];
  const unit = item ? Math.abs(item.points) : 0;
  const total = unit * times;
  const sign = item?.type === 'commendation' ? '+' : '-';
  const content = item ? buildRecordContent(item.label, times) : '';

  const filteredStudents = useMemo(() => {
    const q = normalizeName(studentSearch);
    if (!q) return students;
    return students.filter(s => normalizeName(s.full_name).includes(q) || s.code.toLowerCase().includes(q));
  }, [students, studentSearch]);

  // Tổng điểm thi đua TUẦN đang chọn của từng HS (để thấy ngay tái phạm cộng dồn)
  const weekTally = useMemo(() => {
    const map = new Map<string, { minus: number; plus: number; sameToday: number }>();
    for (const r of records) {
      if (r.week_number !== weekNumber) continue;
      const t = map.get(r.student_id) || { minus: 0, plus: 0, sameToday: 0 };
      if (r.type === 'violation') t.minus += Math.abs(Number(r.points));
      else t.plus += Math.abs(Number(r.points));
      if (item && r.record_date === recordDate && r.type === item.type && (r.content === item.label || r.content.startsWith(item.label + ' (x'))) {
        const m = /\(x(\d+) lần\)$/.exec(r.content);
        t.sameToday += m ? Number(m[1]) : 1;
      }
      map.set(r.student_id, t);
    }
    return map;
  }, [records, weekNumber, recordDate, item]);

  const toggleStudent = (id: string) =>
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  const handleSave = async () => {
    if (!item) return;
    if (selectedIds.length === 0) { alert('Chọn ít nhất 1 học sinh.'); return; }
    if (times < 1) { alert('Số lần phải ≥ 1.'); return; }
    setSaving(true);
    let error: any = null;

    if (mode === 'teacher') {
      const rows = selectedIds.map(sid => ({
        teacher_id: teacherId,
        student_id: sid,
        week_number: weekNumber,
        record_date: recordDate,
        type: item.type,
        content,
        points: total,
        recorded_by: 'GVCN',
      }));
      let r = await supabase.from('student_records').insert(rows);
      if (r.error && /recorded_by/.test(r.error.message || '')) {
        r = await supabase.from('student_records').insert(rows.map(row => { const c: Record<string, unknown> = { ...row }; delete c.recorded_by; return c; }));
      }
      error = r.error;
    } else {
      for (const sid of selectedIds) {
        const payload = {
          p_target_student_id: sid,
          p_week_number: weekNumber,
          p_record_date: recordDate,
          p_type: item.type,
          p_content: content,
          p_points: total,
        };
        const r = mode === 'class_leader'
          ? await supabase.rpc('leader_add_record', { p_leader_student_id: studentAuth?.id, p_password: studentAuth?.password || '', ...payload })
          : await supabase.rpc('group_leader_add_record', { p_student_id: String(studentAuth?.id), p_password: studentAuth?.password || '', ...payload });
        if (r.error) { error = r.error; break; }
      }
    }

    setSaving(false);
    if (error) {
      alert('Lỗi khi lưu: ' + error.message);
      return;
    }
    const names = students.filter(s => selectedIds.includes(s.id)).map(s => s.full_name).join(', ');
    setLastSaved(`Đã lưu: ${names} — ${content} → ${sign}${total} điểm`);
    setTimes(1);
    onSaved();
  };

  if (!item) return null;

  return (
    <div style={NEO.card} className="p-4 space-y-4 text-xs" id="violation-entry">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-extrabold" style={{ color: NEO.ink }}>⚡ Nhập vi phạm & tính điểm thi đua (× số lần)</h2>
        <span className="text-[11px] text-slate-500">{mode === 'teacher' ? 'GVCN nhập trực tiếp' : `${mode === 'class_leader' ? 'Lớp trưởng' : 'Tổ trưởng'} nhập — GVCN duyệt/sửa`}</span>
      </div>

      {/* Tuần + ngày */}
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="font-bold block">Tuần</span>
          <input type="number" min={1} max={52} value={weekNumber} onChange={e => setWeekNumber(Number(e.target.value) || 1)} className="w-full p-2 border-2 rounded-xl font-bold" style={{ borderColor: NEO.ink }} />
        </label>
        <label className="space-y-1">
          <span className="font-bold block">Ngày</span>
          <input type="date" value={recordDate} onChange={e => setRecordDate(e.target.value)} className="w-full p-2 border-2 rounded-xl" style={{ borderColor: NEO.ink }} />
        </label>
      </div>

      {/* Bước 1: học sinh */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold">1. Chọn học sinh ({selectedIds.length} em)</span>
          {selectedIds.length > 0 && (
            <button type="button" onClick={() => setSelectedIds([])} className="text-rose-600 font-bold underline">Bỏ chọn</button>
          )}
        </div>
        <input
          value={studentSearch}
          onChange={e => setStudentSearch(e.target.value)}
          placeholder="Tìm tên hoặc MSHS (gõ không dấu được)"
          className="w-full p-2 border-2 rounded-xl"
          style={{ borderColor: NEO.ink }}
        />
        <div className="max-h-56 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-1.5 pr-1">
          {filteredStudents.map(s => {
            const on = selectedIds.includes(s.id);
            const t = weekTally.get(s.id);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => toggleStudent(s.id)}
                className="text-left px-2 py-1.5 rounded-xl border-2 transition"
                style={{ borderColor: NEO.ink, background: on ? '#FDE68A' : '#FFFFFF', boxShadow: on ? '2px 2px 0px #1E293B' : 'none' }}
              >
                <span className="font-bold block truncate">{on ? '✓ ' : ''}{s.full_name}</span>
                <span className="text-[10px] text-slate-500">
                  {s.code}
                  {t && (t.minus > 0 || t.plus > 0) ? ` • tuần: -${t.minus}/+${t.plus}` : ''}
                  {t && t.sameToday > 0 ? ` • hôm nay đã ${t.sameToday} lần` : ''}
                </span>
              </button>
            );
          })}
          {filteredStudents.length === 0 && <p className="text-slate-400 italic col-span-full">Không tìm thấy học sinh.</p>}
        </div>
      </div>

      {/* Bước 2: lỗi */}
      <div className="space-y-2">
        <span className="font-bold block">2. Chọn lỗi phạt / khen thưởng</span>
        <div className="flex flex-wrap gap-1.5">
          {catalog.map((c, i) => {
            const on = i === itemIndex;
            const bg = c.type === 'commendation' ? (on ? '#86EFAC' : '#E4F3F5') : (on ? '#FCA5A5' : '#FDF6E3');
            return (
              <button key={c.id || c.label + i} type="button" onClick={() => { setItemIndex(i); setTimes(1); }}
                className="px-3 py-1.5 font-bold" style={{ ...NEO.chip, background: bg, boxShadow: on ? NEO.chip.boxShadow : 'none' }}>
                {c.label} ({c.type === 'commendation' ? '+' : '-'}{Math.abs(c.points)}đ)
              </button>
            );
          })}
        </div>
      </div>

      {/* Bước 3: số lần */}
      <div className="space-y-2">
        <span className="font-bold block">3. Số lần {item.type === 'violation' ? 'vi phạm' : 'được khen'}</span>
        <div className="flex items-center gap-1.5 flex-wrap">
          <button type="button" onClick={() => setTimes(t => Math.max(1, t - 1))} className="w-10 h-10 text-lg font-black" style={{ ...NEO.chip, borderRadius: 12, background: '#fff' }} aria-label="Giảm số lần">−</button>
          <input
            type="text" inputMode="numeric" value={times}
            onChange={e => setTimes(Math.max(1, Math.min(99, parseInt(e.target.value.replace(/\D/g, ''), 10) || 1)))}
            className="w-14 h-10 text-center text-base font-black border-2 rounded-xl" style={{ borderColor: NEO.ink }}
          />
          <button type="button" onClick={() => setTimes(t => Math.min(99, t + 1))} className="w-10 h-10 text-lg font-black" style={{ ...NEO.chip, borderRadius: 12, background: '#fff' }} aria-label="Tăng số lần">+</button>
          {[1, 2, 3, 4, 5].map(n => (
            <button key={n} type="button" onClick={() => setTimes(n)} className="px-3 h-10 font-extrabold"
              style={{ ...NEO.chip, borderRadius: 12, background: times === n ? '#1E293B' : '#fff', color: times === n ? '#fff' : NEO.ink }}>
              ×{n}
            </button>
          ))}
        </div>
      </div>

      {/* Kết quả */}
      <div className="rounded-2xl p-3 flex items-center justify-between gap-3 flex-wrap" style={{ border: '2px dashed #94A3B8', background: item.type === 'violation' ? '#FFF1F2' : '#ECFDF5' }}>
        <div>
          <p className="text-slate-600">{item.label}: {sign}{unit}đ × {times} lần</p>
          <p className="font-bold" style={{ color: NEO.ink }}>Ghi vào sổ: “{content}”</p>
        </div>
        <p className="text-3xl font-black" style={{ color: item.type === 'violation' ? '#E14D2A' : '#059669' }}>{sign}{total} điểm</p>
      </div>

      <button
        type="button"
        disabled={saving || selectedIds.length === 0}
        onClick={handleSave}
        className="w-full py-3 text-sm font-extrabold disabled:opacity-50"
        style={{ ...NEO.chip, borderRadius: 14, background: '#E14D2A', color: '#fff', boxShadow: '3px 3px 0px #1E293B' }}
      >
        {saving ? 'Đang lưu...' : `Lưu cho ${selectedIds.length || 0} học sinh (${sign}${total}đ/em)`}
      </button>
      {lastSaved && <p className="text-emerald-700 font-bold">✓ {lastSaved}. Giữ nguyên lựa chọn để bấm lưu tiếp nếu tái phạm.</p>}
    </div>
  );
}

// ==================== GVCN: CẤU HÌNH DANH MỤC LỖI ====================

export function ViolationCatalogEditor({ teacherId }: { teacherId: string }) {
  const { items, fromDb, reload } = useViolationCatalog(teacherId);
  const [rows, setRows] = useState<CatalogItem[]>(items);
  const [saving, setSaving] = useState(false);

  useEffect(() => { setRows(items); }, [items]);

  const update = (i: number, patch: Partial<CatalogItem>) => setRows(prev => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const handleSave = async () => {
    const clean = rows
      .map(r => ({ ...r, label: r.label.trim(), points: Math.abs(Math.round(Number(r.points))) }))
      .filter(r => r.label && r.points > 0);
    if (clean.length === 0) { alert('Danh mục phải có ít nhất 1 mục.'); return; }
    setSaving(true);
    const del = await supabase.from('violation_catalog').delete().eq('teacher_id', teacherId);
    if (del.error) {
      setSaving(false);
      alert('Lỗi lưu danh mục: ' + del.error.message + '\n(Cô đã chạy file fix_supabase_zalo.sql chưa?)');
      return;
    }
    const ins = await supabase.from('violation_catalog').insert(
      clean.map((r, i) => ({ teacher_id: teacherId, label: r.label, type: r.type, points: r.points, sort_order: i + 1 }))
    );
    setSaving(false);
    if (ins.error) { alert('Lỗi lưu danh mục: ' + ins.error.message); return; }
    alert('Đã lưu danh mục lỗi. Lớp trưởng sẽ thấy mức điểm mới khi tải lại trang.');
    reload();
  };

  return (
    <div style={NEO.card} className="p-4 space-y-3 text-xs" id="violation-catalog">
      <div className="flex justify-between items-center gap-2 flex-wrap">
        <h2 className="text-sm font-extrabold" style={{ color: NEO.ink }}>⚙️ Danh mục lỗi & điểm gốc (điểm/lần)</h2>
        {!fromDb && <span className="text-amber-700 font-bold">Đang dùng danh mục mặc định — bấm Lưu để áp dụng cho lớp</span>}
      </div>
      <div className="space-y-1.5">
        {rows.map((r, i) => (
          <div key={i} className="flex gap-1.5 items-center flex-wrap">
            <input value={r.label} onChange={e => update(i, { label: e.target.value })} className="flex-1 min-w-[160px] p-2 border rounded-xl" />
            <select value={r.type} onChange={e => update(i, { type: e.target.value as RecordKind })} className="p-2 border rounded-xl">
              <option value="violation">Trừ</option>
              <option value="commendation">Cộng</option>
            </select>
            <input type="number" min={1} value={r.points} onChange={e => update(i, { points: Number(e.target.value) })} className="w-16 p-2 border rounded-xl text-center font-bold" />
            <span className="text-slate-500">đ/lần</span>
            <button type="button" onClick={() => setRows(prev => prev.filter((_, idx) => idx !== i))} className="text-rose-600 font-bold px-2">Xóa</button>
          </div>
        ))}
      </div>
      <div className="flex gap-2 flex-wrap">
        <button type="button" onClick={() => setRows(prev => [...prev, { label: '', type: 'violation', points: 1 }])} className="px-3 py-2 font-bold" style={{ ...NEO.chip, background: '#FDF6E3' }}>+ Thêm lỗi</button>
        <button type="button" onClick={() => setRows(DEFAULT_CATALOG)} className="px-3 py-2 font-bold" style={{ ...NEO.chip, background: '#fff' }}>Khôi phục mặc định</button>
        <button type="button" disabled={saving} onClick={handleSave} className="px-4 py-2 font-extrabold disabled:opacity-50" style={{ ...NEO.chip, background: '#1E293B', color: '#fff' }}>
          {saving ? 'Đang lưu...' : 'Lưu danh mục'}
        </button>
      </div>
    </div>
  );
}
