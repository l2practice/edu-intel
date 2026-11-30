import { type BriefItem, type BriefSection, boldSegments, DOC_STATUS_LABEL, DOC_TYPE_LABEL, formatDateOnly, formatVnDateTime, type GlanceOutput } from "@eduintel/shared";
import { useState } from "react";
import { Badge, cx } from "./ui";

export interface StoredAnalysis {
  output: { glance?: GlanceOutput | null; summary: { text: string }[]; insufficientEvidence: boolean };
  model: string;
  createdAt: string;
  quoteCheck?: string;
  droppedClaims?: number;
}

/** "**x**" → <strong>x</strong>, rendered as React text (never HTML). */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {boldSegments(text).map((s, i) => (s.bold ? <strong key={i} className="font-semibold">{s.text}</strong> : <span key={i}>{s.text}</span>))}
    </>
  );
}

/** Small "trích" toggle showing the verbatim quote behind a line. */
function Cite({ i }: { i: BriefItem }) {
  const [open, setOpen] = useState(false);
  if (!i.quote) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)} className="relative z-10 ml-2 inline-flex min-h-8 items-center rounded-full bg-info-bg px-3 text-xs font-semibold text-brand hover:underline" aria-expanded={open}>
        {i.locator || "trích"}
      </button>
      {open && <span className="mt-1 block rounded border-l-2 border-brand/50 bg-bg px-2 py-1 text-xs italic text-muted">“{i.quote}”</span>}
    </>
  );
}

function Line({ i }: { i: BriefItem }) {
  return (
    <>
      <Rich text={i.text} />
      <Cite i={i} />
    </>
  );
}

function Bullets({ items }: { items: BriefItem[] }) {
  return (
    <ul className="grid gap-1">
      {items.map((i, k) => (
        <li key={k} className="flex gap-2">
          <span className="mt-[0.45rem] h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-hidden />
          <span className="min-w-0">{i.label && <b>{i.label}: </b>}<Line i={i} /></span>
        </li>
      ))}
    </ul>
  );
}

function Table({ items }: { items: BriefItem[] }) {
  const compare = items.some((i) => i.before);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        {compare && (
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="py-1 pr-2 font-medium">Nội dung</th>
              <th className="py-1 pr-2 font-medium">Trước đây</th>
              <th className="py-1 font-medium">Mới</th>
            </tr>
          </thead>
        )}
        <tbody>
          {items.map((i, k) => (
            <tr key={k} className="border-b border-line/60 align-top last:border-0">
              <td className="py-1 pr-2 font-medium">{i.label ?? ""}</td>
              {compare && <td className="py-1 pr-2 text-muted">{i.before ?? ""}</td>}
              <td className={cx("py-1", compare && "font-medium text-ok")}><Line i={i} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Timeline({ items }: { items: BriefItem[] }) {
  const xs = [...items].sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9"));
  return (
    <ol className="grid gap-1.5 border-l-2 border-line pl-3">
      {xs.map((i, k) => (
        <li key={k} className="relative">
          <span className="absolute -left-[1.08rem] top-[0.4rem] h-2.5 w-2.5 rounded-full bg-brand ring-2 ring-card" aria-hidden />
          {i.date && <b className="tabular">{formatDateOnly(i.date)} · </b>}
          {i.label && <span>{i.label}: </span>}
          <Line i={i} />
        </li>
      ))}
    </ol>
  );
}

function Steps({ items }: { items: BriefItem[] }) {
  return (
    <ol className="flex flex-wrap items-center gap-1.5">
      {items.map((i, k) => (
        <li key={k} className="flex items-center gap-1.5">
          <span className="rounded-md border border-line bg-bg px-2 py-1"><b className="mr-1 text-brand">{k + 1}</b><Line i={i} /></span>
          {k < items.length - 1 && <span className="text-muted" aria-hidden>→</span>}
        </li>
      ))}
    </ol>
  );
}

function Metrics({ items }: { items: BriefItem[] }) {
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      {items.map((i, k) => (
        <div key={k} className="rounded-lg bg-bg px-2 py-2 text-center">
          <div className="text-base font-bold tabular text-brand">{i.value ?? ""}</div>
          <div className="text-xs text-muted"><Line i={i} /></div>
        </div>
      ))}
    </div>
  );
}

function Checklist({ itemId, title, items }: { itemId: string; title: string; items: BriefItem[] }) {
  const key = `eduintel:check:${itemId}:${title}`;
  const [done, setDone] = useState<Record<number, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<number, boolean>;
    } catch {
      return {};
    }
  });
  const toggle = (k: number) => {
    const next = { ...done, [k]: !done[k] };
    setDone(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* per-browser convenience only */
    }
  };
  return (
    <ul className="grid gap-1">
      {items.map((i, k) => (
        <li key={k}>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={!!done[k]} onChange={() => toggle(k)} />
            <span className={cx("min-w-0", done[k] && "text-muted line-through")}>
              <Line i={i} />
              {i.label && <span className="text-muted"> · {i.label}</span>}
              {i.date && <b className="text-bad"> · hạn {formatDateOnly(i.date)}</b>}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

function Groups({ items }: { items: BriefItem[] }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-2">
      {items.map((i, k) => (
        <div key={k} className="rounded-lg border border-line px-2 py-1.5">
          {i.label && <div className="text-xs font-semibold uppercase tracking-wide text-brand">{i.label}</div>}
          <Line i={i} />
        </div>
      ))}
    </div>
  );
}

function Section({ itemId, s }: { itemId: string; s: BriefSection }) {
  const body =
    s.form === "table" ? <Table items={s.items} />
    : s.form === "timeline" ? <Timeline items={s.items} />
    : s.form === "steps" ? <Steps items={s.items} />
    : s.form === "metrics" ? <Metrics items={s.items} />
    : s.form === "checklist" ? <Checklist itemId={itemId} title={s.title} items={s.items} />
    : s.form === "groups" ? <Groups items={s.items} />
    : <Bullets items={s.items} />;
  return (
    <section>
      <h4 className="mb-1 text-sm font-semibold text-navy">{s.title}</h4>
      {body}
    </section>
  );
}

export function GlanceAnalysis({ itemId, a }: { itemId: string; a: StoredAnalysis }) {
  const g = a.output.glance!;
  return (
    <div className="grid gap-4 text-sm leading-relaxed">
      <div className="flex flex-wrap gap-1.5">
        <Badge tone="info">{DOC_TYPE_LABEL[g.docType]}</Badge>
        {g.status !== "official" && <Badge tone={g.status === "unknown" ? "neutral" : "warn"}>{DOC_STATUS_LABEL[g.status]}</Badge>}
      </div>
      <p className="rounded-2xl border border-brand/15 bg-info-bg px-4 py-3 text-base leading-relaxed text-navy"><b className="mr-1 text-brand">TL;DR</b><Rich text={g.tldr} /></p>
      {g.sections.map((s, k) => <Section key={k} itemId={itemId} s={s} />)}
      <p className="text-xs text-muted">
        {a.quoteCheck === "not_verifiable_pdf" ? "AI đọc từ PDF — trích dẫn chưa đối chiếu tự động. " : "Ngày, số liệu và yêu cầu đã đối chiếu nguyên văn với nguồn (bấm “trích”). "}
        Dòng “AI: …” là nhận định của AI. {formatVnDateTime(a.createdAt)} · {a.model}
      </p>
    </div>
  );
}
