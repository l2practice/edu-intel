import { activeFilters, diffDays, type DnuTaxonomy, DOC_STATE_LABEL, docKind, docQueryFrom, docQueryInto, type DocQuery, docRegisterCsv, docState, docTimeliness, docTone, EMPTY_DOC_QUERY, matchesDocQuery, MESSAGE_DOC_KINDS, schoolYearLabel, schoolYearOf, schoolYearsUntil, groupWithAttachments, splitDocKind, driveImporterScript, formatDateOnly, formatVnDateTime, type PrivateDocument, relativeVi, type Source, type SourceState, vnDateOf } from "@eduintel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, FileSpreadsheet, FileText, SlidersHorizontal, ChevronDown, ChevronRight, Download, Eye, Link2, Lock, Paperclip, Search, Settings2, Sparkles, Upload } from "lucide-react";
import { PdfViewer } from "../components/PdfViewer";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge, Button, Card, EmptyState, ErrorState, type ItemView, PageHeader, Skeleton, StatTile, Tip } from "../components/ui";
import { ListWithDetail } from "./lists";
import { OTHER_TOPIC, TaxonomyEditor, topicOf, useTaxonomy } from "./dnuTaxonomy";
import { appNow } from "../lib/clock";
import { ApiError, api, apiRaw, del, get, mode, patch, post } from "../lib/api";

interface DriveStatus { state: "not_configured" | "not_connected" | "connected" | "reconnect_required" | "local_memory"; connectedAt: string | null; message: string }
const ACCEPT = ".pdf,.docx,.xlsx,.png,.jpg,.jpeg";
/** Same as the Apps Script MAX_AI_BYTES: larger imported copies are never sent to AI. */
const AI_READ_LIMIT_BYTES = 8 * 1024 * 1024;
const CLASS_LABEL = { public: "Công khai", internal: "Nội bộ", confidential: "Mật" } as const;

async function sha256File(f: File): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", await f.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface UploadState { name: string; progress: number; error: string | null; done: boolean; note?: string }

/** Per-device view choices (tree or table, hide handled documents). */
function useLocalFlag(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [v, setV] = useState(() => {
    try {
      const x = localStorage.getItem(`eduintel:${key}`);
      return x === null ? initial : x === "1";
    } catch {
      return initial;
    }
  });
  return [v, (n: boolean) => { setV(n); try { localStorage.setItem(`eduintel:${key}`, n ? "1" : "0"); } catch { /* private mode */ } }];
}

export function DnuDocsPage() {
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  // Năm học (?nam=2026-2027 | all), default the current one; each year is loaded in full.
  const today = vnDateOf(appNow());
  const year = sp.get("nam") ?? schoolYearOf(today);
  const setYear = (y: string) => setSp((p) => { const n = new URLSearchParams(p); if (y === schoolYearOf(today)) n.delete("nam"); else n.set("nam", y); return n; }, { replace: true });
  const q = useQuery({ queryKey: ["docs", year], queryFn: () => get<{ docs: PrivateDocument[]; year: string; truncated: boolean; drive: DriveStatus; asOf: string }>(`/api/docs?year=${encodeURIComponent(year)}`) });
  const [reading, setReading] = useState<string | null>(null);
  const connect = useMutation({ mutationFn: () => post<{ url: string }>("/api/drive/connect"), onSuccess: (r) => { window.location.href = r.url; } });
  const [classification, setClassification] = useState<keyof typeof CLASS_LABEL>("internal");
  const [uploads, setUploads] = useState<UploadState[]>([]);
  // Tìm kiếm theo trường (số, trích yếu, loại, nơi ban hành, người ký, khoảng ngày, trạng thái, hạn), kept in the URL.
  const dq = docQueryFrom(sp);
  const setDq = (x: Partial<DocQuery>) => setSp((p) => docQueryInto(p, { ...docQueryFrom(p), ...x }), { replace: true });
  const [advanced, setAdvanced] = useState(() => activeFilters(dq) > (dq.text ? 1 : 0));
  // "Mới": received since the previous visit to this page.
  const [lastVisit] = useState(() => { try { return localStorage.getItem("eduintel:dnu-last-visit"); } catch { return null; } });
  useEffect(() => { try { localStorage.setItem("eduintel:dnu-last-visit", new Date().toISOString()); } catch { /* ignore */ } }, []);
  const fileRef = useRef<HTMLInputElement>(null);
  const drive = q.data?.drive;
  // Files received on Zalo without a Drive link go through the owner's Apps Script (same folder,
  // OCR, groups and Sổ as scanned files); the Drive OAuth upload stays as the fallback.
  const impQ = useQuery({ queryKey: ["importer"], queryFn: () => get<ImporterSettings>("/api/import/settings"), enabled: mode !== "demo" });
  const viaScript = mode !== "demo" && !!impQ.data?.configured;
  const canUpload = viaScript || drive?.state === "connected" || drive?.state === "local_memory";
  const [note, setNote] = useState("");
  const tasksQ = useQuery({ queryKey: ["tasks"], queryFn: () => get<{ tasks: { id: string; title: string; dueDate: string | null; status: string; evidenceItemIds: string[] }[] }>("/api/tasks") });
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
          const r = await apiRaw("PUT", `/api/docs/${doc.id}/chunk?offset=${offset}`, chunk);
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

  const uploadViaScript = async (f: File, idx: number, msg: string) => {
    const set = (p: Partial<UploadState>) => setUploads((u) => u.map((x, i) => (i === idx ? { ...x, ...p } : x)));
    const step = (body: Record<string, unknown>) => post<StepResult>("/api/import/step", body).catch((e: unknown) => ({ ok: false, message: e instanceof ApiError ? e.message : "Lỗi mạng" }) as StepResult);
    try {
      if (f.size > 10 * 1024 * 1024) throw new ApiError(413, "too_large", "Tệp lớn hơn 10 MB: hãy đưa lên Google Drive rồi dán link vào “Quét & ghi sổ”");
      set({ note: "Đang gửi tệp vào Drive của bạn…", progress: 10 });
      const contentB64 = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ""));
        r.onerror = () => rej(new Error("read"));
        r.readAsDataURL(f);
      });
      const up = await post<StepResult>("/api/import/upload", { fileName: f.name, mimeType: f.type, contentB64, classification, note: msg.trim() || undefined });
      if (!up.ok || !up.docId) throw new ApiError(502, "upload", up.message);
      if (up.duplicate) { set({ done: true, progress: 100, note: up.message }); return; }
      const notes = [up.message];
      const imp = impQ.data;
      if ((imp?.ocrScan ?? true) && classification !== "confidential") {
        set({ note: "Đang đọc chữ…", progress: 35 });
        notes.push((await step({ action: "read", docId: up.docId })).message);
      }
      if ((imp?.scanAi ?? "off") !== "off" && classification !== "confidential") {
        set({ note: "Đang cho AI đọc…", progress: 55 });
        notes.push((await step({ action: "analyze", docId: up.docId })).message);
      }
      set({ note: "Đang xếp thư mục…", progress: 75 });
      notes.push((await step({ action: "file", docId: up.docId, ...(msg.trim() ? { text: msg.trim() } : {}) })).message);
      set({ note: "Đang ghi Sổ…", progress: 90 });
      notes.push((await step({ action: "register", docId: up.docId })).message);
      set({ done: true, progress: 100, note: notes.filter(Boolean).join(" · ") });
    } catch (e) {
      set({ error: e instanceof ApiError ? e.message : "Tải lên thất bại", note: undefined });
    } finally {
      void qc.invalidateQueries({ queryKey: ["docs"] });
      void qc.invalidateQueries({ queryKey: ["tasks"] });
    }
  };

  const onFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files];
    const base = uploads.length;
    const msg = note;
    setUploads((u) => [...u, ...list.map((f) => ({ name: f.name, progress: 0, error: null, done: false }))]);
    void list.reduce((p, f, i) => p.then(() => (viaScript ? uploadViaScript(f, base + i, msg) : uploadOne(f, base + i))), Promise.resolve()).then(() => { if (viaScript) setNote(""); });
  };

  // Sub-tab per group of the owner's taxonomy (?nhom=<id>), linkable and kept on reload.
  const { tax, isDefault } = useTaxonomy();
  const labels = tax.groups.map((g) => g.label);
  const [managing, setManaging] = useState(false);
  const [treeView, setTreeView] = useLocalFlag("dnu-tree", true);
  const [hideDone, setHideDone] = useLocalFlag("dnu-hide-done", false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const tab = sp.get("nhom") ?? "all";
  const groupDef = tax.groups.find((g) => g.id === tab) ?? null;
  const group = tab === "none" ? "none" : (groupDef?.label ?? "all");
  const setTab = (id: string) => setSp((p) => { const n = new URLSearchParams(p); if (id === "all") n.delete("nhom"); else n.set("nhom", id); return n; }, { replace: true });
  const all = q.data?.docs ?? [];
  const docs = all
    .filter((d) => group === "all" || (group === "none" ? !labels.includes(d.category ?? "") : d.category === group))
    .filter((d) => !hideDone || docState(d) === "open")
    .filter((d) => matchesDocQuery(d, dq, today));
  const kinds = [...new Set([...MESSAGE_DOC_KINDS, ...all.map(docKind).filter((k): k is string => !!k)])].sort((a, b) => a.localeCompare(b, "vi"));
  const exportCsv = () => {
    const blob = new Blob([docRegisterCsv(docs)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `so-cong-van-den-${year === "all" ? "tat-ca" : year}${groupDef ? `-${groupDef.id}` : ""}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const entries = groupWithAttachments(docs);
  const countIn = (pred: (d: PrivateDocument) => boolean) => groupWithAttachments(all.filter(pred)).length;
  // Tree (group tab): topics in the owner's order, then "Khác"; empty branches are hidden.
  const branches = groupDef && treeView
    ? [...groupDef.topics.map((t) => t.name), OTHER_TOPIC]
        .map((name) => ({ name, entries: entries.filter((x) => topicOf(x.main, groupDef, tax) === name) }))
        .filter((b) => b.entries.length)
    : null;
  // Imported/uploaded copies on Drive still missing the formal fields: read their text (OCR, no AI).
  const toRead = mode === "demo" ? [] : all.filter((d) => !d.textRead && d.driveFileId && d.classification !== "confidential" && d.uploadState === "stored" && (!d.issuer || !d.issuedDate || !d.signatory || !d.number));
  const readAll = async () => {
    let ok = 0;
    for (const [i, d] of toRead.entries()) {
      setReading(`Đang đọc ${i + 1}/${toRead.length}…`);
      const r = await post<{ ok: boolean; message: string }>("/api/import/step", { action: "read", docId: d.id }).catch((e: unknown) => ({ ok: false, message: e instanceof ApiError ? e.message : "Lỗi mạng" }));
      if (r.ok) ok++;
      else if (/bản cũ|Drive API|Chưa cài/.test(r.message)) { window.alert(r.message); break; }
    }
    setReading(null);
    void qc.invalidateQueries({ queryKey: ["docs"] });
    void qc.invalidateQueries({ queryKey: ["tasks"] });
    if (ok < toRead.length) window.alert(`Đọc được ${ok}/${toRead.length} văn bản. Văn bản không đọc được (ảnh mờ, tệp quá lớn) vẫn mở được trên Drive.`);
  };
  const toggleBranch = (name: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(name)) n.delete(name); else n.add(name); return n; });

  return (
    <>
      <PageHeader title="Công văn DNU" subtitle="Lưu bản gốc riêng tư trên Google Drive của bạn (quyền drive.file, thư mục riêng, không tạo liên kết chia sẻ). Phân loại trước khi dùng AI: mặc định Nội bộ; tài liệu Mật không bao giờ gửi tới AI đám mây." loadedAt={q.data?.asOf ?? null} />
      {driveMsg && <div className="mb-3 rounded-lg bg-info-bg px-3 py-2 text-sm">{driveMsg === "connected" ? "Đã kết nối Google Drive." : `Kết nối Drive không thành công: ${driveMsg}`}</div>}
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState error={q.error} /> : (
        <div className="grid gap-4">
          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-navy">Google Drive</h2>
              <Badge tone={drive?.state === "connected" ? "ok" : drive?.state === "reconnect_required" ? "bad" : "neutral"}>
                {{ connected: "Đã kết nối", reconnect_required: "Cần kết nối lại", not_connected: "Chưa kết nối", not_configured: "Chưa cấu hình", local_memory: "Bộ nhớ tạm" }[drive?.state ?? "not_configured"]}
              </Badge>
              {drive?.connectedAt && <span className="text-xs text-muted">từ {formatVnDateTime(drive.connectedAt)}</span>}
              {(drive?.state === "not_connected" || drive?.state === "reconnect_required") && (
                <Button variant="primary" className="ml-auto" onClick={() => connect.mutate()} disabled={connect.isPending}><Link2 size={16} aria-hidden /> {drive.state === "reconnect_required" ? "Kết nối lại" : "Kết nối Google Drive"}</Button>
              )}
            </div>
            {drive?.state === "not_configured" && <p className="mt-2 text-sm text-muted">Chỉ cần cho việc <b>tải tệp lên từ máy</b>: cấu hình GOOGLE_OAUTH_CLIENT_ID/SECRET trên Worker (hướng dẫn: docs/DRIVE_SETUP.md). Công văn được chia sẻ qua Drive thì dùng “Tự động nhập” bên dưới — không cần cấu hình này.</p>}
            {drive?.state === "local_memory" && <p className="mt-2 text-sm text-muted">{mode === "demo" ? "DEMO: tệp chỉ lưu trong bộ nhớ của tab để thử tính năng; tải lại trang là mất. Bản triển khai thật lưu trên Google Drive của bạn." : "Chế độ cục bộ: tệp lưu trong bộ nhớ."}</p>}
            {drive?.state === "reconnect_required" && <p className="mt-2 text-sm text-bad">Token đã bị thu hồi hoặc hết hạn (ứng dụng OAuth ở chế độ Testing hết hạn sau ~7 ngày).</p>}
          </Card>

          <ImporterCard />

          <DocStats docs={q.data?.docs ?? []} tasks={tasksQ.data?.tasks ?? []} />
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
              <Button variant="primary" disabled={!canUpload} onClick={() => fileRef.current?.click()}><Upload size={16} aria-hidden /> Chọn tệp (PDF, DOCX, XLSX, ảnh; ≤ {viaScript ? "10" : "25"} MB)</Button>
            </div>
            {viaScript && (
              <label className="mt-3 grid gap-1 text-sm">
                Tin nhắn kèm theo (không bắt buộc) — dán trước khi chọn tệp
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={5000} placeholder="vd: Kính gửi quý thầy cô văn bản số 2360 V/v khảo sát … Quý thầy cô thực hiện khảo sát đến ngày 11/12/2026 ạ!" className="rounded-lg border border-line bg-bg p-2 text-sm" />
              </label>
            )}
            {!canUpload && <p className="mt-2 text-xs text-muted">Cần cài trình quét Drive (Apps Script, mục “Tự động nhập” ở trên) hoặc kết nối Google Drive trước khi tải lên.</p>}
            <p className="mt-2 text-xs text-muted">
              {viaScript
                ? "Dùng cho công văn nhận qua Zalo mà không có link Drive. Tệp được lưu vào thư mục Drive của bạn như khi quét: đọc chữ, xếp vào Năm học → nhóm, ghi Sổ. Từ tin nhắn kèm theo, app lấy số, trích yếu và hạn (tạo việc cần làm)."
                : "Sau khi tải lên: mở tệp để nhập/kiểm tra thông tin, bấm “AI trích xuất” (nếu phân loại cho phép), đặt hạn → tự tạo việc cần làm và nhắc hạn."}
            </p>
            {uploads.length > 0 && (
              <ul className="mt-3 grid gap-1 text-sm">
                {uploads.map((u, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{u.name}</span>
                    {u.error ? <Badge tone="bad">{u.error}</Badge> : u.done ? <Badge tone="ok">Đã lưu</Badge> : <progress value={u.progress} max={100} className="w-32" aria-label={`Tiến độ ${u.name}`} />}
                    {u.note && <span className="basis-full text-xs text-muted">{u.note}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <section aria-label="Tài liệu" className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-navy">Tài liệu ({entries.length})</h2>
              <label className="sr-only" htmlFor="doc-filter">Lọc</label>
              <label className="sr-only" htmlFor="doc-year">Năm học</label>
              <select id="doc-year" value={year} onChange={(e) => setYear(e.target.value)} className="h-10 rounded-lg border border-line bg-card px-2 text-sm">
                {schoolYearsUntil(today, 2025).map((y) => <option key={y} value={y}>{schoolYearLabel(y)}</option>)}
                <option value="all">Tất cả các năm</option>
              </select>
              {toRead.length > 0 && (
                <Tip text="Google Drive đọc chữ trong tệp (OCR, không dùng AI) để điền số, ngày, nơi ban hành, người ký còn trống">
                  <Button variant="ghost" onClick={() => void readAll()} disabled={!!reading}><FileText size={16} aria-hidden /> {reading ?? `Đọc chữ ${toRead.length} văn bản còn thiếu`}</Button>
                </Tip>
              )}
              <label className="ml-auto flex items-center gap-1.5 text-sm"><input type="checkbox" className="h-4 w-4" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> Ẩn đã xử lý / chỉ lưu</label>
              {groupDef && (
                <div role="group" aria-label="Kiểu xem" className="flex overflow-hidden rounded-lg border border-line text-sm">
                  {([[true, "Cây"], [false, "Bảng"]] as const).map(([v, l]) => (
                    <button key={l} type="button" aria-pressed={treeView === v} onClick={() => setTreeView(v)} className={`h-10 px-3 ${treeView === v ? "bg-brand text-white" : "bg-card text-muted hover:text-ink"}`}>{l}</button>
                  ))}
                </div>
              )}
              <input id="doc-filter" type="search" value={dq.text} onChange={(e) => setDq({ text: e.target.value })} placeholder="Tìm trích yếu, số, nơi ban hành, nội dung…" className="h-10 w-64 max-w-full rounded-lg border border-line bg-card px-3 text-sm" />
              <Button onClick={() => setAdvanced((v) => !v)} aria-expanded={advanced}><SlidersHorizontal size={16} aria-hidden /> Tìm nâng cao{activeFilters(dq) - (dq.text ? 1 : 0) > 0 ? ` (${activeFilters(dq) - (dq.text ? 1 : 0)})` : ""}</Button>
              <Tip text="Sổ công văn đến của danh sách đang xem (theo năm học, nhóm và bộ lọc), mở bằng Excel" align="right">
                <Button onClick={exportCsv} disabled={!docs.length}><FileSpreadsheet size={16} aria-hidden /> Xuất sổ</Button>
              </Tip>
            </div>
            {advanced && <AdvancedSearch q={dq} set={setDq} kinds={kinds} />}
            <div className="mb-3 flex items-end gap-1 border-b border-line">
            <div role="tablist" aria-label="Nhóm công văn" className="min-w-0 flex-1 overflow-x-auto">
              <div className="flex min-w-max gap-1">
                {[{ id: "all", label: "Tất cả", n: countIn(() => true) }, ...tax.groups.map((g) => ({ id: g.id, label: g.short, n: countIn((d) => d.category === g.label) })), { id: "none", label: "VB khác", n: countIn((d) => !labels.includes(d.category ?? "")) }].map((t) => (
                  <button key={t.id} type="button" role="tab" aria-selected={tab === t.id || (t.id === "all" && group === "all")} onClick={() => setTab(t.id)} className={`min-h-11 whitespace-nowrap border-b-[3px] px-3 pt-2 text-sm ${tab === t.id || (t.id === "all" && group === "all") ? "border-brand font-bold text-brand" : "border-transparent text-muted hover:text-ink"}`}>
                    {t.label} <span className="ml-0.5 rounded-full bg-bg px-1.5 text-xs">{t.n}</span>
                  </button>
                ))}
              </div>
            </div>
            <Tip text="Thêm, đổi tên, xoá nhóm và chủ đề" align="right">
              <button type="button" aria-label="Quản lý nhóm" aria-expanded={managing} onClick={() => setManaging((m) => !m)} className={`mb-1 inline-flex h-10 items-center gap-1 rounded-lg px-2 text-sm ${managing ? "bg-bg text-brand" : "text-muted hover:bg-bg hover:text-ink"}`}><Settings2 size={16} aria-hidden /> <span className="hidden sm:inline">Quản lý nhóm</span></button>
            </Tip>
            </div>
            {managing && <TaxonomyEditor tax={tax} isDefault={isDefault} docs={all} onClose={() => setManaging(false)} />}
            {q.data?.truncated && <p className="mb-2 text-xs text-warn">Đang hiện 2000 văn bản mới nhất; chọn một năm học để xem đủ.</p>}
            {docs.length === 0 && activeFilters(dq) > 0 ? <EmptyState title="Không có công văn nào khớp bộ lọc"><Button onClick={() => setDq(EMPTY_DOC_QUERY)}>Xoá bộ lọc</Button></EmptyState> : docs.length === 0 ? <EmptyState title={year === "all" ? "Chưa có tài liệu" : `Chưa có tài liệu trong ${schoolYearLabel(year).toLowerCase()}`} icon={<Lock size={24} aria-hidden />}>Tài liệu tải lên chỉ bạn xem được. Văn bản các năm trước: chọn năm học ở trên.</EmptyState> : (
              <div className="overflow-x-auto rounded-lg border border-line bg-card">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th className="hidden px-3 py-2 font-medium md:table-cell">Ngày nhận</th>
                      <th className="hidden px-2 py-2 font-medium md:table-cell">Số</th>
                      <th className="px-3 py-2 font-medium md:px-2">Trích yếu</th>
                      <th className="px-2 py-2 font-medium">Hạn</th>
                      {group === "none" && <th className="px-2 py-2 font-medium">Dời sang nhóm</th>}
                      <th className="px-3 py-2 text-right font-medium"><span className="sr-only">Mở tệp, chi tiết</span></th>
                    </tr>
                  </thead>
                  {branches
                    ? branches.map((b) => (
                        <TreeBranch key={b.name} name={b.name} count={b.entries.length} open={!collapsed.has(b.name)} onToggle={() => toggleBranch(b.name)}>
                          {b.entries.map((x) => <DocRow key={x.main.id} d={x.main} attachments={x.attachments} showMove={false} tax={tax} isNew={!!lastVisit && x.main.createdAt > lastVisit} />)}
                        </TreeBranch>
                      ))
                    : entries.map((x) => <DocRow key={x.main.id} d={x.main} attachments={x.attachments} showMove={group === "none"} tax={tax} isNew={!!lastVisit && x.main.createdAt > lastVisit} />)}
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}

interface ImporterSettings { configured: boolean; scriptUrl: string | null; sheetUrl: string | null; destFolderId: string | null; aiForImported: boolean; scanAi: "off" | "small"; ocrScan: boolean; lastSeenAt: string | null; imported: number; apiBase: string; canStore: boolean }
interface FinishResult {
  receivedDate: string | null;
  rows: { stt: number; kind: string | null; number: string | null; subject: string; group: string | null; topic: string | null; deadline: string | null; fileUrl: string | null; classifiedBy: string | null }[];
  sheet: { ok?: boolean; sheetUrl?: string; added?: number; updated?: number; skipped?: number; message?: string } | null;
  toFile: string[];
}
interface PlanResult { receivedDate: string | null; rows: number; links: { url: string; title: string; ok: boolean; message?: string; skipped: string[] }[]; files: { link: number; id: string; name: string; size: number; known: boolean }[] }
interface StepResult { ok: boolean; message: string; docId?: string | null; duplicate?: boolean; skipped?: boolean; moved?: boolean; group?: string | null }
type FileState = "wait" | "run" | "ok" | "warn" | "skip" | "err";
interface FileRow { id: string; name: string; state: FileState; note: string; group: string | null }
interface ScanRun { running: boolean; pct: number; current: string; links: PlanResult["links"]; files: FileRow[]; known: number; result: FinishResult | null; error: string | null }

const STEP_LABEL = { copy: "Chép tệp vào thư mục của bạn", read: "Đọc chữ (Google Drive OCR)", analyze: "AI đọc & phân loại", file: "Xếp vào thư mục nhóm" } as const;

/**
 * Runs "Quét & ghi sổ" as short requests (plan → per file: copy, AI, file → register), so the page
 * shows what is happening and how far along it is, and one slow file cannot time out the whole run.
 */
function useScanRun(onChange: () => void, useAi: boolean, useOcr: boolean) {
  const [run, setRun] = useState<ScanRun | null>(null);
  const start = async (text: string) => {
    let st: ScanRun = { running: true, pct: 0, current: "Đọc tin nhắn và liệt kê tệp trong link…", links: [], files: [], known: 0, result: null, error: null };
    const set = (p: Partial<ScanRun>) => { st = { ...st, ...p }; setRun(st); };
    const setFile = (i: number, p: Partial<FileRow>) => set({ files: st.files.map((f, k) => (k === i ? { ...f, ...p } : f)) });
    setRun(st);
    try {
      const plan = await post<PlanResult>("/api/import/plan", { text });
      const fresh = plan.files.filter((f) => !f.known);
      const per = 2 + (useAi ? 1 : 0) + (useOcr ? 1 : 0); // copy (+ OCR) (+ AI) + file
      const total = 2 + fresh.length * per; // plan + steps per new file + register
      let done = 1;
      const tick = (n = 1) => { done += n; set({ pct: Math.round((done / total) * 100) }); };
      set({ links: plan.links, known: plan.files.length - fresh.length, files: fresh.map((f) => ({ id: f.id, name: f.name, state: "wait", note: "", group: null })), pct: Math.round((1 / total) * 100) });
      for (const [i, f] of fresh.entries()) {
        const label = (k: keyof typeof STEP_LABEL) => `${STEP_LABEL[k]}: ${f.name} (${i + 1}/${fresh.length})`;
        setFile(i, { state: "run", note: "Đang chép…" });
        set({ current: label("copy") });
        try {
          const c = await post<StepResult>("/api/import/step", { action: "copy", fileId: f.id });
          tick();
          if (!c.ok || !c.docId) { setFile(i, { state: "err", note: c.message }); tick(per - 1); continue; }
          if (c.duplicate) { setFile(i, { state: "skip", note: c.message }); tick(per - 1); continue; }
          const docId = c.docId;
          let ocr: StepResult | null = null;
          if (useOcr) {
            setFile(i, { note: "Đang đọc chữ…" });
            set({ current: label("read") });
            ocr = await post<StepResult>("/api/import/step", { action: "read", docId }).catch((e: unknown) => ({ ok: false, message: e instanceof ApiError ? e.message : "Lỗi mạng" }));
            tick();
          }
          let ai: StepResult | null = null;
          if (useAi) {
            setFile(i, { note: "Đang cho AI đọc…" });
            set({ current: label("analyze") });
            ai = await post<StepResult>("/api/import/step", { action: "analyze", docId });
            tick();
          }
          setFile(i, { note: "Đang xếp thư mục…" });
          set({ current: label("file") });
          const m = await post<StepResult>("/api/import/step", { action: "file", docId, text });
          tick();
          // The file is in Drive either way; AI trouble or an unknown group is a warning, not a failure.
          const state: FileState = !m.ok ? "err" : (ai && !ai.ok) || (ocr && !ocr.ok) || !m.group ? "warn" : "ok";
          setFile(i, { state, group: m.group ?? null, note: [ocr?.message, ai?.message, m.message].filter(Boolean).join(" · ") });
        } catch (e) {
          // One file failing must not stop the others.
          setFile(i, { state: "err", note: e instanceof ApiError ? e.message : "Lỗi mạng" });
          done = 1 + (i + 1) * per;
          set({ pct: Math.round((done / total) * 100) });
        }
      }
      set({ current: "Ghi Sổ công văn (Google Sheet)…" });
      const result = await post<FinishResult>("/api/import/finish", { text, titles: plan.links.map((l) => l.title) });
      // Documents imported earlier that just got their group from the message: file them into folders too.
      let moved = 0;
      for (const [j, docId] of result.toFile.entries()) {
        set({ current: `Xếp thư mục các tài liệu đã nhập trước (${j + 1}/${result.toFile.length})`, pct: Math.min(99, Math.round(((done + j / result.toFile.length) / total) * 100)) });
        const m = await post<StepResult>("/api/import/step", { action: "file", docId, text }).catch(() => null);
        if (m?.moved) moved++;
      }
      set({ running: false, pct: 100, current: result.toFile.length ? `Xong · gán nhóm và xếp thư mục thêm ${moved} tài liệu đã nhập trước` : "Xong", result });
    } catch (e) {
      set({ running: false, error: e instanceof ApiError ? e.message : "Lỗi mạng" });
    } finally {
      onChange();
    }
  };
  return { run, start };
}

/** Paste a Drive link received over Zalo → the owner's Apps Script copies, AI classifies by DNU group. */
function ImporterCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["importer"], queryFn: () => get<ImporterSettings>("/api/import/settings"), enabled: mode !== "demo" });
  const s = q.data;
  const [link, setLink] = useState("");
  const [folder, setFolder] = useState("");
  const [scriptUrl, setScriptUrl] = useState("");
  const [script, setScript] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const save = useMutation({
    mutationFn: (b: { secret?: string; destFolder?: string; scriptUrl?: string | null; aiForImported?: boolean; scanAi?: "off" | "small"; ocrScan?: boolean }) => api<{ ok: boolean; destFolderId: string }>("PUT", "/api/import/settings", b),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["importer"] }),
  });
  const ping = useMutation({ mutationFn: () => post<{ ok: boolean; version?: number; folder?: string; message?: string }>("/api/import/ping") });
  const { run, start } = useScanRun(() => { void qc.invalidateQueries({ queryKey: ["docs"] }); void qc.invalidateQueries({ queryKey: ["tasks"] }); void qc.invalidateQueries({ queryKey: ["importer"] }); }, (s?.scanAi ?? "off") !== "off", s?.ocrScan ?? true);
  const busy = !!run?.running;
  const makeScript = async () => {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const secret = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const r = await save.mutateAsync({ secret, ...(folder ? { destFolder: folder } : {}) });
    setScript(driveImporterScript({ apiBase: s!.apiBase, secret, destFolderId: r.destFolderId }));
    setCopied(false);
  };
  if (mode === "demo") return null;
  const inp = "h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm md:h-10";
  const ready = !!s?.configured;
  const r = run?.result ?? null;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-navy">Dán tin nhắn công văn (Zalo) → Quét & ghi sổ</h2>
        {s?.sheetUrl && <a href={s.sheetUrl} target="_blank" rel="noopener noreferrer" className="ml-auto text-sm font-medium text-brand hover:underline">Mở Sổ công văn (Google Sheet) ↗</a>}
      </div>
      <p className="mt-1 text-sm text-muted">Dán nguyên tin nhắn của Khoa (danh sách “1. Quyết định số … V/v …” và link Drive). Ứng dụng tách link để lấy tệp về thư mục Drive của bạn, ghi từng văn bản thành một dòng trong <b>Sổ công văn</b> (Ngày nhận · Loại · Số · Trích yếu · Nhóm · Loại cụ thể · Hạn · Tệp), AI phân loại theo nhóm DNU và đề xuất việc cần làm theo các hạn trong văn bản.</p>
      <form className="mt-3 grid gap-2" onSubmit={(e) => { e.preventDefault(); if (link.trim() && !busy) void start(link.trim()); }}>
        <textarea value={link} onChange={(e) => setLink(e.target.value)} rows={6} placeholder={"Kính gửi quý thầy cô:\n1. Quyết định số 2311 V/v …\n2. Công văn số 2319 V/v …\nQuý thầy cô xem văn bản tại link: https://drive.google.com/drive/folders/…"} className="w-full rounded-lg border border-line bg-bg p-3 text-sm" aria-label="Tin nhắn hoặc link Google Drive" disabled={!ready} />
        <div className="flex flex-wrap items-center gap-3"><Button type="submit" variant="primary" disabled={!ready || link.trim().length < 10 || busy}><Sparkles size={16} aria-hidden /> {busy ? "Đang quét & ghi sổ…" : "Quét & ghi sổ"}</Button>
          <label className="flex max-w-full flex-wrap items-center gap-2 text-sm text-muted">
            Khi quét:
            <select className="h-10 min-w-0 max-w-full rounded-lg border border-line bg-bg px-2 text-sm text-ink" value={s?.scanAi ?? "off"} disabled={busy || !s} onChange={(e) => save.mutate({ scanAi: e.target.value as "off" | "small" })}>
              <option value="off">Không dùng AI — phân loại theo trích yếu</option>
              <option value="small">AI đọc tệp ≤ 8 MB (tốn hạn mức)</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-sm text-muted" title="Google Drive đọc chữ trong bản sao (không dùng AI) để điền số, ngày, nơi ban hành, người ký. Cần Apps Script v7 và dịch vụ Drive API.">
            <input type="checkbox" className="h-4 w-4" checked={s?.ocrScan ?? true} disabled={busy || !s} onChange={(e) => save.mutate({ ocrScan: e.target.checked })} />
            Đọc chữ (OCR Google Drive)
          </label>
        </div>
      </form>
      {!ready && s && <p className="mt-2 text-sm text-warn">Cần cài đặt một lần (khoảng 5 phút) trước khi quét — mở “Cài đặt lần đầu” bên dưới.</p>}
      {run && <ScanProgress run={run} />}
      {r && (
        <div className="mt-3 grid gap-3 rounded-lg bg-bg p-3 text-sm">
          {r.rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead><tr className="border-b border-line text-left text-xs text-muted"><th className="py-1 pr-2">Loại · Số</th><th className="py-1 pr-2">Trích yếu</th><th className="py-1 pr-2">Nhóm</th><th className="py-1">Tệp</th></tr></thead>
                <tbody>
                  {r.rows.map((x) => (
                    <tr key={x.stt} className="border-b border-line/60 align-top last:border-0">
                      <td className="whitespace-nowrap py-1 pr-2 font-medium">{x.kind} {x.number}</td>
                      <td className="py-1 pr-2">{x.subject}{x.deadline && <b className="text-bad"> · hạn {formatDateOnly(x.deadline)}</b>}</td>
                      <td className="py-1 pr-2">{x.group ? <>{x.group}{x.topic && <div className="text-xs text-muted">{x.topic}</div>}</> : <span className="text-muted">Chưa rõ</span>}</td>
                      <td className="py-1">{x.fileUrl ? <a className="text-brand hover:underline" href={x.fileUrl} target="_blank" rel="noopener noreferrer">Mở</a> : <span className="text-xs text-muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {r.sheet && (r.sheet.sheetUrl ? <p>Thêm <b>{r.sheet.added}</b> dòng mới vào <a className="font-medium text-brand hover:underline" href={r.sheet.sheetUrl} target="_blank" rel="noopener noreferrer">Sổ công văn ↗</a>{r.sheet.updated ? ` · bổ sung ${r.sheet.updated} dòng đã có (link tệp, nhóm…)` : ""}{r.sheet.skipped ? ` · ${r.sheet.skipped} dòng đã có, không đổi` : ""}.</p> : <p className="text-bad">Không ghi được Sheet: {r.sheet.message}</p>)}
        </div>
      )}

      <button type="button" className="mt-4 text-sm font-medium text-brand hover:underline" aria-expanded={showSetup || !ready} onClick={() => setShowSetup((v) => !v)}>
        {ready ? (showSetup ? "Ẩn cài đặt" : "Cài đặt trình quét") : "Cài đặt lần đầu"}
      </button>
      {(showSetup || (!ready && s)) && (
        <div className="mt-2 grid gap-3 border-t border-line pt-3 text-sm">
          <label className="grid gap-1">
            Thư mục Drive của bạn để lưu bản sao (link hoặc mã)
            <input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder={s?.destFolderId ? `Đang dùng: ${s.destFolderId}` : "https://drive.google.com/drive/folders/…"} className={inp} spellCheck={false} />
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 h-5 w-5" checked={!!s?.aiForImported} onChange={(e) => save.mutate({ aiForImported: e.target.checked })} />
            <span>Tôi xác nhận được phép gửi công văn quét được (Nội bộ) tới AI để phân loại và trích hạn. <span className="text-muted">Cần bật thêm “AI cho tài liệu Nội bộ” trong Hệ thống → Cài đặt. Tệp có chữ “MẬT” trong tên không bao giờ gửi AI.</span></span>
          </label>
          <ol className="grid list-decimal gap-2 pl-5">
            <li>
              <Button variant="primary" onClick={() => void makeScript()} disabled={save.isPending || !s || (!folder && !s.destFolderId) || !s.canStore}>Tạo mã Apps Script</Button>
              {!folder && !s?.destFolderId && <span className="ml-2 text-xs text-muted">Dán link thư mục trước.</span>}
              {script && (
                <div className="mt-2 grid gap-1">
                  <textarea readOnly value={script} className="h-40 w-full rounded-lg border border-line bg-bg p-2 font-mono text-[11px]" onFocus={(e) => e.currentTarget.select()} />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button onClick={() => void navigator.clipboard?.writeText(script).then(() => setCopied(true))}>{copied ? "Đã copy" : "Copy mã"}</Button>
                    <span className="text-xs text-muted">Mật khẩu trong mã chỉ hiện một lần; tạo mã lại thì phải dán và Deploy lại.</span>
                  </div>
                </div>
              )}
            </li>
            <li>Đăng nhập Google bằng <b>tài khoản được chia sẻ công văn</b>, mở <a className="text-brand hover:underline" href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">script.google.com → Dự án mới</a>, xoá mã có sẵn, dán mã, bấm 💾 Lưu.</li>
            <li>Để <b>đọc chữ</b> (OCR): thanh bên trái → <b>Services</b> (+) → <b>Drive API</b> → Add.</li>
            <li>Chọn hàm <b>setup</b> → <b>Run</b> → cấp quyền (Advanced → Go to … → Allow).</li>
            <li><b>Deploy → New deployment</b> → bánh răng chọn <b>Web app</b> → Execute as: <b>Me</b> · Who has access: <b>Anyone</b> → Deploy.</li>
            <li>
              Dán <b>Web app URL</b> vào đây:
              <form className="mt-1 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ scriptUrl }, { onSuccess: () => { setScriptUrl(""); ping.mutate(); } }); }}>
                <input value={scriptUrl} onChange={(e) => setScriptUrl(e.target.value.trim())} placeholder={s?.scriptUrl ?? "https://script.google.com/macros/s/…/exec"} className={`${inp} min-w-0 flex-1`} spellCheck={false} />
                <Button type="submit" disabled={!scriptUrl || save.isPending}>Lưu link</Button>
                <Button onClick={() => ping.mutate()} disabled={!s?.scriptUrl || ping.isPending}>{ping.isPending ? "Đang kiểm tra…" : "Kiểm tra kết nối"}</Button>
              </form>
              {ping.data?.ok && <p className="mt-1 text-ok">✓ Kết nối được: Apps Script phiên bản {ping.data.version ?? "?"}, thư mục “{ping.data.folder}”, gọi lại EduIntel thành công.</p>}
              {ping.data?.ok && (ping.data.version ?? 0) < 8 && <p className="mt-1 text-warn">Có bản Apps Script mới (v8: tải tệp nhận qua Zalo lên Drive). Bấm “Tạo mã Apps Script”, dán thay mã cũ, Lưu, rồi Deploy → Manage deployments → ✏️ → New version → Deploy.</p>}
              {ping.data && !ping.data.ok && <p className="mt-1 text-bad">{ping.data.message}</p>}
              {ping.isError && <p className="mt-1 text-bad">{ping.error instanceof ApiError ? ping.error.message : "Lỗi"}</p>}
            </li>
          </ol>
          {save.isError && <p className="text-bad">{save.error instanceof ApiError ? save.error.message : "Lỗi"}</p>}
        </div>
      )}
    </Card>
  );
}

const FILE_ICON: Record<FileState, string> = { wait: "○", run: "◐", ok: "✓", warn: "!", skip: "–", err: "✕" };
const FILE_TONE: Record<FileState, string> = { wait: "text-muted", run: "text-brand", ok: "text-ok", warn: "text-warn", skip: "text-muted", err: "text-bad" };

function ScanProgress({ run }: { run: ScanRun }) {
  const okN = run.files.filter((f) => f.state === "ok" || f.state === "warn").length;
  const warnN = run.files.filter((f) => f.state === "warn").length;
  const errN = run.files.filter((f) => f.state === "err").length;
  return (
    <div className="mt-3 grid gap-2 rounded-lg border border-line p-3 text-sm" aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        <span className={`min-w-0 break-words ${run.error ? "text-bad" : run.running ? "text-ink" : "text-ok"}`}>{run.error ?? run.current}</span>
        <b className="shrink-0 tabular-nums">{run.pct}%</b>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={run.pct} aria-label="Tiến trình quét">
        <div className={`h-full rounded-full transition-[width] duration-300 ${run.error ? "bg-bad" : "bg-brand"}`} style={{ width: `${run.pct}%` }} />
      </div>
      {run.links.map((l, k) => (
        <p key={k} className="text-xs text-muted">
          {l.ok ? <>Thư mục <b className="text-ink">{l.title}</b>: {run.files.length} tệp mới{run.known ? ` · ${run.known} tệp đã có (bỏ qua)` : ""}{l.skipped.length ? ` · ${l.skipped.length} tệp không hỗ trợ` : ""}</> : <span className="text-bad">{l.message}</span>}
        </p>
      ))}
      {run.files.length > 0 && (
        <>
          <p className="text-xs text-muted">Tệp: {okN} xong{warnN ? ` (${warnN} cần xem lại)` : ""}{errN ? ` · ${errN} lỗi` : ""} / {run.files.length}</p>
          <ul className="grid max-h-64 gap-1 overflow-y-auto text-xs">
            {run.files.map((f) => (
              <li key={f.id} className="flex gap-2">
                <span className={`w-4 shrink-0 text-center ${FILE_TONE[f.state]}`} aria-hidden>{FILE_ICON[f.state]}</span>
                <span className="min-w-0 flex-1"><span className="font-medium">{f.name}</span>{f.note && <span className={f.state === "err" ? "text-bad" : "text-muted"}> — {f.note}</span>}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function DocStats({ docs, tasks }: { docs: PrivateDocument[]; tasks: { id: string; title: string; dueDate: string | null; status: string; evidenceItemIds: string[] }[] }) {
  if (!docs.length) return null;
  const today = vnDateOf(appNow());
  const ids = new Set(docs.map((d) => d.id));
  const open = tasks.filter((t) => t.evidenceItemIds.some((x) => ids.has(x)) && (t.status === "todo" || t.status === "in_progress" || t.status === "proposed"));
  const upcoming = docs.filter((d) => d.deadline && d.deadline >= today).sort((a, b) => a.deadline!.localeCompare(b.deadline!));
  const overdue = docs.filter((d) => d.deadline && d.deadline < today && open.some((t) => t.evidenceItemIds.includes(d.id)));
  const byCat = new Map<string, number>();
  for (const d of docs) byCat.set(d.category ?? "Chưa phân loại", (byCat.get(d.category ?? "Chưa phân loại") ?? 0) + 1);
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Tài liệu" value={docs.length} />
        <StatTile label="Hạn sắp tới" value={upcoming.length} tone={upcoming.length ? "warn" : "neutral"} />
        <StatTile label="Quá hạn" value={overdue.length} tone={overdue.length ? "bad" : "ok"} />
        <StatTile label="Việc liên quan đang mở" value={open.length} />
      </div>
      <Card>
        <h2 className="mb-2 text-sm font-semibold text-navy">Hạn sắp tới</h2>
        {upcoming.length ? (
          <ul className="grid gap-1 text-sm">
            {upcoming.slice(0, 5).map((d) => {
              const left = diffDays(today, d.deadline!);
              return <li key={d.id} className="flex gap-2"><Badge tone={left <= 3 ? "bad" : "warn"}>{left === 0 ? "Hôm nay" : `${left} ngày`}</Badge><span className="truncate">{d.subject ?? d.fileName}</span></li>;
            })}
          </ul>
        ) : <p className="text-sm text-muted">Chưa có hạn nào. Đặt hạn trong từng tài liệu.</p>}
        <p className="mt-2 text-xs text-muted">Theo loại: {[...byCat].map(([k, n]) => `${k} (${n})`).join(" · ")}</p>
      </Card>
    </div>
  );
}

function IconBtn({ label, onClick, disabled, pressed, children }: { label: string; onClick: () => void; disabled?: boolean; pressed?: boolean; children: React.ReactNode }) {
  return (
    <Tip text={label} align="right">
    <button type="button" aria-label={label} aria-pressed={pressed} onClick={onClick} disabled={disabled} className={`inline-flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-bg hover:text-ink disabled:opacity-40 md:h-9 md:w-9 ${pressed ? "bg-bg text-brand" : ""}`}>
      {children}
    </button>
    </Tip>
  );
}

/** Google Drive mark (three-colour triangle), drawn inline. */
function DriveIcon() {
  return (
    <svg width="20" height="18" viewBox="0 0 87.3 78" aria-hidden>
      <path d="M6.6 66.85 10.45 73.5c.8 1.4 1.95 2.5 3.3 3.3L27.5 53H0c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
      <path d="M43.65 25 29.9 1.2c-1.35.8-2.5 1.9-3.3 3.3L1.2 48.5A9 9 0 0 0 0 53h27.5z" fill="#00ac47" />
      <path d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.8l5.85 11.5z" fill="#ea4335" />
      <path d="M43.65 25 57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
      <path d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
      <path d="M73.4 26.5 60.7 4.5c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25 59.8 53h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
    </svg>
  );
}

/** One topic of the tree: a header row that folds its documents. */
function TreeBranch({ name, count, open, onToggle, children }: { name: string; count: number; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <>
      <tbody>
        <tr className="border-b border-line bg-bg/60">
          <td colSpan={99} className="px-2 py-1">
            <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-9 w-full items-center gap-1 text-left text-sm font-semibold text-navy">
              {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />} {name} <span className="ml-1 rounded-full bg-card px-1.5 text-xs font-normal text-muted">{count}</span>
            </button>
          </td>
        </tr>
      </tbody>
      {open && children}
    </>
  );
}

/** Nhật ký xử lý: short dated notes, optional link to what was submitted. */
function DocLog({ d, onChange }: { d: PrivateDocument; onChange: () => void }) {
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const add = useMutation({ mutationFn: () => post(`/api/docs/${d.id}/log`, { text: text.trim(), url: url.trim() || null }), onSuccess: () => { setText(""); setUrl(""); onChange(); } });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/docs/${d.id}/log/${id}`), onSuccess: onChange });
  const log = d.log ?? [];
  const inp = "h-10 rounded-lg border border-line bg-bg px-2 text-sm";
  return (
    <section aria-label="Nhật ký xử lý" className="rounded-lg border border-line p-3">
      <h3 className="mb-1 text-sm font-semibold text-navy">Nhật ký xử lý</h3>
      {d.doneAt && <p className="mb-1 text-xs text-muted">Đánh dấu đã xử lý lúc {formatVnDateTime(d.doneAt)}.</p>}
      {log.length === 0 ? <p className="mb-2 text-xs text-muted">Chưa có ghi chép. Ghi lại đã làm gì (đã nộp, đã báo cáo, đã họp…) để làm minh chứng về sau.</p> : (
        <ol className="mb-2 grid gap-1 text-sm">
          {log.map((l) => (
            <li key={l.id} className="flex items-start gap-2">
              <span className="whitespace-nowrap text-xs tabular text-muted">{formatVnDateTime(l.at)}</span>
              <span className="min-w-0 flex-1">{l.text}{l.url && <> — <a className="text-brand hover:underline" href={l.url} target="_blank" rel="noopener noreferrer">liên kết</a></>}</span>
              <button type="button" className="text-xs text-muted hover:text-bad" aria-label={`Xoá ghi chép: ${l.text}`} onClick={() => window.confirm("Xoá ghi chép này?") && remove.mutate(l.id)}>Xoá</button>
            </li>
          ))}
        </ol>
      )}
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) add.mutate(); }}>
        <input aria-label="Ghi chép xử lý" className={`${inp} min-w-0 flex-[2]`} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="vd: Đã nộp đề cương cho Phòng Đào tạo qua email" />
        <input aria-label="Liên kết (tuỳ chọn)" type="url" className={`${inp} min-w-0 flex-1`} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Liên kết tệp đã nộp (tuỳ chọn)" />
        <Button type="submit" disabled={!text.trim() || add.isPending}>Ghi</Button>
      </form>
      {add.isError && <p className="mt-1 text-xs text-bad">{add.error instanceof ApiError ? add.error.message : "Không ghi được"}</p>}
    </section>
  );
}

function AdvancedSearch({ q, set, kinds }: { q: DocQuery; set: (x: Partial<DocQuery>) => void; kinds: string[] }) {
  const inp = "h-10 w-full rounded-lg border border-line bg-card px-2 text-sm";
  return (
    <div className="mb-3 grid gap-2 rounded-xl border border-line bg-bg p-3 sm:grid-cols-2 lg:grid-cols-4" role="search" aria-label="Tìm kiếm nâng cao">
      <label className="grid gap-1 text-xs">Số ký hiệu<input className={inp} value={q.number} onChange={(e) => set({ number: e.target.value })} placeholder="vd: 2311 hoặc 45/KH" /></label>
      <label className="grid gap-1 text-xs">Loại văn bản
        <select className={inp} value={q.kind} onChange={(e) => set({ kind: e.target.value })}><option value="">Tất cả</option>{kinds.map((k) => <option key={k} value={k}>{k}</option>)}</select>
      </label>
      <label className="grid gap-1 text-xs">Nơi ban hành / đơn vị<input className={inp} value={q.issuer} onChange={(e) => set({ issuer: e.target.value })} placeholder="vd: Phòng Đào tạo" /></label>
      <label className="grid gap-1 text-xs">Người ký<input className={inp} value={q.signatory} onChange={(e) => set({ signatory: e.target.value })} /></label>
      <label className="grid gap-1 text-xs">Theo ngày
        <select className={inp} value={q.dateField} onChange={(e) => set({ dateField: e.target.value as DocQuery["dateField"] })}><option value="received">Ngày nhận</option><option value="issued">Ngày ban hành</option></select>
      </label>
      <label className="grid gap-1 text-xs">Từ ngày<input type="date" className={inp} value={q.from} onChange={(e) => set({ from: e.target.value })} /></label>
      <label className="grid gap-1 text-xs">Đến ngày<input type="date" className={inp} value={q.to} onChange={(e) => set({ to: e.target.value })} /></label>
      <label className="grid gap-1 text-xs">Trạng thái
        <select className={inp} value={q.state} onChange={(e) => set({ state: e.target.value as DocQuery["state"] })}><option value="all">Tất cả</option>{(Object.keys(DOC_STATE_LABEL) as (keyof typeof DOC_STATE_LABEL)[]).map((k) => <option key={k} value={k}>{DOC_STATE_LABEL[k]}</option>)}</select>
      </label>
      <label className="grid gap-1 text-xs">Hạn xử lý
        <select className={inp} value={q.due} onChange={(e) => set({ due: e.target.value as DocQuery["due"] })}>
          <option value="any">Tất cả</option><option value="overdue">Đang quá hạn</option><option value="soon">Đến hạn trong 7 ngày</option><option value="has">Có hạn</option><option value="none">Không có hạn</option>
        </select>
      </label>
      <div className="flex items-end sm:col-span-2 lg:col-span-3"><p className="text-xs text-muted">Ô tìm ở trên tìm trong trích yếu, số, nơi ban hành, người ký, ghi chú, tóm tắt AI và nhật ký xử lý — không phân biệt dấu. Bộ lọc nằm trên địa chỉ trang, lưu dấu trang được.</p></div>
      <div className="flex items-end justify-end"><Button onClick={() => set(EMPTY_DOC_QUERY)}>Xoá bộ lọc</Button></div>
    </div>
  );
}

function DocRow({ d, attachments, showMove, tax, isNew }: { d: PrivateDocument; attachments: PrivateDocument[]; showMove: boolean; tax: DnuTaxonomy; isNew: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(false);
  const formOf = (x: PrivateDocument) => ({ subject: x.subject ?? "", number: x.number ?? "", issuer: x.issuer ?? "", signatory: x.signatory ?? "", issuedDate: x.issuedDate ?? "", receivedDate: x.receivedDate ?? "", deadline: x.deadline ?? "", category: x.category ?? "", topic: x.topic ?? x.extraction?.topic ?? "", unit: x.unit ?? "", notes: x.notes ?? "" });
  const [form, setForm] = useState(() => formOf(d));
  // Fields filled on the server (OCR, AI, scan) show up in the form instead of being overwritten by a stale copy.
  useEffect(() => setForm(formOf(d)), [d.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const labels = tax.groups.map((g) => g.label);
  const formTopics = tax.groups.find((g) => g.label === form.category)?.topics ?? [];
  const inv = () => { void qc.invalidateQueries({ queryKey: ["docs"] }); void qc.invalidateQueries({ queryKey: ["tasks"] }); void qc.invalidateQueries({ queryKey: ["notifications"] }); };
  const upd = useMutation({ mutationFn: (b: Partial<PrivateDocument>) => patch(`/api/docs/${d.id}`, b), onSuccess: inv });
  const remove = useMutation({ mutationFn: () => del(`/api/docs/${d.id}?confirm=${d.id}`), onSuccess: inv });
  const analyze = useMutation({ mutationFn: () => post<{ ok: boolean; message: string }>(`/api/docs/${d.id}/analyze`), onSuccess: inv });
  // Manual "Dời": set the group, then move the Drive copy into that group's folder (imports only).
  const move = useMutation({
    mutationFn: async (category: string) => {
      await patch(`/api/docs/${d.id}`, { category });
      if (d.source === "drive_import") await post("/api/import/step", { action: "file", docId: d.id });
    },
    onSettled: inv,
  });
  const { kind, rest } = splitDocKind(d.subject ?? "");
  const st = docState(d);
  const timely = docTimeliness(d);
  const tone = docTone(d, vnDateOf(appNow()));
  const kindNo = [kind, d.number].filter(Boolean).join(" ");
  // Copies over the AI size limit are kept and linked, but only the owner can read them.
  const needsReading = d.source === "drive_import" && !d.extraction && !d.textRead && d.sizeBytes > AI_READ_LIMIT_BYTES;
  const received = formatDateOnly(d.receivedDate ?? vnDateOf(new Date(d.createdAt)));
  const readText = useMutation({ mutationFn: () => post<{ ok: boolean; message: string }>("/api/import/step", { action: "read", docId: d.id }), onSuccess: inv });
  const nn = (v: string) => (v.trim() ? v.trim() : null);
  const save = () => upd.mutate({ subject: nn(form.subject), number: nn(form.number), issuer: nn(form.issuer), signatory: nn(form.signatory), issuedDate: nn(form.issuedDate), ...(form.receivedDate ? { receivedDate: form.receivedDate } : {}), deadline: nn(form.deadline), category: nn(form.category), topic: formTopics.some((t) => t.name === form.topic) ? form.topic : null, unit: nn(form.unit), notes: nn(form.notes) });
  const applyAi = () => {
    const f = d.extraction?.fields;
    if (!f) return;
    setForm((x) => ({ ...x, subject: x.subject || f.subject || "", number: x.number || f.number || "", issuer: x.issuer || f.issuer || "", signatory: x.signatory || f.signatory || "", issuedDate: x.issuedDate || f.issuedDate || "", deadline: x.deadline || d.extraction!.deadlines[0]?.date || "" }));
  };
  const imported = d.source === "drive_import";
  // Imports live in the owner's Drive folder (copied by their Apps Script): open them on Drive.
  const openDrive = () => d.driveUrl && window.open(d.driveUrl, "_blank", "noopener,noreferrer");
  const download = async () => {
    if (imported) return openDrive();
    const r = await apiRaw("GET", `/api/docs/${d.id}/download`);
    if (!r.ok) return window.alert("Không tải được tệp");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await r.blob());
    a.download = d.fileName;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const inp = "h-10 w-full rounded-lg border border-line bg-bg px-2 text-sm";
  const today = vnDateOf(appNow());
  return (
    <tbody className="border-b border-line/60 last:border-0">
      <tr className={`align-top ${tone === "closed" ? "text-muted [&_button]:text-muted" : tone === "overdue" ? "bg-bad-bg/60" : tone === "soon" ? "bg-warn-bg/60" : ""}`}>
        <td className="hidden whitespace-nowrap px-3 py-2 tabular text-muted md:table-cell">{received}</td>
        <td className="hidden whitespace-nowrap px-2 py-2 font-medium md:table-cell"><Tip text={kindNo}><span tabIndex={kind ? 0 : undefined}>{kind && <span className="sr-only">{kind} </span>}{d.number ?? "—"}</span></Tip></td>
        <td className="min-w-0 px-3 py-2 md:px-2">
          <div className="text-xs text-muted md:hidden">{[kindNo, received].filter(Boolean).join(" · ")}</div>
          <button type="button" onClick={() => setOpen((o) => !o)} className="text-left hover:text-brand" aria-expanded={open} title="Xem / sửa chi tiết">
            {d.done && <span className="sr-only">Đã xử lý: </span>}{rest || d.fileName}
          </button>
          {isNew && <span className="ml-1"><Badge tone="info">Mới</Badge></span>}
          {st === "reference" && <span className="ml-1"><Badge>Chỉ lưu</Badge></span>}
          {attachments.map((a) => (
            <a key={a.id} href={a.driveUrl ?? undefined} target="_blank" rel="noopener noreferrer" className="mt-0.5 flex items-center gap-1 text-xs text-brand hover:underline" title="Mở tệp kèm trên Google Drive">
              <Paperclip size={12} aria-hidden /> {a.fileName}
            </a>
          ))}
          {d.classification === "confidential" && <span className="ml-1"><Badge tone="bad">Mật</Badge></span>}
          {needsReading && (
            <span className="ml-1 inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-medium text-warn" title={`Tệp lớn (${Math.round(d.sizeBytes / 1048576)} MB) nên AI không đọc. Mở tệp để tự đọc${d.category ? "" : " và dời vào nhóm"}.`}>
              <AlertCircle size={13} aria-hidden /> Cần tự đọc
            </span>
          )}
        </td>
        <td className={`whitespace-nowrap px-2 py-2 tabular ${!d.deadline ? "text-muted" : d.deadline < today ? "font-medium text-bad" : diffDays(today, d.deadline) <= 3 ? "font-medium text-warn" : ""}`}>
          {d.deadline ? formatDateOnly(d.deadline) : "—"}
          {d.deadline && st === "done" && <div className="text-xs font-normal text-ok">✓ Đã xong{timely ? (timely.onTime ? " · đúng hạn" : "") : ""}</div>}
          {timely && !timely.onTime && <div className="text-xs font-medium text-bad">trễ {timely.lateDays} ngày</div>}
          {d.deadline && st === "open" && <div><button type="button" onClick={() => upd.mutate({ done: true })} disabled={upd.isPending} className="mt-1 inline-flex min-h-9 items-center gap-1 rounded-lg border border-line bg-card px-2 text-xs font-medium text-ink hover:border-ok hover:text-ok" aria-label={`Đã xong: ${rest || d.fileName}`}><CheckCircle2 size={14} aria-hidden /> Đã xong</button></div>}
          {d.deadline && tone === "overdue" && <div className="text-xs font-medium text-bad">quá hạn {diffDays(d.deadline, today)} ngày</div>}
        </td>
        {showMove && (
          <td className="px-2 py-2">
            <select aria-label={`Dời ${d.fileName} sang nhóm`} className="h-9 max-w-[12rem] rounded-lg border border-line bg-bg px-2 text-sm" value="" disabled={move.isPending} onChange={(e) => e.target.value && move.mutate(e.target.value)}>
              <option value="">{move.isPending ? "Đang dời…" : "Dời…"}</option>
              {tax.groups.map((g) => <option key={g.id} value={g.label}>{g.short}</option>)}
            </select>
            {move.isError && <div className="text-xs text-bad">{move.error instanceof ApiError ? move.error.message : "Lỗi"}</div>}
          </td>
        )}
        <td className="whitespace-nowrap px-2 py-1 text-right">
          {imported ? (
            <IconBtn label="Mở trên Google Drive" onClick={openDrive} disabled={!d.driveUrl}><DriveIcon /></IconBtn>
          ) : (d.mimeType === "application/pdf" || d.mimeType.startsWith("image/")) ? (
            <IconBtn label="Xem tệp" onClick={() => setView(true)} disabled={!d.driveFileId}><Eye size={18} aria-hidden /></IconBtn>
          ) : (
            <IconBtn label="Tải tệp" onClick={() => void download()} disabled={!d.driveFileId}><Download size={18} aria-hidden /></IconBtn>
          )}
          <IconBtn label={d.done ? "Bỏ đánh dấu đã xử lý" : "Đánh dấu đã xử lý"} onClick={() => upd.mutate({ done: !d.done })} pressed={d.done} disabled={upd.isPending}><CheckCircle2 size={18} aria-hidden className={d.done ? "text-ok" : ""} /></IconBtn>
          <IconBtn label={open ? "Thu gọn chi tiết" : "Chi tiết"} onClick={() => setOpen((o) => !o)} pressed={open}><Search size={18} aria-hidden /></IconBtn>
        </td>
      </tr>
      {view && <PdfViewer title={d.fileName} apiPath={`/api/docs/${d.id}/download?inline=1`} onClose={() => setView(false)} />}
      {open && (
        <tr><td colSpan={99} className="px-3 pb-3">
        <div className="grid gap-3 border-t border-line pt-3">
          <div className="grid gap-2 md:grid-cols-3">
            <label className="grid gap-1 text-xs md:col-span-3">Trích yếu<input className={inp} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></label>
            <label className="grid gap-1 text-xs">Số ký hiệu<input className={inp} value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} /></label>
            <label className="grid gap-1 text-xs">Nơi ban hành<input className={inp} value={form.issuer} onChange={(e) => setForm({ ...form, issuer: e.target.value })} /></label>
            <label className="grid gap-1 text-xs">Người ký<input className={inp} value={form.signatory} onChange={(e) => setForm({ ...form, signatory: e.target.value })} /></label>
            <label className="grid gap-1 text-xs">Ngày ban hành<input type="date" className={inp} value={form.issuedDate} onChange={(e) => setForm({ ...form, issuedDate: e.target.value })} /></label>
            <label className="grid gap-1 text-xs">Ngày nhận (xếp vào năm học)<input type="date" className={inp} value={form.receivedDate} onChange={(e) => setForm({ ...form, receivedDate: e.target.value })} /></label>
            <label className="grid gap-1 text-xs font-medium">Hạn thực hiện (tạo việc + nhắc)<input type="date" className={inp} value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} /></label>
            <label className="grid gap-1 text-xs">Nhóm
              <select aria-label="Nhóm" className={inp} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value, topic: "" })}>
                <option value="">VB khác (chưa phân nhóm)</option>
                {tax.groups.map((g) => <option key={g.id} value={g.label}>{g.label}</option>)}
                {form.category && !labels.includes(form.category) && <option value={form.category}>{form.category}</option>}
              </select>
            </label>
            <label className="grid gap-1 text-xs">Chủ đề
              <select aria-label="Chủ đề" className={inp} value={formTopics.some((t) => t.name === form.topic) ? form.topic : ""} onChange={(e) => setForm({ ...form, topic: e.target.value })} disabled={!formTopics.length}>
                <option value="">{formTopics.length ? "Tự xếp (theo từ khoá)" : "—"}</option>
                {formTopics.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs">Đơn vị liên quan<input className={inp} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></label>
            <label className="grid gap-1 text-xs md:col-span-3">Ghi chú<textarea rows={2} className="rounded-lg border border-line bg-bg p-2 text-sm" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={save} disabled={upd.isPending}>Lưu thông tin</Button>
            <select aria-label="Trạng thái xử lý" value={st} onChange={(e) => { const v = e.target.value; upd.mutate(v === "done" ? { done: true } : v === "reference" ? { reference: true } : { done: false, reference: false }); }} className="h-10 rounded-lg border border-line bg-bg px-2 text-sm">
              {(Object.keys(DOC_STATE_LABEL) as (keyof typeof DOC_STATE_LABEL)[]).map((k) => <option key={k} value={k}>{DOC_STATE_LABEL[k]}</option>)}
            </select>
            {mode !== "demo" && d.driveFileId && d.uploadState === "stored" && (
              <Button onClick={() => readText.mutate()} disabled={readText.isPending || d.classification === "confidential"} title="Google Drive đọc chữ trong tệp (không dùng AI), điền các ô còn trống">
                <FileText size={14} aria-hidden /> {readText.isPending ? "Đang đọc chữ…" : d.textRead ? "Đọc chữ lại" : "Đọc chữ"}
              </Button>
            )}
            <Button onClick={() => analyze.mutate()} disabled={analyze.isPending || d.classification === "confidential"} title={d.classification === "confidential" ? "Tài liệu Mật không gửi tới AI" : undefined}>
              <Sparkles size={14} aria-hidden /> {analyze.isPending ? "AI đang đọc…" : "AI trích xuất"}
            </Button>
            <select aria-label="Đổi phân loại" value={d.classification} onChange={(e) => upd.mutate({ classification: e.target.value as PrivateDocument["classification"] })} className="h-10 rounded-lg border border-line bg-bg px-2 text-sm">
              <option value="internal">Nội bộ</option><option value="confidential">Mật</option><option value="public">Công khai</option>
            </select>
            {d.classification === "internal" && (
              <label className="flex items-center gap-1.5 text-xs">
                <input type="checkbox" checked={d.cloudAiAuthorized} onChange={(e) => upd.mutate({ cloudAiAuthorized: e.target.checked })} className="h-4 w-4" />
                Tôi xác nhận được phép xử lý tệp này bằng AI đám mây
              </label>
            )}
            <Button variant="ghost" onClick={download} disabled={!d.driveFileId}><Download size={14} aria-hidden /> Tải về</Button>
            <Button variant="ghost" onClick={() => { const c = window.prompt(`Gõ "${d.id}" để xác nhận xoá tệp:`); if (c === d.id) remove.mutate(); }}>Xoá</Button>
          </div>
          <DocLog d={d} onChange={inv} />
          {analyze.data && <p className={`text-sm ${analyze.data.ok ? "text-ok" : "text-warn"}`}>{analyze.data.message}</p>}
          {readText.data && <p className={`text-sm ${readText.data.ok ? "text-ok" : "text-warn"}`}>{readText.data.message}</p>}
          {readText.isError && <p className="text-sm text-bad">{readText.error instanceof ApiError ? readText.error.message : "Lỗi"}</p>}
          {d.textRead && (
            <div className="rounded-lg border border-dashed border-line p-3 text-sm">
              <div className="mb-1 flex flex-wrap items-center gap-2"><b>Đọc tự động từ văn bản</b><Badge tone="warn">Máy đọc — hãy kiểm tra với văn bản gốc</Badge></div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                {([["Loại", d.textRead.kind], ["Số", d.textRead.fields.number], ["Ngày ban hành", d.textRead.fields.issuedDate && formatDateOnly(d.textRead.fields.issuedDate)], ["Nơi ban hành", d.textRead.fields.issuer], ["Người ký", d.textRead.fields.signatory], ["Trích yếu", d.textRead.fields.subject]] as const).flatMap(([k, v]) => [<dt key={`${k}t`} className="text-muted">{k}</dt>, <dd key={`${k}d`}>{v || <span className="text-muted">không thấy</span>}</dd>])}
              </dl>
              {d.textRead.deadlines.length > 0 && <div className="mt-1"><b>Hạn trong văn bản:</b> {d.textRead.deadlines.map((x) => `${formatDateOnly(x.date)} — “${x.quote}”`).join("; ")} <span className="text-xs text-muted">(đã thêm vào Việc cần làm, chờ bạn chấp nhận)</span></div>}
              <div className="mt-1 text-xs text-muted">Google Drive OCR · {d.textRead.chars.toLocaleString("vi")} ký tự · {formatVnDateTime(d.textRead.at)}</div>
            </div>
          )}
          {analyze.isError && <p className="text-sm text-bad">{analyze.error instanceof ApiError ? analyze.error.message : "Lỗi"}</p>}
          {d.extraction && (
            <div className="rounded-lg border border-dashed border-line p-3 text-sm">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <b>AI đọc được</b>
                <Badge tone="warn">Gợi ý — hãy kiểm tra với văn bản gốc</Badge>
                <Button variant="ghost" onClick={applyAi}>Điền gợi ý vào các ô trống</Button>
              </div>
              <ul className="list-disc pl-5">{d.extraction.summary.map((x, i) => <li key={i}>{x}</li>)}</ul>
              {d.extraction.deadlines.length > 0 && (
                <div className="mt-2"><b>Hạn trong văn bản:</b> {d.extraction.deadlines.map((x) => `${formatDateOnly(x.date)} — ${x.task}`).join("; ")} <span className="text-xs text-muted">(đã thêm vào Việc cần làm, chờ bạn chấp nhận)</span></div>
              )}
              {d.extraction.recipients.length > 0 && <div className="mt-1 text-xs text-muted">Nơi nhận: {d.extraction.recipients.join(", ")}</div>}
              <div className="mt-1 text-xs text-muted">{d.extraction.model} · {formatVnDateTime(d.extraction.createdAt)}</div>
            </div>
          )}
          <div className="text-xs text-muted tabular">{d.fileName} · {(d.sizeBytes / 1024).toFixed(0)} KB · tải lên {formatVnDateTime(d.createdAt)} · SHA-256 {d.sha256.slice(0, 12)}…</div>
        </div>
        </td></tr>
      )}
    </tbody>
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
  const feed = (items.data?.items ?? [])
    .filter((i) => ids.has(i.sourceId) && (school === "all" || i.sourceId === school))
    .sort((a, b) => (b.publishedAt ?? b.collectedAt).localeCompare(a.publishedAt ?? a.collectedAt)); // newest publication first
  const now = appNow();
  return (
    <>
      <PageHeader title="Theo dõi đại học" subtitle="Tin và thông báo công khai từ trang chính thức của các trường. Lọc theo khu vực hoặc trường; bấm một mục để xem chi tiết." scope="universities" />
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">Khu vực
          <select value={region} onChange={(e) => { setRegion(e.target.value); setSchool("all"); }} className="h-10 rounded-lg border border-line bg-card px-2">
            <option value="all">Tất cả</option><option value="dong_nai">Đồng Nai</option><option value="south">Miền Nam</option><option value="mekong">ĐBSCL</option><option value="other">Miền Bắc &amp; Trung</option>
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

