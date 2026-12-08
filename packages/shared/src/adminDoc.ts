/**
 * Read the formal parts of a Vietnamese administrative document (thể thức theo NĐ 30/2020/NĐ-CP)
 * from OCR text, without AI: issuing body, number, place and date, document type and subject,
 * signer, and deadlines written in the text. Ported from the owner's DocConverter (l2practice/scans,
 * nd30.js `analyze`), reworked for plain text lines.
 *
 * Everything returned is a suggestion read by machine; the app fills only empty fields and marks
 * them "đọc tự động — cần kiểm tra".
 */

const strip = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toUpperCase();
const upperVN = (t: string): boolean => {
  const l = t.replace(/[^\p{L}]/gu, "");
  return l.length >= 2 && l === l.toUpperCase() && l !== l.toLowerCase();
};

const TYPE_NAME: Record<string, string> = {
  "QUYET DINH": "Quyết định", "NGHI QUYET": "Nghị quyết", "CHI THI": "Chỉ thị", "THONG BAO": "Thông báo", "BAO CAO": "Báo cáo", "BIEN BAN": "Biên bản",
  "TO TRINH": "Tờ trình", "KE HOACH": "Kế hoạch", "CHUONG TRINH": "Chương trình", "HUONG DAN": "Hướng dẫn", "QUY CHE": "Quy chế", "QUY DINH": "Quy định",
  "THONG TU": "Thông tư", "NGHI DINH": "Nghị định", "GIAY MOI": "Giấy mời", "GIAY GIOI THIEU": "Giấy giới thiệu", "DE AN": "Đề án", "DU AN": "Dự án",
  "CONG DIEN": "Công điện", "THONG CAO": "Thông cáo", "KET LUAN": "Kết luận", "DANH SACH": "Danh sách", "PHUONG AN": "Phương án", "CONG VAN": "Công văn",
  "LENH": "Lệnh", "DIEU LE": "Điều lệ", "DE NGHI": "Đề nghị",
};
const SEP = /^[\s\-–—_=─━.|·•*~]{3,}$/;
const SIGPFX = /^(TM|TL|KT|Q|TUQ)\s*[.\/]\s*\S/;
const ROLE = /(HIEU TRUONG|TRUONG PHONG|TRUONG KHOA|TRUONG BO MON|GIAM DOC|CHU TICH|BI THU|TRUONG BAN|KE TOAN TRUONG|VIEN TRUONG|CHANH VAN PHONG|THU TRUONG|BO TRUONG|GIAM DOC SO)\s*$/;
const QH = [/CONG\s+HOA\s+XA\s+HOI\s+CHU\s+NGHIA\s+VIET\s+NA./, /DOC\s+LAP\s*\S{0,3}\s*TU\s+DO\s*\S{0,3}\s*HANH\s+PHUC/];
const NAME_RE = /((?:(?:PGS|GS|TS|ThS|CN|BS|NCS)\.?\s*)*\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}*){1,4})\s*$/u;

/** Index map so a pattern found on the accent-stripped text can cut the original. */
function findIn(t: string, re: RegExp): [number, number] | null {
  let s = "";
  const map: number[] = [];
  for (let i = 0; i < t.length; i++) for (const ch of strip(t[i]!)) { s += ch; map.push(i); }
  const m = re.exec(s);
  if (!m) return null;
  return [map[m.index]!, map[m.index + m[0].length - 1]! + 1];
}

/** OCR of the two-column header often glues the columns into one line: split the standard pieces apart. */
function expand(lines: string[]): string[] {
  return lines.flatMap((t, idx) => {
    if (idx > 30) return [t];
    let parts = [t];
    for (const re of QH)
      parts = parts.flatMap((p) => {
        const r = findIn(p, re);
        if (!r || (r[0] === 0 && r[1] >= p.length - 1)) return [p];
        return [p.slice(0, r[0]), p.slice(r[0], r[1]), p.slice(r[1])];
      });
    parts = parts.flatMap((p) => {
      const m = /^(.*?)(?<![\p{L}])((?:TP\.\s*)?\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}*){0,3},\s*ngày\s+\S{1,5}\s+tháng\s+\S{1,5}\s+năm\s+\d{4})(.*)$/u.exec(p);
      return m ? [m[1]!, m[2]!, m[3]!] : [p];
    });
    parts = parts.flatMap((p) => {
      const m = /^(.*?)\s(S[ốoô]\s*:\s*\S.*)$/u.exec(p);
      return m && m[1]!.trim() ? [m[1]!, m[2]!] : [p];
    });
    parts = parts.flatMap((p) => {
      const m = /^(.*?)\s(V\/?v\b.*)$/i.exec(p);
      return m && m[1]!.trim() ? [m[1]!, m[2]!] : [p];
    });
    return parts.map((p) => p.trim()).filter(Boolean);
  });
}

const isoDate = (y: number, m: number, d: number): string | null => {
  if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
};

const sentenceCase = (s: string): string => {
  const l = s.toLocaleLowerCase("vi");
  return l.charAt(0).toLocaleUpperCase("vi") + l.slice(1);
};

export interface AdminDocRead {
  /** Cơ quan ban hành, as printed (often upper case), parent first: ["UBND TỈNH ĐỒNG NAI", "TRƯỜNG ĐẠI HỌC ĐỒNG NAI"]. */
  agencies: string[];
  issuer: string | null;
  /** "2242/TB-ĐHĐN" */
  number: string | null;
  issuedDate: string | null;
  kind: string | null;
  subject: string | null;
  signatory: string | null;
  deadlines: { date: string; quote: string }[];
}

export function readAdminDoc(head: string, tail = ""): AdminDocRead {
  const toLines = (s: string) => s.replace(/\r/g, "").split("\n").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
  const L = expand(toLines(head));
  const out: AdminDocRead = { agencies: [], issuer: null, number: null, issuedDate: null, kind: null, subject: null, signatory: null, deadlines: [] };
  let so = "";
  let date = "";
  let vv = "";
  let type = "";
  const title: string[] = [];
  let seen = false;
  let i = 0;
  for (; i < Math.min(L.length, 40); i++) {
    const t = L[i]!;
    const U = strip(t);
    if (SEP.test(t) || t.replace(/[^\p{L}\p{N}]/gu, "").length < 3) continue;
    if (/CONG HOA XA|HOI CHU NGHIA|CHU NGHIA VIET N|DOC LAP|HANH PHUC/.test(U)) { seen = true; continue; }
    if (/NGAY\s*\S{1,5}\s*THANG\s*\S{1,5}\s*NAM/.test(U) && t.length < 90 && !date) { date = t; seen = true; continue; }
    if (/^SO\s*[:.]/.test(U) && t.length < 70 && !so) { so = t; seen = true; continue; }
    if (/^V\s*[\/I1]?\s*V\b/.test(U) && !/^VAN\b/.test(U) && !vv) { vv = t; seen = true; continue; }
    if (vv && !type && t.length < 100 && !upperVN(t) && !/[.:]$/.test(vv) && /^\p{Ll}/u.test(t)) { vv += ` ${t}`; continue; }
    const bare = U.replace(/[^A-Z ]/g, "").trim();
    if (TYPE_NAME[bare] && t.length <= 32) { type = bare; i++; break; }
    if (upperVN(t) && t.length <= 70 && !/[.:;]$/.test(t) && (seen || i < 6) && out.agencies.length < 3) { out.agencies.push(t); continue; }
    if (seen && i > 12) break;
  }
  // Title lines under the type ("V/v …" or the subject in bold, centred).
  if (type) {
    for (let k = 0; i < L.length && k < 3; i++, k++) {
      const t = L[i]!;
      if (SEP.test(t)) { k--; continue; }
      if (/^(Căn cứ|Kính gửi|Thực hiện|Theo|Nhằm|Xét|Điều\s+\d|[IVX]+[.)]\s|\d+[.)]\s|[-–•])/i.test(t) || t.length > 140) break;
      title.push(t);
      if (/[.:]$/.test(t)) break;
    }
  }

  // Number: "Số: 2242 /TB - ĐHĐN" → "2242/TB-ĐHĐN".
  const n = /^S[ốoô]\s*[:.]\s*(.+)$/iu.exec(so);
  if (n) {
    const v = n[1]!.replace(/\s*([\/-])\s*/g, "$1").replace(/\s+/g, " ").trim();
    if (/\d/.test(v)) out.number = v.slice(0, 100);
  }
  const dm = /ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(\d{4})/iu.exec(date);
  if (dm) out.issuedDate = isoDate(Number(dm[3]), Number(dm[2]), Number(dm[1]));
  out.issuer = out.agencies.length ? out.agencies.join(" – ").slice(0, 200) : null;
  out.kind = type ? TYPE_NAME[type]! : vv ? "Công văn" : null;
  const subj = title.length ? title.join(" ") : vv;
  out.subject = subj ? subj.replace(/\s+/g, " ").trim().slice(0, 500) : null;

  // Signer: the role block (KT. HIỆU TRƯỞNG / PHÓ HIỆU TRƯỞNG) near the end, then the person's name.
  // OCR reads the two-column footer row by row, so "Nơi nhận:" is often glued in front of the role.
  const T = toLines(tail || head).slice(-40).map((t) => t.replace(/^.*?N[ơo]i\s*nh[ậa]n\s*[:;]?\s*/iu, "").trim()).filter(Boolean);
  // The role may also sit at the end of a "Nơi nhận" item line ("- Như trên; PHÓ HIỆU TRƯỞNG").
  const roleIn = (t: string): string | null => {
    const seg = /((?:(?:TM|TL|KT|Q|TUQ)\s*[.\/]\s*)?\p{Lu}[\p{Lu}\s]{3,58})$/u.exec(t)?.[1]?.trim();
    return seg && upperVN(seg) && (SIGPFX.test(strip(seg)) || ROLE.test(strip(seg))) ? seg : null;
  };
  let roleAt = -1;
  let role = "";
  for (let k = T.length - 1; k >= 0 && roleAt < 0; k--) {
    const r = roleIn(T[k]!);
    if (r) { roleAt = k; role = r.replace(/^(TM|TL|KT|Q|TUQ)\s*[.\/]\s*/u, ""); }
  }
  if (roleAt >= 0) {
    for (let k = roleAt + 1; k < Math.min(T.length, roleAt + 9); k++) {
      const t = T[k]!;
      if (upperVN(t) || /^[-–•+]/.test(t) || /^(Như trên|Lưu\b|\(đã ký\))/iu.test(t)) continue;
      const m = NAME_RE.exec(t);
      if (m && m[1]!.trim().split(/\s+/).length >= 2 && m[1]!.length <= 45) {
        out.signatory = `${m[1]!.trim()} (${sentenceCase(role)})`.slice(0, 200);
        break;
      }
    }
  }

  // Deadlines written in the text: "trước 16h00 ngày 03/12/2026", "chậm nhất ngày 10 tháng 12 năm 2026".
  const issuedYear = out.issuedDate ? Number(out.issuedDate.slice(0, 4)) : null;
  const full = `${head}\n${tail}`.replace(/\s+/g, " ");
  const DL = /(trước|chậm nhất|hạn chót|hạn cuối|hạn nộp|không muộn hơn|hoàn thành trong|đến hết)\b[^.;]{0,50}?ngày\s*(\d{1,2})\s*(?:[\/.-]\s*(\d{1,2})(?:\s*[\/.-]\s*(\d{2,4}))?|tháng\s*(\d{1,2})(?:\s*năm\s*(\d{4}))?)/giu;
  for (const m of full.matchAll(DL)) {
    const d = Number(m[2]);
    const mo = Number(m[3] ?? m[5]);
    let y = Number(m[4] ?? m[6] ?? issuedYear ?? 0);
    if (y && y < 100) y += 2000;
    if (!y) continue;
    let iso = isoDate(y, mo, d);
    // "trước ngày 05/01" in a December document means next January.
    if (iso && !(m[4] ?? m[6]) && out.issuedDate && iso < out.issuedDate) iso = isoDate(y + 1, mo, d);
    if (!iso || out.deadlines.some((x) => x.date === iso)) continue;
    const at = m.index ?? 0;
    const quote = full.slice(Math.max(0, full.lastIndexOf(".", at) + 1, at - 120), Math.min(full.length, at + m[0].length + 40)).trim();
    out.deadlines.push({ date: iso, quote: quote.slice(0, 400) });
    if (out.deadlines.length >= 5) break;
  }
  return out;
}
