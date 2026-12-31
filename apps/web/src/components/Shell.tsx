import {
  Activity, Archive, BarChart3, Bell, Bookmark, Bot, Building2, CalendarRange, CheckSquare, ChevronsLeft, FileDiff, FileText, Gauge,
  GitCompare, GraduationCap, Landmark, LayoutDashboard, LogOut, MapPin, Menu, Newspaper, PenLine, ScrollText, Search, Settings, Sparkles, Sun, X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { mode } from "../lib/api";
import { cx } from "./ui";

export interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  match?: string[];
}

const I = (C: typeof Sun) => <C size={21} strokeWidth={1.9} aria-hidden />;

export interface NavSection {
  label: string;
  icon: ReactNode;
  to: string;
  /** Sub-pages shown as tabs at the top of the page instead of in the sidebar. */
  children?: { to: string; label: string }[];
}

export const NAV: NavSection[] = [
  { label: "Glance", icon: I(Sparkles), to: "/" },
  { label: "Tổng hợp", icon: I(BarChart3), to: "/tong-hop" },
  {
    label: "Tin & chính sách", icon: I(Newspaper), to: "/tin-giao-duc",
    children: [
      { to: "/tin-giao-duc", label: "Tin giáo dục" },
      { to: "/chinh-sach", label: "Chính sách quốc gia" },
      { to: "/dong-nai", label: "Đồng Nai" },
      { to: "/thay-doi", label: "Thay đổi văn bản" },
    ],
  },
  {
    label: "Tuyển sinh", icon: I(GraduationCap), to: "/tuyen-sinh/anh",
    children: [
      { to: "/tuyen-sinh/anh", label: "SP Anh & Ngôn ngữ Anh" },
      { to: "/tuyen-sinh/cu-nhan", label: "Cử nhân" },
      { to: "/tuyen-sinh/thac-si", label: "Thạc sĩ" },
      { to: "/tuyen-sinh/tien-si", label: "Tiến sĩ" },
    ],
  },
  { label: "Ma trận hiệu lực", icon: I(CalendarRange), to: "/ma-tran" },
  { label: "Công văn DNU", icon: I(FileText), to: "/cong-van-dnu" },
  {
    label: "Đại học", icon: I(Building2), to: "/dai-hoc",
    children: [
      { to: "/dai-hoc", label: "Theo dõi đại học" },
      { to: "/doi-sanh", label: "Đối sánh CTĐT" },
    ],
  },
  { label: "Trợ lý AI", icon: I(Bot), to: "/tro-ly" },
  {
    label: "Công việc", icon: I(CheckSquare), to: "/viec-can-lam",
    children: [
      { to: "/viec-can-lam", label: "Việc cần làm" },
      { to: "/ke-hoach", label: "Kế hoạch & định hướng" },
      { to: "/thong-bao", label: "Thông báo" },
      { to: "/da-luu", label: "Đã lưu" },
      { to: "/kho-luu-tru", label: "Kho lưu trữ" },
    ],
  },
  {
    label: "Hệ thống", icon: I(Settings), to: "/dashboard",
    children: [
      { to: "/dashboard", label: "Dashboard" },
      { to: "/nguon", label: "Nguồn" },
      { to: "/suc-khoe-nguon", label: "Sức khỏe nguồn" },
      { to: "/ai-han-muc", label: "AI & hạn mức" },
      { to: "/nhat-ky", label: "Nhật ký" },
      { to: "/cai-dat", label: "Cài đặt" },
    ],
  },
];

export const sectionOf = (path: string) => NAV.find((n) => (n.children ? n.children.some((c) => c.to === path) : n.to === path));

/** Horizontal sub-tabs for the current section (scrolls inside itself on small screens). */
function SubTabs({ path }: { path: string }) {
  const sec = sectionOf(path);
  if (!sec?.children) return null;
  return (
    <nav aria-label={sec.label} className="mb-4 overflow-x-auto border-b border-line">
      <div className="flex min-w-max gap-1">
        {sec.children.map((c) => (
          <NavLink key={c.to} to={c.to} end className={({ isActive }) => cx("min-h-12 whitespace-nowrap border-b-[3px] px-4 pt-3 text-sm", isActive ? "border-brand font-bold text-brand" : "border-transparent text-muted hover:text-ink")}>
            {c.label}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

const BOTTOM: NavItem[] = [
  { to: "/", label: "Glance", icon: I(Sparkles) },
  { to: "/tin-giao-duc", label: "Tin", icon: I(Newspaper), match: ["/tin-giao-duc", "/chinh-sach", "/dong-nai", "/thay-doi"] },
  { to: "/ma-tran", label: "Ma trận", icon: I(CalendarRange) },
  { to: "/cong-van-dnu", label: "DNU", icon: I(FileText) },
];

function SideLink({ item, collapsed, onClick, active }: { item: NavSection; collapsed: boolean; onClick?: () => void; active: boolean }) {
  return (
    <NavLink
      to={item.to}
      end={item.to === "/"}
      onClick={onClick}
      title={collapsed ? item.label : undefined}
      aria-current={active ? "page" : undefined}
      className={cx("flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium text-sidebar-ink hover:bg-info-bg hover:text-navy", active && "bg-brand font-semibold text-white shadow-[0_3px_10px_rgb(var(--c-shadow)/.18)] hover:bg-brand hover:text-white", collapsed && "justify-center")}
    >
      {item.icon}
      {!collapsed && <span className="truncate">{item.label}</span>}
    </NavLink>
  );
}

export function Shell({ children, user, onSignOut }: { children: ReactNode; user: string | null; onSignOut: () => void }) {
  const [collapsed, setCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [q, setQ] = useState("");
  const nav = useNavigate();
  const loc = useLocation();
  useEffect(() => setMoreOpen(false), [loc.pathname]);

  const search = (e: React.FormEvent) => {
    e.preventDefault();
    if (q.trim()) nav(`/kho-luu-tru?q=${encodeURIComponent(q.trim())}`);
  };

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-card focus:px-3 focus:py-2">
        Bỏ qua tới nội dung
      </a>
      {mode === "demo" && (
        <div role="status" className="sticky top-0 z-40 h-7 truncate bg-warn px-4 py-1.5 text-center text-xs font-semibold leading-4 text-white">
          <span className="block truncate md:hidden">DEMO · dữ liệu mẫu 29/11/2026 · không đồng bộ</span>
          <span className="hidden truncate md:block">CHẾ ĐỘ DEMO — dữ liệu mẫu thu thập thật ngày 29/11/2026, chạy cục bộ, không đồng bộ, không lưu. AI chỉ chạy khi bạn nhập API key (giữ trong bộ nhớ tab).</span>
        </div>
      )}
      {/* Desktop sidebar */}
      <aside className={cx("fixed inset-y-0 left-0 z-30 hidden flex-col bg-sidebar transition-[width] md:flex", collapsed ? "w-16" : "w-56", mode === "demo" && "top-7")} aria-label="Điều hướng chính">
        <div className="flex h-14 items-center gap-2 px-3 text-navy">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand text-white shadow-[0_3px_10px_rgb(var(--c-shadow)/.18)]"><PenLine size={23} strokeWidth={2} aria-hidden /></span>
          {!collapsed && <span className="font-semibold">EduIntel</span>}
          <button type="button" onClick={() => setCollapsed((c) => !c)} className="ml-auto grid h-10 w-10 place-items-center rounded-xl text-sidebar-ink hover:bg-info-bg" aria-label={collapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên"}>
            <ChevronsLeft size={18} className={cx("transition", collapsed && "rotate-180")} aria-hidden />
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto px-2 pb-4 pt-2">
          <div className="grid gap-0.5">{NAV.map((i) => <SideLink key={i.label} item={i} collapsed={collapsed} active={sectionOf(loc.pathname) === i} />)}</div>
        </nav>
      </aside>

      <div className={cx("transition-[padding]", collapsed ? "md:pl-16" : "md:pl-56")}>
        {/* Top bar */}
        <header className={cx("sticky z-20 border-b border-line bg-card/95 backdrop-blur", mode === "demo" ? "top-7" : "top-0")}>
          <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-3 px-4 lg:px-6">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-white md:hidden"><PenLine size={21} strokeWidth={2} aria-hidden /></span>
            <form onSubmit={search} role="search" className="relative hidden min-w-0 flex-1 sm:block md:max-w-md">
              <Search size={19} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
              <label htmlFor="global-search" className="sr-only">Tìm kiếm toàn bộ</label>
              <input id="global-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm văn bản, số hiệu, tin…" className="h-11 w-full rounded-xl border-[1.5px] border-line bg-bg pl-10 pr-3 text-sm outline-none focus:border-brand" />
            </form>
            <div className="ml-auto flex min-w-0 items-center gap-2">
              <button type="button" onClick={() => nav("/kho-luu-tru")} className="grid h-11 w-11 place-items-center rounded-lg hover:bg-bg sm:hidden" aria-label="Tìm kiếm">
                <Search size={20} aria-hidden />
              </button>
              <NavLink to="/thong-bao" className="grid h-11 w-11 place-items-center rounded-lg hover:bg-bg md:h-9 md:w-9" aria-label="Thông báo">
                <Bell size={18} aria-hidden />
              </NavLink>
              {user && (
                <button type="button" onClick={onSignOut} className="hidden h-9 items-center gap-1.5 rounded-lg px-2 text-sm text-muted hover:bg-bg md:flex" title={`Đăng xuất ${user}`}>
                  <LogOut size={16} aria-hidden /> Đăng xuất
                </button>
              )}
            </div>
          </div>
        </header>

        <main id="main" className="mx-auto max-w-[1440px] px-4 pb-28 pt-4 md:pb-10 lg:px-6">
          <SubTabs path={loc.pathname} />
          {children}
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card md:hidden" aria-label="Điều hướng nhanh">
        <div className="grid grid-cols-5 px-1">
          {BOTTOM.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.to === "/"} className={({ isActive }) => cx("flex min-h-16 flex-col items-center justify-center gap-1 text-xs", isActive || i.match?.includes(loc.pathname) ? "font-semibold text-brand" : "text-muted")}>
              {i.icon}
              {i.label}
            </NavLink>
          ))}
          <button type="button" onClick={() => setMoreOpen(true)} className="flex min-h-16 flex-col items-center justify-center gap-1 text-xs text-muted" aria-haspopup="dialog" aria-expanded={moreOpen}>
            <Menu size={18} aria-hidden /> Thêm
          </button>
        </div>
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Tất cả mục">
          <button type="button" className="absolute inset-0 bg-black/40" aria-label="Đóng" onClick={() => setMoreOpen(false)} />
          <div className="safe-bottom absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-2xl border border-line bg-sidebar p-4 shadow-[0_-12px_36px_rgb(var(--c-shadow)/.2)]">
            <div className="mb-2 flex items-center justify-between text-navy">
              <span className="font-semibold">Tất cả mục</span>
              <button type="button" onClick={() => setMoreOpen(false)} className="grid h-11 w-11 place-items-center rounded-xl hover:bg-info-bg" aria-label="Đóng">
                <X size={20} aria-hidden />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1">{NAV.map((i) => <SideLink key={i.label} item={i} collapsed={false} active={sectionOf(loc.pathname) === i} />)}</div>
            {user && (
              <button type="button" onClick={onSignOut} className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-line text-sm text-ink">
                <LogOut size={16} aria-hidden /> Đăng xuất
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
