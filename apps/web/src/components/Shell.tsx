import {
  Activity, Archive, BarChart3, Bell, Bookmark, Bot, Building2, CalendarRange, CheckSquare, ChevronsLeft, FileDiff, FileText, Gauge,
  GitCompare, Landmark, LayoutDashboard, LogOut, MapPin, Menu, Newspaper, ScrollText, Search, Settings, Sparkles, Sun, X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { mode } from "../lib/api";
import { cx, SyncStatus } from "./ui";

export interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
}

const I = (C: typeof Sun) => <C size={18} aria-hidden />;

export const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  { title: "Tổng quan", items: [
    { to: "/", label: "Glance", icon: I(Sparkles) },
    { to: "/dashboard", label: "Dashboard", icon: I(LayoutDashboard) },
  ] },
  { title: "Theo dõi", items: [
    { to: "/tin-giao-duc", label: "Tin giáo dục", icon: I(Newspaper) },
    { to: "/chinh-sach", label: "Chính sách quốc gia", icon: I(Landmark) },
    { to: "/dong-nai", label: "Đồng Nai", icon: I(MapPin) },
    { to: "/ma-tran", label: "Ma trận hiệu lực", icon: I(CalendarRange) },
    { to: "/thay-doi", label: "Thay đổi văn bản", icon: I(FileDiff) },
  ] },
  { title: "Đại học & DNU", items: [
    { to: "/cong-van-dnu", label: "Công văn DNU", icon: I(FileText) },
    { to: "/dai-hoc", label: "Theo dõi đại học", icon: I(Building2) },
    { to: "/doi-sanh", label: "Đối sánh CTĐT", icon: I(GitCompare) },
  ] },
  { title: "Làm việc", items: [
    { to: "/tro-ly", label: "Trợ lý AI", icon: I(Bot) },
    { to: "/viec-can-lam", label: "Việc cần làm", icon: I(CheckSquare) },
    { to: "/da-luu", label: "Đã lưu", icon: I(Bookmark) },
    { to: "/thong-bao", label: "Thông báo", icon: I(Bell) },
    { to: "/kho-luu-tru", label: "Kho lưu trữ", icon: I(Archive) },
  ] },
  { title: "Hệ thống", items: [
    { to: "/nguon", label: "Quản lý nguồn", icon: I(ScrollText) },
    { to: "/suc-khoe-nguon", label: "Sức khỏe nguồn", icon: I(Activity) },
    { to: "/nhat-ky", label: "Nhật ký", icon: I(BarChart3) },
    { to: "/ai-han-muc", label: "AI & hạn mức", icon: I(Gauge) },
    { to: "/cai-dat", label: "Cài đặt", icon: I(Settings) },
  ] },
];

const BOTTOM: NavItem[] = [
  { to: "/", label: "Glance", icon: I(Sparkles) },
  { to: "/tin-giao-duc", label: "Tin", icon: I(Newspaper) },
  { to: "/ma-tran", label: "Ma trận", icon: I(CalendarRange) },
  { to: "/cong-van-dnu", label: "DNU", icon: I(FileText) },
];

function SideLink({ item, collapsed, onClick }: { item: NavItem; collapsed: boolean; onClick?: () => void }) {
  return (
    <NavLink
      to={item.to}
      end={item.to === "/"}
      onClick={onClick}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) => cx("flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm text-sidebar-ink/90 hover:bg-white/10", isActive && "bg-white/15 font-semibold text-white", collapsed && "justify-center")}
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
          <span className="md:hidden">DEMO · dữ liệu mẫu 29/11/2026 · không đồng bộ</span>
          <span className="hidden md:inline">CHẾ ĐỘ DEMO — dữ liệu mẫu thu thập thật ngày 29/11/2026, chạy cục bộ, không đồng bộ, không lưu, AI tắt.</span>
        </div>
      )}
      {/* Desktop sidebar */}
      <aside className={cx("fixed inset-y-0 left-0 z-30 hidden flex-col bg-sidebar transition-[width] md:flex", collapsed ? "w-16" : "w-56", mode === "demo" && "top-7")} aria-label="Điều hướng chính">
        <div className="flex h-14 items-center gap-2 px-3 text-white">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand text-sm font-bold">E</span>
          {!collapsed && <span className="font-semibold">EduIntel</span>}
          <button type="button" onClick={() => setCollapsed((c) => !c)} className="ml-auto grid h-8 w-8 place-items-center rounded text-sidebar-ink hover:bg-white/10" aria-label={collapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên"}>
            <ChevronsLeft size={18} className={cx("transition", collapsed && "rotate-180")} aria-hidden />
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto px-2 pb-4">
          {NAV_GROUPS.map((g) => (
            <div key={g.title} className="mt-3">
              {!collapsed && <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-sidebar-ink/60">{g.title}</div>}
              <div className="grid gap-0.5">{g.items.map((i) => <SideLink key={i.to} item={i} collapsed={collapsed} />)}</div>
            </div>
          ))}
        </nav>
      </aside>

      <div className={cx("transition-[padding]", collapsed ? "md:pl-16" : "md:pl-56")}>
        {/* Top bar */}
        <header className={cx("sticky z-20 border-b border-line bg-card/95 backdrop-blur", mode === "demo" ? "top-7" : "top-0")}>
          <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-3 px-4 lg:px-6">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-navy text-sm font-bold text-white md:hidden">E</span>
            <form onSubmit={search} role="search" className="relative hidden min-w-0 flex-1 sm:block md:max-w-md">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
              <label htmlFor="global-search" className="sr-only">Tìm kiếm toàn bộ</label>
              <input id="global-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm văn bản, số hiệu, tin…" className="h-10 w-full rounded-lg border border-line bg-bg pl-9 pr-3 text-sm outline-none focus:border-brand" />
            </form>
            <div className="ml-auto flex min-w-0 items-center gap-2">
              <div className="hidden min-w-0 lg:block">
                <SyncStatus scope="glance" compact />
              </div>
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
          <div className="border-t border-line px-4 py-1 lg:hidden">
            <SyncStatus scope="glance" compact />
          </div>
        </header>

        <main id="main" className="mx-auto max-w-[1440px] px-4 pb-28 pt-4 md:pb-10 lg:px-6">
          {children}
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card md:hidden" aria-label="Điều hướng nhanh">
        <div className="grid grid-cols-5">
          {BOTTOM.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.to === "/"} className={({ isActive }) => cx("flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px]", isActive ? "font-semibold text-brand" : "text-muted")}>
              {i.icon}
              {i.label}
            </NavLink>
          ))}
          <button type="button" onClick={() => setMoreOpen(true)} className="flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] text-muted" aria-haspopup="dialog" aria-expanded={moreOpen}>
            <Menu size={18} aria-hidden /> Thêm
          </button>
        </div>
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Tất cả mục">
          <button type="button" className="absolute inset-0 bg-black/40" aria-label="Đóng" onClick={() => setMoreOpen(false)} />
          <div className="safe-bottom absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-2xl bg-sidebar p-4">
            <div className="mb-2 flex items-center justify-between text-white">
              <span className="font-semibold">Tất cả mục</span>
              <button type="button" onClick={() => setMoreOpen(false)} className="grid h-11 w-11 place-items-center rounded-lg hover:bg-white/10" aria-label="Đóng">
                <X size={20} aria-hidden />
              </button>
            </div>
            {NAV_GROUPS.map((g) => (
              <div key={g.title} className="mt-2">
                <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-sidebar-ink/60">{g.title}</div>
                <div className="grid grid-cols-2 gap-1">{g.items.map((i) => <SideLink key={i.to} item={i} collapsed={false} />)}</div>
              </div>
            ))}
            {user && (
              <button type="button" onClick={onSignOut} className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-white/20 text-sm text-white">
                <LogOut size={16} aria-hidden /> Đăng xuất
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
