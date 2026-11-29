import { addDays, diffDays, formatDateOnly, type Item, type LegalEvent, vnDateOf } from "@eduintel/shared";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Download, List } from "lucide-react";
import { useMemo, useState } from "react";
import { ItemDetail } from "../components/ItemDetail";
import { Badge, Button, Card, cx, EmptyState, ErrorState, LegalStatusBadge, PageHeader, Skeleton } from "../components/ui";
import { apiRaw, get } from "../lib/api";
import { appNow } from "../lib/clock";

interface Resp {
  from: string;
  to: string;
  events: LegalEvent[];
  items: Record<string, Item>;
}

const EV: Record<string, { label: string; color: string }> = {
  issued: { label: "Ban hành", color: "bg-muted" },
  published: { label: "Đăng Công báo", color: "bg-muted" },
  effective: { label: "Hiệu lực", color: "bg-ok" },
  provision_effective: { label: "Hiệu lực điều khoản", color: "bg-ok" },
  transitional_deadline: { label: "Hạn chuyển tiếp", color: "bg-warn" },
  report_deadline: { label: "Hạn báo cáo", color: "bg-warn" },
  expiry: { label: "Hết hiệu lực", color: "bg-bad" },
  repeal: { label: "Bãi bỏ", color: "bg-bad" },
  replacement: { label: "Thay thế", color: "bg-bad" },
};

export function MatrixPage() {
  const today = vnDateOf(appNow());
  const [view, setView] = useState<"calendar" | "list">("calendar");
  const [status, setStatus] = useState("all");
  const [jur, setJur] = useState("all");
  const [sel, setSel] = useState<string | null>(null);
  const from = addDays(today, -60);
  const to = addDays(today, 180);
  const q = useQuery({ queryKey: ["legal", from, to], queryFn: () => get<Resp>(`/api/legal/events?from=${from}&to=${to}`) });

  const rows = useMemo(() => {
    if (!q.data) return [];
    const byItem = new Map<string, LegalEvent[]>();
    for (const e of q.data.events) byItem.set(e.itemId, [...(byItem.get(e.itemId) ?? []), e]);
    return [...byItem.entries()]
      .map(([id, evs]) => ({ item: q.data!.items[id], evs: evs.sort((a, b) => a.date.localeCompare(b.date)) }))
      .filter((r): r is { item: Item; evs: LegalEvent[] } => !!r.item)
      .filter((r) => status === "all" || r.item.legal?.status === status)
      .filter((r) => jur === "all" || r.item.legal?.jurisdiction === jur)
      .sort((a, b) => (a.evs.find((e) => e.type === "effective")?.date ?? "9").localeCompare(b.evs.find((e) => e.type === "effective")?.date ?? "9"));
  }, [q.data, status, jur]);

  const agenda = useMemo(() => {
    const evs = rows.flatMap((r) => r.evs.filter((e) => e.type !== "issued" && e.type !== "published").map((e) => ({ e, item: r.item })));
    const days = new Map<string, typeof evs>();
    for (const x of evs.sort((a, b) => a.e.date.localeCompare(b.e.date))) days.set(x.e.date, [...(days.get(x.e.date) ?? []), x]);
    // Upcoming first (ascending from today), then past days (most recent first).
    const all = [...days.entries()];
    return [...all.filter(([d]) => d >= today), ...all.filter(([d]) => d < today).reverse()];
  }, [rows, today]);

  const downloadIcs = async () => {
    const r = await apiRaw("GET", "/api/legal/ics");
    const blob = await r.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "eduintel.ics";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // Weeks grid: 60 days back → 180 days ahead.
  const totalDays = diffDays(from, to);
  const weeks = Array.from({ length: Math.ceil(totalDays / 7) }, (_, i) => addDays(from, i * 7));
  const pct = (d: string) => `${Math.max(0, Math.min(100, (diffDays(from, d) / totalDays) * 100))}%`;

  return (
    <>
      <PageHeader
        title="Ma trận hiệu lực"
        subtitle="Mỗi hàng là một văn bản; vạch xanh là khoảng đang có hiệu lực theo ngày có bằng chứng. Ngày pháp lý tính theo giờ Việt Nam. Hệ thống không tự kết luận hết hiệu lực/bãi bỏ."
        scope="legal"
        actions={
          <>
            <div role="tablist" aria-label="Chế độ xem" className="hidden rounded-lg border border-line bg-card p-0.5 md:flex">
              <button role="tab" aria-selected={view === "calendar"} onClick={() => setView("calendar")} className={cx("hidden min-h-8 items-center gap-1 rounded-md px-3 text-sm md:flex", view === "calendar" ? "bg-navy text-white" : "text-muted")}><CalendarDays size={14} aria-hidden /> Lịch</button>
              <button role="tab" aria-selected={view === "list"} onClick={() => setView("list")} className={cx("flex min-h-10 items-center gap-1 rounded-md px-3 text-sm md:min-h-8", view === "list" ? "bg-navy text-white" : "text-muted")}><List size={14} aria-hidden /> Danh sách</button>
            </div>
            <label className="sr-only" htmlFor="f-status">Trạng thái</label>
            <select id="f-status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-10 rounded-lg border border-line bg-card px-2 text-sm md:h-9">
              <option value="all">Mọi trạng thái</option>
              <option value="future_effective">Sắp có hiệu lực</option>
              <option value="active">Đang có hiệu lực</option>
              <option value="unknown">Chưa rõ</option>
            </select>
            <label className="sr-only" htmlFor="f-jur">Phạm vi</label>
            <select id="f-jur" value={jur} onChange={(e) => setJur(e.target.value)} className="h-10 rounded-lg border border-line bg-card px-2 text-sm md:h-9">
              <option value="all">Mọi phạm vi</option>
              <option value="national">Quốc gia</option>
              <option value="dong_nai">Đồng Nai</option>
              <option value="university">Đại học</option>
            </select>
            <Button onClick={downloadIcs}><Download size={16} aria-hidden /> Xuất ICS</Button>
          </>
        }
      />
      {q.isLoading && <Skeleton lines={6} />}
      {q.isError && <ErrorState error={q.error} retry={() => q.refetch()} />}
      {q.data && rows.length === 0 && <EmptyState title="Không có văn bản nào có mốc trong khoảng này" />}
      {q.data && rows.length > 0 && (
        <div className={cx("grid gap-4", sel && "lg:grid-cols-[minmax(0,1fr)_minmax(380px,460px)]")}>
          <div className="min-w-0">
            {/* Calendar (desktop) */}
            <Card className={cx("hidden overflow-hidden p-0", view === "calendar" && "md:block")}>
              <div className="overflow-x-auto">
                <div className="min-w-[960px]">
                  <div className="grid grid-cols-[280px_1fr] border-b border-line bg-bg text-xs text-muted">
                    <div className="px-3 py-2 font-medium">Văn bản</div>
                    <div className="relative h-8">
                      {weeks.map((w, i) => i % 2 === 0 && <span key={w} className="absolute top-2 -translate-x-1/2 tabular" style={{ left: pct(w) }}>{formatDateOnly(w).slice(0, 5)}</span>)}
                    </div>
                  </div>
                  {rows.map(({ item, evs }) => {
                    const eff = evs.find((e) => e.type === "effective");
                    const exp = evs.find((e) => e.type === "expiry" || e.type === "repeal");
                    return (
                      <div key={item.id} className="grid grid-cols-[280px_1fr] border-b border-line last:border-0 hover:bg-bg/60">
                        <button type="button" onClick={() => setSel(item.id)} className="px-3 py-2 text-left">
                          <div className="truncate text-sm font-medium">{item.legal?.identity.number ?? item.title}</div>
                          <div className="flex items-center gap-1"><LegalStatusBadge status={item.legal?.status ?? "unknown"} /></div>
                        </button>
                        <div className="relative h-14" role="img" aria-label={`${item.legal?.identity.number ?? item.title}: ${evs.map((e) => `${EV[e.type]?.label} ${formatDateOnly(e.date)}`).join(", ")}`}>
                          {weeks.map((w) => <span key={w} className="absolute inset-y-0 w-px bg-line/70" style={{ left: pct(w) }} />)}
                          {eff && eff.verification !== "rejected" && (
                            <span className={cx("absolute top-5 h-3 rounded-full", eff.needsOwnerReview ? "bg-warn/40" : "bg-ok/50")} style={{ left: pct(eff.date), right: `calc(100% - ${exp ? pct(exp.date) : "100%"})` }} />
                          )}
                          {evs.map((e) => (
                            <span key={e.id} title={`${EV[e.type]?.label}: ${formatDateOnly(e.date)}`} className={cx("absolute top-4 h-5 w-1.5 -translate-x-1/2 rounded", EV[e.type]?.color ?? "bg-brand")} style={{ left: pct(e.date) }} />
                          ))}
                          <span className="absolute inset-y-0 w-0.5 bg-bad" style={{ left: pct(today) }} aria-hidden />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="flex flex-wrap gap-3 border-t border-line px-3 py-2 text-xs text-muted">
                <span className="flex items-center gap-1"><span className="h-2 w-4 rounded bg-ok/50" /> Có hiệu lực (theo bằng chứng)</span>
                <span className="flex items-center gap-1"><span className="h-2 w-4 rounded bg-warn/40" /> Cần xác nhận</span>
                <span className="flex items-center gap-1"><span className="h-3 w-0.5 bg-bad" /> Hôm nay</span>
              </div>
            </Card>
            {/* Agenda (mobile always, desktop when list selected) */}
            <div className={cx("grid gap-3", view === "calendar" && "md:hidden")}>
              {agenda.map(([day, xs], idx) => {
                const left = diffDays(today, day);
                const firstPast = left < 0 && (idx === 0 || diffDays(today, agenda[idx - 1]![0]) >= 0);
                return (
                  <section key={day} aria-label={formatDateOnly(day)}>
                    {firstPast && <h2 className="mb-2 mt-2 border-t border-line pt-3 text-xs font-semibold uppercase tracking-wide text-muted">Đã qua</h2>}
                    <h3 className="sticky top-[7.75rem] z-10 mb-1 flex items-center gap-2 bg-bg py-1 text-sm font-semibold tabular text-navy md:top-[5.5rem]">
                      {formatDateOnly(day)}
                      <Badge tone={left < 0 ? "neutral" : left <= 7 ? "warn" : "info"}>{left === 0 ? "Hôm nay" : left < 0 ? `${-left} ngày trước` : `còn ${left} ngày`}</Badge>
                    </h3>
                    <div className="grid gap-2">
                      {xs.map(({ e, item }) => (
                        <button key={e.id} type="button" onClick={() => setSel(item.id)} className="rounded-lg border border-line bg-card p-3 text-left">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className={cx("h-2 w-2 rounded-full", EV[e.type]?.color)} aria-hidden />
                            <span className="font-medium">{EV[e.type]?.label}</span>
                            {e.needsOwnerReview && <Badge tone="warn">Cần xác nhận</Badge>}
                          </div>
                          <div className="mt-1 text-sm font-medium">{item.legal?.identity.number}</div>
                          <div className="line-clamp-2 text-xs text-muted">{item.title}</div>
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
          {sel && <ItemDetail id={sel} onClose={() => setSel(null)} />}
        </div>
      )}
    </>
  );
}
