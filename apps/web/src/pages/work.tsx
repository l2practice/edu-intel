import { diffDays, formatDateOnly, formatVnDateTime, type Item, type Notification, relativeVi, type Source, type SourceState, type Task, vnDateOf } from "@eduintel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Check, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ItemDetail } from "../components/ItemDetail";
import { Badge, Button, Card, cx, EmptyState, ErrorState, PageHeader, PriorityTag, Skeleton, StatTile } from "../components/ui";
import { del, get, patch, post } from "../lib/api";
import { appNow } from "../lib/clock";

// ───────────────────────── Dashboard ─────────────────────────

export function DashboardPage() {
  const items = useQuery({ queryKey: ["items", "dash"], queryFn: () => get<{ items: Item[] }>("/api/items?limit=100") });
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => get<{ sources: (Source & { state: SourceState | null; adapterSupported: boolean })[] }>("/api/sources") });
  const now = appNow();
  if (items.isLoading || sources.isLoading) return <><PageHeader title="Dashboard" scope="glance" /><Skeleton lines={6} /></>;
  if (items.isError) return <ErrorState error={items.error} />;
  const list = items.data?.items ?? [];
  const srcs = sources.data?.sources ?? [];
  const bySource = new Map<string, number>();
  const byTopic = new Map<string, number>();
  const byDay = new Map<string, number>();
  for (const i of list) {
    bySource.set(i.sourceId, (bySource.get(i.sourceId) ?? 0) + 1);
    for (const t of i.topics) byTopic.set(t, (byTopic.get(t) ?? 0) + 1);
    const d = (i.publishedAt ?? i.collectedAt).slice(0, 10);
    byDay.set(d, (byDay.get(d) ?? 0) + 1);
  }
  const verified = srcs.filter((s) => s.verification === "verified").length;
  const runnable = srcs.filter((s) => s.enabled && s.adapterSupported).length;
  const failing = srcs.filter((s) => s.verification === "failing" || s.verification === "blocked" || (s.state?.consecutiveErrors ?? 0) > 0).length;
  const maxTopic = Math.max(1, ...byTopic.values());
  const days = [...byDay.entries()].sort().slice(-14);
  const maxDay = Math.max(1, ...days.map((d) => d[1]));
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Phân tích 100 mục gần nhất, độ phủ và sức khỏe nguồn. Nguồn “Chờ lượt chạy đầu” sẽ được kiểm tra ở lượt cron kế tiếp sau khi triển khai." scope="glance" />
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <StatTile label="Mục gần đây" value={list.length} />
        <StatTile label="Văn bản pháp lý" value={list.filter((i) => i.kind === "legal").length} />
        <StatTile label="Nguồn đã xác minh" value={`${verified}/${runnable}`} hint={`${srcs.length - runnable} nguồn tắt hoặc chưa có adapter`} tone={verified ? "ok" : "warn"} />
        <StatTile label="Nguồn đang lỗi" value={failing} tone={failing ? "bad" : "ok"} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card aria-label="Theo chủ đề">
          <h2 className="mb-3 font-semibold text-navy">Theo chủ đề</h2>
          <ul className="grid gap-2">
            {[...byTopic.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => (
              <li key={t} className="grid grid-cols-[140px_1fr_32px] items-center gap-2 text-sm">
                <span className="truncate">{t}</span>
                <span className="h-2.5 rounded-full bg-brand" style={{ width: `${(n / maxTopic) * 100}%` }} aria-hidden />
                <span className="text-right tabular">{n}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card aria-label="Theo ngày">
          <h2 className="mb-3 font-semibold text-navy">Số mục theo ngày (14 ngày gần nhất có dữ liệu)</h2>
          <div className="flex h-36 items-end gap-1" role="img" aria-label={days.map(([d, n]) => `${d}: ${n}`).join(", ")}>
            {days.map(([d, n]) => (
              <div key={d} className="flex flex-1 flex-col items-center gap-1">
                <span className="text-[10px] tabular text-muted">{n}</span>
                <div className="w-full rounded-t bg-navy" style={{ height: `${(n / maxDay) * 100}px` }} />
                <span className="text-[10px] tabular text-muted">{d.slice(8, 10)}/{d.slice(5, 7)}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card aria-label="Độ phủ nguồn" className="lg:col-span-2">
          <h2 className="mb-3 font-semibold text-navy">Độ phủ theo nguồn</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left text-xs text-muted"><tr><th className="py-1">Nguồn</th><th>Xác minh</th><th>Mục (100 gần nhất)</th><th>Thành công gần nhất</th></tr></thead>
              <tbody>
                {srcs.filter((s) => s.enabled).map((s) => (
                  <tr key={s.id} className="border-t border-line">
                    <td className="py-1.5">{s.name}</td>
                    <td>
                      {!s.adapterSupported ? (
                        <Badge title="Nguồn này chưa có bộ đọc tự động">Chưa có adapter</Badge>
                      ) : (
                        <Badge tone={s.verification === "verified" ? "ok" : s.verification === "candidate" ? "neutral" : "bad"}>
                          {{ verified: "Đã xác minh", candidate: "Chờ lượt chạy đầu", failing: "Đang lỗi", blocked: "Bị chặn", disabled: "Tắt" }[s.verification]}
                        </Badge>
                      )}
                    </td>
                    <td className="tabular">{bySource.get(s.id) ?? 0}</td>
                    <td className="tabular text-xs">{s.state?.lastSuccessAt ? relativeVi(s.state.lastSuccessAt, now) : "chưa có"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}

// ───────────────────────── Changes ─────────────────────────

export function ChangesPage() {
  const [sel, setSel] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["changes"], queryFn: () => get<{ changes: { id: string; itemId: string; version: number; capturedAt: string; diffSummary: string | null; item: Item | null }[] }>("/api/changes") });
  return (
    <>
      <PageHeader title="Thay đổi văn bản" subtitle="Văn bản có nội dung thay đổi so với lần thu thập đầu (ví dụ: ngày hiệu lực được đính chính). Mỗi phiên bản được lưu riêng." scope="legal" />
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : (
        <div className={cx("grid gap-4", sel && "lg:grid-cols-[minmax(0,1fr)_minmax(380px,460px)]")}>
          <div className="grid content-start gap-2">
            {q.data!.changes.length === 0 ? <EmptyState title="Chưa phát hiện thay đổi nào">Khi một văn bản đã thu thập thay đổi trên nguồn, phiên bản mới và nội dung khác biệt sẽ hiện ở đây.</EmptyState> : q.data!.changes.map((c) => (
              <button key={c.id} type="button" onClick={() => setSel(c.itemId)} className="rounded-lg border border-line bg-card p-3 text-left">
                <div className="flex flex-wrap gap-2 text-xs text-muted"><Badge tone="warn">v{c.version}</Badge>{formatVnDateTime(c.capturedAt)}</div>
                <div className="mt-1 text-sm font-medium">{c.item?.title ?? c.itemId}</div>
                <div className="text-sm">{c.diffSummary}</div>
              </button>
            ))}
          </div>
          {sel && <ItemDetail id={sel} onClose={() => setSel(null)} />}
        </div>
      )}
    </>
  );
}

// ───────────────────────── Tasks ─────────────────────────

const STATUS_LABEL: Record<Task["status"], string> = { proposed: "AI đề xuất", todo: "Cần làm", in_progress: "Đang làm", done: "Xong", dismissed: "Bỏ qua" };

export function TasksPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["tasks"], queryFn: () => get<{ tasks: Task[]; asOf: string }>("/api/tasks") });
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [prio, setPrio] = useState<Task["priority"]>("normal");
  const inv = () => { void qc.invalidateQueries({ queryKey: ["tasks"] }); void qc.invalidateQueries({ queryKey: ["docs"] }); void qc.invalidateQueries({ queryKey: ["notifications"] }); };
  const create = useMutation({ mutationFn: () => post("/api/tasks", { title, dueDate: due || null, priority: prio }), onSuccess: () => { setTitle(""); setDue(""); void inv(); } });
  const upd = useMutation({ mutationFn: ({ id, b }: { id: string; b: Partial<Task> }) => patch(`/api/tasks/${id}`, b), onSuccess: inv });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/tasks/${id}`), onSuccess: inv });
  const tasks = q.data?.tasks ?? [];
  const now = appNow().toISOString();
  const groups: [string, Task[]][] = [
    ["AI đề xuất — cần bạn chấp nhận", tasks.filter((t) => t.status === "proposed")],
    ["Đang mở", tasks.filter((t) => (t.status === "todo" || t.status === "in_progress") && !(t.snoozedUntil && t.snoozedUntil > now))],
    ["Tạm hoãn", tasks.filter((t) => t.snoozedUntil && t.snoozedUntil > now && t.status !== "done")],
    ["Đã xong", tasks.filter((t) => t.status === "done")],
  ];
  return (
    <>
      <PageHeader title="Việc cần làm" subtitle="Việc do bạn tạo hoặc AI đề xuất từ văn bản (luôn cần bạn chấp nhận). Có thể xuất CSV sang hệ thống quản lý khác." loadedAt={q.data?.asOf ?? null} actions={<Button disabled={!tasks.length} onClick={() => exportTasksCsv(tasks)}>Xuất CSV</Button>} />
      <Card className="mb-4">
        <form className="grid gap-2 lg:grid-cols-[1fr_160px_150px_auto]" onSubmit={(e) => { e.preventDefault(); if (title.trim()) create.mutate(); }}>
          <label className="sr-only" htmlFor="t-title">Tên việc</label>
          <input id="t-title" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Việc mới…" className="h-11 rounded-lg border border-line bg-bg px-3 text-sm lg:h-9" />
          <label className="sr-only" htmlFor="t-due">Hạn</label>
          <input id="t-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} className="h-11 rounded-lg border border-line bg-bg px-3 text-sm lg:h-9" />
          <label className="sr-only" htmlFor="t-prio">Ưu tiên</label>
          <select id="t-prio" value={prio} onChange={(e) => setPrio(e.target.value as Task["priority"])} className="h-11 rounded-lg border border-line bg-bg px-2 text-sm md:h-9">
            <option value="low">Thấp</option><option value="normal">Bình thường</option><option value="high">Cao</option><option value="urgent">Khẩn</option>
          </select>
          <Button type="submit" variant="primary" disabled={create.isPending}><Plus size={16} aria-hidden /> Thêm</Button>
        </form>
      </Card>
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : tasks.length === 0 ? <EmptyState title="Chưa có việc nào" /> : groups.filter(([, ts]) => ts.length).map(([g, ts]) => (
        <section key={g} className="mb-4" aria-label={g}>
          <h2 className="mb-2 text-sm font-semibold text-navy">{g} ({ts.length})</h2>
          <ul className="grid gap-2">
            {ts.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-card p-3">
                <input type="checkbox" aria-label={`Hoàn thành: ${t.title}`} checked={t.status === "done"} disabled={t.status === "proposed"} onChange={(e) => upd.mutate({ id: t.id, b: { status: e.target.checked ? "done" : "todo" } })} className="h-5 w-5" />
                <span className={cx("min-w-0 flex-1 text-sm", t.status === "done" && "text-muted line-through")}>{t.title}</span>
                <PriorityTag priority={t.priority} />
                {t.dueDate && <Badge tone={t.dueDate < now.slice(0, 10) && t.status !== "done" ? "bad" : "neutral"}>Hạn {formatDateOnly(t.dueDate)}</Badge>}
                <Badge>{STATUS_LABEL[t.status]}</Badge>
                {t.status === "proposed" && (
                  <>
                    <Button onClick={() => upd.mutate({ id: t.id, b: { status: "todo" } })}><Check size={14} aria-hidden /> Chấp nhận</Button>
                    <Button variant="ghost" onClick={() => upd.mutate({ id: t.id, b: { status: "dismissed" } })}>Bỏ qua</Button>
                  </>
                )}
                {t.status !== "proposed" && t.status !== "done" && (
                  <Button variant="ghost" onClick={() => upd.mutate({ id: t.id, b: { snoozedUntil: new Date(Date.now() + 3 * 86_400_000).toISOString() } as Partial<Task> })} title="Hoãn 3 ngày">Hoãn</Button>
                )}
                <Button variant="ghost" ariaLabel={`Xoá ${t.title}`} onClick={() => window.confirm(`Xoá việc “${t.title}”?`) && remove.mutate(t.id)}><Trash2 size={14} aria-hidden /></Button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function exportTasksCsv(tasks: Task[]) {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const rows = [["id", "title", "status", "priority", "dueDate", "origin", "evidenceItemIds"], ...tasks.map((t) => [t.id, t.title, t.status, t.priority, t.dueDate ?? "", t.origin, t.evidenceItemIds.join(" ")])];
  const blob = new Blob([`﻿${rows.map((r) => r.map((c) => esc(String(c))).join(",")).join("\n")}`], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "eduintel-viec-can-lam.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

// ───────────────────────── Notifications ─────────────────────────

export function NotificationsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["notifications"], queryFn: () => get<{ notifications: Notification[]; asOf: string }>("/api/notifications") });
  const rem = useQuery({ queryKey: ["reminders"], queryFn: () => get<{ reminders: { id: string; fireAt: string; eventDate: string; offsetDays: number; itemId: string }[] }>("/api/reminders") });
  const read = useMutation({ mutationFn: (id: string) => post(`/api/notifications/${id}/read`), onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }) });
  const [sel, setSel] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Thông báo" subtitle="Thông báo trong ứng dụng (kênh chính). Nhắc hạn chỉ tạo cho mốc có bằng chứng từ nguồn chính thức hoặc bạn đã xác nhận. Thông báo đẩy (FCM) chưa bật — không đảm bảo giao trên iOS." loadedAt={q.data?.asOf ?? null} />
      <div className={cx("grid gap-4", sel ? "lg:grid-cols-[minmax(0,1fr)_minmax(380px,460px)]" : "lg:grid-cols-2")}>
        <section aria-label="Đã nhận" className="grid content-start gap-2">
          <h2 className="text-sm font-semibold text-navy">Đã nhận</h2>
          {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : q.data!.notifications.length === 0 ? <EmptyState title="Chưa có thông báo" /> : q.data!.notifications.map((n) => (
            <article key={n.id} className={cx("rounded-lg border bg-card p-3", n.readAt ? "border-line" : "border-brand/40")}>
              <div className="text-sm font-medium">{n.title}</div>
              <div className="text-xs text-muted">{n.body}</div>
              <div className="mt-1 flex gap-2 text-xs">
                <span className="tabular text-muted">{formatVnDateTime(n.createdAt)}</span>
                {n.itemId && <button type="button" className="text-brand hover:underline" onClick={() => setSel(n.itemId)}>Xem văn bản</button>}
                {!n.readAt && <button type="button" className="text-brand hover:underline" onClick={() => read.mutate(n.id)}>Đánh dấu đã đọc</button>}
              </div>
            </article>
          ))}
        </section>
        {sel ? <ItemDetail id={sel} onClose={() => setSel(null)} /> : (
          <section aria-label="Nhắc hạn đã lên lịch" className="grid content-start gap-2">
            <h2 className="text-sm font-semibold text-navy">Nhắc hạn đã lên lịch</h2>
            {rem.data?.reminders.length ? (
              <ul className="grid gap-1 text-sm">
                {rem.data.reminders.map((r) => <li key={r.id} className="rounded-lg border border-line bg-card px-3 py-2 tabular">{formatVnDateTime(r.fireAt)} — mốc {formatDateOnly(r.eventDate)} ({r.offsetDays === 0 ? "đúng ngày" : `trước ${r.offsetDays} ngày`})</li>)}
              </ul>
            ) : <EmptyState title="Không có nhắc hạn nào đang chờ" />}
          </section>
        )}
      </div>
    </>
  );
}

// ───────────────────────── Assistant ─────────────────────────

interface QaRow { id: string; docId: string | null; number: string | null; title: string; issuer: string | null; receivedDate: string | null; dueDate: string | null; done: boolean | null; url: string | null; confidential: boolean; summary: string[] }
type AssistantResp =
  | { mode: "data"; data: { kind: string; heading: string; rows: QaRow[]; total: number; empty: string } }
  | {
      mode: "ai" | "retrieval_only";
      reason?: string;
      retrieved: { itemId: string; title: string; url: string; kind: "item" | "dnu" }[];
      answer: null | { answer: { text: string; evidence: { sourceId: string; quote: string }[] }[]; inference: string | null; insufficientEvidence: boolean };
      droppedUnverifiedClaims?: number;
    };
interface Turn { id: number; question: string; resp: AssistantResp | null; error: unknown }

const EXAMPLES = ["Tuần này có hạn gì?", "Công văn nào chưa xử lý?", "Tháng này nhận bao nhiêu công văn?", "Quy định mới về chuẩn đầu ra ngoại ngữ là gì?"];
const dmy = (d: string) => d.split("-").reverse().join("/");

function DataReply({ d }: { d: Extract<AssistantResp, { mode: "data" }>["data"] }) {
  const today = vnDateOf(appNow());
  return (
    <div>
      <div className="mb-1 flex items-center gap-2"><b className="text-navy">{d.heading}</b>{d.kind !== "count" && <Badge>{d.total}</Badge>}<Badge tone="info">Từ dữ liệu đã lưu — không dùng AI</Badge></div>
      {d.rows.length === 0 ? <p className="text-sm text-muted">{d.empty}</p> : (
        <ul className="divide-y divide-line text-sm">
          {d.rows.slice(0, 30).map((r) => {
            const left = r.dueDate ? diffDays(today, r.dueDate) : null;
            return (
              <li key={r.id} className="py-2">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  {r.number && <b className="tabular">{r.number}</b>}
                  {r.url ? <a className="text-brand hover:underline" href={r.url} target="_blank" rel="noreferrer">{r.title}</a> : <span>{r.title}</span>}
                  {r.confidential && <Badge tone="bad">Mật</Badge>}
                  {r.done && <Badge tone="ok">Đã xử lý</Badge>}
                </div>
                <div className="text-xs text-muted">
                  {[r.issuer, r.receivedDate && `nhận ${dmy(r.receivedDate)}`, r.dueDate && `hạn ${dmy(r.dueDate)} (${left! < 0 ? `trễ ${-left!} ngày` : left === 0 ? "hôm nay" : `còn ${left} ngày`})`].filter(Boolean).join(" · ")}
                </div>
                {d.kind === "lookup" && r.summary.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{r.summary.map((x, i) => <li key={i}>{x}</li>)}</ul>}
              </li>
            );
          })}
        </ul>
      )}
      {d.rows.length > 30 && <p className="mt-1 text-xs text-muted">… và {d.rows.length - 30} mục nữa — xem đủ ở trang Công văn DNU.</p>}
    </div>
  );
}

function AiReply({ r, onOpen }: { r: Exclude<AssistantResp, { mode: "data" }>; onOpen: (id: string) => void }) {
  const byId = new Map(r.retrieved.map((x) => [x.itemId, x]));
  const open = (id: string) => {
    const x = byId.get(id);
    if (x?.kind === "dnu") window.open(x.url, "_blank", "noopener");
    else onOpen(id);
  };
  return (
    <div className="grid gap-2 text-sm">
      {r.mode === "retrieval_only" && <div className="rounded-lg bg-warn-bg px-3 py-2 text-warn">Chỉ trả kết quả tìm kiếm: {r.reason}</div>}
      {r.answer && (r.answer.answer.length ? (
        <ul className="grid gap-2">
          {r.answer.answer.map((a, i) => <li key={i}>{a.text}<div className="text-xs italic text-muted">“{a.evidence[0]?.quote}” — <button type="button" className="text-brand hover:underline" onClick={() => open(a.evidence[0]!.sourceId)}>nguồn</button></div></li>)}
        </ul>
      ) : <p className="text-muted">Không đủ căn cứ trong các nguồn đã thu thập để trả lời.</p>)}
      {r.answer?.inference && <div className="rounded-lg border border-dashed border-line p-2"><b>Suy luận (ngoài nguồn, cần tự kiểm tra):</b> {r.answer.inference}</div>}
      {!!r.droppedUnverifiedClaims && <p className="text-xs text-muted">Đã lược bỏ {r.droppedUnverifiedClaims} ý có trích dẫn không khớp nguồn.</p>}
      <div>
        <div className="text-xs font-semibold text-muted">Tài liệu tìm thấy ({r.retrieved.length})</div>
        {r.retrieved.length ? <ul className="grid gap-0.5">{r.retrieved.map((d) => <li key={d.itemId}><button type="button" className="text-left hover:underline" onClick={() => open(d.itemId)}>{d.kind === "dnu" ? "📄 " : ""}{d.title}</button></li>)}</ul> : <p className="text-muted">Không có tài liệu khớp từ khoá.</p>}
      </div>
    </div>
  );
}

export function AssistantPage() {
  const [question, setQuestion] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const ask = useMutation({
    mutationFn: (t: Turn) => post<AssistantResp>("/api/assistant", { question: t.question }),
    onSuccess: (resp, t) => setTurns((xs) => xs.map((x) => (x.id === t.id ? { ...x, resp } : x))),
    onError: (error, t) => setTurns((xs) => xs.map((x) => (x.id === t.id ? { ...x, error } : x))),
  });
  const send = (qq: string) => {
    const q = qq.trim();
    if (q.length < 3 || ask.isPending) return;
    const t: Turn = { id: Date.now(), question: q, resp: null, error: null };
    setTurns((xs) => [t, ...xs].slice(0, 20));
    setQuestion("");
    ask.mutate(t);
  };
  return (
    <>
      <PageHeader title="Trợ lý AI" subtitle="Hỏi về hạn, công văn, số liệu: trả lời ngay từ dữ liệu đã lưu, không dùng AI. Câu hỏi cần giải thích mới gọi AI, chỉ trên tin/văn bản công khai và công văn đã cho phép; công văn Mật không bao giờ gửi tới AI. Cũng hỏi được qua bot Telegram." scope="glance" />
      <Card>
        <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); send(question); }}>
          <label htmlFor="ask" className="text-sm font-medium">Câu hỏi</label>
          <textarea id="ask" rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(question); } }} placeholder="VD: Tuần này có hạn gì? · Công văn 123/TB-ĐHĐN về gì? · Thông tư nào quy định chuẩn giảng viên?" className="rounded-lg border border-line bg-bg p-3 text-sm outline-none focus:border-brand" />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={ask.isPending}><Bot size={16} aria-hidden /> {ask.isPending ? "Đang tìm…" : "Hỏi"}</Button>
            {EXAMPLES.map((x) => <button key={x} type="button" className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:border-brand hover:text-brand" onClick={() => send(x)}>{x}</button>)}
          </div>
        </form>
      </Card>
      {turns.length > 0 && (
        <div className={cx("mt-4 grid gap-4", sel && "lg:grid-cols-[minmax(0,1fr)_minmax(380px,460px)]")}>
          <ol className="grid content-start gap-3" aria-label="Hỏi đáp">
            {turns.map((t) => (
              <li key={t.id}>
                <Card>
                  <p className="mb-2 font-semibold text-navy">❓ {t.question}</p>
                  {t.error ? <ErrorState error={t.error} /> : !t.resp ? <Skeleton lines={2} /> : t.resp.mode === "data" ? <DataReply d={t.resp.data} /> : <AiReply r={t.resp} onOpen={setSel} />}
                </Card>
              </li>
            ))}
          </ol>
          {sel && <ItemDetail id={sel} onClose={() => setSel(null)} />}
        </div>
      )}
    </>
  );
}
