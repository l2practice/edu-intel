import { docTimeliness } from "./docRegister";
import type { Item, LegalEvent, PrivateDocument, Task } from "./schemas";
import { TOPICS } from "./relevance";
import { addDays, type DateOnly, diffDays, vnDateOf } from "./time";

/**
 * "Tổng hợp" — deterministic statistics over what is already stored. No AI, no estimates:
 * every number is a count of stored records, so it can be checked by opening the list.
 */
export type StatsRange = "week" | "month" | "school_year";

export interface Period {
  range: StatsRange;
  from: DateOnly; // inclusive
  to: DateOnly; // inclusive (today, or the period's last day)
  prevFrom: DateOnly;
  prevTo: DateOnly;
  label: string;
}

const dow = (d: DateOnly) => new Date(`${d}T00:00:00Z`).getUTCDay(); // 0 = Sunday
const fmt = (d: DateOnly) => d.split("-").reverse().join("/");

/** Week = Monday..Sunday; month = calendar month; school year = 1 Aug..31 Jul (DNU). Bounds in VN dates. */
export function periodOf(today: DateOnly, range: StatsRange): Period {
  if (range === "week") {
    const from = addDays(today, -((dow(today) + 6) % 7));
    return { range, from, to: addDays(from, 6), prevFrom: addDays(from, -7), prevTo: addDays(from, -1), label: `Tuần ${fmt(from)} – ${fmt(addDays(from, 6))}` };
  }
  const [y, m] = today.split("-").map(Number) as [number, number];
  if (range === "month") {
    const from = `${y}-${String(m).padStart(2, "0")}-01`;
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
    const prevFrom = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
    return { range, from, to: addDays(next, -1), prevFrom, prevTo: addDays(from, -1), label: `Tháng ${m}/${y}` };
  }
  const start = m >= 8 ? y : y - 1;
  return { range, from: `${start}-08-01`, to: `${start + 1}-07-31`, prevFrom: `${start - 1}-08-01`, prevTo: `${start}-07-31`, label: `Năm học ${start}-${start + 1}` };
}

export interface Count { key: string; n: number }
export interface StatsInput {
  today: DateOnly;
  period: Period;
  docs: PrivateDocument[];
  /** Documents marked "đã xử lý" (doneAt) since the previous period, whenever they were received. */
  handled?: PrivateDocument[];
  tasks: Task[];
  items: Item[];
  events: LegalEvent[];
  sourceName: (id: string) => string;
}

export interface Stats {
  period: Period;
  docs: { total: number; prevTotal: number; done: number; reference: number; withDeadline: number; byGroup: Count[]; byIssuer: Count[]; byKind: Count[] };
  /** Đánh giá tiến độ: documents handled in the period (by the day they were marked), against their deadline. */
  handling: { handled: number; onTime: number; late: number; avgLateDays: number | null; onTimeRate: number | null };
  deadlines: { overdue: number; dueToday: number; next7: number; doneInPeriod: number; dueInPeriod: number; completionRate: number | null; upcoming: { id: string; title: string; dueDate: DateOnly; daysLeft: number; priority: Task["priority"] }[] };
  items: { total: number; prevTotal: number; byKind: Count[]; byRegion: Count[]; bySource: Count[]; topics: Count[] };
  legal: { effectiveNext30: number; endingNext30: number };
  /** Per day (week/month) or per month (school year) — docs and collected items. */
  series: { key: string; label: string; docs: number; items: number }[];
}

const docDate = (d: PrivateDocument): DateOnly => d.receivedDate ?? vnDateOf(d.createdAt);
// Items are counted on the day they were collected (what the app actually gathered that day).
const itemDate = (i: Item): DateOnly => vnDateOf(i.collectedAt);
const inside = (d: DateOnly, from: DateOnly, to: DateOnly) => d >= from && d <= to;
const OPEN = new Set<Task["status"]>(["todo", "in_progress"]);

export function tally(keys: (string | null | undefined)[], top = 8, other = "Khác"): Count[] {
  const m = new Map<string, number>();
  for (const k of keys) {
    const key = k?.trim() || other;
    m.set(key, (m.get(key) ?? 0) + 1);
  }
  const all = [...m].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key, "vi"));
  if (all.length <= top) return all;
  const rest = all.slice(top - 1).reduce((s, c) => s + c.n, 0);
  return [...all.slice(0, top - 1), { key: `${other} (${all.length - top + 1} mục)`, n: rest }];
}

const KIND_LABEL: Record<Item["kind"], string> = { news: "Tin giáo dục", legal: "Văn bản pháp luật", university_notice: "Thông báo các trường", dnu_document: "Công văn DNU" };
const REGION_LABEL: Record<string, string> = { national: "Toàn quốc", dong_nai: "Đồng Nai", south: "Phía Nam", mekong: "ĐBSCL", other: "Khác" };
const TOPIC_LABEL: Record<string, string> = {
  ...Object.fromEntries(TOPICS.map((t) => [t.id, t.label])),
  adm: "Tuyển sinh", adm_bachelor: "Tuyển sinh đại học", adm_master: "Tuyển sinh thạc sĩ", adm_doctor: "Tuyển sinh tiến sĩ", adm_english: "Tuyển sinh SP Anh / NN Anh",
};
export const topicLabel = (id: string) => TOPIC_LABEL[id] ?? id;
const EFFECTIVE = new Set(["effective", "provision_effective"]);
const ENDING = new Set(["expiry", "repeal", "replacement"]);

export function buildStats(x: StatsInput): Stats {
  const { period: p, today } = x;
  const live = x.docs.filter((d) => !d.archived);
  const docs = live.filter((d) => inside(docDate(d), p.from, p.to));
  const prevDocs = live.filter((d) => inside(docDate(d), p.prevFrom, p.prevTo));
  const items = x.items.filter((i) => inside(itemDate(i), p.from, p.to));
  const prevItems = x.items.filter((i) => inside(itemDate(i), p.prevFrom, p.prevTo));

  const open = x.tasks.filter((t) => OPEN.has(t.status) && t.dueDate);
  const duePeriod = x.tasks.filter((t) => t.dueDate && inside(t.dueDate, p.from, p.to) && t.dueDate <= today && (OPEN.has(t.status) || t.status === "done"));
  const doneDue = duePeriod.filter((t) => t.status === "done");
  const upcoming = open
    .filter((t) => t.dueDate! >= today && t.dueDate! <= addDays(today, 14))
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
    .slice(0, 10)
    .map((t) => ({ id: t.id, title: t.title, dueDate: t.dueDate!, daysLeft: diffDays(today, t.dueDate!), priority: t.priority }));

  const evLive = x.events.filter((e) => e.verification !== "rejected" && e.date >= today && e.date <= addDays(today, 30));

  // Series buckets: days for week/month, months for the school year; only up to today.
  const series: Stats["series"] = [];
  if (p.range === "school_year") {
    for (let i = 0; i < 12; i++) {
      const [y, m] = p.from.split("-").map(Number) as [number, number];
      const mm = ((m - 1 + i) % 12) + 1;
      const yy = y + Math.floor((m - 1 + i) / 12);
      const key = `${yy}-${String(mm).padStart(2, "0")}`;
      if (`${key}-01` > today) break;
      series.push({ key, label: `T${mm}`, docs: docs.filter((d) => docDate(d).startsWith(key)).length, items: items.filter((i) => itemDate(i).startsWith(key)).length });
    }
  } else {
    for (let d = p.from; d <= p.to && d <= today; d = addDays(d, 1)) {
      series.push({ key: d, label: p.range === "week" ? ["CN", "T2", "T3", "T4", "T5", "T6", "T7"][dow(d)]! : d.slice(8), docs: docs.filter((x) => docDate(x) === d).length, items: items.filter((i) => itemDate(i) === d).length });
    }
  }

  return {
    period: p,
    docs: {
      total: docs.length,
      prevTotal: prevDocs.length,
      done: docs.filter((d) => d.done).length,
      reference: docs.filter((d) => !d.done && d.reference).length,
      withDeadline: docs.filter((d) => d.deadline).length,
      byGroup: tally(docs.map((d) => d.category), 8, "Chưa phân loại"),
      byIssuer: tally(docs.map((d) => d.issuer ?? d.textRead?.fields.issuer ?? d.unit), 8, "Chưa rõ nơi ban hành"),
      byKind: tally(docs.map((d) => d.extraction?.kind ?? d.textRead?.kind), 6, "Chưa rõ loại"),
    },
    handling: (() => {
      const h = (x.handled ?? x.docs).filter((d) => !d.archived && d.done && d.doneAt && inside(vnDateOf(d.doneAt), p.from, p.to));
      const rated = h.map(docTimeliness).filter((t): t is NonNullable<typeof t> => !!t);
      const late = rated.filter((t) => !t.onTime);
      return {
        handled: h.length,
        onTime: rated.length - late.length,
        late: late.length,
        avgLateDays: late.length ? Math.round((late.reduce((a, t) => a + t.lateDays, 0) / late.length) * 10) / 10 : null,
        onTimeRate: rated.length ? Math.round(((rated.length - late.length) / rated.length) * 100) : null,
      };
    })(),
    deadlines: {
      overdue: open.filter((t) => t.dueDate! < today).length,
      dueToday: open.filter((t) => t.dueDate === today).length,
      next7: open.filter((t) => t.dueDate! > today && t.dueDate! <= addDays(today, 7)).length,
      doneInPeriod: doneDue.length,
      dueInPeriod: duePeriod.length,
      completionRate: duePeriod.length ? Math.round((doneDue.length / duePeriod.length) * 100) : null,
      upcoming,
    },
    items: {
      total: items.length,
      prevTotal: prevItems.length,
      byKind: tally(items.map((i) => KIND_LABEL[i.kind])),
      byRegion: tally(items.map((i) => REGION_LABEL[i.region] ?? i.region)),
      bySource: tally(items.map((i) => x.sourceName(i.sourceId)), 8),
      topics: tally(items.flatMap((i) => i.topics.map(topicLabel)), 10).filter((c) => !c.key.startsWith("Khác")),
    },
    legal: { effectiveNext30: evLive.filter((e) => EFFECTIVE.has(e.type)).length, endingNext30: evLive.filter((e) => ENDING.has(e.type)).length },
    series,
  };
}

/** The date that anchors the period `offset` steps back from today (0 = current, -1 = previous…). */
export function anchorFor(today: DateOnly, range: StatsRange, offset: number): DateOnly {
  if (!offset) return today;
  if (range === "week") return addDays(today, 7 * offset);
  const [y, m] = today.split("-").map(Number) as [number, number];
  if (range === "month") {
    const k = y * 12 + (m - 1) + offset;
    return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}-01`;
  }
  return `${y + offset}-${String(m).padStart(2, "0")}-01`;
}
