import { formatVnDateTime, type PrivateDocument, relativeVi, type Source, type SourceState } from "@eduintel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Link2, Lock, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge, Button, Card, EmptyState, ErrorState, type ItemView, PageHeader, Skeleton } from "../components/ui";
import { ListWithDetail } from "./lists";
import { appNow } from "../lib/clock";
import { ApiError, apiRaw, del, get, mode, patch, post } from "../lib/api";

interface DriveStatus { state: "not_configured" | "not_connected" | "connected" | "reconnect_required"; connectedAt: string | null; message: string }
const ACCEPT = ".pdf,.docx,.xlsx,.png,.jpg,.jpeg";
const CLASS_LABEL = { public: "Công khai", internal: "Nội bộ", confidential: "Mật" } as const;

async function sha256File(f: File): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", await f.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface UploadState { name: string; progress: number; error: string | null; done: boolean }

export function DnuDocsPage() {
  const qc = useQueryClient();
  const [sp] = useSearchParams();
  const q = useQuery({ queryKey: ["docs"], queryFn: () => get<{ docs: PrivateDocument[]; drive: DriveStatus; asOf: string }>("/api/docs") });
  const connect = useMutation({ mutationFn: () => post<{ url: string }>("/api/drive/connect"), onSuccess: (r) => { window.location.href = r.url; } });
  const [classification, setClassification] = useState<keyof typeof CLASS_LABEL>("internal");
  const [uploads, setUploads] = useState<UploadState[]>([]);
  const [filter, setFilter] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const drive = q.data?.drive;
  const driveMsg = sp.get("drive");

  const uploadOne = async (f: File, idx: number) => {
    const set = (p: Partial<UploadState>) => setUploads((u) => u.map((x, i) => (i === idx ? { ...x, ...p } : x)));
    try {
      const head = new Uint8Array(await f.slice(0, 16).arrayBuffer());
      const meta = { fileName: f.name, mimeType: f.type, sizeBytes: f.size, sha256: await sha256File(f), headB64: btoa(String.fromCharCode(...head)), classification };
      const { doc, chunkSize } = await post<{ doc: PrivateDocument; chunkSize: number }>("/api/docs", meta);
      let offset = 0;
      let retries = 0;
      while (offset < f.size) {
        const chunk = await f.slice(offset, Math.min(f.size, offset + chunkSize)).arrayBuffer();
        try {
          const r = await apiRaw("PUT", `/api/docs/${doc.id}/chunk`, chunk);
          const j = (await r.json()) as { done?: boolean; nextOffset?: number; message?: string };
          if (!r.ok) throw new ApiError(r.status, "chunk", j.message ?? `HTTP ${r.status}`);
          if (j.done) offset = f.size;
          else offset = j.nextOffset ?? offset + chunk.byteLength;
          retries = 0;
          set({ progress: Math.round((offset / f.size) * 100) });
        } catch (e) {
          if (++retries > 3 || (e instanceof ApiError && e.status === 410)) throw e;
          await new Promise((res) => setTimeout(res, 1000 * 2 ** retries));
        }
      }
      set({ done: true, progress: 100 });
    } catch (e) {
      set({ error: e instanceof ApiError ? (e.status === 409 ? "Tệp đã có (trùng nội dung)" : e.message) : "Tải lên thất bại" });
    } finally {
      void qc.invalidateQueries({ queryKey: ["docs"] });
    }
  };

  const onFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files];
    const base = uploads.length;
    setUploads((u) => [...u, ...list.map((f) => ({ name: f.name, progress: 0, error: null, done: false }))]);
    void list.reduce((p, f, i) => p.then(() => uploadOne(f, base + i)), Promise.resolve());
  };

  const docs = (q.data?.docs ?? []).filter((d) => !filter || `${d.fileName} ${d.category ?? ""} ${d.unit ?? ""} ${d.number ?? ""}`.toLowerCase().includes(filter.toLowerCase()));

  return (
    <>
      <PageHeader title="Công văn DNU" subtitle="Lưu bản gốc riêng tư trên Google Drive của bạn (quyền drive.file, thư mục riêng, không tạo liên kết chia sẻ). Phân loại trước khi dùng AI: mặc định Nội bộ; tài liệu Mật không bao giờ gửi tới AI đám mây." loadedAt={q.data?.asOf ?? null} />
      {driveMsg && <div className="mb-3 rounded-lg bg-info-bg px-3 py-2 text-sm">{driveMsg === "connected" ? "Đã kết nối Google Drive." : `Kết nối Drive không thành công: ${driveMsg}`}</div>}
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : (
        <div className="grid gap-4">
          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-navy">Google Drive</h2>
              <Badge tone={drive?.state === "connected" ? "ok" : drive?.state === "reconnect_required" ? "bad" : "neutral"}>{drive?.message}</Badge>
              {drive?.connectedAt && <span className="text-xs text-muted">từ {formatVnDateTime(drive.connectedAt)}</span>}
              {(drive?.state === "not_connected" || drive?.state === "reconnect_required") && (
                <Button variant="primary" className="ml-auto" onClick={() => connect.mutate()} disabled={connect.isPending}><Link2 size={16} aria-hidden /> {drive.state === "reconnect_required" ? "Kết nối lại" : "Kết nối Google Drive"}</Button>
              )}
            </div>
            {drive?.state === "not_configured" && <p className="mt-2 text-sm text-muted">{mode === "demo" ? "DEMO không kết nối Google Drive." : "Cần cấu hình GOOGLE_OAUTH_CLIENT_ID/SECRET, TOKEN_ENC_KEY và DRIVE_REDIRECT_URI trên Worker (xem docs/DEPLOY.md)."}</p>}
            {drive?.state === "reconnect_required" && <p className="mt-2 text-sm text-bad">Token đã bị thu hồi hoặc hết hạn (ứng dụng OAuth ở chế độ Testing hết hạn sau ~7 ngày).</p>}
          </Card>

          <Card>
            <h2 className="mb-2 font-semibold text-navy">Tải lên</h2>
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-sm">
                Phân loại
                <select value={classification} onChange={(e) => setClassification(e.target.value as keyof typeof CLASS_LABEL)} className="h-11 rounded-lg border border-line bg-bg px-2 md:h-9">
                  <option value="internal">Nội bộ (mặc định)</option>
                  <option value="confidential">Mật</option>
                  <option value="public">Công khai</option>
                </select>
              </label>
              <input ref={fileRef} type="file" multiple accept={ACCEPT} className="sr-only" id="file-input" onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
              <Button variant="primary" disabled={drive?.state !== "connected"} onClick={() => fileRef.current?.click()}><Upload size={16} aria-hidden /> Chọn tệp (PDF, DOCX, XLSX, ảnh; ≤ 25 MB)</Button>
            </div>
            {drive?.state !== "connected" && <p className="mt-2 text-xs text-muted">Cần kết nối Google Drive trước khi tải lên.</p>}
            {uploads.length > 0 && (
              <ul className="mt-3 grid gap-1 text-sm">
                {uploads.map((u, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{u.name}</span>
                    {u.error ? <Badge tone="bad">{u.error}</Badge> : u.done ? <Badge tone="ok">Đã lưu</Badge> : <progress value={u.progress} max={100} className="w-32" aria-label={`Tiến độ ${u.name}`} />}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <section aria-label="Tài liệu">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-navy">Tài liệu ({docs.length})</h2>
              <label className="sr-only" htmlFor="doc-filter">Lọc</label>
              <input id="doc-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Lọc theo tên, đơn vị, số…" className="ml-auto h-10 rounded-lg border border-line bg-card px-3 text-sm" />
            </div>
            {docs.length === 0 ? <EmptyState title="Chưa có tài liệu" icon={<Lock size={24} aria-hidden />}>Tài liệu tải lên chỉ bạn xem được.</EmptyState> : (
              <ul className="grid gap-2">{docs.map((d) => <DocRow key={d.id} d={d} />)}</ul>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function DocRow({ d }: { d: PrivateDocument }) {
  const qc = useQueryClient();
  const upd = useMutation({ mutationFn: (b: Partial<PrivateDocument>) => patch(`/api/docs/${d.id}`, b), onSuccess: () => qc.invalidateQueries({ queryKey: ["docs"] }) });
  const remove = useMutation({ mutationFn: () => del(`/api/docs/${d.id}?confirm=${d.id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["docs"] }) });
  const download = async () => {
    const r = await apiRaw("GET", `/api/docs/${d.id}/download`);
    if (!r.ok) return window.alert("Không tải được tệp (có thể Drive đã thu hồi quyền)");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await r.blob());
    a.download = d.fileName;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <li className="rounded-lg border border-line bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{d.fileName}</span>
        <Badge tone={d.classification === "confidential" ? "bad" : d.classification === "internal" ? "warn" : "ok"}>{CLASS_LABEL[d.classification]}</Badge>
        <Badge tone={d.uploadState === "stored" ? "ok" : d.uploadState === "failed" ? "bad" : "neutral"}>{d.uploadState}</Badge>
        {d.ocrState === "unavailable" && <Badge>OCR chưa khả dụng</Badge>}
      </div>
      <div className="mt-1 text-xs text-muted tabular">{(d.sizeBytes / 1024).toFixed(0)} KB · {formatVnDateTime(d.createdAt)} · SHA-256 {d.sha256.slice(0, 12)}…</div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select aria-label="Đổi phân loại" value={d.classification} onChange={(e) => upd.mutate({ classification: e.target.value as PrivateDocument["classification"] })} className="h-10 rounded-lg border border-line bg-bg px-2 text-sm md:h-8">
          <option value="internal">Nội bộ</option><option value="confidential">Mật</option><option value="public">Công khai</option>
        </select>
        {d.classification === "internal" && (
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={d.cloudAiAuthorized} onChange={(e) => upd.mutate({ cloudAiAuthorized: e.target.checked })} className="h-4 w-4" />
            Tôi xác nhận được phép xử lý tệp này bằng AI đám mây
          </label>
        )}
        <Button variant="ghost" onClick={download} disabled={!d.driveFileId}><Download size={14} aria-hidden /> Tải về</Button>
        <Button variant="ghost" onClick={() => { const c = window.prompt(`Gõ "${d.id}" để xác nhận chuyển tệp vào Thùng rác Drive:`); if (c === d.id) remove.mutate(); }}>Xoá</Button>
      </div>
      <p className="mt-1 text-xs text-muted">Trích xuất thông tin (số, người ký, hạn…) bằng AI chưa được bật cho tài liệu riêng ở bản này.</p>
    </li>
  );
}

// ───────────────────────── University watch & benchmarking ─────────────────────────

type SourceRow = Source & { state: SourceState | null; adapterSupported: boolean };

export function UniversitiesPage() {
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => get<{ sources: SourceRow[] }>("/api/sources") });
  const items = useQuery({ queryKey: ["items", "uni"], queryFn: () => get<{ items: ItemView[] }>("/api/items?kind=university_notice&limit=100") });
  const [region, setRegion] = useState("all");
  const [school, setSchool] = useState("all");
  const unis = (sources.data?.sources ?? []).filter((s) => s.type === "university" && (region === "all" || s.region === region));
  const bySource = new Map<string, number>();
  for (const i of items.data?.items ?? []) bySource.set(i.sourceId, (bySource.get(i.sourceId) ?? 0) + 1);
  const ids = new Set(unis.map((u) => u.id));
  const feed = (items.data?.items ?? []).filter((i) => ids.has(i.sourceId) && (school === "all" || i.sourceId === school));
  const now = appNow();
  return (
    <>
      <PageHeader title="Theo dõi đại học" subtitle="Tin và thông báo công khai từ trang chính thức của các trường. Lọc theo khu vực hoặc trường; bấm một mục để xem chi tiết." scope="universities" />
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">Khu vực
          <select value={region} onChange={(e) => { setRegion(e.target.value); setSchool("all"); }} className="h-10 rounded-lg border border-line bg-card px-2">
            <option value="all">Tất cả</option><option value="dong_nai">Đồng Nai</option><option value="south">Miền Nam</option><option value="mekong">ĐBSCL</option>
          </select>
        </label>
        <label className="flex items-center gap-2">Trường
          <select value={school} onChange={(e) => setSchool(e.target.value)} className="h-10 max-w-[260px] rounded-lg border border-line bg-card px-2">
            <option value="all">Tất cả</option>
            {unis.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
      </div>
      {sources.isLoading ? <Skeleton /> : sources.isError ? <ErrorState error={sources.error} /> : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
          <section aria-label="Thông báo mới">
            <ListWithDetail items={feed} empty={<EmptyState title="Chưa có thông báo">Các trường được kiểm tra 12 giờ/lần. Bấm “Kiểm tra” ở trang Sức khỏe nguồn để chạy ngay.</EmptyState>} />
          </section>
          <aside aria-label="Danh sách trường">
            <div className="overflow-hidden rounded-xl border border-line bg-card">
              <table className="w-full text-sm">
                <thead className="bg-bg text-left text-xs text-muted"><tr><th className="px-3 py-2">Trường</th><th className="px-2">Mục</th><th className="pr-3">Trạng thái</th></tr></thead>
                <tbody>
                  {unis.map((u) => {
                    const st = !u.enabled ? ["Tắt", "neutral"] : u.state?.lastError ? ["Lỗi", "bad"] : u.state?.lastSuccessAt ? ["Đang chạy", "ok"] : ["Chờ lượt đầu", "neutral"];
                    return (
                      <tr key={u.id} className="border-t border-line align-top">
                        <td className="px-3 py-2">
                          <button type="button" className="text-left hover:underline" onClick={() => setSchool(u.id)}>{u.name}</button>
                          <div className="text-xs text-muted">{u.state?.lastSuccessAt ? `Updated ${relativeVi(u.state.lastSuccessAt, now)}` : u.notes ?? ""}</div>
                        </td>
                        <td className="px-2 py-2 tabular">{bySource.get(u.id) ?? 0}</td>
                        <td className="py-2 pr-3"><Badge tone={st[1] as "ok" | "bad" | "neutral"}>{st[0]}</Badge></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted">Tên chương trình/khoa cần bạn xác minh. Không thu thập tài liệu nội bộ.</p>
          </aside>
        </div>
      )}
    </>
  );
}

const DIMENSIONS = ["Tổng tín chỉ", "Số PLO", "Chuẩn đầu ra ngoại ngữ", "Thời lượng thực tập/kiến tập", "Học phần phương pháp giảng dạy", "Đánh giá (tỉ trọng thi cuối kỳ)", "Kiểm định CTĐT (năm/tổ chức)"];

export function BenchmarkPage() {
  const [program, setProgram] = useState<"english_teacher_education" | "english_language">("english_teacher_education");
  const exportCsv = () => {
    const rows = [["Tiêu chí", "Trường", "Giá trị", "Phiên bản/năm CTĐT", "Nguồn (URL)"], ...DIMENSIONS.map((d) => [d, "", "THIẾU DỮ LIỆU", "", ""])];
    const blob = new Blob([`﻿${rows.map((r) => r.map((c) => `"${c}"`).join(",")).join("\n")}`], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `doi-sanh-${program}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <PageHeader title="Đối sánh CTĐT" subtitle="Chỉ so sánh các chương trình cùng bậc, cùng ngành, cùng phiên bản/năm. Mỗi ô phải dẫn tới trang bằng chứng; ô thiếu được ghi rõ là thiếu." scope="universities" actions={<Button onClick={exportCsv}>Xuất CSV</Button>} />
      <div role="tablist" aria-label="Ngành" className="mb-3 flex gap-1">
        {([["english_teacher_education", "Sư phạm tiếng Anh"], ["english_language", "Ngôn ngữ Anh"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={program === k} onClick={() => setProgram(k)} className={`min-h-10 rounded-full border px-3 text-sm ${program === k ? "border-navy bg-navy text-white" : "border-line bg-card text-muted"}`}>{l}</button>
        ))}
      </div>
      <Card>
        <EmptyState title="Chưa có dữ liệu CTĐT đã xác minh để đối sánh">
          Khi adapter trường đại học thu thập được CTĐT có phiên bản và chuẩn đầu ra, bảng đối sánh sẽ hiển thị các tiêu chí: {DIMENSIONS.join(", ")}. Hiện không hiển thị số liệu ước đoán.
        </EmptyState>
      </Card>
    </>
  );
}

