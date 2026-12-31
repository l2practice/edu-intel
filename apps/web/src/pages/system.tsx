import { foldVi, formatVnDateTime, geminiRelayScript, isOwnSource, relativeVi, type Source, type SourceCheck, type SourceState, SYNC_STATE_LABEL, type SyncStatus } from "@eduintel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Plus, PlayCircle, Power, Save, Search, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, cx, EmptyState, ErrorState, PageHeader, Skeleton, StatTile } from "../components/ui";
import { ApiError, api, del, get, mode, patch, post } from "../lib/api";
import { clearLocalData } from "../lib/auth";
import { appNow } from "../lib/clock";

type SourceRow = Source & { state: SourceState | null; sync: Omit<SyncStatus, "scope">; adapterSupported: boolean };
const useSources = () => useQuery({ queryKey: ["sources"], queryFn: () => get<{ sources: SourceRow[]; asOf: string }>("/api/sources") });

const VER_TONE: Record<string, "ok" | "neutral" | "bad" | "warn"> = { verified: "ok", candidate: "neutral", failing: "bad", blocked: "bad", disabled: "neutral" };
const VER_LABEL: Record<string, string> = { verified: "Đã xác minh", candidate: "Ứng viên", failing: "Đang lỗi", blocked: "Bị chặn", disabled: "Tắt" };

/** Plain-language reason for a fetch error, so the owner knows whether to open the site by hand. */
function explainError(err: string | null | undefined): string | null {
  if (!err) return null;
  const code = Number(/HTTP (\d{3})/.exec(err)?.[1] ?? 0);
  if (code === 401 || code === 403 || code === 429 || code >= 460) return "Trang chặn bot (không vượt chặn). Mở trang để xem tin thủ công.";
  if (code === 404 || code === 410) return "Đường dẫn không còn: trang có thể đã đổi địa chỉ chuyên mục.";
  if (code >= 500) return "Máy chủ của trang báo lỗi, hoặc từ chối máy chủ của app. Mở trang để xem thủ công.";
  if (/timeout/i.test(err)) return "Trang phản hồi quá chậm.";
  if (/0 items|no items/i.test(err)) return "Đọc được trang nhưng không thấy tin nào: trang có thể đã đổi giao diện.";
  return null;
}
const isTrouble = (s: SourceRow) => s.verification === "failing" || s.verification === "blocked" || !!s.state?.lastError;

/** Link to read the site by hand: its homepage (an RSS address is not meant for people). */
function OpenSite({ s }: { s: SourceRow }) {
  const href = s.adapter === "rss" ? (s.homepage ?? s.url) : s.url;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-9 items-center gap-1 rounded-lg px-1 text-xs font-medium text-brand hover:underline" aria-label={`Mở trang ${s.name} (tab mới)`}>
      Mở trang <ExternalLink size={12} aria-hidden />
    </a>
  );
}

/** Search sources by name, URL, region or type; accents optional ("can tho" finds "Cần Thơ"). */
const matchSource = (s: SourceRow, q: string) => !q.trim() || foldVi(`${s.name} ${s.url} ${s.region} ${s.type} ${s.trustTier}`).includes(foldVi(q.trim()));

type SortKey = "default" | "name" | "name_desc" | "latest" | "status" | "region" | "type" | "success" | "errors";
const SORT_LABEL: Record<SortKey, string> = { default: "Mặc định", name: "Tên A → Z", name_desc: "Tên Z → A", latest: "Cập nhật mới nhất", status: "Lỗi lên trước", region: "Theo vùng", type: "Theo loại", success: "Lâu chưa cập nhật lên trước", errors: "Nhiều lỗi liên tiếp lên trước" };
const VER_RANK: Record<string, number> = { failing: 0, blocked: 1, candidate: 2, verified: 3, disabled: 4 };
const SYNC_RANK: Record<string, number> = { failed: 0, never_synced: 1, stale: 2, partial: 3, fresh: 4 };
const byName = (a: SourceRow, b: SourceRow) => a.name.localeCompare(b.name, "vi");
function sortSources(xs: SourceRow[], key: SortKey): SourceRow[] {
  const cmp: Record<SortKey, ((a: SourceRow, b: SourceRow) => number) | null> = {
    default: null,
    name: byName,
    name_desc: (a, b) => byName(b, a),
    latest: (a, b) => (b.state?.lastSuccessAt ?? "").localeCompare(a.state?.lastSuccessAt ?? "") || byName(a, b),
    status: (a, b) => Number(!a.enabled) - Number(!b.enabled) || (SYNC_RANK[a.sync.state] ?? 9) - (SYNC_RANK[b.sync.state] ?? 9) || (VER_RANK[a.verification] ?? 9) - (VER_RANK[b.verification] ?? 9) || byName(a, b),
    region: (a, b) => a.region.localeCompare(b.region) || byName(a, b),
    type: (a, b) => a.type.localeCompare(b.type) || byName(a, b),
    success: (a, b) => (a.state?.lastSuccessAt ?? "").localeCompare(b.state?.lastSuccessAt ?? "") || byName(a, b),
    errors: (a, b) => (b.state?.consecutiveErrors ?? 0) - (a.state?.consecutiveErrors ?? 0) || byName(a, b),
  };
  const c = cmp[key];
  return c ? [...xs].sort(c) : xs;
}

function SourceSearch({ value, onChange, sort, onSort, sorts, shown, total }: { value: string; onChange: (v: string) => void; sort: SortKey; onSort: (k: SortKey) => void; sorts: SortKey[]; shown: number; total: number }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <label className="relative min-w-[14rem] flex-1 md:max-w-md">
        <span className="sr-only">Tìm nguồn</span>
        <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Tìm nguồn: tên, tên miền, vùng…" className="h-10 w-full rounded-lg border border-line bg-bg pl-9 pr-3 text-sm" />
      </label>
      <label className="flex items-center gap-2 text-xs text-muted">Sắp xếp
        <select aria-label="Sắp xếp nguồn" value={sort} onChange={(e) => onSort(e.target.value as SortKey)} className="h-10 rounded-lg border border-line bg-bg px-2 text-sm text-ink">
          {sorts.map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
        </select>
      </label>
      {value.trim() && <span className="text-xs text-muted">{shown}/{total} nguồn</span>}
    </div>
  );
}

// ───────────────────────── Source management ─────────────────────────

export function SourcesPage() {
  const q = useSources();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<SortKey>("default");
  const [adding, setAdding] = useState(false);
  const seed = useMutation({ mutationFn: () => post<{ created: number }>("/api/sources/seed"), onSuccess: () => qc.invalidateQueries() });
  const toggle = useMutation({ mutationFn: (s: SourceRow) => patch(`/api/sources/${s.id}`, { enabled: !s.enabled }), onSuccess: () => qc.invalidateQueries({ queryKey: ["sources"] }) });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/sources/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["sources"] }) });
  return (
    <>
      <PageHeader
        title="Quản lý nguồn"
        subtitle="Danh mục nguồn có thể chỉnh sửa. Nguồn chỉ được gắn “Đã xác minh” sau khi tải và phân tích thật thành công. Tôn trọng robots/điều khoản; không vượt đăng nhập, paywall, CAPTCHA."
        scope="sources"
        actions={
          <>
            <Button variant="primary" onClick={() => setAdding(true)} disabled={mode === "demo"} title={mode === "demo" ? "Không khả dụng trong DEMO" : undefined}><Plus size={14} aria-hidden /> Thêm nguồn</Button>
            <Button onClick={() => seed.mutate()} disabled={seed.isPending}>Nạp danh mục ứng viên{seed.data ? ` (+${seed.data.created})` : ""}</Button>
          </>
        }
      />
      {adding && <AddSource onClose={() => setAdding(false)} />}
      {(toggle.isError || remove.isError) && <p className="mb-2 text-sm text-bad">{[toggle.error, remove.error].map((e) => (e instanceof ApiError ? e.message : e ? "Lỗi" : "")).filter(Boolean).join(" · ")}</p>}
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : q.data!.sources.length === 0 ? (
        <EmptyState title="Chưa có nguồn">Bấm “Nạp danh mục ứng viên” để thêm các nguồn gợi ý (chưa được xác minh).</EmptyState>
      ) : (
        <div className="grid gap-2">
          <SourceSearch value={find} onChange={setFind} sort={sort} onSort={setSort} sorts={["default", "name", "name_desc", "latest", "status", "region", "type"]} shown={q.data!.sources.filter((s) => matchSource(s, find)).length} total={q.data!.sources.length} />
          {sortSources(q.data!.sources.filter((s) => matchSource(s, find) || edit === s.id), sort).map((s) => edit === s.id ? <SourceEditor key={s.id} s={s} onDone={() => setEdit(null)} /> : (
            <Card key={s.id} as="article" className="p-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold">{s.name}</h2>
                <Badge tone={VER_TONE[s.verification]}>{VER_LABEL[s.verification]}</Badge>
                {!s.enabled && <Badge>Đang tắt</Badge>}
                {!s.adapterSupported && <Badge tone="warn">Adapter “{s.adapter}” chưa có</Badge>}
                <Badge>{s.trustTier}</Badge>
                <Badge>{s.region}</Badge>
                <span className="text-xs text-muted">mỗi {s.cadenceMinutes} phút</span>
                <div className="ml-auto flex gap-1">
                  <Button variant="ghost" onClick={() => toggle.mutate(s)} disabled={toggle.isPending} ariaLabel={`${s.enabled ? "Tắt" : "Bật"} nguồn ${s.name}`}><Power size={14} aria-hidden /> {s.enabled ? "Tắt" : "Bật"}</Button>
                  <Button variant="ghost" onClick={() => setEdit(s.id)}>Sửa</Button>
                  {isOwnSource(s.id) && <Button variant="ghost" ariaLabel={`Xoá nguồn ${s.name}`} disabled={remove.isPending} onClick={() => window.confirm(`Xoá nguồn “${s.name}”? Các tin đã lấy về vẫn giữ.`) && remove.mutate(s.id)}><Trash2 size={14} aria-hidden /></Button>}
                </div>
              </div>
              <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 block truncate text-xs text-brand hover:underline">{s.url}</a>
              {isTrouble(s) && (
                <div className="mt-1 flex flex-wrap items-center gap-x-2 rounded-lg bg-bg px-2 py-1 text-xs">
                  {s.state?.lastError && <span className="text-bad">{s.state.lastError}</span>}
                  <span className="text-muted">{explainError(s.state?.lastError) ?? "Nguồn đang lỗi. Mở trang để xem thủ công."}</span>
                  <OpenSite s={s} />
                </div>
              )}
              {s.notes && <p className="mt-1 text-xs text-muted">{s.notes}</p>}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

interface Proposal { name: string; url: string; homepage: string; adapter: "rss" | "html_list"; listConfig: { linkPattern: string; itemMarker: string | null } | null; allowedHosts: string[]; type: Source["type"]; trustTier: Source["trustTier"]; region: Source["region"]; cadenceMinutes: number; robotsNote: string; how: string }
type Discovery = { ok: true; proposal: Proposal; preview: { title: string; link: string; publishedAt: string | null }[]; existing: { id: string; name: string; enabled: boolean } | null } | { ok: false; reason: string; message: string };

const TYPE_LABEL: Record<Source["type"], string> = { university: "Trường đại học", news: "Báo / tin tức", province: "Sở / cơ quan địa phương", ministry: "Bộ", legal_gazette: "Công báo / văn bản", other: "Khác" };
const TIER_LABEL: Record<Source["trustTier"], string> = { official_university: "Chính thức – trường", official_gov: "Chính thức – nhà nước", press: "Báo chí", other: "Khác" };
const REGION_LABEL: Record<Source["region"], string> = { dong_nai: "Đồng Nai", south: "Miền Nam", mekong: "ĐBSCL", national: "Toàn quốc", other: "Khác" };

/** "Thêm nguồn": paste a link → the Worker finds RSS or the article list → preview → save. */
function AddSource({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState("");
  const [f, setF] = useState<Proposal | null>(null);
  const find = useMutation({
    mutationFn: (u: string) => post<Discovery>("/api/sources/discover", { url: u }),
    onSuccess: (r) => setF(r.ok ? r.proposal : null),
  });
  const save = useMutation({
    mutationFn: (p: Proposal) => post<Source>("/api/sources", { ...p, notes: `Thêm bằng link. ${p.how}` }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["sources"] }); onClose(); },
  });
  const r = find.data;
  const inp = "h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm";
  const sel = (label: string, value: string, opts: Record<string, string>, on: (v: string) => void) => (
    <label className="grid gap-1 text-xs">{label}<select className={inp} value={value} onChange={(e) => on(e.target.value)}>{Object.entries(opts).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
  );
  return (
    <Card className="mb-3">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="font-semibold text-navy">Thêm nguồn bằng link</h2>
        <button type="button" aria-label="Đóng thêm nguồn" onClick={onClose} className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-bg"><X size={18} aria-hidden /></button>
      </div>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setF(null); save.reset(); find.mutate(url); }}>
        <label className="grid min-w-[16rem] flex-1 gap-1 text-xs">Link trang web, chuyên mục tin hoặc RSS
          <input className={inp} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="vd: https://dnpu.edu.vn/tin-tuc" inputMode="url" autoCapitalize="none" required />
        </label>
        <Button type="submit" variant="primary" className="self-end" disabled={find.isPending || url.trim().length < 3}><Search size={14} aria-hidden /> {find.isPending ? "Đang kiểm tra…" : "Kiểm tra"}</Button>
      </form>
      <p className="mt-1 text-xs text-muted">App đọc robots.txt, tìm RSS (nếu có), nếu không thì tìm danh sách bài viết trên trang. Không vượt chặn bot, đăng nhập hay CAPTCHA.</p>
      {find.isError && <p className="mt-2 text-sm text-bad">{find.error instanceof ApiError ? find.error.message : "Lỗi"}</p>}
      {r && !r.ok && <p className="mt-2 rounded-lg bg-bg p-2 text-sm text-bad">{r.message}</p>}
      {r?.ok && f && (
        <div className="mt-3 grid gap-3">
          <div className="text-sm">
            <Badge tone="ok">{f.adapter === "rss" ? "RSS" : "Danh sách trên trang"}</Badge> <span className="text-muted">{f.how} {f.robotsNote}</span>
            {r.existing && <p className="mt-1 text-warn">Nguồn này đã có: “{r.existing.name}”{r.existing.enabled ? "" : " (đang tắt — bật lại trong danh sách)"}.</p>}
          </div>
          <div>
            <h3 className="mb-1 text-xs font-semibold text-muted">Xem trước {r.preview.length} tin đầu</h3>
            <ol className="grid gap-1 text-sm">
              {r.preview.map((i) => (
                <li key={i.link} className="truncate">
                  {i.publishedAt && <span className="tabular mr-2 text-xs text-muted">{formatVnDateTime(i.publishedAt)}</span>}
                  <a href={i.link} target="_blank" rel="noopener noreferrer nofollow" className="text-brand hover:underline">{i.title}</a>
                </li>
              ))}
            </ol>
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            <label className="grid gap-1 text-xs md:col-span-2">Tên nguồn<input className={inp} value={f.name} maxLength={160} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            {sel("Loại", f.type, TYPE_LABEL, (v) => setF({ ...f, type: v as Source["type"] }))}
            {sel("Độ tin cậy", f.trustTier, TIER_LABEL, (v) => setF({ ...f, trustTier: v as Source["trustTier"] }))}
            {sel("Vùng", f.region, REGION_LABEL, (v) => setF({ ...f, region: v as Source["region"] }))}
            {sel("Chu kỳ kiểm tra", String(f.cadenceMinutes), { "60": "Mỗi giờ", "120": "Mỗi 2 giờ", "360": "Mỗi 6 giờ", "720": "Mỗi 12 giờ", "1440": "Mỗi ngày" }, (v) => setF({ ...f, cadenceMinutes: Number(v) }))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => save.mutate(f)} disabled={save.isPending || !f.name.trim() || !!r.existing}><Save size={14} aria-hidden /> {save.isPending ? "Đang lưu…" : "Lưu nguồn"}</Button>
            <Button variant="ghost" onClick={onClose}>Huỷ</Button>
            <span className="text-xs text-muted">Nguồn mới là “Ứng viên”; thành “Đã xác minh” sau lần lấy tin thành công đầu tiên.</span>
          </div>
          {save.isError && <p className="text-sm text-bad">{save.error instanceof ApiError ? save.error.message : "Lỗi"}</p>}
        </div>
      )}
    </Card>
  );
}

function SourceEditor({ s, onDone }: { s: SourceRow; onDone: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: s.name, url: s.url, cadenceMinutes: s.cadenceMinutes, enabled: s.enabled, allowedHosts: s.allowedHosts.join(", "), notes: s.notes ?? "" });
  const save = useMutation({
    mutationFn: () => patch(`/api/sources/${s.id}`, { ...f, allowedHosts: f.allowedHosts.split(",").map((h) => h.trim()).filter(Boolean), notes: f.notes || null }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["sources"] }); onDone(); },
  });
  const inp = "h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm";
  return (
    <Card as="article" className="p-3">
      <form className="grid gap-2 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <label className="grid gap-1 text-xs">Tên<input className={inp} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="grid gap-1 text-xs">URL (HTTPS)<input className={inp} type="url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></label>
        <label className="grid gap-1 text-xs">Chu kỳ (phút, ≥ 30)<input className={inp} type="number" min={30} value={f.cadenceMinutes} onChange={(e) => setF({ ...f, cadenceMinutes: Number(e.target.value) })} /></label>
        <label className="grid gap-1 text-xs">Tên miền được phép (cách nhau dấu phẩy)<input className={inp} value={f.allowedHosts} onChange={(e) => setF({ ...f, allowedHosts: e.target.value })} /></label>
        <label className="grid gap-1 text-xs md:col-span-2">Ghi chú<input className={inp} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} className="h-5 w-5" /> Bật</label>
        <div className="flex gap-2 md:justify-end">
          <Button variant="ghost" onClick={onDone}>Huỷ</Button>
          <Button type="submit" variant="primary" disabled={save.isPending}><Save size={14} aria-hidden /> Lưu</Button>
        </div>
        {save.isError && <p className="text-sm text-bad md:col-span-2">{save.error instanceof ApiError ? save.error.message : "Lỗi"}</p>}
      </form>
    </Card>
  );
}

// ───────────────────────── Source health ─────────────────────────

export function SourceHealthPage() {
  const q = useSources();
  const qc = useQueryClient();
  const now = appNow();
  const [checks, setChecks] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<SortKey>("default");
  const test = useMutation({ mutationFn: (id: string) => post<{ ok: boolean; message?: string; check?: SourceCheck }>(`/api/sources/${id}/test`), onSettled: () => qc.invalidateQueries() });
  // Sources without a reader yet are listed apart, not counted as errors.
  const enabled = q.data?.sources.filter((s) => s.enabled && s.adapterSupported) ?? [];
  const noReader = q.data?.sources.filter((s) => s.enabled && !s.adapterSupported) ?? [];
  return (
    <>
      <PageHeader title="Sức khỏe nguồn" subtitle="Trạng thái từng nguồn. “Không có mục mới” khác “lỗi”: một lần kiểm tra thành công mà không có gì mới vẫn là bình thường." scope="sources" />
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
            <StatTile label="Nguồn đang bật" value={enabled.length} />
            <StatTile label="Bình thường" value={enabled.filter((s) => s.sync.state === "fresh").length} tone="ok" />
            <StatTile label="Cũ / một phần" value={enabled.filter((s) => s.sync.state === "stale" || s.sync.state === "partial").length} tone="warn" />
            <StatTile label="Lỗi / chưa chạy" value={enabled.filter((s) => s.sync.state === "failed" || s.sync.state === "never_synced").length} tone="bad" />
          </div>
          <SourceSearch value={find} onChange={setFind} sort={sort} onSort={setSort} sorts={["default", "name", "name_desc", "latest", "success", "status", "errors", "region"]} shown={enabled.filter((s) => matchSource(s, find)).length} total={enabled.length} />
          {noReader.length > 0 && <p className="mb-2 text-xs text-muted">Không tính {noReader.length} nguồn chưa có bộ đọc: {noReader.map((s) => s.name).join("; ")}.</p>}
          <div className="overflow-x-auto rounded-xl border border-line bg-card">
            <table className="w-full min-w-[880px] text-sm">
              <thead className="bg-bg text-left text-xs text-muted">
                <tr><th className="px-3 py-2">Nguồn</th><th>Trạng thái</th><th>Thành công gần nhất</th><th>Lần thử gần nhất</th><th>Kế tiếp</th><th>Lỗi liên tiếp</th><th>Lần gần nhất</th><th /></tr>
              </thead>
              <tbody>
                {sortSources(enabled.filter((s) => matchSource(s, find)), sort).map((s) => (
                  <tr key={s.id} className="border-t border-line align-top">
                    <td className="px-3 py-2"><div className="font-medium">{s.name}</div><div className="flex flex-wrap items-center gap-1"><Badge tone={VER_TONE[s.verification]}>{VER_LABEL[s.verification]}</Badge>{isTrouble(s) && <OpenSite s={s} />}</div></td>
                    <td className="py-2"><Badge tone={s.sync.state === "fresh" ? "ok" : s.sync.state === "failed" ? "bad" : s.sync.state === "never_synced" ? "neutral" : "warn"}>{SYNC_STATE_LABEL[s.sync.state]}</Badge></td>
                    <td className="py-2 text-xs tabular">{s.state?.lastSuccessAt ? <>{formatVnDateTime(s.state.lastSuccessAt)}<br /><span className="text-muted">{relativeVi(s.state.lastSuccessAt, now)}</span></> : "chưa có"}</td>
                    <td className="py-2 text-xs tabular">{s.state?.lastAttemptAt ? formatVnDateTime(s.state.lastAttemptAt) : "chưa có"}</td>
                    <td className="py-2 text-xs tabular">{s.adapterSupported ? (s.state?.nextDueAt ? relativeVi(s.state.nextDueAt, now) : "lượt kế tiếp") : "—"}</td>
                    <td className="py-2 tabular">{s.state?.consecutiveErrors ?? 0}</td>
                    <td className="py-2 text-xs">
                      {s.state ? <>{s.state.lastStatus} · thấy {s.state.lastItemCount ?? 0}, mới {s.state.lastNewCount ?? 0}</> : "—"}
                      {s.state?.lastError && <div className="text-bad">{s.state.lastError}</div>}
                      {explainError(s.state?.lastError) && <div className="text-muted">{explainError(s.state?.lastError)}</div>}
                    </td>
                    <td className="py-2 pr-3">
                      <div className="flex gap-1">
                        <Button variant="ghost" disabled={!s.adapterSupported || test.isPending || mode === "demo"} onClick={() => test.mutate(s.id)} title={mode === "demo" ? "Không khả dụng trong DEMO" : "Kiểm tra trực tiếp ngay"}><PlayCircle size={14} aria-hidden /> Kiểm tra</Button>
                        <Button variant="ghost" onClick={() => setChecks(checks === s.id ? null : s.id)}>Lịch sử</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {test.data && <p className="mt-2 text-sm">{test.data.check ? `Kết quả: ${test.data.check.outcome}, thấy ${test.data.check.itemsSeen} mục${test.data.check.error ? ` — ${test.data.check.error}` : ""}` : test.data.message}</p>}
          {test.isError && <div className="mt-2"><ErrorState error={test.error} /></div>}
          {checks && <ChecksTable sourceId={checks} />}
        </>
      )}
    </>
  );
}

function ChecksTable({ sourceId }: { sourceId: string }) {
  const q = useQuery({ queryKey: ["checks", sourceId], queryFn: () => get<{ checks: SourceCheck[] }>(`/api/sources/${sourceId}/checks`) });
  return (
    <Card className="mt-4">
      <h2 className="mb-2 text-sm font-semibold">Lịch sử kiểm tra: {sourceId}</h2>
      {q.data?.checks.length ? (
        <ul className="grid gap-1 text-xs tabular">{q.data.checks.map((c) => <li key={c.id}>{formatVnDateTime(c.startedAt)} · {c.runner} · {c.outcome} · HTTP {c.httpStatus ?? "-"} · thấy {c.itemsSeen} / mới {c.itemsNew} / đổi {c.itemsChanged} · {c.durationMs ?? "?"} ms {c.error && <span className="text-bad">· {c.error}</span>}</li>)}</ul>
      ) : <p className="text-sm text-muted">Chưa có lần kiểm tra nào.</p>}
    </Card>
  );
}

// ───────────────────────── Logs ─────────────────────────

export function LogsPage() {
  const q = useQuery({ queryKey: ["audit"], queryFn: () => get<{ logs: { id: string; at: string; actor: string; action: string; target: string | null; detail: string | null }[] }>("/api/audit") });
  return (
    <>
      <PageHeader title="Nhật ký" subtitle="Thao tác của chủ sở hữu và hệ thống. Nhật ký không chứa nội dung tài liệu, token hay dữ liệu bí mật. Lịch sử kiểm tra từng nguồn xem ở Sức khỏe nguồn." scope="sources" />
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : q.data!.logs.length === 0 ? <EmptyState title="Chưa có nhật ký" /> : (
        <ul className="grid gap-1 text-sm">{q.data!.logs.map((l) => <li key={l.id} className="rounded-lg border border-line bg-card px-3 py-2"><span className="tabular text-xs text-muted">{formatVnDateTime(l.at)}</span> · <Badge>{l.actor}</Badge> {l.action} {l.target && <code className="text-xs">{l.target}</code>} {l.detail && <span className="text-xs text-muted">— {l.detail}</span>}</li>)}</ul>
      )}
    </>
  );
}

// ───────────────────────── AI & quota ─────────────────────────

interface Usage {
  configured: boolean;
  reason: string | null;
  model: string;
  enabled: boolean;
  keySource: "worker_secret" | "stored" | null;
  keyLast4: string | null;
  relay?: boolean;
  canStoreKey: boolean;
  storageNote: string;
  policy: { maxCallsPerDay: number; maxInputTokensPerDay: number; stopAtFraction: number; resetTimeZone: string };
  window: { start: string; end: string };
  usage: { calls: number; estInputTokens: number; estOutputTokens: number; rateLimited: number; blockedUntil: string | null };
  canSpendNow: { ok: boolean; reason?: string; retryAt?: string | null };
  note: string;
  asOf: string;
}

export function AiQuotaPage() {
  const q = useQuery({ queryKey: ["ai-usage"], queryFn: () => get<Usage>("/api/ai/usage") });
  const models = useMutation({ mutationFn: () => get<{ ok: boolean; message: string; available?: string[] }>("/api/ai/models") });
  const u = q.data;
  const bar = (v: number, max: number) => (
    <div className="h-2.5 w-full rounded-full bg-line" role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={max}>
      <div className={cx("h-2.5 rounded-full", v / max > 0.8 ? "bg-bad" : v / max > 0.5 ? "bg-warn" : "bg-ok")} style={{ width: `${Math.min(100, (v / max) * 100)}%` }} />
    </div>
  );
  return (
    <>
      <PageHeader title="AI & hạn mức" subtitle="Gemini Developer API (gói miễn phí). Không có phương án trả phí dự phòng: khi gần hết hạn mức, hệ thống tự dừng và chờ chu kỳ sau. Tìm kiếm Google (grounding) đang tắt." loadedAt={q.data?.asOf ?? null} />
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : u && (
        <div className="grid gap-4 lg:grid-cols-2">
          <AiSettingsCard u={u} onSaved={() => q.refetch()} models={models} />
          <RelayCard u={u} onSaved={() => q.refetch()} />
          <Card>
            <h2 className="mb-2 font-semibold text-navy">Sử dụng ước tính hôm nay</h2>
            <div className="grid gap-3 text-sm">
              <div><div className="mb-1 flex justify-between"><span>Số lần gọi</span><span className="tabular">{u.usage.calls} / {u.policy.maxCallsPerDay} (dừng ở {Math.round(u.policy.stopAtFraction * 100)}%)</span></div>{bar(u.usage.calls, u.policy.maxCallsPerDay)}</div>
              <div><div className="mb-1 flex justify-between"><span>Token đầu vào (ước tính)</span><span className="tabular">{u.usage.estInputTokens.toLocaleString("vi-VN")} / {u.policy.maxInputTokensPerDay.toLocaleString("vi-VN")}</span></div>{bar(u.usage.estInputTokens, u.policy.maxInputTokensPerDay)}</div>
              <div>Token đầu ra (theo usageMetadata): <span className="tabular">{u.usage.estOutputTokens.toLocaleString("vi-VN")}</span></div>
              <div>Số lần bị giới hạn (429): <span className="tabular">{u.usage.rateLimited}</span>{u.usage.blockedUntil && <> · tạm dừng tới {formatVnDateTime(u.usage.blockedUntil)}</>}</div>
              <div>{u.canSpendNow.ok ? <Badge tone="ok">Có thể gọi AI</Badge> : <Badge tone="warn">Đang dừng: {u.canSpendNow.reason}</Badge>}</div>
            </div>
            <p className="mt-3 text-xs text-muted">{u.note}</p>
          </Card>
        </div>
      )}
    </>
  );
}

function AiSettingsCard({ u, onSaved, models }: { u: Usage; onSaved: () => void; models: ReturnType<typeof useMutation<{ ok: boolean; message: string; available?: string[] }, Error, void>> }) {
  const [key, setKey] = useState("");
  const [model, setModel] = useState(u.model);
  const save = useMutation({
    mutationFn: (b: { apiKey?: string | null; model?: string; enabled?: boolean }) => api<{ configured: boolean; reason: string | null }>("PUT", "/api/ai/settings", b),
    onSuccess: () => { setKey(""); onSaved(); },
  });
  const inp = "h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm md:h-9";
  return (
    <Card>
      <h2 className="mb-2 font-semibold text-navy">Cấu hình AI (Gemini)</h2>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        {u.configured ? <Badge tone="ok">Sẵn sàng</Badge> : <Badge tone="warn">{u.reason}</Badge>}
        {u.keyLast4 && <span className="text-muted">Khoá ••••{u.keyLast4} ({u.keySource === "worker_secret" ? "Worker secret" : "đã lưu từ giao diện"})</span>}
      </div>
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate({ ...(key ? { apiKey: key } : {}), model }); }}>
        <label className="grid gap-1 text-sm">
          API key Gemini (Google AI Studio)
          <input type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder={u.keyLast4 ? "Nhập khoá mới để thay" : "AIza…"} className={inp} disabled={!u.canStoreKey || u.keySource === "worker_secret"} />
        </label>
        <label className="grid gap-1 text-sm">
          Model
          {models.data?.available?.length ? (
            <select value={model} onChange={(e) => setModel(e.target.value)} className={inp}>
              {!models.data.available.includes(model) && <option value={model}>{model} (không còn khả dụng)</option>}
              <option value="gemini-flash-lite-latest">gemini-flash-lite-latest (tự theo bản Flash-Lite mới nhất)</option>
              <option value="gemini-flash-latest">gemini-flash-latest (tự theo bản Flash mới nhất)</option>
              {models.data.available.filter((m) => !/-latest$/.test(m)).map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          ) : (
            <>
              <input value={model} onChange={(e) => setModel(e.target.value.trim())} className={inp} spellCheck={false} list="model-suggest" />
              <datalist id="model-suggest">
                <option value="gemini-flash-lite-latest" />
                <option value="gemini-flash-latest" />
              </datalist>
              <span className="text-xs text-muted">Lưu khoá rồi bấm “Kiểm tra khoá & model” để chọn từ danh sách model khoá của bạn dùng được.</span>
            </>
          )}
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={u.enabled} onChange={(e) => save.mutate({ enabled: e.target.checked })} />
          Bật AI (tự dừng khi gần hết hạn mức miễn phí)
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || (!key && model === u.model)}>Lưu</Button>
          <Button onClick={() => models.mutate()} disabled={!u.keyLast4 || models.isPending}>Kiểm tra khoá & model</Button>
          {u.keySource === "stored" && <Button variant="ghost" onClick={() => window.confirm("Xoá API key đã lưu?") && save.mutate({ apiKey: null })}>Xoá khoá</Button>}
        </div>
      </form>
      {save.isError && <p className="mt-2 text-sm text-bad">{save.error instanceof ApiError ? save.error.message : "Lỗi"}</p>}
      {models.data && <p className={cx("mt-2 text-sm", models.data.ok ? "text-ok" : "text-bad")}>{models.data.message}{models.data.available?.length ? ` · Model Flash khả dụng: ${models.data.available.join(", ")}` : ""}</p>}
      {models.isError && <p className="mt-2 text-sm text-bad">{models.error instanceof ApiError ? models.error.message : "Lỗi"}</p>}
      <ul className="mt-3 list-disc pl-5 text-xs text-muted">
        <li>{u.storageNote} Khoá không bao giờ hiển thị lại, chỉ 4 ký tự cuối.</li>
        <li>Lấy khoá tại aistudio.google.com → Get API key, nên dùng dự án <b>không bật thanh toán</b> để không thể phát sinh phí.</li>
        <li>Chu kỳ hạn mức: {formatVnDateTime(u.window.start)} → {formatVnDateTime(u.window.end)} (giả định đặt lại theo giờ {u.policy.resetTimeZone}).</li>
      </ul>
    </Card>
  );
}

/** Route Gemini calls through the owner's Google Apps Script when Cloudflare's location is refused. */
function RelayCard({ u, onSaved }: { u: Usage; onSaved: () => void }) {
  const [script, setScript] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const save = useMutation({
    mutationFn: (b: { relayUrl?: string | null; relaySecret?: string }) => api<{ configured: boolean }>("PUT", "/api/ai/settings", b),
    onSuccess: () => onSaved(),
  });
  const makeScript = async () => {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const secret = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    await save.mutateAsync({ relaySecret: secret });
    setScript(geminiRelayScript(secret));
    setCopied(false);
  };
  const inp = "h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm md:h-9";
  return (
    <Card>
      <h2 className="mb-1 font-semibold text-navy">Đường truyền qua Google Apps Script</h2>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        {u.relay ? <Badge tone="ok">Đang bật — Gemini được gọi qua Apps Script</Badge> : <Badge>Chưa bật — Worker gọi Gemini trực tiếp</Badge>}
      </div>
      <p className="text-sm text-muted">Bật khi AI báo <i>“User location is not supported”</i>: máy chủ Cloudflare gần Việt Nam (thường ở Hồng Kông) bị Gemini chặn. Apps Script chạy trên máy chủ Google nên không bị chặn. Miễn phí; script chỉ chuyển tiếp yêu cầu Gemini có mật khẩu, không lưu gì.</p>
      <ol className="mt-3 grid list-decimal gap-2 pl-5 text-sm">
        <li>
          <Button onClick={() => void makeScript()} disabled={save.isPending}>Tạo mã Apps Script</Button>
          {script && (
            <div className="mt-2 grid gap-1">
              <textarea readOnly value={script} className="h-40 w-full rounded-lg border border-line bg-bg p-2 font-mono text-[11px]" onFocus={(e) => e.currentTarget.select()} />
              <div className="flex items-center gap-2">
                <Button onClick={() => void navigator.clipboard?.writeText(script).then(() => setCopied(true))}>{copied ? "Đã copy" : "Copy mã"}</Button>
                <span className="text-xs text-muted">Mật khẩu chỉ hiện một lần. Bấm lại “Tạo mã” sẽ đổi mật khẩu (phải dán và Deploy lại).</span>
              </div>
            </div>
          )}
        </li>
        <li>Mở <a className="text-brand hover:underline" href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">script.google.com → Dự án mới</a>, xoá mã có sẵn, dán mã vừa copy, bấm 💾 Lưu.</li>
        <li><b>Deploy → New deployment</b> → bánh răng chọn <b>Web app</b> → Execute as: <b>Me</b> · Who has access: <b>Anyone</b> → Deploy → cấp quyền (Advanced → Go to … → Allow).</li>
        <li>
          Copy <b>Web app URL</b> (dạng https://script.google.com/macros/s/…/exec) và dán vào đây:
          <form className="mt-1 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ relayUrl: url }, { onSuccess: () => setUrl("") }); }}>
            <input value={url} onChange={(e) => setUrl(e.target.value.trim())} placeholder="https://script.google.com/macros/s/…/exec" className={cx(inp, "min-w-0 flex-1")} spellCheck={false} />
            <Button type="submit" variant="primary" disabled={!url || save.isPending}>Lưu link</Button>
          </form>
        </li>
        <li>Bấm <b>“Kiểm tra khoá & model”</b> ở khung trên. Thấy “Khoá hợp lệ” là xong.</li>
      </ol>
      {u.relay && <Button variant="ghost" className="mt-2" onClick={() => window.confirm("Tắt đường truyền Apps Script?") && save.mutate({ relayUrl: null })}>Tắt đường truyền</Button>}
      {save.isError && <p className="mt-2 text-sm text-bad">{save.error instanceof ApiError ? save.error.message : "Lỗi"}</p>}
    </Card>
  );
}

// ───────────────────────── Settings ─────────────────────────

interface Prefs { reminderOffsets: number[]; allowCloudAiForInternal: boolean; aiPrivacyAcknowledgedAt: string | null; theme: "light" | "dark" | "system" }

export function SettingsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["prefs"], queryFn: () => get<{ prefs: Prefs; asOf: string }>("/api/prefs") });
  const save = useMutation({ mutationFn: (b: Record<string, unknown>) => patch("/api/prefs", b), onSuccess: () => qc.invalidateQueries({ queryKey: ["prefs"] }) });
  const p = q.data?.prefs;
  const OFFS = [30, 14, 7, 3, 1, 0];
  return (
    <>
      <PageHeader title="Cài đặt" subtitle="Nhắc hạn, quyền xử lý AI, giao diện và dữ liệu trên thiết bị." loadedAt={q.data?.asOf ?? null} />
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : p && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <h2 className="mb-2 font-semibold text-navy">Nhắc hạn</h2>
            <p className="mb-2 text-sm text-muted">Nhắc lúc 07:00 (giờ Việt Nam) trước mốc hiệu lực/hạn. Chỉ áp dụng cho mốc có bằng chứng.</p>
            <fieldset className="flex flex-wrap gap-3">
              <legend className="sr-only">Số ngày nhắc trước</legend>
              {OFFS.map((o) => (
                <label key={o} className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="h-5 w-5" checked={p.reminderOffsets.includes(o)} onChange={(e) => save.mutate({ reminderOffsets: e.target.checked ? [...p.reminderOffsets, o] : p.reminderOffsets.filter((x) => x !== o) })} />
                  {o === 0 ? "Đúng ngày" : `${o} ngày`}
                </label>
              ))}
            </fieldset>
          </Card>
          <Card>
            <h2 className="mb-2 font-semibold text-navy">Quyền xử lý AI với tài liệu riêng</h2>
            <ul className="mb-2 list-disc pl-5 text-sm text-muted">
              <li>Tài liệu <b>Mật</b>: không bao giờ gửi tới AI đám mây.</li>
              <li>Tài liệu <b>Nội bộ</b>: chỉ khi bạn bật mục dưới đây <i>và</i> xác nhận từng tệp.</li>
              <li>Gói miễn phí Gemini có thể dùng dữ liệu để cải thiện sản phẩm — hãy đọc chính sách trước khi bật.</li>
            </ul>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="h-5 w-5" checked={!!p.aiPrivacyAcknowledgedAt} onChange={(e) => save.mutate({ acknowledgeAiPrivacy: e.target.checked })} />
              Tôi đã đọc chính sách dữ liệu của nhà cung cấp AI{p.aiPrivacyAcknowledgedAt ? ` (${formatVnDateTime(p.aiPrivacyAcknowledgedAt)})` : ""}
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="h-5 w-5" disabled={!p.aiPrivacyAcknowledgedAt} checked={p.allowCloudAiForInternal} onChange={(e) => save.mutate({ allowCloudAiForInternal: e.target.checked })} />
              Cho phép AI đám mây với tài liệu Nội bộ (vẫn cần xác nhận từng tệp)
            </label>
          </Card>
          <Card>
            <h2 className="mb-2 font-semibold text-navy">Giao diện</h2>
            <div className="flex gap-2" role="radiogroup" aria-label="Chủ đề màu">
              {(["system", "light", "dark"] as const).map((t) => (
                <Button key={t} variant={p.theme === t ? "primary" : "secondary"} onClick={() => { applyTheme(t); save.mutate({ theme: t }); }}>{t === "system" ? "Theo hệ thống" : t === "light" ? "Sáng" : "Tối"}</Button>
              ))}
            </div>
          </Card>
          <TelegramCard />
          <DigestCard />
          <Card>
            <h2 className="mb-2 font-semibold text-navy">Dữ liệu trên thiết bị</h2>
            <p className="mb-2 text-sm text-muted">Ứng dụng chỉ lưu đệm giao diện (không lưu dữ liệu riêng tư). Đăng xuất sẽ xoá toàn bộ bộ nhớ đệm.</p>
            <Button onClick={() => { void clearLocalData().then(() => window.alert("Đã xoá bộ nhớ đệm trên thiết bị này.")); }}>Xoá bộ nhớ đệm</Button>
          </Card>
        </div>
      )}
    </>
  );
}

interface TgStatus { configured: boolean; linked: boolean; linkedAt: string | null; botUsername: string | null; lastDailyDate: string | null; lastError: string | null; mode: "webhook" | "polling" | null }

function TelegramCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["telegram"], queryFn: () => get<TgStatus>("/api/telegram/status") });
  const link = useMutation({ mutationFn: () => post<{ deepLink: string; code: string; expiresAt: string; botUsername: string; mode: "webhook" | "polling" }>("/api/telegram/link"), onSuccess: () => qc.invalidateQueries({ queryKey: ["telegram"] }) });
  const poll = useMutation({ mutationFn: () => post<{ linked: boolean }>("/api/telegram/poll"), onSettled: () => qc.invalidateQueries({ queryKey: ["telegram"] }) });
  const unlink = useMutation({ mutationFn: () => del("/api/telegram/link"), onSuccess: () => { link.reset(); void qc.invalidateQueries({ queryKey: ["telegram"] }); } });
  const test = useMutation({ mutationFn: () => post("/api/telegram/test") });
  const t = q.data;
  const err = (e: unknown) => (e instanceof ApiError ? e.message : "Lỗi");
  return (
    <Card className="lg:col-span-2">
      <h2 className="mb-1 font-semibold text-navy">Nhắc hạn qua Telegram</h2>
      <p className="text-sm text-muted">
        Mỗi sáng 07:00 bot gửi lịch trong ngày (quá hạn, hôm nay, ngày mai, 7 ngày tới; thứ Hai kèm tổng hợp tuần trước). Nhắc mốc mới được gửi từ 07:00 đến 21:00, không gửi ban đêm.
        Hạn của công văn <b>Mật</b> chỉ hiện là “🔒 hạn một công văn Mật”, không lộ trích yếu. Lệnh: /homnay, /han, /tuan, /thang.
      </p>
      {q.isLoading ? <Skeleton lines={1} /> : q.isError ? <ErrorState error={q.error} /> : t && !t.configured ? (
        <details className="mt-2 text-sm" open>
          <summary className="cursor-pointer text-brand">Cách bật (5 phút, miễn phí)</summary>
          <ol className="mt-2 list-decimal pl-5 text-muted">
            <li>Trên Telegram, mở <b>@BotFather</b> → gửi <code>/newbot</code> → đặt tên → nhận <b>token</b>.</li>
            <li>Đặt token cho Worker: <code>npx wrangler secret put TELEGRAM_BOT_TOKEN</code> (dán token khi được hỏi). Token không bao giờ nằm trong mã nguồn hay trình duyệt.</li>
            <li>Tải lại trang này → bấm <b>“Kết nối Telegram”</b>.</li>
          </ol>
        </details>
      ) : t && t.linked ? (
        <div className="mt-2 space-y-2 text-sm">
          <p><Badge tone="ok">Đã kết nối</Badge> {t.botUsername ? <>với <b>@{t.botUsername}</b></> : null}{t.linkedAt ? ` · từ ${formatVnDateTime(t.linkedAt)}` : ""}{t.lastDailyDate ? ` · lịch sáng gần nhất ${t.lastDailyDate.split("-").reverse().join("/")}` : ""}</p>
          {t.mode === "polling" && <p className="text-muted">Telegram không gọi tới được Worker, nên Worker tự lấy tin nhắn mỗi 10 phút: nhắc hạn vẫn đúng giờ, nhưng bot trả lời lệnh chậm tối đa ~10 phút.</p>}
          {t.lastError && <p className="text-bad">Lần gửi gần nhất lỗi: {t.lastError}</p>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => test.mutate()} disabled={test.isPending}>Gửi tin thử</Button>
            <Button variant="ghost" onClick={() => window.confirm("Ngắt kết nối Telegram? Bot sẽ thôi gửi nhắc hạn.") && unlink.mutate()}>Ngắt kết nối</Button>
          </div>
          {test.isSuccess && <p className="text-ok">Đã gửi — kiểm tra Telegram.</p>}
          {test.isError && <p className="text-bad">{err(test.error)}</p>}
        </div>
      ) : t && (
        <div className="mt-2 space-y-2 text-sm">
          <Button variant="primary" onClick={() => link.mutate()} disabled={link.isPending}>{link.isPending ? "Đang chuẩn bị…" : "Kết nối Telegram"}</Button>
          {link.isError && <p className="text-bad">{err(link.error)}</p>}
          {link.data && (
            <div className="rounded-lg border border-line bg-bg p-3">
              <p>Mở liên kết dưới đây trên điện thoại hoặc máy có Telegram rồi bấm <b>Start</b> (hiệu lực 15 phút, dùng một lần):</p>
              <a className="mt-1 inline-block break-all font-semibold text-brand" href={link.data.deepLink} target="_blank" rel="noreferrer">{link.data.deepLink}</a>
              <p className="mt-1 text-muted">Hoặc gửi cho @{link.data.botUsername}: <code>/start {link.data.code}</code>. Sau đó bấm <button type="button" className="text-brand underline" disabled={poll.isPending} onClick={() => poll.mutate()}>{poll.isPending ? "Đang kiểm tra…" : "Kiểm tra lại"}</button>.</p>
              {poll.isSuccess && !poll.data.linked && <p className="mt-1 text-warn">Chưa thấy tin /start — bấm Start trong Telegram rồi thử lại.</p>}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function DigestCard() {
  const prev = useMutation({ mutationFn: () => get<{ subject: string; html: string; counts: Record<string, number> }>("/api/digest/preview") });
  return (
    <Card className="lg:col-span-2">
      <h2 className="mb-1 font-semibold text-navy">Bản tin email hằng ngày</h2>
      <p className="text-sm text-muted">Mỗi sáng khoảng 06:30 (giờ Việt Nam), bạn nhận một email gồm: văn bản có hiệu lực hôm nay, văn bản hết hiệu lực hôm nay, văn bản và tin mới trong 24 giờ, thông báo các trường, các mốc trong 7 ngày tới, việc đến hạn và nguồn đang lỗi.</p>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-brand">Cách bật (5 phút, dùng Google Apps Script — miễn phí, gửi bằng Gmail của bạn)</summary>
        <ol className="mt-2 list-decimal pl-5 text-muted">
          <li>Đặt secret <code>DIGEST_SECRET</code> cho Worker: <code>npx wrangler secret put DIGEST_SECRET</code> (một chuỗi ngẫu nhiên dài).</li>
          <li>Vào script.google.com → Dự án mới → dán nội dung <code>collectors/apps-script/DailyDigest.gs</code> và <code>appsscript.json</code>.</li>
          <li>Project Settings → Script Properties: <code>EDUINTEL_API</code> = địa chỉ Worker, <code>DIGEST_SECRET</code> = cùng giá trị ở bước 1.</li>
          <li>Chạy <code>testDigest</code> (cấp quyền) → kiểm tra hộp thư; rồi chạy <code>installDailyTrigger</code> một lần.</li>
        </ol>
      </details>
      <Button className="mt-3" onClick={() => prev.mutate()} disabled={prev.isPending}>Xem trước bản tin hôm nay</Button>
      {prev.isError && <p className="mt-2 text-sm text-bad">{prev.error instanceof ApiError ? prev.error.message : "Lỗi"}</p>}
      {prev.data && (
        <div className="mt-3">
          <div className="mb-1 text-sm"><b>Tiêu đề:</b> {prev.data.subject}</div>
          <iframe title="Xem trước email" sandbox="" srcDoc={prev.data.html} className="h-[520px] w-full rounded-lg border border-line bg-white" />
        </div>
      )}
    </Card>
  );
}

export function applyTheme(t: "light" | "dark" | "system") {
  const el = document.documentElement;
  if (t === "system") el.removeAttribute("data-theme");
  else el.setAttribute("data-theme", t);
  try {
    localStorage.setItem("eduintel:theme", t);
  } catch {
    /* ignore */
  }
}
