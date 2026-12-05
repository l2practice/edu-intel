import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Download } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ItemDetail } from "../components/ItemDetail";
import { Button, cx, DocumentCard, EmptyState, ErrorState, type ItemView, PageHeader, Skeleton } from "../components/ui";
import { get, post } from "../lib/api";

interface Page {
  items: ItemView[];
  nextCursor: string | null;
  asOf: string;
}

/** List + detail layout: desktop shows the detail in a side panel, mobile full-screen. */
export function ListWithDetail({ items, empty, children }: { items: ItemView[]; empty: React.ReactNode; children?: React.ReactNode }) {
  const [sel, setSel] = useState<string | null>(null);
  return (
    <div className={cx("grid gap-4", sel && "lg:grid-cols-[minmax(0,1fr)_minmax(380px,460px)]")}>
      <div className="min-w-0">
        {items.length === 0 ? empty : <div className="grid gap-2">{items.map((i) => <DocumentCard key={i.id} item={i} onOpen={setSel} selected={sel === i.id} />)}</div>}
        {children}
      </div>
      {sel && <ItemDetail id={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function useItems(params: Record<string, string>) {
  const qs = new URLSearchParams(params).toString();
  return useInfiniteQuery({
    queryKey: ["items", qs],
    queryFn: ({ pageParam }) => get<Page>(`/api/items?${qs}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
}

const FILTERS = [
  ["all", "Tất cả"],
  ["unread", "Chưa đọc"],
  ["saved", "Đã lưu"],
] as const;

export function ItemFeedPage({ title, subtitle, scope, params, emptyText, prioritize }: { title: string; subtitle: string; scope: string; params: Record<string, string>; emptyText: React.ReactNode; prioritize?: boolean }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const [sort, setSort] = useState<"policy" | "new">(prioritize ? "policy" : "new");
  const p = { ...params, limit: "40", ...(filter === "unread" ? { unread: "1" } : filter === "saved" ? { saved: "1" } : {}) };
  const q = useItems(p);
  const qc = useQueryClient();
  const loaded = q.data?.pages.flatMap((pg) => pg.items) ?? [];
  // "Ưu tiên chính sách": items citing legal instruments first (stable within the loaded pages).
  // Newest publication first (the server pages by collection time: a feed added today can bring
  // months-old articles, which must not sit on top). Undated items use their collection time.
  const when = (i: ItemView) => i.publishedAt ?? i.collectedAt;
  const items = [...loaded].sort((a, b) => (sort === "policy" ? (b.policy?.score ?? 0) - (a.policy?.score ?? 0) : 0) || when(b).localeCompare(when(a)));
  const markAll = useMutation({
    mutationFn: () => post("/api/items/mark-read", { ids: items.filter((i) => !i.read).map((i) => i.id).slice(0, 200) }),
    onSuccess: () => qc.invalidateQueries(),
  });
  const unread = items.filter((i) => !i.read).length;
  return (
    <>
      <PageHeader
        title={title}
        subtitle={subtitle}
        scope={scope}
        actions={
          <>
            <div role="tablist" aria-label="Bộ lọc" className="flex rounded-lg border border-line bg-card p-0.5">
              {FILTERS.map(([k, l]) => (
                <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} className={cx("min-h-10 rounded-md px-3 text-sm md:min-h-8", filter === k ? "bg-navy text-white" : "text-muted hover:bg-bg")}>
                  {l}
                </button>
              ))}
            </div>
            {prioritize && (
              <label className="flex items-center gap-1.5 text-sm">
                <span className="sr-only">Sắp xếp</span>
                <select value={sort} onChange={(e) => setSort(e.target.value as "policy" | "new")} className="h-11 rounded-lg border border-line bg-card px-2 md:h-9">
                  <option value="policy">Ưu tiên văn bản & chính sách</option>
                  <option value="new">Mới nhất</option>
                </select>
              </label>
            )}
            <Button disabled={!unread || markAll.isPending} onClick={() => window.confirm(`Đánh dấu đã đọc ${unread} mục đang hiển thị?`) && markAll.mutate()}>
              <CheckCheck size={16} aria-hidden /> Đánh dấu đã đọc ({unread})
            </Button>
          </>
        }
      />
      {q.isLoading ? <Skeleton lines={5} /> : q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : (
        <ListWithDetail items={items} empty={<EmptyState title="Chưa có mục nào">{emptyText}</EmptyState>}>
          {q.hasNextPage && (
            <div className="mt-3 flex justify-center">
              <Button onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>Tải thêm</Button>
            </div>
          )}
        </ListWithDetail>
      )}
    </>
  );
}

export const NewsPage = () => (
  <ItemFeedPage prioritize title="Tin giáo dục" subtitle="Tin báo chí đã lọc theo mức liên quan. Tin nhắc đến công văn, nghị định, nghị quyết, thông tư, quyết sách được xếp lên trước." scope="news" params={{ kind: "news" }} emptyText="Chưa thu thập được tin nào. Kiểm tra trang Sức khỏe nguồn." />
);

export const PolicyPage = () => (
  <ItemFeedPage title="Chính sách quốc gia" subtitle="Văn bản đăng Công báo Chính phủ. Ngày hiệu lực lấy đúng nhãn trên Công báo, kèm trích dẫn." scope="national_policy" params={{ kind: "legal", region: "national" }} emptyText="Chưa có văn bản nào được thu thập." />
);

export const DongNaiPage = () => (
  <ItemFeedPage
    prioritize
    title="Đồng Nai"
    subtitle="Tin giáo dục trong tỉnh: Báo Đồng Nai, Sở GD&ĐT Đồng Nai (tin tức + văn bản), và tin báo quốc gia có nhắc đến Đồng Nai. Thông báo của các trường xem ở mục Đại học."
    scope="dong_nai"
    params={{ scope: "dong_nai" }}
    emptyText="Chưa có tin Đồng Nai. Kiểm tra nguồn Báo Đồng Nai và Sở GD&ĐT ở trang Sức khỏe nguồn."
  />
);

export function ArchivePage() {
  const [sp, setSp] = useSearchParams();
  const qParam = sp.get("q") ?? "";
  const [text, setText] = useState(qParam);
  const q = useItems({ limit: "100", ...(qParam ? { q: qParam } : {}) });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), items }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `eduintel-kho-luu-tru-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <PageHeader title="Kho lưu trữ" subtitle="Toàn bộ mục đã thu thập (công khai). Tìm theo từ khoá, số hiệu; xuất JSON để lưu trữ thủ công." scope="sources" actions={<Button onClick={exportJson} disabled={!items.length}><Download size={16} aria-hidden /> Xuất JSON ({items.length})</Button>} />
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); setSp(text ? { q: text } : {}); }}>
        <label htmlFor="archive-q" className="sr-only">Từ khoá</label>
        <input id="archive-q" value={text} onChange={(e) => setText(e.target.value)} placeholder="VD: chuẩn đầu ra ngoại ngữ, 83/2026/TT-BGDĐT" className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-card px-3 text-sm outline-none focus:border-brand" />
        <Button type="submit" variant="primary">Tìm</Button>
      </form>
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : (
        <ListWithDetail items={items} empty={<EmptyState title={qParam ? `Không tìm thấy “${qParam}”` : "Kho trống"}>Tìm kiếm theo từ khoá (không dấu cũng được) trên các mục gần đây.</EmptyState>}>
          {q.hasNextPage && <div className="mt-3 flex justify-center"><Button onClick={() => q.fetchNextPage()}>Tải thêm</Button></div>}
        </ListWithDetail>
      )}
    </>
  );
}

export function SavedPage() {
  const q = useQuery({ queryKey: ["saved"], queryFn: () => get<{ items: ItemView[]; asOf: string }>("/api/saved") });
  return (
    <>
      <PageHeader title="Đã lưu" subtitle="Các mục bạn đã đánh dấu lưu." loadedAt={q.data?.asOf ?? null} />
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : <ListWithDetail items={q.data!.items} empty={<EmptyState title="Chưa lưu mục nào">Mở một mục và bấm biểu tượng ngôi sao để lưu.</EmptyState>} />}
    </>
  );
}

const ADM: Record<string, { title: string; topic: string; sub: string }> = {
  anh: { title: "Tuyển sinh Sư phạm tiếng Anh & Ngôn ngữ Anh", topic: "adm_english", sub: "Tin tuyển sinh có nhắc ngành Sư phạm tiếng Anh, Ngôn ngữ Anh hoặc tiếng Anh — từ các trường miền Nam, Tây Nam Bộ và báo chí." },
  "cu-nhan": { title: "Tuyển sinh cử nhân", topic: "adm_bachelor", sub: "Tuyển sinh đại học (chính quy, liên thông, văn bằng 2), điểm chuẩn, xét tuyển." },
  "thac-si": { title: "Tuyển sinh thạc sĩ", topic: "adm_master", sub: "Tuyển sinh cao học / thạc sĩ." },
  "tien-si": { title: "Tuyển sinh tiến sĩ", topic: "adm_doctor", sub: "Tuyển sinh nghiên cứu sinh / tiến sĩ." },
};

export function AdmissionsPage({ level }: { level: keyof typeof ADM }) {
  const a = ADM[level]!;
  return (
    <ItemFeedPage
      key={level}
      title={a.title}
      subtitle={`${a.sub} Phân loại tự động theo từ khoá trong tiêu đề/trích đoạn; tin quá 1 năm không hiển thị.`}
      scope="universities"
      params={{ topic: a.topic }}
      emptyText="Chưa có tin tuyển sinh phù hợp. Các trường và báo được kiểm tra định kỳ."
    />
  );
}
