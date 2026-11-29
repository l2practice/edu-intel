import { diffDays, formatVnDateTime, type Item, type LegalEvent, type SyncStatus as SyncT, vnDateOf } from "@eduintel/shared";
import { useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ItemDetail } from "../components/ItemDetail";
import { Badge, Card, cx, DocumentCard, EmptyState, ErrorState, type ItemView, PageHeader, Skeleton, StatTile, Timeline } from "../components/ui";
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

  // Record the visit snapshot when leaving (never marks anything read). Uses the asOf of the
  // first successful load so items that arrived while the page was open stay "new" next time.
  const firstAsOf = useRef<string | null>(null);
  if (q.data && !firstAsOf.current) firstAsOf.current = q.data.asOf;
  useEffect(() => {
    const send = () => {
      if (firstAsOf.current) void post("/api/glance/visit", { asOf: firstAsOf.current }).catch(() => undefined);
    };
    window.addEventListener("pagehide", send);
    return () => {
      window.removeEventListener("pagehide", send);
      send();
    };
  }, []);

  const d = q.data;
  const today = vnDateOf(appNow());
  return (
    <>
      <PageHeader
        title="Glance"
        subtitle={d?.lastVisitAt ? `“Mới” tính từ lần xem trước: ${formatVnDateTime(d.lastVisitAt)}. Mở trang không tự đánh dấu đã đọc.` : "Lần xem đầu tiên — mọi mục trong khoảng thời gian đều được tính là mới."}
        scope="glance"
        actions={
          <div role="tablist" aria-label="Khoảng thời gian" className="flex flex-wrap gap-1">
            {WINDOWS.map(([k, l]) => (
              <button key={k} role="tab" aria-selected={win === k} onClick={() => setWin(k)} className={cx("min-h-10 rounded-full border px-3 text-sm md:min-h-8", win === k ? "border-navy bg-navy text-white" : "border-line bg-card text-muted hover:bg-bg")}>
                {l}
              </button>
            ))}
          </div>
        }
      />
      {q.isLoading && <Skeleton lines={6} />}
      {q.isError && <ErrorState error={q.error} retry={() => q.refetch()} />}
      {d && (
        <div className={cx("grid gap-4", sel ? "lg:grid-cols-[minmax(0,1fr)_minmax(380px,460px)]" : "lg:grid-cols-12")}>
          <div className={cx("grid min-w-0 content-start gap-4", !sel && "lg:col-span-8")}>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <StatTile label="Mới từ lần xem trước" value={d.counts.newSinceVisit} tone={d.counts.newSinceVisit ? "ok" : "neutral"} />
              <StatTile label="Chưa đọc" value={d.counts.unread} />
              <StatTile label="Mốc ≤ 7 ngày" value={d.counts.urgent} tone={d.counts.urgent ? "warn" : "neutral"} />
              <StatTile label="Trong khoảng đã chọn" value={d.counts.inWindow} />
            </div>

            <Card aria-labelledby="brief-h">
              <h2 id="brief-h" className="mb-2 flex items-center gap-2 font-semibold text-navy">
                <Sparkles size={16} aria-hidden /> Bản tin AI
              </h2>
              {d.briefing.points.length ? (
                <ul className="grid gap-2">
                  {d.briefing.points.map((p) => (
                    <li key={p.itemId} className="text-sm">
                      {p.text}{" "}
                      <button type="button" onClick={() => setSel(p.itemId)} className="text-xs text-brand hover:underline">[{p.title.slice(0, 50)}…]</button>
                      {p.quote && <div className="text-xs italic text-muted">“{p.quote}”</div>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">{d.briefing.note}</p>
              )}
              <p className="mt-2 text-xs text-muted">Chỉ gồm các ý AI đã được đối chiếu nguyên văn với nguồn. Tạo lúc {formatVnDateTime(d.briefing.generatedAt)}.</p>
            </Card>

            {d.urgent.length > 0 && (
              <Card aria-labelledby="urgent-h" className="border-warn/40">
                <h2 id="urgent-h" className="mb-2 font-semibold text-warn">Mốc khẩn (trong 7 ngày)</h2>
                <ul className="grid gap-1.5">
                  {d.urgent.map((e) => {
                    const left = diffDays(today, e.date);
                    return (
                      <li key={e.id} className="flex flex-wrap items-center gap-2 text-sm">
                        <Badge tone={left <= 1 ? "bad" : "warn"}>{left === 0 ? "Hôm nay" : `Còn ${left} ngày`}</Badge>
                        <button type="button" onClick={() => setSel(e.itemId)} className="text-left hover:underline">{EV_LABEL[e.type] ?? e.type}: {e.number ?? e.itemTitle}</button>
                        {e.verification === "ai_extracted" && <Badge tone="warn">AI đề xuất</Badge>}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            )}

            <section aria-labelledby="new-h">
              <h2 id="new-h" className="mb-2 font-semibold text-navy">Mới từ lần xem trước</h2>
              {d.newSinceVisit.length ? (
                <div className="grid gap-2">{d.newSinceVisit.map((i) => <DocumentCard key={i.id} item={i} onOpen={setSel} selected={sel === i.id} />)}</div>
              ) : (
                <EmptyState title="Không có mục mới">Không có nghĩa là hệ thống lỗi — xem trạng thái đồng bộ ở trên để biết lần kiểm tra gần nhất.</EmptyState>
              )}
            </section>

            <div className="grid gap-4 md:grid-cols-2">
              <RegionList title="Quốc gia" items={d.byRegion.national} onOpen={setSel} />
              <RegionList title="Đồng Nai" items={d.byRegion.dong_nai} onOpen={setSel} empty="Chưa có nguồn Đồng Nai đã xác minh." />
              <RegionList title="Đại học / DNU" items={d.byRegion.university} onOpen={setSel} empty="Chưa có adapter trường đại học đã xác minh." />
            </div>
          </div>

          {sel ? (
            <ItemDetail id={sel} onClose={() => setSel(null)} />
          ) : (
            <aside className="grid content-start gap-4 lg:col-span-4" aria-label="Mốc sắp tới">
              <Card aria-labelledby="up-h">
                <h2 id="up-h" className="mb-3 font-semibold text-navy">Mốc hiệu lực & hạn sắp tới</h2>
                <Timeline
                  events={d.upcoming.map((e) => ({
                    id: e.id,
                    date: e.date,
                    label: `${EV_LABEL[e.type] ?? e.type}${e.number ? ` · ${e.number}` : ""}`,
                    sub: e.itemTitle,
                    tone: diffDays(today, e.date) <= 7 ? "warn" : undefined,
                    onClick: () => setSel(e.itemId),
                  }))}
                />
                <button type="button" onClick={() => nav("/ma-tran")} className="mt-3 text-sm text-brand hover:underline">Mở Ma trận hiệu lực →</button>
              </Card>
            </aside>
          )}
        </div>
      )}
    </>
  );
}

function RegionList({ title, items, onOpen, empty }: { title: string; items: Item[]; onOpen: (id: string) => void; empty?: string }) {
  return (
    <Card aria-label={title}>
      <h3 className="mb-2 text-sm font-semibold text-navy">{title}</h3>
      {items.length ? (
        <ul className="grid gap-1.5">
          {items.slice(0, 5).map((i) => (
            <li key={i.id}>
              <button type="button" onClick={() => onOpen(i.id)} className="line-clamp-2 text-left text-sm hover:underline">{i.title}</button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{empty ?? "Không có mục trong khoảng này."}</p>
      )}
    </Card>
  );
}
