/**
 * Năm học: documents are kept by school year (from August 1 to July 31), the rhythm of training,
 * exams, emulation and workload declarations at the university.
 */
export const SCHOOL_YEAR_START_MONTH = 8;

/** "2026-11-26" → "2026-2027"; "2027-03-01" → "2026-2027". */
export function schoolYearOf(dateIso: string): string {
  const y = Number(dateIso.slice(0, 4));
  const m = Number(dateIso.slice(5, 7));
  const start = m >= SCHOOL_YEAR_START_MONTH ? y : y - 1;
  return `${start}-${start + 1}`;
}

export const schoolYearLabel = (sy: string): string => `Năm học ${sy.replace("-", "–")}`;
export const SCHOOL_YEAR_RE = /^\d{4}-\d{4}$/;

/** School years from `firstStart` (e.g. 2025 → "2025-2026") up to the one containing `todayIso`, newest first. */
export function schoolYearsUntil(todayIso: string, firstStart: number): string[] {
  const cur = Number(schoolYearOf(todayIso).slice(0, 4));
  const out: string[] = [];
  for (let y = cur; y >= Math.min(firstStart, cur); y--) out.push(`${y}-${y + 1}`);
  return out;
}
