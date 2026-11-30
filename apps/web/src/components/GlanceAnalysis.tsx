import {
  boldSegments,
  DATE_KIND_LABEL,
  DOC_STATUS_LABEL,
  DOC_TYPE_LABEL,
  formatDateOnly,
  formatVnDateTime,
  type GlanceOutput,
  LEVEL_LABEL,
  NATURE_LABEL,
  ROLE_LABEL,
} from "@eduintel/shared";
import { BookOpen, CalendarClock, CheckSquare, ChevronDown, Clock, Compass, GitCompareArrows, Lightbulb, ListChecks, Sparkles, Target, TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Badge, cx } from "./ui";

type Ev = { sourceId: string; quote: string; locator?: string | null };
type Claim = { text: string; nature?: string | null; evidence: Ev[] };

export interface StoredAnalysis {
  output: { glance?: GlanceOutput | null; summary: Claim[]; changes: Claim[]; insufficientEvidence: boolean; relevance: { level: string; reason: string } };
  model: string;
  createdAt: string;
  quoteCheck?: string;
  droppedClaims?: number;
}

/** "**x**" → <strong>x</strong>, rendered as React text (never HTML). */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {boldSegments(text).map((s, i) => (s.bold ? <strong key={i} className="font-semibold text-ink">{s.text}</strong> : <span key={i}>{s.text}</span>))}
    </>
  );
}

function Cite({ ev }: { ev: Ev | null | undefined }) {
  const [open, setOpen] = useState(false);
  if (!ev) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)} className="ml-1 align-baseline text-[11px] font-medium text-brand hover:underline" aria-expanded={open}>
        {ev.locator ? ev.locator : "trích"}
      </button>
      {open && <span className="mt-1 block rounded border-l-2 border-brand/50 bg-bg px-2 py-1 text-xs italic text-muted">“{ev.quote}”</span>}
    </>
  );
}

function ClaimList({ items }: { items: Claim[] }) {
  return (
    <ul className="grid gap-1.5">
      {items.map((c, i) => (
        <li key={i} className="flex gap-2 text-sm leading-snug">
          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-hidden />
          <span className="min-w-0">
            {c.nature && c.nature !== "fact" && <span className="mr-1 rounded bg-warn-bg px-1 text-[11px] font-medium text-warn">{NATURE_LABEL[c.nature as keyof typeof NATURE_LABEL]}</span>}
            <Rich text={c.text} />
            <Cite ev={c.evidence[0]} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Section({ icon, title, children, note }: { icon: ReactNode; title: string; children: ReactNode; note?: string }) {
  return (
    <section className="grid gap-2">
      <h4 className="flex items-center gap-1.5 text-sm font-semibold text-navy">
        <span className="text-brand" aria-hidden>{icon}</span>
        {title}
        {note && <span className="text-xs font-normal text-muted">· {note}</span>}
      </h4>
      {children}
    </section>
  );
}

function Level({ n, title, time, open: initial, children }: { n: number; title: string; time: string; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(!!initial);
  return (
    <div className="rounded-xl border border-line bg-card">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left" aria-expanded={open}>
        <span>
          <span className="block text-[11px] font-medium uppercase tracking-wide text-muted">Level {n}</span>
          <span className="font-semibold text-navy">{title}</span>
        </span>
        <span className="flex items-center gap-2 text-xs text-muted">
          <Clock size={13} aria-hidden /> {time}
          <ChevronDown size={16} className={cx("transition", open && "rotate-180")} aria-hidden />
        </span>
      </button>
      {open && <div className="grid gap-4 border-t border-line px-3 py-3">{children}</div>}
    </div>
  );
}

function MetricCards({ g, changes }: { g: GlanceOutput; changes: number }) {
  const cards: { value: string; label: string; tone?: string }[] = [];
  const pick = (kinds: string[]) => g.keyDates.find((d) => kinds.includes(d.kind));
  // Công văn: the deadline is what matters; legal texts: the effective date.
  const d = g.docType === "cong_van" ? (pick(["deadline", "report_deadline"]) ?? pick(["effective"]) ?? g.keyDates[0]) : (pick(["effective"]) ?? pick(["deadline", "report_deadline"]) ?? g.keyDates[0]);
  if (d) cards.push({ value: formatDateOnly(d.date), label: d.label || DATE_KIND_LABEL[d.kind], tone: d.kind === "effective" ? "text-ok" : d.kind.includes("deadline") ? "text-bad" : undefined });
  for (const f of g.keyFigures.slice(0, 2)) cards.push({ value: f.value, label: f.label, tone: "text-brand" });
  if (changes) cards.push({ value: String(changes), label: "Điểm mới" });
  const tasks = g.actions.filter((a) => a.required).length || g.actions.length;
  if (tasks) cards.push({ value: String(tasks), label: g.actions.some((a) => a.required) ? "Nhiệm vụ" : "Gợi ý việc" });
  if (!cards.length) return null;
  return (
    <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
      {cards.slice(0, 3).map((c, i) => (
        <div key={i} className="rounded-lg bg-bg px-2 py-2.5 text-center">
          <div className={cx("break-words text-[15px] font-bold tabular leading-tight sm:text-lg", c.tone ?? "text-navy")}>{c.value}</div>
          <div className="mt-0.5 text-xs text-muted">{c.label}</div>
        </div>
      ))}
    </div>
  );
}

const KDCI: { k: keyof GlanceOutput["actionable"]; label: string; hint: string }[] = [
  { k: "know", label: "KNOW", hint: "Cần biết" },
  { k: "change", label: "CHANGE", hint: "Thay đổi" },
  { k: "impact", label: "IMPACT", hint: "Liên quan tôi" },
  { k: "do", label: "DO", hint: "Cần làm" },
  { k: "when", label: "WHEN", hint: "Khi nào" },
];

function Actionable({ a }: { a: GlanceOutput["actionable"] }) {
  const rows = KDCI.filter((r) => a[r.k]);
  if (!rows.length) return null;
  return (
    <dl className="grid gap-1.5 text-sm">
      {rows.map((r) => (
        <div key={r.k} className="grid grid-cols-[4.5rem_1fr] items-baseline gap-2">
          <dt className="text-[11px] font-bold tracking-wide text-brand" title={r.hint}>{r.label}</dt>
          <dd className="leading-snug"><Rich text={a[r.k]!} /></dd>
        </div>
      ))}
    </dl>
  );
}

function Timeline({ dates }: { dates: GlanceOutput["keyDates"] }) {
  const xs = [...dates].sort((a, b) => a.date.localeCompare(b.date));
  const dot = (k: string) => (k === "effective" || k === "provision_effective" ? "bg-ok" : k.includes("deadline") ? "bg-bad" : k === "expiry" ? "bg-warn" : "bg-muted");
  return (
    <>
      <ol className="relative hidden gap-2 sm:flex" aria-label="Dòng thời gian">
        <span className="absolute left-[8%] right-[8%] top-[2.05rem] h-0.5 bg-line" aria-hidden />
        {xs.map((d, i) => (
          <li key={i} className="relative flex min-w-0 flex-1 flex-col items-center text-center">
            <span className="text-sm font-bold tabular text-navy">{formatDateOnly(d.date)}</span>
            <span className={cx("relative my-1.5 h-3.5 w-3.5 rounded-full ring-4 ring-card", dot(d.kind))} aria-hidden />
            <span className="text-xs leading-tight">{d.label || DATE_KIND_LABEL[d.kind]}</span>
            <Cite ev={{ ...d.evidence, locator: d.provision ?? d.evidence.locator }} />
          </li>
        ))}
      </ol>
      <ol className="grid gap-2 border-l-2 border-line pl-3 sm:hidden" aria-label="Dòng thời gian">
        {xs.map((d, i) => (
          <li key={i} className="relative text-sm">
            <span className={cx("absolute -left-[1.1rem] top-1 h-3 w-3 rounded-full ring-2 ring-card", dot(d.kind))} aria-hidden />
            <b className="tabular">{formatDateOnly(d.date)}</b> · {d.label || DATE_KIND_LABEL[d.kind]}
            <Cite ev={{ ...d.evidence, locator: d.provision ?? d.evidence.locator }} />
          </li>
        ))}
      </ol>
    </>
  );
}

function BeforeAfter({ rows }: { rows: GlanceOutput["beforeAfter"] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[20rem] text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            <th className="py-1.5 pr-2 font-medium">Nội dung</th>
            <th className="py-1.5 pr-2 font-medium">Trước đây</th>
            <th className="py-1.5 font-medium">Mới</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line/60 align-top last:border-0">
              <td className="py-1.5 pr-2">{r.aspect}<Cite ev={r.evidence} /></td>
              <td className="py-1.5 pr-2 text-muted">{r.before}</td>
              <td className="py-1.5 font-semibold text-ok">{r.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Flow({ steps }: { steps: Claim[] }) {
  return (
    <ol className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-stretch">
      {steps.map((s, i) => (
        <li key={i} className="flex items-center gap-1.5 sm:max-w-[14rem]">
          <span className="flex-1 rounded-lg border border-brand/40 bg-info-bg px-2 py-1.5 text-sm">
            <b className="mr-1 text-brand">{i + 1}.</b>
            <Rich text={s.text} />
            <Cite ev={s.evidence[0]} />
          </span>
          {i < steps.length - 1 && <span className="shrink-0 text-muted" aria-hidden><span className="hidden sm:inline">→</span><span className="sm:hidden">↓</span></span>}
        </li>
      ))}
    </ol>
  );
}

const MM_TONE = ["border-brand/60 text-brand", "border-ok/60 text-ok", "border-warn/60 text-warn", "border-violet-500/60 text-violet-500"];
const MM_LINE = ["var(--color-brand)", "var(--color-ok)", "var(--color-warn)", "rgb(139 92 246)"];
const MM_POS = ["col-start-1 row-start-1", "col-start-3 row-start-1", "col-start-1 row-start-3", "col-start-3 row-start-3"];
const MM_END: [number, number][] = [[20, 18], [80, 18], [20, 82], [80, 82]];

/** Related groups (no direction) → branches without arrowheads. */
function MindMap({ center, groups }: { center: string; groups: GlanceOutput["mindMap"] }) {
  const box = (g: GlanceOutput["mindMap"][number], i: number) => (
    <div className={cx("rounded-xl border-2 bg-card px-3 py-2 text-center", MM_TONE[i])}>
      <div className="text-xs font-bold uppercase tracking-wide">{g.group}</div>
      <ul className="mt-1 text-sm text-ink">
        {g.items.map((t, j) => <li key={j}>{t}</li>)}
      </ul>
    </div>
  );
  return (
    <>
      <div className="relative hidden grid-cols-[1fr_0.8fr_1fr] grid-rows-[auto_auto_auto] gap-x-2 gap-y-4 sm:grid">
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {groups.map((_, i) => <line key={i} x1="50" y1="50" x2={MM_END[i]![0]} y2={MM_END[i]![1]} stroke={MM_LINE[i]} strokeWidth="0.6" vectorEffect="non-scaling-stroke" style={{ strokeWidth: 2 }} />)}
        </svg>
        {groups.map((g, i) => <div key={i} className={cx("relative", MM_POS[i])}>{box(g, i)}</div>)}
        <div className="relative col-start-2 row-start-2 grid place-items-center rounded-xl bg-navy px-2 py-3 text-center text-sm font-bold uppercase text-white">{center}</div>
      </div>
      <div className="grid gap-2 sm:hidden">
        <div className="rounded-xl bg-navy px-3 py-2 text-center text-sm font-bold uppercase text-white">{center}</div>
        {groups.map((g, i) => <div key={i}>{box(g, i)}</div>)}
      </div>
    </>
  );
}

const BAR = ["bg-line", "bg-ok", "bg-brand", "bg-warn", "bg-bad"];
function RoleImpact({ rows }: { rows: GlanceOutput["roleImpact"] }) {
  const xs = [...rows].filter((r) => r.level > 0).sort((a, b) => b.level - a.level);
  if (!xs.length) return <p className="text-sm text-muted">AI đánh giá: không liên quan trực tiếp tới các vai trò của bạn.</p>;
  return (
    <ul className="grid gap-3">
      {xs.map((r) => (
        <li key={r.role}>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="font-medium">{ROLE_LABEL[r.role]}</span>
            <span className="shrink-0 text-xs text-muted">{LEVEL_LABEL[r.level]}</span>
          </div>
          <div className="mt-1 grid grid-cols-5 gap-1" role="img" aria-label={`${LEVEL_LABEL[r.level]} (${r.level}/4)`}>
            {[1, 2, 3, 4, 5].map((n) => <span key={n} className={cx("h-1.5 rounded-full", n <= r.level + 1 ? BAR[r.level] : "bg-line")} />)}
          </div>
          {r.reason && <p className="mt-0.5 text-xs text-muted">{r.reason}</p>}
        </li>
      ))}
    </ul>
  );
}

function Checklist({ itemId, actions }: { itemId: string; actions: GlanceOutput["actions"] }) {
  const key = `eduintel:check:${itemId}`;
  const [done, setDone] = useState<Record<number, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<number, boolean>;
    } catch {
      return {};
    }
  });
  const toggle = (i: number) => {
    const next = { ...done, [i]: !done[i] };
    setDone(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* per-browser convenience only */
    }
  };
  const groups = [
    { title: "Văn bản yêu cầu", xs: actions.map((a, i) => ({ a, i })).filter((x) => x.a.required) },
    { title: "AI gợi ý (không phải yêu cầu của văn bản)", xs: actions.map((a, i) => ({ a, i })).filter((x) => !x.a.required) },
  ].filter((g) => g.xs.length);
  const count = actions.filter((_, i) => done[i]).length;
  return (
    <div className="grid gap-2">
      {groups.map((g) => (
        <div key={g.title}>
          <div className="mb-1 text-xs font-medium text-muted">{g.title}</div>
          <ul className="grid gap-1">
            {g.xs.map(({ a, i }) => (
              <li key={i}>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={!!done[i]} onChange={() => toggle(i)} />
                  <span className={cx("min-w-0", done[i] && "text-muted line-through")}>
                    {a.task}
                    {a.owner && <span className="text-muted"> · {a.owner}</span>}
                    {a.deadline && <b className="text-bad"> · hạn {formatDateOnly(a.deadline)}</b>}
                    <Cite ev={a.evidence} />
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="text-xs text-muted">Hoàn thành {count}/{actions.length} (lưu trên trình duyệt này)</p>
    </div>
  );
}

function Bullets({ xs }: { xs: string[] }) {
  return (
    <ul className="grid gap-1 text-sm">
      {xs.map((t, i) => <li key={i} className="flex gap-2"><span className="text-muted" aria-hidden>+</span><span><Rich text={t} /></span></li>)}
    </ul>
  );
}

export function GlanceAnalysis({ itemId, a }: { itemId: string; a: StoredAnalysis }) {
  const g = a.output.glance!;
  const o = a.output;
  const draft = g.status === "draft" || g.status === "proposal";
  const level2 = o.summary.length || o.changes.length || g.beforeAfter.length || g.keyDates.length || g.process.length || g.mindMap.length;
  const level3 = g.roleImpact.length || g.actions.length || g.rights.length || g.exceptions.length || g.opportunities.length || g.risks.length || g.whatsNext.length || g.research || g.purpose;
  return (
    <div className="grid gap-2.5">
      {/* LEVEL 1 — Quick Glance (10 giây) */}
      <div className="grid gap-3 rounded-xl border border-line bg-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="info">{DOC_TYPE_LABEL[g.docType]}</Badge>
            {g.status !== "official" && <Badge tone={draft ? "warn" : "neutral"}>{DOC_STATUS_LABEL[g.status]}</Badge>}
          </div>
          <span className="flex items-center gap-1 text-xs text-muted"><Clock size={13} aria-hidden /> 10 giây</span>
        </div>
        <p className="text-[15px] leading-snug"><span className="mr-1 text-xs font-bold text-brand">TL;DR</span><Rich text={g.tldr} /></p>
        <MetricCards g={g} changes={o.changes.length} />
        <Actionable a={g.actionable} />
        {g.keywords.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {g.keywords.map((k) => <span key={k} className="rounded-md bg-bg px-2 py-0.5 text-xs">{k}</span>)}
          </div>
        )}
      </div>

      {/* LEVEL 2 — Key Insights (1 phút) */}
      {level2 > 0 && (
        <Level n={2} title="Key Insights" time="1 phút" open>
          {o.summary.length > 0 && <Section icon={<Target size={15} />} title="Trọng tâm"><ClaimList items={o.summary} /></Section>}
          {o.changes.length > 0 && <Section icon={<Sparkles size={15} />} title="Điểm mới"><ClaimList items={o.changes} /></Section>}
          {g.beforeAfter.length > 0 && <Section icon={<GitCompareArrows size={15} />} title="Trước & Sau"><BeforeAfter rows={g.beforeAfter} /></Section>}
          {g.keyDates.length > 0 && <Section icon={<CalendarClock size={15} />} title="Các mốc thời gian"><Timeline dates={g.keyDates} /></Section>}
          {g.keyFigures.length > 2 && (
            <Section icon={<Target size={15} />} title="Số liệu khác">
              <ul className="grid gap-1 text-sm">{g.keyFigures.slice(2).map((f, i) => <li key={i}><b className="text-brand">{f.value}</b> {f.label}<Cite ev={f.evidence} /></li>)}</ul>
            </Section>
          )}
          {g.process.length > 0 && <Section icon={<ListChecks size={15} />} title="Quy trình thực hiện"><Flow steps={g.process} /></Section>}
          {g.mindMap.length > 0 && (
            <Section icon={<Compass size={15} />} title="Sơ đồ nội dung" note="AI nhóm nội dung">
              <MindMap center={g.keywords[0] ?? DOC_TYPE_LABEL[g.docType]} groups={g.mindMap} />
            </Section>
          )}
        </Level>
      )}

      {/* LEVEL 3 — Deep Analysis (3–5 phút) */}
      {level3 && (
        <Level n={3} title="Deep Analysis" time="3–5 phút">
          {g.purpose && <Section icon={<Target size={15} />} title="Mục đích"><p className="text-sm"><Rich text={g.purpose} /></p></Section>}
          {g.roleImpact.length > 0 && (
            <Section icon={<Target size={15} />} title="Tác động tới bạn" note="nhận định của AI, không phải kết luận chính thức">
              <RoleImpact rows={g.roleImpact} />
            </Section>
          )}
          {g.actions.length > 0 && <Section icon={<CheckSquare size={15} />} title="Việc cần làm"><Checklist itemId={itemId} actions={g.actions} /></Section>}
          {g.rights.length > 0 && <Section icon={<BookOpen size={15} />} title="Quyền lợi · Nghĩa vụ"><ClaimList items={g.rights} /></Section>}
          {g.exceptions.length > 0 && <Section icon={<TriangleAlert size={15} />} title="Ngoại lệ · Chuyển tiếp"><ClaimList items={g.exceptions} /></Section>}
          {(g.opportunities.length > 0 || g.risks.length > 0) && (
            <div className="grid gap-3 sm:grid-cols-2">
              {g.opportunities.length > 0 && <Section icon={<Lightbulb size={15} />} title="Cơ hội" note="AI"><Bullets xs={g.opportunities} /></Section>}
              {g.risks.length > 0 && <Section icon={<TriangleAlert size={15} />} title="Rủi ro" note="AI"><Bullets xs={g.risks} /></Section>}
            </div>
          )}
          {g.whatsNext.length > 0 && <Section icon={<Compass size={15} />} title="Cần theo dõi tiếp"><Bullets xs={g.whatsNext} /></Section>}
          {g.research && (
            <Section icon={<BookOpen size={15} />} title="Nghiên cứu">
              <dl className="grid gap-1 text-sm">
                {(
                  [
                    ["Vấn đề", g.research.problem],
                    ["Khoảng trống", g.research.gap],
                    ["Phương pháp", g.research.method],
                    ["Mẫu", g.research.participants],
                    ["Hạn chế", g.research.limitations],
                    ["Ứng dụng giảng dạy", g.research.applications],
                  ] as const
                )
                  .filter(([, v]) => v)
                  .map(([k, v]) => <div key={k}><dt className="inline font-medium">{k}: </dt><dd className="inline">{v}</dd></div>)}
              </dl>
              {g.research.findings.length > 0 && <Bullets xs={g.research.findings} />}
            </Section>
          )}
        </Level>
      )}

      <p className="text-xs text-muted">
        {a.quoteCheck === "not_verifiable_pdf" ? "AI đọc từ PDF — trích dẫn chưa đối chiếu tự động, hãy kiểm tra trong văn bản. " : "Mọi số liệu, mốc thời gian và yêu cầu đều đã đối chiếu nguyên văn với nguồn (bấm “trích” để xem). "}
        {o.insufficientEvidence && `Đã lược ${a.droppedClaims ?? 0} ý không kiểm chứng được. `}
        Phân tích lúc {formatVnDateTime(a.createdAt)} · {a.model}
      </p>
    </div>
  );
}
