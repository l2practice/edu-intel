import { z } from "zod";

/**
 * The owner's taxonomy of DNU công văn/thông báo: groups (the tabs) → topics (the tree branches),
 * each topic with the keywords that classify a title without AI. The owner edits it in the app; the
 * default below is used until they save their own.
 */
const Id = z.string().regex(/^[a-z0-9_-]{1,40}$/);
const Keyword = z.string().trim().min(2).max(80);
export const DnuTopic = z.object({ id: Id, name: z.string().trim().min(1).max(120), keywords: z.array(Keyword).max(60).default([]) });
export const DnuGroup = z.object({ id: Id, short: z.string().trim().min(1).max(40), label: z.string().trim().min(1).max(100), topics: z.array(DnuTopic).max(40).default([]) });
export const DnuTaxonomy = z
  .object({ groups: z.array(DnuGroup).max(20) })
  .superRefine((t, ctx) => {
    const dup = (xs: string[]) => xs.find((x, i) => xs.indexOf(x) !== i);
    const g = dup(t.groups.map((x) => x.id)) ?? dup(t.groups.map((x) => x.label.toLowerCase())) ?? dup(t.groups.map((x) => x.short.toLowerCase()));
    if (g) ctx.addIssue({ code: "custom", message: `Trùng tên nhóm: ${g}` });
    const topics = t.groups.flatMap((x) => x.topics);
    const tp = dup(topics.map((x) => x.id)) ?? dup(topics.map((x) => x.name.toLowerCase()));
    if (tp) ctx.addIssue({ code: "custom", message: `Trùng tên chủ đề: ${tp} (mỗi chủ đề chỉ thuộc một nhóm)` });
  });
export type DnuTopic = z.infer<typeof DnuTopic>;
export type DnuGroup = z.infer<typeof DnuGroup>;
export type DnuTaxonomy = z.infer<typeof DnuTaxonomy>;

const T = (id: string, name: string, keywords: string[]): DnuTopic => ({ id, name, keywords });

export const DEFAULT_TAXONOMY: DnuTaxonomy = {
  groups: [
    {
      id: "dao_tao",
      short: "Đào tạo",
      label: "Đào tạo và Giảng dạy",
      topics: [
        T("tkb", "Thời khóa biểu và phân công giảng dạy", ["thời khóa biểu", "phân công giảng dạy"]),
        T("dieu_chinh_kh", "Điều chỉnh kế hoạch học tập (nghỉ lễ, dạy bù, đổi phòng)", ["nghỉ lễ", "dạy bù", "đổi phòng", "kế hoạch học tập", "kế hoạch đào tạo", "lịch học", "thay đổi lịch", "đào tạo thường xuyên", "vừa làm vừa học"]),
        T("de_cuong", "Rà soát đề cương chi tiết học phần", ["đề cương"]),
        T("thuc_tap", "Thực tập và khóa luận tốt nghiệp", ["thực tập", "khóa luận"]),
        T("nhap_diem", "Nhập điểm quá trình", ["nhập điểm", "điểm quá trình"]),
        T("shcm", "Sinh hoạt chuyên môn, dự giờ, thao giảng", ["dự giờ", "thao giảng", "sinh hoạt chuyên môn"]),
        T("quy_che_dt", "Quy chế và chương trình đào tạo", ["quy chế đào tạo", "chương trình đào tạo", "chuẩn đầu ra", "đào tạo trình độ", "học chế tín chỉ", "tuyển sinh"]),
      ],
    },
    {
      id: "khao_thi",
      short: "Khảo thí & ĐBCL",
      label: "Khảo thí và Đảm bảo chất lượng",
      topics: [
        T("de_thi", "Nộp đề thi và ngân hàng câu hỏi", ["đề thi", "ngân hàng câu hỏi"]),
        T("lich_thi", "Lịch thi và phân công coi thi", ["thi kết thúc học phần", "lịch thi", "coi thi"]),
        T("cham_thi", "Chấm thi và phúc khảo", ["chấm thi", "phúc khảo"]),
        T("kiem_dinh", "Kiểm định chất lượng, minh chứng, khảo sát", ["kiểm định", "minh chứng", "khảo sát", "đảm bảo chất lượng"]),
      ],
    },
    {
      id: "nckh",
      short: "NCKH & Chuyên môn",
      label: "Nghiên cứu khoa học và Chuyên môn",
      topics: [
        T("de_tai", "Đăng ký đề tài NCKH", ["đề tài", "nckh", "nghiên cứu khoa học"]),
        T("hoi_thao", "Mời viết bài hội thảo, tạp chí", ["hội thảo", "tạp chí", "bài báo", "tham luận"]),
        T("nghiem_thu", "Nghiệm thu và quy đổi giờ NCKH", ["nghiệm thu", "quy đổi giờ"]),
        T("tap_huan", "Tập huấn, bồi dưỡng chuyên môn", ["tập huấn", "bồi dưỡng"]),
      ],
    },
    {
      id: "to_chuc",
      short: "Tổ chức – Nhân sự",
      label: "Tổ chức – Hành chính và Nhân sự",
      topics: [
        T("khoi_luong", "Kê khai khối lượng công tác", ["khối lượng", "kê khai giờ", "định mức giờ"]),
        T("danh_gia_vc", "Đánh giá viên chức cuối năm", ["đánh giá*xếp loại", "xếp loại*viên chức", "đánh giá viên chức"]),
        T("che_do_ns", "Chế độ nhân sự (lương, cử đi học, chức danh)", ["nâng bậc lương", "nâng lương", "cử đi học", "chức danh nghề nghiệp"]),
        T("hanh_chinh", "Hành chính định kỳ (kê khai tài sản, PCCC, trực lễ, quy chế)", ["tài sản", "phòng cháy", "pccc", "trực lễ", "trực tết", "quy chế nội bộ", "hồ sơ điện tử", "lưu trữ", "chữ ký", "con dấu", "giới thiệu chức danh", "mẫu dấu"]),
      ],
    },
    {
      id: "thi_dua",
      short: "Thi đua – Khen thưởng",
      label: "Thi đua và Khen thưởng",
      topics: [
        T("binh_xet", "Bình xét danh hiệu thi đua", ["lao động tiên tiến", "chiến sĩ thi đua", "danh hiệu thi đua", "bình xét thi đua"]),
        T("khen_cap_cao", "Khen thưởng cấp cao, Nhà giáo Ưu tú/Nhân dân", ["bằng khen", "nhà giáo ưu tú", "nhà giáo nhân dân"]),
        T("thuong_cong_bo", "Thưởng công bố khoa học và sở hữu trí tuệ", ["thưởng*bài báo", "thưởng*công bố", "thưởng*scopus", "thưởng*wos", "thưởng*sáng chế", "thưởng*giáo trình"]),
        T("khen_hdsv", "Khen thưởng hướng dẫn sinh viên đạt giải", ["hướng dẫn sinh viên đạt giải", "eureka", "euréka", "olympic"]),
        T("khen_dot_xuat", "Khen thưởng đột xuất theo chuyên đề", ["khen thưởng"]),
        T("khen_doan_the", "Khen thưởng đoàn thể", []),
      ],
    },
    {
      id: "tai_chinh",
      short: "Tài chính – Phúc lợi",
      label: "Tài chính, Phúc lợi và Công tác Sinh viên – Đoàn thể",
      topics: [
        T("tai_chinh_kt", "Tài chính – kế toán (lương, thù lao, vượt giờ, thuế TNCN)", ["lương", "phụ cấp", "thù lao", "thanh toán", "thuế thu nhập", "chế độ hỗ trợ"]),
        T("tham_nien", "Phụ cấp thâm niên nhà giáo", ["thâm niên"]),
        T("tntt", "Thu nhập tăng thêm và thưởng lễ", ["thu nhập tăng thêm", "thưởng lễ", "thưởng tết", "chi tiêu nội bộ"]),
        T("ho_tro_kp", "Hỗ trợ kinh phí đào tạo và nghiên cứu", ["hỗ trợ kinh phí", "đề án 89", "nghiên cứu sinh"]),
        T("suc_khoe", "Chăm sóc sức khỏe", ["khám sức khỏe", "bảo hiểm sức kh"]),
        T("cong_doan", "Phúc lợi Công đoàn", ["công đoàn", "nghỉ dưỡng", "thăm hỏi"]),
        T("cvht", "Cố vấn học tập", ["cố vấn học tập", "sinh hoạt lớp", "điểm rèn luyện", "cảnh báo học vụ"]),
        T("dang_phong_trao", "Sinh hoạt Đảng và phong trào", ["nghị quyết*đảng", "nq/đu", "nq/tw", "nq/tu", "đảng bộ", "đảng ủy", "chi bộ", "đảng viên", "học tập nghị quyết", "đoàn thanh niên", "hội thi", "cuộc thi", "phong trào", "ma túy", "tình nguyện", "văn nghệ"]),
      ],
    },
  ],
};

export const taxonomyLabels = (t: DnuTaxonomy): string[] => t.groups.map((g) => g.label);
export const taxonomyTopics = (t: DnuTaxonomy): string[] => t.groups.flatMap((g) => g.topics.map((x) => x.name));

export function groupOfTopic(t: DnuTaxonomy, topic: string | null | undefined): string | null {
  return t.groups.find((g) => g.topics.some((x) => x.name === topic))?.label ?? null;
}

/** Prompt block listing the taxonomy. */
export function taxonomyPrompt(t: DnuTaxonomy): string {
  return t.groups.map((g, i) => `${i + 1}. ${g.label}: ${g.topics.map((x) => x.name).join("; ") || "(không có chủ đề con)"}`).join("\n");
}

/** Lower-case, NFC, and one tone-mark placement ("khoá" = "khóa", "thuỷ" = "thủy"). */
export function normVi(s: string): string {
  const MOVE: Record<string, string> = { "oà": "òa", "oá": "óa", "oả": "ỏa", "oã": "õa", "oạ": "ọa", "oè": "òe", "oé": "óe", "oẻ": "ỏe", "oẽ": "õe", "oẹ": "ọe", "uỳ": "ùy", "uý": "úy", "uỷ": "ủy", "uỹ": "ũy", "uỵ": "ụy" };
  return s.normalize("NFC").toLowerCase().replace(/o[àáảãạèéẻẽẹ]|u[ỳýỷỹỵ]/g, (m) => MOVE[m] ?? m).replace(/\s+/g, " ");
}

const kwCache = new Map<string, RegExp>();
/** A keyword is plain text; "*" stands for any words in between ("thưởng*bài báo"). */
function keywordRe(k: string): RegExp {
  let re = kwCache.get(k);
  if (!re) {
    re = new RegExp(normVi(k).split("*").map((p) => p.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).filter(Boolean).join(".*?"), "u");
    kwCache.set(k, re);
  }
  return re;
}

/**
 * Keyword classification (no AI). The most specific keyword wins: the one with the most letters
 * ("thi kết thúc học phần" beats "lịch thi", "nâng lương" beats "lương"); a tie keeps the order
 * of the groups and topics. `onlyGroup` limits the search to one group's topics.
 */
export function classifyByKeywords(t: DnuTaxonomy, title: string, onlyGroup?: string): { group: string | null; topic: string | null } {
  const s = normVi(title);
  let best: { group: string; topic: string; score: number } | null = null;
  for (const g of t.groups) {
    if (onlyGroup && g.label !== onlyGroup) continue;
    for (const tp of g.topics)
      for (const k of tp.keywords) {
        const score = k.replace(/\*/g, "").trim().length;
        if (score && (!best || score > best.score) && keywordRe(k).test(s)) best = { group: g.label, topic: tp.name, score };
      }
  }
  return best ? { group: best.group, topic: best.topic } : { group: null, topic: null };
}

/** A short id for a new group/topic made in the app. */
export function newTaxonomyId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}
