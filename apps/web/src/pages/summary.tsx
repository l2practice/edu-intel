import { addDays, type Count, previousWeek, type Stats, vnDateOf, WEEKLY_THRESHOLD, type WeeklyDigest, type WeeklyEntry } from "@eduintel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Send, Sparkles } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, PriorityTag, Skeleton, StatTile } from "../components/ui";
import { ApiError, get, post } from "../lib/api";
import { appNow } from "../lib/clock";

type Range = "week" | "month" | "school_year";
type StatsView = Stats & { asOf: string; truncated: { docs: boolean; items: boolean } };

const RANGES: [Range, string][] = [
  ["week", "Tuần"],
  ["month", "Tháng"],
  ["school_year", "Năm học"],
];

const dm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;

function delta(n: number, prev: number): string {
  if (!prev && !n) return "kỳ trước: 0";
  if (n === prev) return `bằng kỳ trước (${prev})`;
  return `${n > prev ? "+" : "−"}${Math.abs(n - prev)} so với kỳ trước (${prev})`;
}

/** Horizontal bars, one hue; the number is always printed, so the bar is only a visual aid. */
function Bars({ title, rows, empty }: { title: string; rows: Count[]; empty: string }) {
  // The folded "Khác (n mục)" row is not a peer of the others: it does not set the scale.
  const isRest = (r: Count) => / \(\d+ mục\)$/.test(r.key);
  const max = Math.max(1, ...rows.filter((r) => !isRest(r)).map((r) => r.n));
  return (
    <Card>
      <h2 className="mb-2 font-semibold text-navy">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 text-sm">
              <span className="truncate" title={r.key}>{r.key}</span>
              <span className="tabular font-semibold text-navy">{r.n}</span>
              <span className="col-span-2 h-1.5 rounded-full bg-bg" aria-hidden>
                <span className={isRest(r) ? "block h-1.5 rounded-full bg-muted/40" : "block h-1.5 rounded-full bg-brand"} style={{ width: `${Math.min(1, r.n / max) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Series({ s }: { s: StatsView["series"] }) {
  const max = Math.max(1, ...s.map((x) => Math.max(x.docs, x.items)));
  if (!s.length) return null;
  return (
    <Card>
      <h2 className="mb-1 font-semibold text-navy">Theo thời gian</h2>
      <p className="mb-3 flex gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-navy" aria-hidden />Công văn DNU</span>
        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-brand/50" aria-hidden />Tin & văn bản thu thập</span>
      </p>
      <div className="flex h-36 items-end gap-1 overflow-x-auto" role="img" aria-label={s.map((x) => `${x.label}: ${x.docs} công văn, ${x.items} tin`).join("; ")}>
        {s.map((x) => (
          <div key={x.key} className="flex min-w-6 flex-1 flex-col items-center gap-1" title={`${x.label}: ${x.docs} công văn, ${x.items} tin`}>
            <div className="flex h-28 w-full items-end justify-center gap-0.5">
              <span className="w-2 rounded-t-sm bg-navy" style={{ height: `${(x.docs / max) * 100}%`, minHeight: x.docs ? 2 : 0 }} />
              <span className="w-2 rounded-t-sm bg-brand/50" style={{ height: `${(x.items / max) * 100}%`, minHeight: x.items ? 2 : 0 }} />
            </div>
            <span className="text-[11px] text-muted">{x.label}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function SummaryPage() {
  const [range, setRange] = useState<Range>("week");
  const [offset, setOffset] = useState(0);
  const q = useQuery({ queryKey: ["stats", range, offset], queryFn: () => get<StatsView>(`/api/stats?range=${range}&offset=${offset}`) });
  const s = q.data;
  return (
    <>
      <PageHeader title="Tổng hợp" subtitle="Số liệu đếm trực tiếp từ dữ liệu đã lưu — công văn DNU, hạn công việc, tin và văn bản thu thập (không dùng AI). Bản tin tuần cuối trang do AI chấm điểm." loadedAt={s?.asOf ?? null} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="radiogroup" aria-label="Khoảng thời gian">
          {RANGES.map(([k, label]) => (
            <Button key={k} variant={range === k ? "primary" : "secondary"} onClick={() => { setRange(k); setOffset(0); }}>{label}</Button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button ariaLabel="Kỳ trước" onClick={() => setOffset((o) => o - 1)} disabled={offset <= -24}><ChevronLeft size={18} aria-hidden /></Button>
          <span className="min-w-44 text-center font-semibold text-navy">{s?.period.label ?? "…"}</span>
          <Button ariaLabel="Kỳ sau" onClick={() => setOffset((o) => Math.min(0, o + 1))} disabled={offset >= 0}><ChevronRight size={18} aria-hidden /></Button>
        </div>
      </div>
      {q.isLoading ? <Skeleton lines={6} /> : q.isError ? <ErrorState error={q.error} retry={() => void q.refetch()} /> : s && (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            <StatTile label="Công văn DNU nhận" value={s.docs.total} hint={delta(s.docs.total, s.docs.prevTotal)} />
            <StatTile label="Hạn trong kỳ đã xong" value={s.deadlines.dueInPeriod ? `${s.deadlines.doneInPeriod}/${s.deadlines.dueInPeriod}` : "—"} hint={s.deadlines.completionRate === null ? "Chưa có hạn nào trong kỳ" : `${s.deadlines.completionRate}% hoàn thành`} tone={s.deadlines.completionRate !== null && s.deadlines.completionRate < 70 ? "warn" : "neutral"} />
            <StatTile label="Công văn xử lý đúng hạn" value={s.handling.onTimeRate === null ? "—" : `${s.handling.onTimeRate}%`} hint={s.handling.handled ? `${s.handling.handled} đã xử lý trong kỳ · đúng hạn ${s.handling.onTime}, trễ ${s.handling.late}${s.handling.avgLateDays ? ` (TB ${s.handling.avgLateDays} ngày)` : ""}` : "Chưa có công văn nào được đánh dấu xử lý trong kỳ"} tone={s.handling.onTimeRate !== null && s.handling.onTimeRate < 80 ? "warn" : "neutral"} />
            <StatTile label="Đang quá hạn" value={s.deadlines.overdue} hint={`Hôm nay ${s.deadlines.dueToday} · 7 ngày tới ${s.deadlines.next7}`} tone={s.deadlines.overdue ? "bad" : "ok"} />
            <StatTile label="Tin & văn bản thu thập" value={s.items.total} hint={delta(s.items.total, s.items.prevTotal)} />
          </div>
          {(s.truncated.docs || s.truncated.items) && <p className="text-sm text-warn">Kỳ này có rất nhiều bản ghi; số liệu chỉ tính trên phần mới nhất đã đọc.</p>}
          <Series s={s.series} />
          <div className="grid gap-4 lg:grid-cols-3">
            <Bars title="Công văn theo nhóm" rows={s.docs.byGroup} empty="Chưa có công văn nào trong kỳ." />
            <Bars title="Công văn theo nơi ban hành" rows={s.docs.byIssuer} empty="Chưa có công văn nào trong kỳ." />
            <Bars title="Công văn theo loại" rows={s.docs.byKind} empty="Chưa có công văn nào trong kỳ." />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="mb-2 font-semibold text-navy">Hạn sắp tới (14 ngày)</h2>
              {s.deadlines.upcoming.length === 0 ? (
                <EmptyState title="Không có hạn nào trong 14 ngày tới" />
              ) : (
                <ul className="divide-y divide-line">
                  {s.deadlines.upcoming.map((t) => (
                    <li key={t.id} className="flex items-center gap-3 py-2 text-sm">
                      <span className="w-12 shrink-0 font-semibold tabular text-navy">{dm(t.dueDate)}</span>
                      <span className="min-w-0 flex-1 truncate" title={t.title}>{t.title}</span>
                      <PriorityTag priority={t.priority} />
                      <span className="shrink-0 text-muted">{t.daysLeft === 0 ? "hôm nay" : `còn ${t.daysLeft} ngày`}</span>
                    </li>
                  ))}
                </ul>
              )}
              <Link to="/viec-can-lam" className="mt-2 inline-block text-sm text-brand">Mở Việc cần làm →</Link>
            </Card>
            <Card>
              <h2 className="mb-2 font-semibold text-navy">Văn bản pháp luật 30 ngày tới</h2>
              <div className="grid grid-cols-2 gap-3">
                <StatTile label="Có hiệu lực" value={s.legal.effectiveNext30} />
                <StatTile label="Hết hiệu lực / thay thế" value={s.legal.endingNext30} tone={s.legal.endingNext30 ? "warn" : "neutral"} />
              </div>
              <Link to="/ma-tran" className="mt-2 inline-block text-sm text-brand">Mở Ma trận hiệu lực →</Link>
            </Card>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Bars title="Tin theo loại" rows={s.items.byKind} empty="Chưa thu thập được tin nào trong kỳ." />
            <Bars title="Nguồn đóng góp nhiều nhất" rows={s.items.bySource} empty="Chưa thu thập được tin nào trong kỳ." />
            <Bars title="Chủ đề nổi bật" rows={s.items.topics} empty="Chưa có chủ đề nào được gắn." />
          </div>
        </div>
      )}
      <div className="mt-4"><WeeklyCard /></div>
    </>
  );
}

const KIND_TITLE: Record<WeeklyEntry["kind"], string> = { legal: "Văn bản pháp luật", news: "Tin giáo dục", university_notice: "Các trường" };

/** Bản tin tuần (AI): last week's public items scored for an English Teacher Education lecturer. */
function WeeklyCard() {
  const qc = useQueryClient();
  const last = previousWeek(vnDateOf(appNow())).from;
  const [from, setFrom] = useState(last);
  const q = useQuery({ queryKey: ["weekly", from], queryFn: () => get<{ from: string; to: string; digest: WeeklyDigest | null; failure: { reason: string; lastAttemptAt: string } | null }>(`/api/weekly?from=${from}`) });
  const gen = useMutation({ mutationFn: () => post<WeeklyDigest>("/api/weekly/generate", { from }), onSuccess: () => qc.invalidateQueries({ queryKey: ["weekly", from] }) });
  const send = useMutation({ mutationFn: () => post<{ ok: true }>("/api/weekly/send", { from }) });
  const d = q.data?.digest;
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-navy">Bản tin tuần (AI chấm điểm)</h2>
        <div className="ml-auto flex items-center gap-1">
          <Button ariaLabel="Tuần trước đó" onClick={() => setFrom(addDays(from, -7))}><ChevronLeft size={16} aria-hidden /></Button>
          <span className="px-2 text-sm">{dm(from)} – {dm(addDays(from, 6))}</span>
          <Button ariaLabel="Tuần sau" disabled={from >= last} onClick={() => setFrom(addDays(from, 7))}><ChevronRight size={16} aria-hidden /></Button>
        </div>
      </div>
      <p className="mb-3 text-sm text-muted">Mỗi sáng thứ Hai (khi AI đang bật), AI chấm 0–10 các tin và văn bản công khai của tuần trước theo mức liên quan tới giảng viên Sư phạm tiếng Anh, gộp tin trùng sự việc, giữ tin từ {WEEKLY_THRESHOLD} điểm và gửi qua Telegram. Chỉ dùng tin công khai — không gửi công văn DNU. Mỗi bản tin tốn 1 lượt AI.</p>
      {q.isLoading ? <Skeleton lines={3} /> : q.isError ? <ErrorState error={q.error} retry={() => void q.refetch()} /> : (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <Button variant={d ? "secondary" : "primary"} onClick={() => gen.mutate()} disabled={gen.isPending}><Sparkles size={16} aria-hidden /> {gen.isPending ? "Đang chấm điểm…" : d ? "Tạo lại bản tin" : "Tạo bản tin tuần này"}</Button>
            {d && <Button onClick={() => send.mutate()} disabled={send.isPending}><Send size={16} aria-hidden /> {send.isSuccess ? "Đã gửi Telegram" : "Gửi qua Telegram"}</Button>}
          </div>
          {gen.isError && <p className="mb-2 text-sm text-bad">{gen.error instanceof ApiError ? gen.error.message : "Lỗi"}</p>}
          {send.isError && <p className="mb-2 text-sm text-bad">{send.error instanceof ApiError ? send.error.message : "Lỗi"}</p>}
          {!d && q.data?.failure && !gen.isError && <p className="mb-2 text-sm text-warn">Lần tạo tự động gần nhất không thành công: {q.data.failure.reason}</p>}
          {!d ? <EmptyState title="Chưa có bản tin cho tuần này">Bấm “Tạo bản tin tuần này”, hoặc chờ sáng thứ Hai.</EmptyState> : (
            <>
              <p className="mb-2 text-xs text-muted">AI chấm {d.scored}/{d.candidates} tin lúc {new Date(d.generatedAt).toLocaleString("vi-VN")} · giữ {d.entries.length} tin{d.dropped ? ` · bỏ ${d.dropped} tóm tắt có trích dẫn không khớp nguồn` : ""}.</p>
              {d.entries.length === 0 ? <p className="text-sm">Tuần này không có tin nào đạt ngưỡng liên quan.</p> : (
                <div className="grid gap-4">
                  {(Object.keys(KIND_TITLE) as WeeklyEntry["kind"][]).map((k) => {
                    const es = d.entries.filter((e) => e.kind === k);
                    if (!es.length) return null;
                    return (
                      <section key={k}>
                        <h3 className="mb-1 text-sm font-semibold text-navy">{KIND_TITLE[k]}</h3>
                        <ul className="grid gap-3">
                          {es.map((e) => (
                            <li key={e.itemId} className="rounded-xl border border-line p-3 text-sm">
                              <div className="flex items-start gap-2">
                                <a className="min-w-0 flex-1 font-medium hover:underline" href={e.url} target="_blank" rel="noreferrer">{e.title}</a>
                                <Badge tone={e.score >= 8 ? "bad" : "info"}>{Math.round(e.score)}/10</Badge>
                              </div>
                              {e.alsoCovered > 0 && <div className="text-xs text-muted">+{e.alsoCovered} nguồn khác cùng đưa tin</div>}
                              {e.summary && <p className="mt-1">{e.summary.text}{e.summary.evidence[0] && <span className="block text-xs italic text-muted">“{e.summary.evidence[0].quote}”</span>}</p>}
                              {e.why && <p className="mt-1 text-muted"><b>Vì sao liên quan:</b> {e.why}</p>}
                              {e.action && <p className="mt-1">👉 {e.action}</p>}
                              {!e.summary && <p className="mt-1 text-xs text-muted">Lý do chấm điểm: {e.reason}</p>}
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </>
      )}
    </Card>
  );
}
