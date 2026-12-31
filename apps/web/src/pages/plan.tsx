import { GOAL_AREA_LABEL, type Goal, type WeekPlan, vnDateOf } from "@eduintel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Card, cx, EmptyState, ErrorState, PageHeader, PriorityTag, Skeleton } from "../components/ui";
import { ApiError, api, get, post } from "../lib/api";
import { appNow } from "../lib/clock";

const dm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;
const LS = "eduintel:plan";
const loadOpts = (): { capacity: number; weekend: boolean } => {
  try {
    return { capacity: 3, weekend: false, ...JSON.parse(localStorage.getItem(LS) ?? "{}") };
  } catch {
    return { capacity: 3, weekend: false };
  }
};

function WeekPlanCard() {
  const [opts, setOpts] = useState(loadOpts);
  const set = (o: Partial<typeof opts>) => {
    const next = { ...opts, ...o };
    setOpts(next);
    try { localStorage.setItem(LS, JSON.stringify(next)); } catch { /* ignore */ }
  };
  const q = useQuery({ queryKey: ["plan-week", opts], queryFn: () => get<{ plan: WeekPlan; asOf: string }>(`/api/plan/week?capacity=${opts.capacity}&weekend=${opts.weekend ? 1 : 0}`) });
  const p = q.data?.plan;
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="font-semibold text-navy">Kế hoạch 7 ngày tới</h2>
        <label className="flex items-center gap-2 text-sm">Tối đa
          <select className="rounded-lg border border-line bg-bg px-2 py-1" value={opts.capacity} onChange={(e) => set({ capacity: Number(e.target.value) })} aria-label="Số việc tối đa mỗi ngày">
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
          </select> việc/ngày
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={opts.weekend} onChange={(e) => set({ weekend: e.target.checked })} /> Làm cả cuối tuần</label>
      </div>
      <p className="mb-3 text-sm text-muted">Xếp tự động từ <Link to="/viec-can-lam" className="text-brand">Việc cần làm</Link> (kể cả hạn công văn DNU): việc trễ và hạn gần làm trước, không xếp sau ngày hạn; còn chỗ thì làm sớm việc của tuần sau. Chỉ là gợi ý — không thay đổi công việc.</p>
      {q.isLoading ? <Skeleton lines={4} /> : q.isError ? <ErrorState error={q.error} retry={() => void q.refetch()} /> : p && (
        <>
          {p.overloadDays > 0 && <p className="mb-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">⚠️ {p.overloadDays} ngày quá tải: có việc không thể dời mà vẫn kịp hạn. Cân nhắc xin gia hạn hoặc tăng số việc/ngày.</p>}
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {p.days.map((d) => (
              <div key={d.date} className={cx("rounded-xl border border-line p-3", !d.working && "bg-bg opacity-70", d.tasks.length > p.capacity && "border-warn")}>
                <div className="mb-1 flex items-center justify-between text-sm font-semibold text-navy"><span>{d.weekday} {dm(d.date)}{d.date === p.from ? " · hôm nay" : ""}</span>{!d.working && <span className="text-xs font-normal text-muted">nghỉ</span>}</div>
                {d.tasks.length === 0 ? <p className="text-xs text-muted">—</p> : (
                  <ul className="grid gap-1.5 text-sm">
                    {d.tasks.map((t) => (
                      <li key={t.id} className="leading-snug">
                        <span>{t.title}</span>
                        <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
                          {t.dueDate && <span>hạn {dm(t.dueDate)}</span>}
                          {t.overdue && <Badge tone="bad">trễ hạn</Badge>}
                          {t.early && <Badge tone="info">làm sớm</Badge>}
                          {t.overload && <Badge tone="warn">quá tải</Badge>}
                          {(t.priority === "urgent" || t.priority === "high") && <PriorityTag priority={t.priority} />}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
          {p.later.length > 0 && (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-brand">Để sau ({p.later.length}): hạn xa hoặc chưa có hạn</summary>
              <ul className="mt-1 list-disc pl-5">{p.later.map((t) => <li key={t.id}>{t.title}{t.dueDate ? <span className="text-muted"> — hạn {dm(t.dueDate)}</span> : null}</li>)}</ul>
            </details>
          )}
        </>
      )}
    </Card>
  );
}

const AREAS = Object.entries(GOAL_AREA_LABEL) as [Goal["area"], string][];
const blank = (): Goal => ({ id: `g${Date.now().toString(36)}`, title: "", area: "teaching", keywords: [], note: null, targetDate: null, active: true });

function GoalForm({ initial, onSave, onCancel, saving }: { initial: Goal; onSave: (g: Goal) => void; onCancel: () => void; saving: boolean }) {
  const [g, setG] = useState(initial);
  const [kw, setKw] = useState(initial.keywords.join(", "));
  const input = "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-brand";
  return (
    <form className="grid gap-2 rounded-xl border border-line p-3" onSubmit={(e) => { e.preventDefault(); onSave({ ...g, title: g.title.trim(), keywords: kw.split(/[,;\n]/).map((x) => x.trim()).filter((x) => x.length >= 2).slice(0, 12) }); }}>
      <label className="grid gap-1 text-sm">Mục tiêu<input className={input} value={g.title} maxLength={120} required minLength={2} onChange={(e) => setG({ ...g, title: e.target.value })} placeholder="VD: Đạt chuẩn đầu ra kiểm định CTĐT SP Anh 2027" /></label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">Lĩnh vực<select className={input} value={g.area} onChange={(e) => setG({ ...g, area: e.target.value as Goal["area"] })}>{AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="grid gap-1 text-sm">Hạn mục tiêu (tuỳ chọn)<input type="date" className={input} value={g.targetDate ?? ""} onChange={(e) => setG({ ...g, targetDate: e.target.value || null })} /></label>
      </div>
      <label className="grid gap-1 text-sm">Từ khoá (cách nhau bằng dấu phẩy) — giúp tìm tin, công văn liên quan<input className={input} value={kw} onChange={(e) => setKw(e.target.value)} placeholder="kiểm định, tự đánh giá, minh chứng, chuẩn đầu ra" /></label>
      <label className="grid gap-1 text-sm">Ghi chú<textarea rows={2} className={input} value={g.note ?? ""} maxLength={500} onChange={(e) => setG({ ...g, note: e.target.value || null })} /></label>
      <div className="flex gap-2"><Button type="submit" variant="primary" disabled={saving}>Lưu</Button><Button onClick={onCancel}>Huỷ</Button></div>
    </form>
  );
}

interface GoalView {
  goal: Goal;
  items: { id: string; title: string; url: string }[];
  docs: { id: string; number: string | null; title: string; url: string | null; confidential: boolean; deadline: string | null }[];
  tasks: { open: { id: string; title: string; dueDate: string | null }[]; doneInMonth: number };
}
interface Orientation {
  generatedAt: string;
  goals: { goalId: string; steps: { text: string; evidence: { sourceId: string; quote: string }[] }[]; inference: string | null }[];
  sources: { sourceId: string; title: string; url: string }[];
  dropped: number;
}

function GoalsCard() {
  const qc = useQueryClient();
  const now = appNow();
  const thisMonth = vnDateOf(now).slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [editing, setEditing] = useState<Goal | null>(null);
  const goalsQ = useQuery({ queryKey: ["goals"], queryFn: () => get<{ goals: Goal[] }>("/api/goals") });
  const oQ = useQuery({ queryKey: ["orientation", month], queryFn: () => get<{ month: string; goals: GoalView[]; ai: Orientation | null; asOf: string }>(`/api/orientation?month=${month}`) });
  const save = useMutation({
    mutationFn: (goals: Goal[]) => api<{ goals: Goal[] }>("PUT", "/api/goals", { goals }),
    onSuccess: () => { setEditing(null); void qc.invalidateQueries({ queryKey: ["goals"] }); void qc.invalidateQueries({ queryKey: ["orientation"] }); },
  });
  const gen = useMutation({ mutationFn: () => post<Orientation>("/api/orientation/generate", { month }), onSuccess: () => qc.invalidateQueries({ queryKey: ["orientation", month] }) });
  const goals = goalsQ.data?.goals ?? [];
  const upsert = (g: Goal) => save.mutate(goals.some((x) => x.id === g.id) ? goals.map((x) => (x.id === g.id ? g : x)) : [...goals, g]);
  const prev = (() => { const [y, m] = thisMonth.split("-").map(Number) as [number, number]; return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; })();
  const src = new Map((oQ.data?.ai?.sources ?? []).map((s) => [s.sourceId, s]));
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-navy">Mục tiêu & định hướng tháng</h2>
        <div className="ml-auto flex gap-1" role="radiogroup" aria-label="Tháng">
          {[prev, thisMonth].map((m) => <Button key={m} variant={month === m ? "primary" : "secondary"} onClick={() => setMonth(m)}>Tháng {Number(m.slice(5))}/{m.slice(0, 4)}</Button>)}
        </div>
      </div>
      <p className="mb-3 text-sm text-muted">Khai vài mục tiêu (giảng dạy, NCKH, kiểm định, bồi dưỡng…). Ứng dụng tự tìm tin, văn bản, công văn và việc liên quan tới từng mục tiêu (không dùng AI). Bấm <b>Tạo định hướng tháng</b> để AI đề xuất các bước tiếp theo — mỗi bước kèm trích dẫn nguồn; công văn Mật không bao giờ gửi tới AI.</p>
      {goalsQ.isError && <ErrorState error={goalsQ.error} />}
      {save.isError && <p className="mb-2 text-sm text-bad">{save.error instanceof ApiError ? save.error.message : "Không lưu được"}</p>}
      {editing ? <GoalForm initial={editing} onSave={upsert} onCancel={() => setEditing(null)} saving={save.isPending} /> : (
        <div className="mb-3 flex flex-wrap gap-2">
          <Button onClick={() => setEditing(blank())} disabled={goals.length >= 12}><Plus size={16} aria-hidden /> Thêm mục tiêu</Button>
          {goals.length > 0 && <Button variant="primary" onClick={() => gen.mutate()} disabled={gen.isPending}><Sparkles size={16} aria-hidden /> {gen.isPending ? "Đang tạo…" : oQ.data?.ai ? "Tạo lại định hướng tháng" : "Tạo định hướng tháng"}</Button>}
        </div>
      )}
      {gen.isError && <p className="mb-2 text-sm text-bad">{gen.error instanceof ApiError ? gen.error.message : "Lỗi"}</p>}
      {oQ.data?.ai && <p className="mb-2 text-xs text-muted">Định hướng AI tạo lúc {new Date(oQ.data.ai.generatedAt).toLocaleString("vi-VN")}{oQ.data.ai.dropped ? ` · đã lược ${oQ.data.ai.dropped} bước có trích dẫn không khớp nguồn` : ""}.</p>}
      {goalsQ.isLoading || oQ.isLoading ? <Skeleton lines={3} /> : goals.length === 0 ? (
        <EmptyState title="Chưa có mục tiêu nào">Ví dụ: “Hoàn thành báo cáo tự đánh giá CTĐT SP Anh”, “Đăng 1 bài báo về dạy viết học thuật”, “Đạt chứng chỉ CELTA”.</EmptyState>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {goals.map((g) => {
            const v = oQ.data?.goals.find((x) => x.goal.id === g.id);
            const ai = oQ.data?.ai?.goals.find((x) => x.goalId === g.id);
            return (
              <div key={g.id} className={cx("rounded-xl border border-line p-3", !g.active && "opacity-60")}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-navy">{g.title}</div>
                    <div className="flex flex-wrap gap-1 text-xs text-muted"><Badge>{GOAL_AREA_LABEL[g.area]}</Badge>{g.targetDate && <span>hạn {dm(g.targetDate)}/{g.targetDate.slice(0, 4)}</span>}{!g.active && <Badge tone="warn">tạm dừng</Badge>}</div>
                  </div>
                  <Button ariaLabel={`Sửa ${g.title}`} onClick={() => setEditing(g)}><Pencil size={15} aria-hidden /></Button>
                  <Button ariaLabel={`${g.active ? "Tạm dừng" : "Tiếp tục"} ${g.title}`} onClick={() => save.mutate(goals.map((x) => (x.id === g.id ? { ...x, active: !x.active } : x)))}>{g.active ? "Dừng" : "Tiếp"}</Button>
                  <Button ariaLabel={`Xoá ${g.title}`} onClick={() => window.confirm(`Xoá mục tiêu “${g.title}”?`) && save.mutate(goals.filter((x) => x.id !== g.id))}><Trash2 size={15} aria-hidden /></Button>
                </div>
                {ai && ai.steps.length > 0 && (
                  <div className="mt-2 rounded-lg bg-info-bg p-2 text-sm">
                    <div className="mb-1 text-xs font-semibold text-navy">Bước đề xuất (AI, có căn cứ)</div>
                    <ul className="grid gap-1.5">{ai.steps.map((s, i) => { const so = src.get(s.evidence[0]?.sourceId ?? ""); return <li key={i}>{s.text}{so && <div className="text-xs italic text-muted">“{s.evidence[0]!.quote}” — <a className="text-brand" href={so.url} target="_blank" rel="noreferrer">{so.title.slice(0, 80)}</a></div>}</li>; })}</ul>
                  </div>
                )}
                {ai?.inference && <div className="mt-2 rounded-lg border border-dashed border-line p-2 text-sm"><b>Gợi ý chung (ngoài nguồn, tự kiểm tra):</b> {ai.inference}</div>}
                {v && g.active && (
                  <div className="mt-2 grid gap-2 text-sm">
                    <div className="text-xs text-muted">{v.tasks.open.length} việc đang mở · {v.tasks.doneInMonth} việc xong trong tháng</div>
                    {v.tasks.open.length > 0 && <ul className="list-disc pl-5">{v.tasks.open.slice(0, 4).map((t) => <li key={t.id}>{t.title}{t.dueDate && <span className="text-muted"> — hạn {dm(t.dueDate)}</span>}</li>)}</ul>}
                    {v.items.length > 0 && <div><div className="text-xs font-semibold text-muted">Tin & văn bản liên quan</div><ul className="grid gap-0.5">{v.items.slice(0, 4).map((i) => <li key={i.id}><a className="hover:underline" href={i.url} target="_blank" rel="noreferrer">{i.title}</a></li>)}</ul></div>}
                    {v.docs.length > 0 && <div><div className="text-xs font-semibold text-muted">Công văn DNU liên quan</div><ul className="grid gap-0.5">{v.docs.slice(0, 4).map((d) => <li key={d.id}>{d.url ? <a className="hover:underline" href={d.url} target="_blank" rel="noreferrer">{d.number ? `${d.number} — ` : ""}{d.title}</a> : d.title}{d.confidential && <> <Badge tone="bad">Mật</Badge></>}</li>)}</ul></div>}
                    {!v.items.length && !v.docs.length && !v.tasks.open.length && <p className="text-xs text-muted">Chưa tìm thấy gì liên quan — thử thêm từ khoá.</p>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export function PlanPage() {
  return (
    <>
      <PageHeader title="Kế hoạch & định hướng" subtitle="Kế hoạch 7 ngày xếp từ hạn công việc; mục tiêu dài hạn và các bước gợi ý mỗi tháng. Cũng xem được qua bot Telegram: /plan, /muctieu." loadedAt={appNow().toISOString()} />
      <div className="grid gap-4">
        <WeekPlanCard />
        <GoalsCard />
      </div>
    </>
  );
}
