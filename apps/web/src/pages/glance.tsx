import { diffDays, formatDateOnly, formatVnDateTime, type Item, type LegalEvent, type SyncStatus as SyncT, vnDateOf } from "@eduintel/shared";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, CalendarDays, ChevronRight, FilePlus2, FileText, FolderOpen, Globe, GraduationCap, Layers, Mail, MapPin, Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ItemDetail } from "../components/ItemDetail";
import { Badge, cx, DocumentCard, ErrorState, type ItemView, Skeleton, SyncLine } from "../components/ui";
import { get, post } from "../lib/api";
import { appNow } from "../lib/clock";

type Ev = LegalEvent & { itemTitle: string | null; number: string | null };
interface Glance {
  asOf: string;
  window: string;
  lastVisitAt: string | null;
  counts: { newSinceVisit: number; unread: number; inWindow: number; urgent: number };
  newSinceVisit: ItemView[];
  byRegion: { national: ItemView[]; dong_nai: ItemView[]; university: ItemView[] };
  urgent: Ev[];
  upcoming: Ev[];
  briefing: { generatedAt: string; points: { text: string; itemId: string; title: string; url: string; sourceId: string; quote: string | null; relevance: string }[]; note: string | null };
  sync: SyncT;
}

const WINDOWS = [
  ["today", "Hôm nay"],
  ["24h", "24 giờ"],
  ["7d", "7 ngày"],
  ["30d", "30 ngày"],
] as const;

const EV_LABEL: Record<string, string> = { effective: "Có hiệu lực", provision_effective: "Hiệu lực điều khoản", transitional_deadline: "Hạn chuyển tiếp", report_deadline: "Hạn báo cáo", expiry: "Hết hiệu lực" };

export function GlancePage() {
  const [win, setWin] = useState<string>("7d");
  const [sel, setSel] = useState<string | null>(null);
  const nav = useNavigate();
  const q = useQuery({ queryKey: ["glance", win], queryFn: () => get<Glance>(`/api/glance?window=${win}`) });

  // Record the visit snapshot only when the app itself is closed or reloaded (pagehide), never when
  // switching to another tab inside the app — otherwise "Mới từ lần xem trước" would reset to 0
  // every time the owner comes back to Glance during the same session. Uses the asOf of the first
  // successful load so items that arrived while the app was open stay "new" next time.
  const firstAsOf = useRef<string | null>(null);
  if (q.data && !firstAsOf.current) firstAsOf.current = q.data.asOf;
  useEffect(() => {
    const send = () => {
      if (firstAsOf.current) void post("/api/glance/visit", { asOf: firstAsOf.current }).catch(() => undefined);
    };
    window.addEventListener("pagehide", send);
    return () => window.removeEventListener("pagehide", send);
  }, []);

  const d = q.data;
  const today = vnDateOf(appNow());
  return (
    <>
      <header className="mb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-info-bg text-brand" aria-hidden>
              <Layers size={24} />
            </span>
            <div className="min-w-0">
              <h1 className="text-3xl font-bold tracking-tight text-navy md:text-4xl">Glance</h1>
              <p className="text-sm text-muted">
                {d?.lastVisitAt ? <>“Mới” tính từ lần xem trước: {formatVnDateTime(d.lastVisitAt)}. Mở trang không tự đánh dấu đã đọc.</> : "Lần xem đầu tiên — mọi mục trong khoảng thời gian đều được tính là mới."}
              </p>
            </div>
          </div>
          <SyncLine scope="glance" />
        </div>
        <div role="tablist" aria-label="Khoảng thời gian" className="mt-3 flex flex-wrap gap-2">
          {WINDOWS.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={win === k} onClick={() => setWin(k)} className={cx("min-h-11 rounded-full border-[1.5px] px-4 text-sm font-medium", win === k ? "border-action bg-action font-semibold text-white shadow-[0_3px_10px_rgb(var(--c-shadow)/.14)]" : "border-line bg-card text-ink hover:bg-info-bg")}>
              {l}
            </button>
          ))}
        </div>
      </header>
      {q.isLoading && <Skeleton lines={6} />}
      {q.isError && <ErrorState error={q.error} retry={() => q.refetch()} />}
      {d && (
        <div className={cx("grid gap-4", sel ? "lg:grid-cols-[minmax(0,1fr)_minmax(380px,460px)]" : "lg:grid-cols-12")}>
          <div className={cx("grid min-w-0 content-start gap-4", !sel && "lg:col-span-8")}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <IconStat icon={<FilePlus2 size={22} />} label="Mới từ lần xem trước" value={d.counts.newSinceVisit} tone="blue" />
              <IconStat icon={<Mail size={22} />} label="Chưa đọc" value={d.counts.unread} tone="blue" />
              <IconStat icon={<AlertCircle size={22} />} label="Mốc ≤ 7 ngày" value={d.counts.urgent} tone={d.counts.urgent ? "orange" : "slate"} />
              <IconStat icon={<Layers size={22} />} label="Trong khoảng đã chọn" value={d.counts.inWindow} tone="teal" />
            </div>

            <section aria-labelledby="brief-h" className="page-panel relative overflow-hidden rounded-2xl border border-line bg-card p-5">
              <div className="flex flex-col gap-3 md:flex-row md:items-center">
                <h2 id="brief-h" className="flex shrink-0 items-center gap-2 text-lg font-semibold text-navy md:w-40 md:border-r md:border-line md:pr-4">
                  <Sparkles size={22} className="text-brand" aria-hidden /> Bản tin AI
                </h2>
                <div className="min-w-0 flex-1 md:pr-24">
                  {d.briefing.points.length ? (
                    <ul className="grid gap-1.5">
                      {d.briefing.points.map((p) => (
                        <li key={p.itemId} className="flex gap-3 text-sm leading-relaxed">
                          <span aria-hidden className="mt-2 h-2 w-2 shrink-0 rounded-full bg-brand" />
                          <span>{p.text}{" "}
                          <button type="button" onClick={() => setSel(p.itemId)} className="mt-1 inline-flex min-h-8 items-center text-xs font-semibold text-brand hover:underline">[{p.title.slice(0, 50)}…]</button></span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="font-medium text-navy">{d.briefing.note}</p>
                  )}
                  <p className="mt-1 text-xs text-muted">Chỉ gồm các ý AI đã được đối chiếu nguyên văn với nguồn. Tạo lúc {formatVnDateTime(d.briefing.generatedAt)}.</p>
                </div>
              </div>
              <span aria-hidden className="pointer-events-none absolute -bottom-6 right-4 hidden h-24 w-28 rounded-full bg-gradient-to-tr from-info-bg to-transparent md:block" />
              <span aria-hidden className="pointer-events-none absolute bottom-4 right-8 hidden rotate-[-8deg] rounded-lg bg-brand px-2.5 py-1.5 text-sm font-bold text-white shadow-md md:block">AI</span>
            </section>

            {d.urgent.length > 0 && (
              <section aria-labelledby="urgent-h" className="page-panel rounded-2xl border border-warn/40 bg-warn-bg p-5">
                <div className="flex flex-col gap-3 md:flex-row md:items-center">
                  <h2 id="urgent-h" className="flex shrink-0 items-center gap-2 font-semibold text-warn md:w-40 md:border-r md:border-warn/30 md:pr-4">
                    <TriangleAlert size={26} aria-hidden />
                    <span className="leading-tight">Mốc khẩn<br /><span className="text-sm font-medium">(trong 7 ngày)</span></span>
                  </h2>
                  <ul className="grid flex-1 gap-2">
                    {d.urgent.map((e) => {
                      const left = diffDays(today, e.date);
                      return (
                        <li key={e.id} className="flex flex-wrap items-center gap-2 text-sm">
                          <span className={cx("rounded-md px-2 py-1 text-xs font-semibold", left <= 1 ? "bg-bad-bg text-bad" : "bg-card text-warn")}>{left === 0 ? "Hôm nay" : `Còn ${left} ngày`}</span>
                          <button type="button" onClick={() => setSel(e.itemId)} className="text-left font-medium text-ink hover:underline">{EV_LABEL[e.type] ?? e.type}: {e.number ?? e.itemTitle}</button>
                          {e.verification === "ai_extracted" && <Badge tone="warn">AI đề xuất</Badge>}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </section>
            )}

            <section aria-labelledby="new-h">
              <h2 id="new-h" className="mb-2 flex items-center gap-2 text-lg font-semibold text-navy"><FileText size={20} aria-hidden /> Mới từ lần xem trước</h2>
              {d.newSinceVisit.length ? (
                <div className="grid gap-2">
                  {d.newSinceVisit.slice(0, 8).map((i) => <DocumentCard key={i.id} item={i} onOpen={setSel} selected={sel === i.id} />)}
                  {d.counts.newSinceVisit > 8 && (
                    <button type="button" onClick={() => nav("/kho-luu-tru")} className="inline-flex items-center justify-center gap-1 rounded-lg border border-line bg-card py-2.5 text-sm font-medium text-brand hover:bg-bg">
                      Xem tất cả {d.counts.newSinceVisit} mục mới <ArrowRight size={15} aria-hidden />
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center rounded-xl border border-dashed border-line bg-card px-4 py-8 text-center">
                  <FolderOpen size={44} className="mb-2 text-brand/60" aria-hidden />
                  <p className="font-semibold text-navy">Không có mục mới</p>
                  <p className="mt-1 text-sm text-muted">Không có nghĩa là hệ thống lỗi — xem trạng thái đồng bộ ở trên để biết lần kiểm tra gần nhất.</p>
                </div>
              )}
            </section>

            <div className="grid gap-4 md:grid-cols-2">
              <RegionList icon={<Globe size={20} />} title="Quốc gia" to="/chinh-sach" items={d.byRegion.national} onOpen={setSel} />
              <RegionList icon={<MapPin size={20} />} title="Đồng Nai" to="/dong-nai" items={d.byRegion.dong_nai} onOpen={setSel} empty="Chưa có tin Đồng Nai trong khoảng này." />
              <RegionList icon={<GraduationCap size={20} />} title="Đại học / DNU" to="/dai-hoc" items={d.byRegion.university} onOpen={setSel} empty="Chưa có thông báo của các trường trong khoảng này." />
            </div>
          </div>

          {sel ? (
            <ItemDetail id={sel} onClose={() => setSel(null)} />
          ) : (
            <aside className="lg:col-span-4" aria-label="Mốc sắp tới">
              <section aria-labelledby="up-h" className="page-panel rounded-2xl border border-line bg-card p-5 lg:sticky lg:top-20">
                <h2 id="up-h" className="mb-3 flex items-center gap-2 text-lg font-semibold text-navy"><CalendarDays size={22} className="text-brand" aria-hidden /> Mốc hiệu lực & hạn sắp tới</h2>
                {d.upcoming.length ? (
                  <ol className="relative grid gap-1 border-l-2 border-line pl-4">
                    {d.upcoming.map((e, idx) => {
                      const left = diffDays(today, e.date);
                      const hot = left <= 7;
                      return (
                        <li key={e.id} className={cx("relative -ml-1 rounded-lg p-2", hot && idx === 0 && "bg-warn-bg")}>
                          <span className={cx("absolute -left-[19px] top-3.5 h-3 w-3 rounded-full border-2 border-card", hot ? "bg-warn" : "bg-brand")} aria-hidden />
                          <span className={cx("inline-block rounded-md px-2 py-0.5 text-xs font-semibold tabular", hot ? "bg-card text-warn" : "bg-info-bg text-brand")}>{formatDateOnly(e.date)}</span>
                          <button type="button" className="mt-1 block text-left text-sm font-semibold text-ink hover:underline" onClick={() => setSel(e.itemId)}>
                            {EV_LABEL[e.type] ?? e.type}{e.number ? ` · ${e.number}` : ""}
                          </button>
                          {e.itemTitle && <p className="line-clamp-2 text-xs text-muted">{e.itemTitle}</p>}
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p className="text-sm text-muted">Không có mốc nào trong 90 ngày tới.</p>
                )}
                <button type="button" onClick={() => nav("/ma-tran")} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">Mở Ma trận hiệu lực <ArrowRight size={15} aria-hidden /></button>
              </section>
            </aside>
          )}
        </div>
      )}
    </>
  );
}

const TONES = {
  blue: "bg-info-bg text-brand",
  orange: "bg-warn-bg text-warn",
  teal: "bg-ok-bg text-ok",
  slate: "bg-bg text-muted",
} as const;

function IconStat({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone: keyof typeof TONES }) {
  return (
    <div className="page-panel flex items-center gap-3 rounded-2xl border border-line bg-card p-4">
      <span className={cx("grid h-12 w-12 shrink-0 place-items-center rounded-2xl", TONES[tone])} aria-hidden>{icon}</span>
      <div className="min-w-0">
        <div className="text-xs font-medium text-muted">{label}</div>
        <div className={cx("text-3xl font-bold tabular tracking-tight md:text-4xl", tone === "orange" ? "text-warn" : "text-navy")}>{value}</div>
      </div>
    </div>
  );
}

function RegionList({ icon, title, to, items, onOpen, empty }: { icon: React.ReactNode; title: string; to: string; items: Item[]; onOpen: (id: string) => void; empty?: string }) {
  const nav = useNavigate();
  return (
    <section aria-label={title} className="rounded-xl border border-line bg-card p-4">
      <button type="button" onClick={() => nav(to)} className="mb-2 flex w-full items-center gap-2 border-b border-line pb-2 text-left font-semibold text-navy hover:text-brand">
        <span className="text-brand" aria-hidden>{icon}</span>
        <span className="flex-1">{title}</span>
        <ChevronRight size={18} className="text-muted" aria-hidden />
      </button>
      {items.length ? (
        <ul className="grid gap-1.5">
          {items.slice(0, 5).map((i) => (
            <li key={i.id} className="flex gap-2">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-ok" aria-hidden />
              <button type="button" onClick={() => onOpen(i.id)} className="line-clamp-2 text-left text-sm hover:underline">{i.title}</button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{empty ?? "Không có mục trong khoảng này."}</p>
      )}
    </section>
  );
}
