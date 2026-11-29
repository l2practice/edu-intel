import { foldVi } from "./html";

/**
 * Deterministic keyword relevance for the owner's priorities. Runs before any AI call so
 * irrelevant items never consume quota. Weights are folded (no diacritics) for robustness.
 */
export const TOPICS: { id: string; label: string; weight: number; terms: string[] }[] = [
  { id: "higher_ed", label: "Giáo dục đại học", weight: 0.35, terms: ["dai hoc", "giao duc dai hoc", "co so giao duc dai hoc", "truong dai hoc", "sinh vien", "tuyen sinh dai hoc", "thac si", "tien si", "cao hoc"] },
  { id: "teacher_ed", label: "Đào tạo giáo viên", weight: 0.4, terms: ["su pham", "dao tao giao vien", "giao vien", "nha giao", "boi duong giao vien", "thuc tap su pham", "kien tap"] },
  { id: "english", label: "Tiếng Anh / ngoại ngữ", weight: 0.45, terms: ["tieng anh", "ngoai ngu", "ngon ngu anh", "su pham tieng anh", "ielts", "toeic", "khung nang luc ngoai ngu", "vstep", "bac 3", "bac 4", "chuan dau ra ngoai ngu", "ngon ngu thu hai"] },
  { id: "curriculum", label: "Chương trình đào tạo", weight: 0.35, terms: ["chuong trinh dao tao", "chuan dau ra", "chuan chuong trinh", "de cuong", "hoc phan", "tin chi", "khung trinh do quoc gia", "plo", "clo"] },
  { id: "accreditation", label: "Kiểm định / bảo đảm chất lượng", weight: 0.35, terms: ["kiem dinh", "dam bao chat luong", "bao dam chat luong", "chuan co so giao duc", "tu danh gia", "danh gia ngoai", "xep hang"] },
  { id: "lecturer_policy", label: "Chính sách giảng viên", weight: 0.3, terms: ["giang vien", "chuc danh nghe nghiep", "xep luong", "che do lam viec", "tieu chuan chuc danh", "vien chuc", "bo nhiem"] },
  { id: "research", label: "Nghiên cứu khoa học", weight: 0.2, terms: ["nghien cuu khoa hoc", "de tai", "cong bo quoc te", "tap chi khoa hoc", "hoi thao khoa hoc"] },
  { id: "digital", label: "Chuyển đổi số / AI", weight: 0.2, terms: ["chuyen doi so", "tri tue nhan tao", "hoc truc tuyen", "so hoa", "ai "] },
  { id: "dong_nai", label: "Đồng Nai", weight: 0.3, terms: ["dong nai", "bien hoa", "dai hoc dong nai", "so giao duc va dao tao dong nai"] },
  { id: "policy", label: "Văn bản / chính sách", weight: 0.3, terms: ["nghi dinh", "nghi quyet", "thong tu", "cong van", "du thao", "quyet dinh", "chi thi", "quy che", "luat giao duc", "luat nha giao"] },
  { id: "education", label: "Giáo dục (chung)", weight: 0.12, terms: ["giao duc", "bo giao duc", "hoc sinh", "nha truong", "bgddt"] },
];

export interface RelevanceResult {
  score: number; // 0..1
  topics: string[];
}

export function scoreRelevance(...texts: (string | null | undefined)[]): RelevanceResult {
  const hay = ` ${foldVi(texts.filter(Boolean).join(" ")).replace(/[^a-z0-9]+/g, " ")} `;
  let score = 0;
  const topics: string[] = [];
  for (const t of TOPICS) {
    const hit = t.terms.some((term) => hay.includes(` ${term.trim()} `) || (term.endsWith(" ") && hay.includes(` ${term}`)));
    if (hit) {
      score += t.weight;
      topics.push(t.id);
    }
  }
  return { score: Math.min(1, Math.round(score * 100) / 100), topics };
}

/** Items below this are discarded when a source has relevanceFilter=true (general news feeds). */
export const RELEVANCE_THRESHOLD = 0.12;

/**
 * Policy signal: does a news item mention a legal/policy instrument (công văn, nghị định, nghị
 * quyết, thông tư, quyết định, luật, dự thảo…) or a document number? Used to rank news so that
 * items about decisions changing the education sector come first.
 */
const POLICY_TERMS: [string, number][] = [
  ["nghi dinh", 3], ["nghi quyet", 3], ["thong tu", 3], ["luat", 2], ["du thao", 2], ["cong van", 2], ["quyet dinh", 2], ["chi thi", 2],
  ["quy che", 2], ["quy dinh moi", 2], ["de an", 1], ["sua doi", 1], ["bo sung", 1], ["co hieu luc", 2], ["ban hanh", 1], ["chinh sach", 1], ["lay y kien", 1],
];
const DOC_NUMBER = /\b\d{1,5}\/(?:\d{4}\/)?[A-ZĐ]{1,6}(?:-[A-ZĐ0-9]{1,10})+\b/g;

export interface PolicySignal {
  score: number; // 0 = none
  refs: string[]; // document numbers found, e.g. "123/2025/NĐ-CP"
  terms: string[]; // matched instrument words (folded)
}

export function policySignal(...texts: (string | null | undefined)[]): PolicySignal {
  const raw = texts.filter(Boolean).join(" ");
  const hay = ` ${foldVi(raw).replace(/[^a-z0-9]+/g, " ")} `;
  const terms: string[] = [];
  let score = 0;
  for (const [t, w] of POLICY_TERMS) {
    if (hay.includes(` ${t} `)) {
      terms.push(t);
      score += w;
    }
  }
  const refs = [...new Set(raw.normalize("NFC").match(DOC_NUMBER) ?? [])].slice(0, 5);
  score += refs.length * 4;
  return { score, refs, terms };
}
