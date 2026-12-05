/** The owner's taxonomy of DNU công văn/thông báo (groups → topics). Used by AI classification and filters. */
export const DNU_GROUPS = [
  {
    id: "dao_tao",
    short: "Đào tạo",
    label: "Đào tạo và Giảng dạy",
    topics: [
      "Thời khóa biểu và phân công giảng dạy",
      "Điều chỉnh kế hoạch học tập (nghỉ lễ, dạy bù, đổi phòng)",
      "Rà soát đề cương chi tiết học phần",
      "Thực tập và khóa luận tốt nghiệp",
      "Nhập điểm quá trình",
      "Sinh hoạt chuyên môn, dự giờ, thao giảng",
      "Quy chế và chương trình đào tạo",
    ],
  },
  {
    id: "khao_thi",
    short: "Khảo thí & ĐBCL",
    label: "Khảo thí và Đảm bảo chất lượng",
    topics: ["Nộp đề thi và ngân hàng câu hỏi", "Lịch thi và phân công coi thi", "Chấm thi và phúc khảo", "Kiểm định chất lượng, minh chứng, khảo sát"],
  },
  {
    id: "nckh",
    short: "NCKH & Chuyên môn",
    label: "Nghiên cứu khoa học và Chuyên môn",
    topics: ["Đăng ký đề tài NCKH", "Mời viết bài hội thảo, tạp chí", "Nghiệm thu và quy đổi giờ NCKH", "Tập huấn, bồi dưỡng chuyên môn"],
  },
  {
    id: "to_chuc",
    short: "Tổ chức – Nhân sự",
    label: "Tổ chức – Hành chính và Nhân sự",
    topics: ["Kê khai khối lượng công tác", "Đánh giá viên chức cuối năm", "Chế độ nhân sự (lương, cử đi học, chức danh)", "Hành chính định kỳ (kê khai tài sản, PCCC, trực lễ, quy chế)"],
  },
  {
    id: "thi_dua",
    short: "Thi đua – Khen thưởng",
    label: "Thi đua và Khen thưởng",
    topics: [
      "Bình xét danh hiệu thi đua",
      "Khen thưởng cấp cao, Nhà giáo Ưu tú/Nhân dân",
      "Thưởng công bố khoa học và sở hữu trí tuệ",
      "Khen thưởng hướng dẫn sinh viên đạt giải",
      "Khen thưởng đột xuất theo chuyên đề",
      "Khen thưởng đoàn thể",
    ],
  },
  {
    id: "tai_chinh",
    short: "Tài chính – Phúc lợi",
    label: "Tài chính, Phúc lợi và Công tác Sinh viên – Đoàn thể",
    topics: [
      "Tài chính – kế toán (lương, thù lao, vượt giờ, thuế TNCN)",
      "Phụ cấp thâm niên nhà giáo",
      "Thu nhập tăng thêm và thưởng lễ",
      "Hỗ trợ kinh phí đào tạo và nghiên cứu",
      "Chăm sóc sức khỏe",
      "Phúc lợi Công đoàn",
      "Cố vấn học tập",
      "Sinh hoạt Đảng và phong trào",
    ],
  },
] as const;

export const DNU_GROUP_LABELS: readonly string[] = DNU_GROUPS.map((g) => g.label);
export const DNU_TOPICS = DNU_GROUPS.flatMap((g) => g.topics as readonly string[]);

export function dnuGroupOfTopic(topic: string | null | undefined): string | null {
  return DNU_GROUPS.find((g) => (g.topics as readonly string[]).includes(topic ?? ""))?.label ?? null;
}

/** Prompt block listing the taxonomy. */
export function dnuTaxonomyPrompt(): string {
  return DNU_GROUPS.map((g, i) => `${i + 1}. ${g.label}: ${g.topics.join("; ")}`).join("\n");
}
