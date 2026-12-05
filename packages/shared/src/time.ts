/**
 * Time handling rules (see docs/ARCHITECTURE.md §Time):
 * - Instants are stored as UTC ISO-8601 strings ("2026-11-29T01:30:00.000Z").
 * - Legal dates (issued/effective/expiry) are date-only strings "YYYY-MM-DD",
 *   interpreted as calendar days in Asia/Ho_Chi_Minh. They are never converted
 *   through Date objects in local time, so they cannot shift across midnight.
 * - Display: DD/MM/YYYY HH:mm:ss (UTC+7).
 */

export const VN_TZ = "Asia/Ho_Chi_Minh";
/** Vietnam has no DST; the offset is fixed at +07:00. */
export const VN_OFFSET_MINUTES = 7 * 60;

export type IsoInstant = string;
export type DateOnly = string; // YYYY-MM-DD

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDateOnly(s: unknown): s is DateOnly {
  if (typeof s !== "string") return false;
  const m = DATE_ONLY_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo);
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** Calendar parts of an instant as seen in Vietnam. */
export function vnParts(instant: IsoInstant | Date) {
  const t = (typeof instant === "string" ? Date.parse(instant) : instant.getTime()) + VN_OFFSET_MINUTES * 60_000;
  const d = new Date(t);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  };
}

/** The Vietnamese calendar date (YYYY-MM-DD) on which an instant falls. */
export function vnDateOf(instant: IsoInstant | Date): DateOnly {
  const p = vnParts(instant);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** "DD/MM/YYYY HH:mm:ss (UTC+7)" — or "Chưa có" for null. */
export function formatVnDateTime(instant: IsoInstant | null | undefined, opts: { suffix?: boolean } = {}): string {
  if (!instant) return "Chưa có";
  const ms = Date.parse(instant);
  if (Number.isNaN(ms)) return "Không hợp lệ";
  const p = vnParts(instant);
  // Owner's preference: compact "dd/mm/yyyy HH:mm" — the whole app is in Vietnam time, so no
  // seconds and no "(UTC+7)" suffix (opts kept for call-site compatibility).
  void opts;
  return `${pad(p.day)}/${pad(p.month)}/${p.year} ${pad(p.hour)}:${pad(p.minute)}`;
}

/** "DD/MM/YYYY" for a date-only legal date. */
export function formatDateOnly(d: DateOnly | null | undefined): string {
  if (!d) return "Chưa rõ";
  const m = DATE_ONLY_RE.exec(d);
  if (!m) return "Không hợp lệ";
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/** Midnight (00:00 Vietnam time) of a date-only value, as a UTC instant. */
export function vnMidnightUtc(d: DateOnly): IsoInstant {
  const m = DATE_ONLY_RE.exec(d);
  if (!m) throw new Error(`invalid date-only: ${d}`);
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - VN_OFFSET_MINUTES * 60_000;
  return new Date(ms).toISOString();
}

/** Add whole days to a date-only value (calendar arithmetic, timezone-free). */
export function addDays(d: DateOnly, days: number): DateOnly {
  const m = DATE_ONLY_RE.exec(d);
  if (!m) throw new Error(`invalid date-only: ${d}`);
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** b − a in whole calendar days. */
export function diffDays(a: DateOnly, b: DateOnly): number {
  const pa = DATE_ONLY_RE.exec(a);
  const pb = DATE_ONLY_RE.exec(b);
  if (!pa || !pb) throw new Error("invalid date-only");
  const ta = Date.UTC(Number(pa[1]), Number(pa[2]) - 1, Number(pa[3]));
  const tb = Date.UTC(Number(pb[1]), Number(pb[2]) - 1, Number(pb[3]));
  return Math.round((tb - ta) / 86_400_000);
}

/** Vietnamese relative time: "3 phút trước", "sau 2 giờ". */
export function relativeVi(instant: IsoInstant | null | undefined, now: Date = new Date()): string {
  if (!instant) return "chưa có";
  const ms = Date.parse(instant);
  if (Number.isNaN(ms)) return "không hợp lệ";
  const diff = ms - now.getTime();
  const abs = Math.abs(diff);
  const future = diff > 0;
  const fmt = (n: number, unit: string) => (future ? `sau ${n} ${unit}` : `${n} ${unit} trước`);
  if (abs < 45_000) return future ? "trong giây lát" : "vừa xong";
  if (abs < 3_600_000) return fmt(Math.round(abs / 60_000), "phút");
  if (abs < 86_400_000) return fmt(Math.round(abs / 3_600_000), "giờ");
  if (abs < 30 * 86_400_000) return fmt(Math.round(abs / 86_400_000), "ngày");
  if (abs < 365 * 86_400_000) return fmt(Math.round(abs / (30 * 86_400_000)), "tháng");
  return fmt(Math.round(abs / (365 * 86_400_000)), "năm");
}

/** Build a UTC instant from wall-clock parts in Vietnam time. */
export function vnWallToUtc(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): IsoInstant {
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s) - VN_OFFSET_MINUTES * 60_000).toISOString();
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/**
 * Parse publication dates seen in Vietnamese feeds. Returns a UTC instant or null
 * (never a guess). Verified formats (live, 2026-11-29):
 *  - RFC 822 with 2-digit year:  "Sun, 29 Nov 26 07:45:00 +0700"   (Thanh Niên)
 *  - US-style local VN time:     "11/29/2026 8:30:00 AM"           (Tuổi Trẻ, no zone ⇒ UTC+7)
 *  - ISO 8601:                   "2026-11-29T07:45:00+07:00"       (Atom)
 *  - "GMT+7" suffix:             "Sun, 29 Nov 2026 11:59:36 GMT+7" (Công báo)
 */
export function parseFeedDate(raw: string | null | undefined): IsoInstant | null {
  if (!raw) return null;
  // Normalise narrow no-break spaces etc. that appear before AM/PM.
  const s = raw.replace(/[   ]/g, " ").trim();
  if (!s) return null;

  // ISO 8601 with explicit zone
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }

  // "YYYY-MM-DD HH:mm[:ss]" without zone (Báo Đồng Nai) → Vietnam local
  let n = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (n) return vnWallToUtc(Number(n[1]), Number(n[2]), Number(n[3]), Number(n[4]), Number(n[5]), Number(n[6] ?? 0));

  // US-style M/D/YYYY h:mm[:ss] AM|PM, no zone → Vietnam local
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(s);
  if (m) {
    let h = Number(m[4]);
    const ap = m[7]?.toUpperCase();
    if (ap === "PM" && h < 12) h += 12;
    if (ap === "AM" && h === 12) h = 0;
    const mo = Number(m[1]);
    const d = Number(m[2]);
    if (mo > 12 || d > 31) return null;
    return vnWallToUtc(Number(m[3]), mo, d, h, Number(m[5]), Number(m[6] ?? 0));
  }

  // RFC 822 / 1123, optional weekday, 2- or 4-digit year, numeric or GMT±H zone
  m = /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{2}|\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(?:(GMT|UTC|Z)?\s*([+-]\d{1,2}(?::?\d{2})?)?)?$/.exec(s);
  if (m) {
    const mon = MONTHS[m[2]!.toLowerCase()];
    if (!mon) return null;
    let y = Number(m[3]);
    if (m[3]!.length === 2) y += 2000;
    let offsetMin = 0;
    if (m[8]) {
      const z = m[8];
      const sign = z.startsWith("-") ? -1 : 1;
      const digits = z.slice(1).replace(":", "");
      const hh = digits.length <= 2 ? Number(digits) : Number(digits.slice(0, digits.length - 2));
      const mm = digits.length <= 2 ? 0 : Number(digits.slice(-2));
      offsetMin = sign * (hh * 60 + mm);
    } else if (!m[7]) {
      // No zone at all: treat as Vietnam local (all seeded sources are Vietnamese).
      offsetMin = VN_OFFSET_MINUTES;
    }
    const ms = Date.UTC(y, mon - 1, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)) - offsetMin * 60_000;
    return new Date(ms).toISOString();
  }

  return null;
}

/** Vietnamese "dd/mm/yyyy" or "yyyy-mm-dd" → DateOnly, else null. */
export function parseVnDateOnly(raw: string | null | undefined): DateOnly | null {
  if (!raw) return null;
  const s = raw.trim();
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) {
    const v = `${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
    return isDateOnly(v) ? v : null;
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    const v = `${m[1]}-${pad(Number(m[2]))}-${pad(Number(m[3]))}`;
    return isDateOnly(v) ? v : null;
  }
  return null;
}
