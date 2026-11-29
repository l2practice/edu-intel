import { foldVi } from "./html";
import type { LegalIdentity } from "./schemas";
import { type DateOnly, diffDays } from "./time";

/** Vietnamese legal document type codes (ký hiệu loại văn bản). */
export const DOC_TYPE_CODES: Record<string, string> = {
  L: "Luật",
  QH: "Luật / Nghị quyết Quốc hội",
  "NQ": "Nghị quyết",
  "NĐ": "Nghị định",
  "QĐ": "Quyết định",
  "TT": "Thông tư",
  "TTLT": "Thông tư liên tịch",
  "CT": "Chỉ thị",
  "KH": "Kế hoạch",
  "CV": "Công văn",
  "HD": "Hướng dẫn",
  "TB": "Thông báo",
  "PL": "Pháp lệnh",
  "CĐ": "Công điện",
};

export const ISSUER_CODES: Record<string, string> = {
  "BGDĐT": "Bộ Giáo dục và Đào tạo",
  "BNV": "Bộ Nội vụ",
  "BTC": "Bộ Tài chính",
  "BKHCN": "Bộ Khoa học và Công nghệ",
  "CP": "Chính phủ",
  "TTg": "Thủ tướng Chính phủ",
  "QH15": "Quốc hội khóa XV",
  "QH16": "Quốc hội khóa XVI",
  "UBND": "Ủy ban nhân dân",
  "HĐND": "Hội đồng nhân dân",
  "UBTVQH15": "Ủy ban Thường vụ Quốc hội",
};

export interface ParsedDocNumber {
  number: string; // normalised "83/2026/TT-BGDĐT"
  seq: string; // "83"
  year: number | null;
  docTypeCode: string | null; // "TT"
  issuerCode: string | null; // "BGDĐT"
}

/**
 * Parse a Vietnamese document number ("số ký hiệu"):
 *   83/2026/TT-BGDĐT, 123/2025/NĐ-CP, 15/QĐ-UBND, 04/2026/QH15, 1234/BGDĐT-GDĐH
 * Returns null when the pattern is not recognised (never guesses).
 */
export function parseDocNumber(raw: string | null | undefined): ParsedDocNumber | null {
  if (!raw) return null;
  const s = raw
    .normalize("NFC")
    .replace(/^(số|ký hiệu)\s*:?\s*/i, "")
    .replace(/\s+/g, "")
    .replace(/[–—]/g, "-")
    .trim();
  const m = /^(\d{1,6}[a-zA-Z]?)\/(?:(\d{4})\/)?([A-Za-zĐđ0-9]+)(?:-([A-Za-zĐđ0-9]+(?:-[A-Za-zĐđ0-9]+)*))?$/.exec(s);
  if (!m) return null;
  const seq = m[1]!;
  const year = m[2] ? Number(m[2]) : null;
  let typeCode: string | null = m[3]!.toUpperCase().replace("Đ", "Đ");
  let issuer: string | null = m[4] ?? null;
  // Forms like "1234/BGDĐT-GDĐH" (công văn): first segment is the issuer, no type code.
  if (!(typeCode in DOC_TYPE_CODES) && !/^QH\d+$/.test(typeCode)) {
    issuer = issuer ? `${m[3]}-${issuer}` : m[3]!;
    typeCode = null;
  }
  if (typeCode && /^QH\d+$/.test(typeCode)) {
    issuer = typeCode;
    typeCode = "QH";
  }
  const number = `${seq}/${year ? `${year}/` : ""}${typeCode ?? ""}${typeCode && issuer ? "-" : ""}${issuer ?? ""}`;
  return { number, seq, year, docTypeCode: typeCode, issuerCode: issuer };
}

export function docTypeName(code: string | null): string | null {
  if (!code) return null;
  return DOC_TYPE_CODES[code] ?? null;
}

export function issuerName(code: string | null): string | null {
  if (!code) return null;
  if (ISSUER_CODES[code]) return ISSUER_CODES[code]!;
  const first = code.split("-")[0]!;
  return ISSUER_CODES[first] ?? null;
}

/**
 * Legal identity key: issuer + number + type + issued date. Two documents with the same
 * number but different issued dates (e.g. re-numbered corrections) are NOT merged, and an
 * amending document always has its own number, so amendments are never treated as duplicates.
 */
export function legalIdentityKey(id: Pick<LegalIdentity, "issuerCode" | "number" | "docTypeCode" | "issuedDate">): string | null {
  if (!id.number) return null;
  return foldVi(["legal", id.issuerCode ?? "?", id.number, id.docTypeCode ?? "?", id.issuedDate ?? "?"].join("|"));
}

/**
 * Status derived ONLY from dates that have evidence. Without an evidenced effective date the
 * status is "unknown" — we never infer effectiveness from the issued date, and we never
 * conclude expiry/repeal automatically (that needs a cited repealing document + owner review).
 */
export function deriveLegalStatus(input: {
  effectiveDate: DateOnly | null;
  effectiveDateEvidenced: boolean;
  today: DateOnly;
}): "future_effective" | "active" | "unknown" {
  if (!input.effectiveDate || !input.effectiveDateEvidenced) return "unknown";
  return diffDays(input.today, input.effectiveDate) > 0 ? "future_effective" : "active";
}
