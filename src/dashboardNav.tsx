// =====================================================================
// TRANG CHỦ GVCN — PHONG CÁCH NEO-BRUTALISM
//   • Ô tìm kiếm hình viên thuốc, lọc không dấu theo thời gian thực
//   • Lưới thẻ nhóm chức năng (4 cột PC / 2 cột tablet / 1–2 cột mobile)
//   • Bấm thẻ → bảng nổi liệt kê chức năng con; click ra ngoài / ESC để đóng
// =====================================================================
import { useEffect, useMemo, useRef, useState } from 'react';
import { normalizeName } from './parentFeatures';

export interface NavItem {
  key: string;
  label: string;
  icon: string;          // emoji — sắc nét, không cần thư viện ảnh
  keywords?: string;     // từ khóa phụ để tìm (không dấu)
  badge?: number;        // chấm đỏ (VD: tin chưa đọc)
  onSelect: () => void;
}

export interface NavGroup {
  key: string;
  title: string;
  icon: string;
  items: NavItem[];
}

const INK = '#1E293B';
const CARD_BG = ['#FDF6E3', '#E4F3F5'];

function matches(q: string, ...texts: (string | undefined)[]) {
  if (!q) return true;
  const hay = normalizeName(texts.filter(Boolean).join(' '));
  return q.split(' ').every(w => hay.includes(w));
}

export function NeoDashboardNav({ groups, activeLabel }: { groups: NavGroup[]; activeLabel?: string }) {
  const [query, setQuery] = useState('');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const q = normalizeName(query);

  // Đóng popover: click ra ngoài hoặc ESC
  useEffect(() => {
    if (!openKey) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const el = document.getElementById(`neo-pop-${openKey}`);
      const card = document.getElementById(`neo-card-${openKey}`);
      const t = e.target as Node;
      if (el && !el.contains(t) && card && !card.contains(t)) setOpenKey(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenKey(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openKey]);

  const flatResults = useMemo(() => {
    if (!q) return [];
    const out: { group: NavGroup; item: NavItem }[] = [];
    for (const g of groups) for (const it of g.items) {
      if (matches(q, it.label, it.keywords, g.title)) out.push({ group: g, item: it });
    }
    return out;
  }, [q, groups]);

  const visibleGroups = q ? groups.filter(g => g.items.some(it => matches(q, it.label, it.keywords, g.title))) : groups;

  const choose = (it: NavItem) => {
    setOpenKey(null);
    setQuery('');
    it.onSelect();
  };

  return (
    <div ref={wrapRef} className="space-y-5" style={{ fontFamily: "'Be Vietnam Pro', 'Inter', system-ui, sans-serif" }}>
      {/* Ô TÌM KIẾM */}
      <div className="relative">
        <span className="absolute left-5 top-1/2 -translate-y-1/2 text-lg" aria-hidden>🔍</span>
        <input
          value={query}
          onChange={e => { setQuery(e.target.value); setOpenKey(null); }}
          onKeyDown={e => {
            if (e.key === 'Enter' && flatResults[0]) choose(flatResults[0].item);
            if (e.key === 'Escape') setQuery('');
          }}
          placeholder="Tìm chức năng... gõ không dấu cũng được (VD: vi pham, thi dua, zalo ph, quy lop)"
          aria-label="Tìm chức năng"
          className="w-full pl-12 pr-10 py-3.5 text-sm font-semibold outline-none"
          style={{ background: '#FFFFFF', border: `2px solid ${INK}`, borderRadius: 999, boxShadow: `3px 3px 0px ${INK}`, color: INK }}
        />
        {query && (
          <button onClick={() => setQuery('')} className="absolute right-4 top-1/2 -translate-y-1/2 font-black text-slate-500" aria-label="Xóa tìm kiếm">✕</button>
        )}
      </div>

      {/* KẾT QUẢ TÌM KIẾM */}
      {q && (
        <div className="p-3 space-y-1" style={{ background: '#FFFFFF', border: `2px solid ${INK}`, borderRadius: 20, boxShadow: `4px 4px 0px ${INK}` }}>
          {flatResults.length === 0 ? (
            <p className="text-slate-500 italic p-2 text-sm">Không thấy chức năng phù hợp với “{query}”.</p>
          ) : flatResults.map(({ group, item }) => (
            <button key={group.key + item.key} onClick={() => choose(item)} className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-[#FDF6E3] text-left">
              <span className="text-xl">{item.icon}</span>
              <span className="flex-1">
                <span className="font-bold text-sm block" style={{ color: INK }}>{item.label}</span>
                <span className="text-[11px] text-slate-500">{group.title}</span>
              </span>
              {!!item.badge && <span className="bg-rose-600 text-white rounded-full px-2 text-[11px] font-extrabold">{item.badge}</span>}
            </button>
          ))}
        </div>
      )}

      {/* LƯỚI THẺ NHÓM */}
      <div className="grid grid-cols-2 md:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
        {visibleGroups.map((g) => {
          const idx = groups.indexOf(g);
          const badge = g.items.reduce((s, it) => s + (it.badge || 0), 0);
          const open = openKey === g.key;
          return (
            <div key={g.key} className="relative">
              <button
                id={`neo-card-${g.key}`}
                onClick={() => setOpenKey(open ? null : g.key)}
                aria-expanded={open}
                className="w-full text-center transition-transform active:translate-x-[2px] active:translate-y-[2px]"
                style={{ background: CARD_BG[idx % 2], border: `2px solid ${INK}`, borderRadius: 20, boxShadow: `4px 4px 0px ${INK}`, padding: 6 }}
              >
                <div className="flex flex-col items-center justify-center gap-1.5 py-5 px-2 min-h-[132px]" style={{ border: '1.5px dashed #94A3B8', borderRadius: 14 }}>
                  <span className="text-4xl leading-none" aria-hidden>{g.icon}</span>
                  <span className="font-extrabold text-[13px] sm:text-sm leading-tight" style={{ color: INK }}>{g.title}</span>
                  <span className="text-[11px] font-semibold text-slate-500">{g.items.length} mục</span>
                </div>
                {badge > 0 && (
                  <span className="absolute -top-2 -right-2 bg-rose-600 text-white rounded-full min-w-[22px] h-[22px] px-1 text-[11px] font-extrabold flex items-center justify-center" style={{ border: `2px solid ${INK}` }}>
                    {badge}
                  </span>
                )}
              </button>

              {open && (
                <div
                  id={`neo-pop-${g.key}`}
                  role="menu"
                  className={`absolute z-50 mt-3 w-[min(320px,85vw)] p-4 ${idx % 2 === 1 ? 'right-0' : 'left-0'} ${idx % 4 >= 2 ? 'lg:right-0 lg:left-auto' : 'lg:left-0 lg:right-auto'}`}
                  style={{ background: '#FFFFFF', border: `2px solid ${INK}`, borderRadius: 20, boxShadow: `5px 5px 0px ${INK}` }}
                >
                  <p className="font-extrabold text-sm mb-2" style={{ color: '#E14D2A' }}>{g.icon} {g.title}</p>
                  <div className="space-y-1">
                    {g.items.map(it => (
                      <button key={it.key} role="menuitem" onClick={() => choose(it)} className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-[#F3F5F8] text-left">
                        <span className="w-9 h-9 flex items-center justify-center text-lg shrink-0" style={{ border: `2px solid ${INK}`, borderRadius: 12, background: CARD_BG[idx % 2] }}>{it.icon}</span>
                        <span className="flex-1 font-bold text-[13px]" style={{ color: INK }}>{it.label}</span>
                        {!!it.badge && <span className="bg-rose-600 text-white rounded-full px-2 text-[11px] font-extrabold">{it.badge}</span>}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {activeLabel && (
        <p className="text-xs font-bold text-slate-600">Đang mở: <span style={{ color: INK }}>{activeLabel}</span></p>
      )}
    </div>
  );
}

/** Chuyển tab rồi cuộn tới khối có id (nếu có) */
export function goTo(setTab: () => void, anchorId?: string) {
  setTab();
  window.setTimeout(() => {
    const el = anchorId ? document.getElementById(anchorId) : document.getElementById('dashboard-content');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 80);
}
