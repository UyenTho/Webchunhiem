// =====================================================================
// CỔNG PHỤ HUYNH — https://webchunhiem.vercel.app/phu-huynh
// Phụ huynh xác thực nhanh bằng: Mã lớp + Mã học sinh + 4 số cuối SĐT
// phụ huynh (không cần tài khoản). Mọi dữ liệu đi qua RPC trong
// UPDATE_SUPABASE_ZALO.sql, chỉ trả về đúng 1 học sinh.
// =====================================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabaseClient';
import { formatDateVN, normalizePhone, toZaloPhone, type ParentMessage } from './parentFeatures';

const TOKEN_KEY = 'parent_session_token';
const NAME_KEY = 'parent_sender_name';
const ENV_TEACHER_ZALO = (import.meta.env.VITE_TEACHER_ZALO_PHONE as string | undefined) || '';

interface ParentRecord {
  id: string;
  week_number: number;
  record_date: string | null;
  type: 'violation' | 'commendation';
  content: string;
  points: number;
  created_at: string | null;
}

interface ParentOverview {
  student: { id: string; code: string; full_name: string; group_number?: number | null; class_role?: string | null; parent_name?: string | null };
  teacher: { full_name: string; school?: string | null; phone?: string | null };
  records: ParentRecord[];
  group_scores?: { week_number: number; group_number: number; score: number; note?: string | null }[];
  weekly_reports?: { week_number: number; content: string; created_date?: string | null }[];
}

/** Lấy phần "Ghi chú Lớp trưởng" trong nội dung báo cáo tuần */
function extractLeaderNote(content: string): string {
  const m = /Ghi chú Lớp trưởng:\s*([\s\S]*)$/.exec(content || '');
  const note = (m ? m[1] : content || '').trim();
  return /^không có$/i.test(note) ? '' : note;
}

function getRank(score: number) {
  if (score >= 85) return { label: 'TỐT', color: 'text-emerald-700 bg-emerald-50 border-emerald-200' };
  if (score >= 60) return { label: 'KHÁ', color: 'text-blue-700 bg-blue-50 border-blue-200' };
  if (score >= 40) return { label: 'ĐẠT', color: 'text-amber-700 bg-amber-50 border-amber-200' };
  return { label: 'CHƯA ĐẠT', color: 'text-rose-700 bg-rose-50 border-rose-200' };
}

function readStorage(key: string): string {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}
function writeStorage(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // trình duyệt chặn bộ nhớ — bỏ qua, chỉ mất tính năng nhớ đăng nhập
  }
}

export default function ParentPortal() {
  const [token, setToken] = useState<string>(() => readStorage(TOKEN_KEY));

  const handleLogout = useCallback(async () => {
    if (token) {
      try { await supabase.rpc('parent_logout', { p_token: token }); } catch { /* bỏ qua */ }
    }
    writeStorage(TOKEN_KEY, null);
    setToken('');
  }, [token]);

  return (
    <div className="min-h-screen bg-slate-100 font-sans text-slate-800 text-sm">
      <div className="bg-gradient-to-r from-indigo-700 via-indigo-600 to-purple-600 text-white py-3 px-4 font-bold flex justify-between items-center shadow-md">
        <span>👨‍👩‍👧 Cổng Thông Tin Phụ Huynh</span>
        {token && (
          <button onClick={handleLogout} className="bg-white/15 hover:bg-white/25 px-3 py-1 rounded-full text-xs">
            Thoát
          </button>
        )}
      </div>
      {token ? (
        <ParentDashboard token={token} onExpired={handleLogout} />
      ) : (
        <ParentLogin onLogin={t => { writeStorage(TOKEN_KEY, t); setToken(t); }} />
      )}
    </div>
  );
}

// ==================== ĐĂNG NHẬP PHỤ HUYNH ====================
function ParentLogin({ onLogin }: { onLogin: (token: string) => void }) {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const [classCode, setClassCode] = useState(params.get('lop') || '');
  const [studentCode, setStudentCode] = useState(params.get('hs') || '');
  const [last4, setLast4] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [studentList, setStudentList] = useState<{ code: string; full_name: string }[] | null>(null);
  const [listLoading, setListLoading] = useState(false);

  const loadStudentList = async () => {
    if (!classCode.trim()) {
      setError('Vui lòng nhập Mã lớp trước khi chọn tên.');
      return;
    }
    setError('');
    setListLoading(true);
    const { data, error: rpcErr } = await supabase.rpc('parent_list_students', { p_class_code: classCode.trim() });
    setListLoading(false);
    if (rpcErr) { setError('Lỗi kết nối: ' + rpcErr.message); return; }
    if (!data || data.length === 0) { setError('Không tìm thấy lớp với Mã lớp này.'); return; }
    setStudentList(data);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^\d{4}$/.test(last4)) {
      setError('Vui lòng nhập đúng 4 chữ số cuối SĐT phụ huynh.');
      return;
    }
    setLoading(true);
    const { data, error: rpcErr } = await supabase.rpc('parent_login', {
      p_class_code: classCode.trim(),
      p_student_code: studentCode.trim(),
      p_phone_last4: last4,
    });
    setLoading(false);
    if (rpcErr) { setError('Lỗi kết nối: ' + rpcErr.message); return; }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || row.error_message || !row.token) {
      setError(row?.error_message || 'Không đăng nhập được, vui lòng thử lại.');
      return;
    }
    onLogin(row.token);
  };

  return (
    <div className="flex items-start justify-center p-4 pt-8">
      <form onSubmit={handleSubmit} className="bg-white w-full max-w-md rounded-3xl shadow-xl p-6 space-y-4">
        <div className="text-center space-y-1">
          <h1 className="text-lg font-extrabold text-slate-800">Tra Cứu Điểm Thi Đua Của Con</h1>
          <p className="text-xs text-slate-500">Không cần đăng ký tài khoản. Mã lớp và Mã học sinh có trong tin nhắn GVCN gửi.</p>
        </div>

        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1">Mã lớp</label>
          <input
            required
            value={classCode}
            onChange={e => { setClassCode(e.target.value); setStudentList(null); }}
            placeholder="VD: 10A1-XUXU"
            className="w-full p-3 border rounded-xl uppercase font-mono font-bold"
          />
        </div>

        <div>
          <div className="flex justify-between items-end mb-1">
            <label className="text-xs font-bold text-slate-600">Mã học sinh (MSHS)</label>
            <button type="button" onClick={loadStudentList} className="text-[11px] text-indigo-600 font-bold hover:underline">
              {listLoading ? 'Đang tải...' : 'hoặc chọn tên con'}
            </button>
          </div>
          {studentList ? (
            <select
              required
              value={studentCode}
              onChange={e => setStudentCode(e.target.value)}
              className="w-full p-3 border rounded-xl bg-white"
            >
              <option value="">-- Chọn tên học sinh --</option>
              {studentList.map(s => <option key={s.code} value={s.code}>{s.full_name}</option>)}
            </select>
          ) : (
            <input
              required
              value={studentCode}
              onChange={e => setStudentCode(e.target.value)}
              placeholder="VD: HS001"
              className="w-full p-3 border rounded-xl uppercase font-mono font-bold"
            />
          )}
        </div>

        <div>
          <label className="text-xs font-bold text-slate-600 block mb-1">4 số cuối SĐT phụ huynh (đã đăng ký với GVCN)</label>
          <input
            required
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={last4}
            onChange={e => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="••••"
            className="w-full p-3 border rounded-xl font-mono font-bold text-center text-xl tracking-[0.5em]"
          />
        </div>

        {error && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2.5">{error}</p>}

        <button type="submit" disabled={loading} className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold shadow disabled:opacity-60">
          {loading ? 'Đang kiểm tra...' : 'Xem kết quả của con'}
        </button>
      </form>
    </div>
  );
}

// ==================== TRANG KẾT QUẢ + CHAT ====================
function ParentDashboard({ token, onExpired }: { token: string; onExpired: () => void }) {
  const [overview, setOverview] = useState<ParentOverview | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'violation' | 'commendation'>('all');
  const [weekFilter, setWeekFilter] = useState<string>('all');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadOverview = useCallback(async () => {
    const { data, error: rpcErr } = await supabase.rpc('parent_get_overview', { p_token: token });
    if (rpcErr) {
      if (/hết hạn/i.test(rpcErr.message)) { onExpired(); return; }
      setError('Lỗi tải dữ liệu: ' + rpcErr.message);
      return;
    }
    setError('');
    setOverview(data as ParentOverview);
    setLastUpdated(new Date());
  }, [token, onExpired]);

  useEffect(() => {
    loadOverview();
    // Tự cập nhật điểm thi đua 30 giây/lần khi trang đang mở
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadOverview();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [loadOverview]);

  if (error && !overview) {
    return <p className="m-4 p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs">{error}</p>;
  }
  if (!overview) return <p className="text-center text-slate-500 p-8">Đang tải kết quả...</p>;

  const records = overview.records || [];
  const deduction = records.filter(r => r.type === 'violation').reduce((s, r) => s + Number(r.points || 0), 0);
  const bonus = records.filter(r => r.type === 'commendation').reduce((s, r) => s + Number(r.points || 0), 0);
  const score = 100 - deduction + bonus;
  const rank = getRank(score);
  const groupScores = overview.group_scores || [];
  const weeklyReports = overview.weekly_reports || [];
  const myGroup = overview.student.group_number || 0;
  const allWeeks = [...new Set([
    ...records.map(r => r.week_number),
    ...groupScores.map(g => g.week_number),
    ...weeklyReports.map(w => w.week_number),
  ])].filter(w => w !== null && w !== undefined).sort((a, b) => b - a);
  const weeksShown = allWeeks.filter(w => weekFilter === 'all' || String(w) === weekFilter);

  return (
    <div className="max-w-3xl mx-auto p-4 space-y-4">
      <div className="bg-white rounded-3xl shadow-sm border p-5 space-y-3">
        <div className="flex justify-between items-start gap-3 flex-wrap">
          <div>
            <p className="text-xs text-slate-500">Học sinh</p>
            <h1 className="text-lg font-extrabold text-slate-800">{overview.student.full_name}</h1>
            <p className="text-xs text-slate-500">
              MSHS: <span className="font-mono font-bold">{overview.student.code}</span>
              {overview.student.group_number ? ` • Tổ ${overview.student.group_number}` : ''}
              {overview.student.class_role && overview.student.class_role !== 'Học sinh' ? ` • ${overview.student.class_role}` : ''}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">GVCN: {overview.teacher.full_name}{overview.teacher.school ? ` — ${overview.teacher.school}` : ''}</p>
          </div>
          <div className={`border rounded-2xl px-4 py-2 text-center ${rank.color}`}>
            <p className="text-[10px] font-bold">XẾP LOẠI</p>
            <p className="text-lg font-black">{rank.label}</p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="bg-indigo-50 rounded-2xl p-3">
            <p className="text-[10px] font-bold text-indigo-700">ĐIỂM HIỆN TẠI</p>
            <p className="text-2xl font-black text-indigo-700">{score}</p>
          </div>
          <div className="bg-emerald-50 rounded-2xl p-3">
            <p className="text-[10px] font-bold text-emerald-700">TỔNG CỘNG</p>
            <p className="text-2xl font-black text-emerald-700">+{bonus}</p>
          </div>
          <div className="bg-rose-50 rounded-2xl p-3">
            <p className="text-[10px] font-bold text-rose-700">TỔNG TRỪ</p>
            <p className="text-2xl font-black text-rose-700">-{deduction}</p>
          </div>
        </div>
        <p className="text-[10px] text-slate-400">
          Điểm = 100 + điểm cộng − điểm trừ. Thang xếp loại: ≥ 85 Tốt; 60–84 Khá; 40–59 Đạt; dưới 40 Chưa đạt.
          {lastUpdated && ` Cập nhật lúc ${lastUpdated.toLocaleTimeString('vi-VN')}.`}
        </p>
      </div>

      <div className="bg-white rounded-3xl shadow-sm border p-5 space-y-3">
        <div className="space-y-2">
          <h2 className="font-bold text-slate-800">📒 Sổ theo dõi thi đua theo tuần</h2>
          <p className="text-[11px] text-slate-500">Toàn bộ ghi nhận Lớp trưởng đã nhập cho con từ đầu năm, kèm báo cáo thi đua tuần của lớp.</p>
          <div className="flex gap-2 flex-wrap items-center text-xs">
            <select value={weekFilter} onChange={e => setWeekFilter(e.target.value)} className="p-2 border rounded-xl bg-white font-bold">
              <option value="all">Tất cả các tuần</option>
              {allWeeks.map(w => <option key={w} value={String(w)}>Tuần {w}</option>)}
            </select>
            {([['all', 'Tất cả'], ['violation', 'Vi phạm'], ['commendation', 'Khen thưởng']] as const).map(([k, label]) => (
              <button key={k} onClick={() => setFilter(k)} className={`px-3 py-1.5 rounded-full font-bold ${filter === k ? 'bg-indigo-600 text-white' : 'bg-slate-100'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>

        {weeksShown.length === 0 && <p className="text-xs text-slate-400 italic">Chưa có ghi nhận nào.</p>}

        <div className="space-y-3">
          {weeksShown.map(week => {
            const weekRecords = records.filter(r => r.week_number === week);
            const shownRecords = weekRecords.filter(r => filter === 'all' || r.type === filter);
            const weekBonus = weekRecords.filter(r => r.type === 'commendation').reduce((s, r) => s + Number(r.points || 0), 0);
            const weekDed = weekRecords.filter(r => r.type === 'violation').reduce((s, r) => s + Number(r.points || 0), 0);
            const weekGroups = groupScores.filter(g => g.week_number === week);
            const report = weeklyReports.find(w => w.week_number === week);
            const leaderNote = report ? extractLeaderNote(report.content) : '';
            if (filter !== 'all' && shownRecords.length === 0) return null;

            return (
              <div key={week} className="border rounded-2xl overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 flex justify-between items-center text-xs">
                  <span className="font-extrabold text-slate-800">Tuần {week}</span>
                  <span className="font-bold">
                    <span className="text-emerald-700">+{weekBonus}</span>
                    <span className="text-slate-400"> / </span>
                    <span className="text-rose-700">-{weekDed}</span>
                  </span>
                </div>

                <div className="px-3 divide-y">
                  {shownRecords.length === 0 ? (
                    <p className="py-2 text-xs text-emerald-700 italic">Tuần này con không có vi phạm hay khen thưởng nào được ghi.</p>
                  ) : (
                    shownRecords.map(r => (
                      <div key={r.id} className="py-2 flex justify-between items-start gap-3 text-xs">
                        <div>
                          {r.record_date && <p className="text-slate-500">{formatDateVN(r.record_date)}</p>}
                          <p className="text-slate-800 font-medium">{r.content}</p>
                        </div>
                        <span className={`font-black px-2 py-0.5 rounded-lg shrink-0 ${r.type === 'violation' ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>
                          {r.type === 'violation' ? `-${r.points}` : `+${r.points}`}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                {filter === 'all' && (weekGroups.length > 0 || leaderNote) && (
                  <div className="border-t bg-indigo-50/40 px-3 py-2 space-y-1.5 text-xs">
                    <p className="font-bold text-indigo-800">Báo cáo thi đua của Lớp trưởng</p>
                    {weekGroups.length > 0 && (
                      <div className="grid grid-cols-4 gap-1.5 text-center">
                        {[1, 2, 3, 4].map(g => {
                          const row = weekGroups.find(x => x.group_number === g);
                          const mine = g === myGroup;
                          return (
                            <div key={g} className={`rounded-xl py-1.5 ${mine ? 'bg-indigo-600 text-white' : 'bg-white border'}`}>
                              <p className="text-[10px] font-bold">{mine ? `Tổ ${g} (của con)` : `Tổ ${g}`}</p>
                              <p className="font-black">{row ? row.score : '—'}</p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {leaderNote && <p className="text-slate-700 whitespace-pre-wrap"><span className="font-bold">Ghi chú: </span>{leaderNote}</p>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <ParentChat
        token={token}
        onExpired={onExpired}
        defaultName={overview.student.parent_name || `Phụ huynh em ${overview.student.full_name}`}
        teacherName={overview.teacher.full_name}
        teacherPhone={normalizePhone(overview.teacher.phone || ENV_TEACHER_ZALO)}
      />
    </div>
  );
}

// ==================== CHATBOX PHỤ HUYNH ↔ GVCN ====================
function ParentChat({
  token, onExpired, defaultName, teacherName, teacherPhone,
}: {
  token: string;
  onExpired: () => void;
  defaultName: string;
  teacherName: string;
  teacherPhone: string;
}) {
  const [messages, setMessages] = useState<ParentMessage[]>([]);
  const [senderName, setSenderName] = useState<string>(() => readStorage(NAME_KEY) || defaultName);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadMessages = useCallback(async () => {
    const { data, error: rpcErr } = await supabase.rpc('parent_get_messages', { p_token: token, p_since: null });
    if (rpcErr) {
      if (/hết hạn/i.test(rpcErr.message)) { onExpired(); return; }
      setError('Lỗi tải tin nhắn: ' + rpcErr.message);
      return;
    }
    setError('');
    setMessages(prev => {
      const next = (data || []) as ParentMessage[];
      if (prev.length === next.length && prev[prev.length - 1]?.id === next[next.length - 1]?.id) return prev;
      return next;
    });
  }, [token, onExpired]);

  useEffect(() => {
    loadMessages();
    // Phụ huynh không đăng nhập Supabase nên không nghe Realtime trực tiếp được
    // (RLS chặn để bảo mật) → tự làm mới 5 giây/lần khi đang mở trang.
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadMessages();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    writeStorage(NAME_KEY, senderName.trim());
    const { data, error: rpcErr } = await supabase.rpc('parent_send_message', {
      p_token: token,
      p_sender_name: senderName.trim(),
      p_content: text.trim(),
    });
    setSending(false);
    if (rpcErr) {
      if (/hết hạn/i.test(rpcErr.message)) { onExpired(); return; }
      setError(rpcErr.message);
      return;
    }
    const row = (Array.isArray(data) ? data[0] : data) as ParentMessage | null;
    if (row) setMessages(prev => (prev.some(m => m.id === row.id) ? prev : [...prev, row]));
    setText('');
  };

  return (
    <div className="bg-white rounded-3xl shadow-sm border overflow-hidden">
      <div className="p-4 border-b flex justify-between items-center gap-2 flex-wrap">
        <div>
          <h2 className="font-bold text-slate-800">💬 Nhắn tin với GVCN</h2>
          <p className="text-[11px] text-slate-500">Cô {teacherName} sẽ trả lời ngay trên trang này.</p>
        </div>
        {teacherPhone && (
          <a
            href={`https://zalo.me/${toZaloPhone(teacherPhone)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="bg-sky-600 hover:bg-sky-700 text-white text-xs px-3 py-2 rounded-xl font-bold"
          >
            Nhắn Zalo cá nhân của Cô
          </a>
        )}
      </div>

      <div className="h-80 overflow-y-auto p-3 space-y-2 bg-slate-50 text-xs">
        {messages.length === 0 && <p className="text-slate-400 italic text-center pt-8">Chưa có tin nhắn. Anh/chị có thể gửi câu hỏi cho GVCN.</p>}
        {messages.map(m => (
          <div key={m.id} className={`flex ${m.sender_role === 'parent' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[80%] rounded-2xl px-3 py-2 shadow-sm ${m.sender_role === 'parent' ? 'bg-indigo-600 text-white' : 'bg-white border'}`}>
              {m.sender_role === 'teacher' && <p className="text-[10px] font-bold text-indigo-700">GVCN {m.sender_name}</p>}
              <p className="whitespace-pre-wrap break-words">{m.content}</p>
              <p className={`text-[9px] mt-0.5 ${m.sender_role === 'parent' ? 'text-indigo-200' : 'text-slate-400'}`}>
                {new Date(m.created_at).toLocaleString('vi-VN')}
                {m.sender_role === 'parent' && m.is_read ? ' • Cô đã xem' : ''}
              </p>
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={handleSend} className="p-3 border-t space-y-2">
        <input
          value={senderName}
          onChange={e => setSenderName(e.target.value)}
          placeholder="Tên người gửi (VD: Mẹ em An)"
          className="w-full p-2 border rounded-xl text-xs"
        />
        <div className="flex gap-2">
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="Nhập tin nhắn..."
            className="flex-1 p-2 border rounded-xl text-xs resize-none"
          />
          <button type="submit" disabled={sending || !text.trim()} className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 rounded-xl font-bold text-xs disabled:opacity-50">
            {sending ? '...' : 'Gửi'}
          </button>
        </div>
        {error && <p className="text-[11px] text-rose-700">{error}</p>}
      </form>
    </div>
  );
}
