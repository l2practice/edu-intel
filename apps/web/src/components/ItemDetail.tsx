import { type Evidence, formatDateOnly, formatVnDateTime, type LegalEvent, legalRefs } from "@eduintel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BellRing, Check, ExternalLink, Eye, EyeOff, FileDown, FileText, Loader2, Pin, Sparkles, Star, Upload, X } from "lucide-react";
import { PdfViewer } from "./PdfViewer";
import { GlanceAnalysis, Rich, type StoredAnalysis } from "./GlanceAnalysis";
import { setReadEverywhere } from "../lib/readState";
import { useEffect, useRef, useState } from "react";
import { ApiError, apiRaw, get, post } from "../lib/api";
import { appNow } from "../lib/clock";
import { Badge, Button, cx, ErrorState, EvidenceLink, type ItemView, LegalStatusBadge, Skeleton, SourceBadge } from "./ui";

interface Detail {
  item: ItemView & { snoozedUntil?: string | null };
  evidence: Evidence[];
  events: LegalEvent[];
  versions: { id: string; version: number; capturedAt: string; diffSummary: string | null }[];
  analysis: null | { model: string; createdAt: string; droppedClaims: number; quoteCheck?: string; output: { glance?: StoredAnalysis["output"]["glance"]; summary: { text: string; nature?: string | null; evidence: { sourceId: string; quote: string }[] }[]; changes: { text: string; nature?: string | null; evidence: { sourceId: string; quote: string }[] }[]; relevance: { level: string; reason: string }; affectedAudience: string[]; proposedActions: { title: string }[]; insufficientEvidence: boolean } };
}

const EVENT_LABEL: Record<string, string> = { issued: "Ban hành", published: "Đăng Công báo", effective: "Có hiệu lực", provision_effective: "Hiệu lực điều khoản", transitional_deadline: "Hạn chuyển tiếp", report_deadline: "Hạn báo cáo", expiry: "Hết hiệu lực", repeal: "Bãi bỏ", replacement: "Thay thế" };
const VERIF: Record<string, [string, "ok" | "warn" | "neutral" | "bad"]> = { source_stated: ["Theo nguồn chính thức", "ok"], owner_confirmed: ["Bạn đã xác nhận", "ok"], ai_extracted: ["AI đề xuất — cần xem lại", "warn"], unverified: ["Chưa xác minh", "neutral"], rejected: ["Đã bác bỏ", "bad"] };

function Row({ k, v }: { k: string; v: string | null | undefined }) {
  return (
    <div className="grid grid-cols-[minmax(100px,0.45fr)_minmax(0,1fr)] gap-2 border-b border-line/60 py-2 text-sm last:border-0 sm:grid-cols-[150px_1fr]">
      <dt className="text-muted">{k}</dt>
      <dd className="tabular">{v ?? <span className="text-muted">Chưa rõ</span>}</dd>
    </div>
  );
}

/** Desktop: right-hand panel. Mobile: full-screen dialog. */
export function ItemDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [viewer, setViewer] = useState(false);
  const q = useQuery({ queryKey: ["item", id], queryFn: () => get<Detail>(`/api/items/${id}`) });
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [id, onClose]);
  const setState = useMutation({
    mutationFn: (b: Record<string, unknown>) => post(`/api/items/${id}/state`, b),
    onMutate: (b) => {
      if (typeof b.read === "boolean") setReadEverywhere(qc, id, b.read);
    },
    onSuccess: (_r, b) => {
      // Read/unread is already reflected everywhere; only counters need a refresh.
      if (Object.keys(b).length === 1 && "read" in b) void qc.invalidateQueries({ queryKey: ["glance"] });
      else void qc.invalidateQueries();
    },
  });
  // Opening an item marks it read (once per opening; the eye button can still mark it unread).
  const autoRead = useRef<string | null>(null);
  const loadedRead = q.data?.item.read;
  useEffect(() => {
    if (loadedRead === false && autoRead.current !== id) {
      autoRead.current = id;
      setState.mutate({ read: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, loadedRead]);
  const confirm = useMutation({
    mutationFn: ({ ev, decision }: { ev: string; decision: "confirm" | "reject" }) => post(`/api/legal/events/${ev}/confirm`, { decision }),
    onSuccess: () => qc.invalidateQueries(),
  });

  const d = q.data;
  const it = d?.item;
  return (
    <div role="dialog" aria-modal="false" aria-labelledby="detail-title" className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-card lg:static lg:z-auto lg:max-h-[calc(100dvh-7rem)] lg:rounded-2xl lg:border lg:border-line lg:shadow-[0_8px_24px_rgb(var(--c-shadow)/.08)]">
      <div className="sticky top-0 flex items-center gap-2 border-b border-line bg-card/95 px-3 py-2 backdrop-blur">
        <button ref={closeRef} type="button" onClick={onClose} className="grid h-11 w-11 place-items-center rounded-xl hover:bg-info-bg lg:h-11 lg:w-11" aria-label="Đóng chi tiết">
          <ArrowLeft size={18} className="lg:hidden" aria-hidden />
          <X size={18} className="hidden lg:block" aria-hidden />
        </button>
        <span className="text-sm font-semibold text-muted">Chi tiết</span>
        {it && (
          <div className="ml-auto flex gap-1">
            <Button variant="ghost" ariaLabel={it.read ? "Đánh dấu chưa đọc" : "Đánh dấu đã đọc"} onClick={() => setState.mutate({ read: !it.read })}>
              {it.read ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
            </Button>
            <Button variant="ghost" ariaLabel={it.saved ? "Bỏ lưu" : "Lưu"} onClick={() => setState.mutate({ saved: !it.saved })}>
              <Star size={16} className={it.saved ? "fill-current text-warn" : ""} aria-hidden />
            </Button>
            <Button variant="ghost" ariaLabel={it.pinned ? "Bỏ ghim" : "Ghim"} onClick={() => setState.mutate({ pinned: !it.pinned })}>
              <Pin size={16} className={it.pinned ? "fill-current text-brand" : ""} aria-hidden />
            </Button>
            <Button variant="ghost" ariaLabel="Tạm ẩn 1 ngày" title="Tạm ẩn 1 ngày" onClick={() => setState.mutate({ snoozedUntil: new Date(appNow().getTime() + 86_400_000).toISOString() })}>
              <BellRing size={16} aria-hidden />
            </Button>
          </div>
        )}
      </div>
      <div className="p-4">
        {q.isLoading && <Skeleton lines={4} />}
        {q.isError && <ErrorState error={q.error} retry={() => q.refetch()} />}
        {it && d && (
          <>
            <div className="mb-2 flex flex-wrap gap-1.5">
              <SourceBadge sourceId={it.sourceId} official={it.kind === "legal"} />
              {it.legal && <LegalStatusBadge status={it.legal.status} verification={it.legal.statusVerification} />}
              {it.topics.slice(0, 4).map((t) => <Badge key={t}>{t}</Badge>)}
            </div>
            <h2 id="detail-title" className="text-2xl font-bold leading-snug tracking-tight text-navy">{it.title}</h2>
            <a href={it.canonicalUrl} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 inline-flex items-center gap-1 text-sm text-brand hover:underline">
              Mở trang văn bản <ExternalLink size={13} aria-hidden />
            </a>
            <MentionedDocs it={it} glance={d.analysis?.output.glance ?? null} summary={d.analysis?.output.summary ?? []} />
            {it.legal && it.legal.attachments.length > 0 && (
              <div className="sticky top-[57px] z-10 -mx-4 mt-3 flex flex-wrap gap-2 border-y border-line bg-card/95 px-4 py-2.5 backdrop-blur sm:top-[57px]" aria-label="Tải văn bản gốc">
                {it.legal.attachments.some((a) => /\.pdf$/i.test(a.label)) && (
                  <Button variant="primary" onClick={() => setViewer(true)}>
                    <FileText size={19} aria-hidden /> Xem PDF
                  </Button>
                )}
                {it.legal.attachments.map((a) => (
                  <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-11 items-center gap-2 rounded-xl border-[1.5px] border-line bg-card px-4 text-sm font-semibold hover:border-brand hover:bg-info-bg">
                    <FileDown size={19} aria-hidden /> Tải {/\.pdf$/i.test(a.label) ? "PDF" : /\.docx?$/i.test(a.label) ? "DOCX" : a.label}
                  </a>
                ))}
              </div>
            )}
            {it.alsoSeenIn.length > 0 && (
              <div className="mt-2 text-xs text-muted">
                Cũng đăng tại: {it.alsoSeenIn.map((a) => <a key={a.url} className="mr-2 text-brand hover:underline" href={a.url} target="_blank" rel="noopener noreferrer nofollow">{a.sourceId}</a>)}
              </div>
            )}
            {viewer && it.legal && (
              <PdfViewer title={it.legal.identity.number ?? it.title} apiPath={`/api/items/${it.id}/file`} fallbackUrl={it.legal.attachments.find((a) => /\.pdf$/i.test(a.label))?.url} onClose={() => setViewer(false)} />
            )}
            {it.sourceId.startsWith("dongnai_sgddt") && (
              <p className="mt-2 text-xs text-muted">Sở GD&ĐT chỉ cho xem tệp trên trang của Sở (chặn tải trực tiếp và chặn nhúng) — bấm “Mở trang văn bản”.</p>
            )}
            <section className="mt-3" aria-labelledby="sec-ai">
              <h3 id="sec-ai" className="mb-2 border-b border-line pb-2 text-lg font-bold text-navy">At a Glance</h3>
              {it.kind === "legal" && <PdfAi itemId={it.id} hasPdf={!!it.legal?.attachments.some((a) => /\.pdf$/i.test(a.label))} />}
              {d.analysis?.output.glance ? (
                <GlanceAnalysis itemId={it.id} a={d.analysis as StoredAnalysis} />
              ) : d.analysis ? (
                <div className="grid gap-2 text-sm">
                  {d.analysis.output.insufficientEvidence && <Badge tone="warn">Đã lược bỏ {d.analysis.droppedClaims} ý không kiểm chứng được</Badge>}
                  <ul className="list-disc pl-5">
                    {d.analysis.output.summary.map((s, i) => (
                      <li key={i}><Rich text={s.text} /></li>
                    ))}
                  </ul>
                  <div className="text-xs text-muted">Bản tóm tắt kiểu cũ · {d.analysis.model} · {formatVnDateTime(d.analysis.createdAt)}</div>
                  {it.kind !== "legal" && <AnalyzeNow itemId={it.id} upgrade />}
                </div>
              ) : (
                <AnalyzeNow itemId={it.id} />
              )}
            </section>

            {it.excerpt && !d.analysis?.output.glance && <p className="mt-3 text-sm">{it.excerpt}</p>}

            {it.legal && (
              <section className="mt-4" aria-labelledby="sec-legal">
                <h3 id="sec-legal" className="mb-2 border-b border-line pb-2 text-lg font-bold text-navy">Thông tin văn bản</h3>
                <dl>
                  <Row k="Số ký hiệu" v={it.legal.identity.number} />
                  <Row k="Loại văn bản" v={it.legal.identity.docType} />
                  <Row k="Cơ quan ban hành" v={it.legal.identity.issuer} />
                  <Row k="Ngày ban hành" v={it.legal.identity.issuedDate ? formatDateOnly(it.legal.identity.issuedDate) : null} />
                  <Row k="Công báo" v={it.legal.gazette ? `Số ${it.legal.gazette.issue ?? "?"} · ${formatDateOnly(it.legal.gazette.date)}` : null} />
                  <Row k="Ngày hiệu lực" v={it.legal.effectiveDate ? `${formatDateOnly(it.legal.effectiveDate)} (${VERIF[it.legal.effectiveDateStatus]?.[0] ?? it.legal.effectiveDateStatus})` : null} />
                </dl>
              </section>
            )}

            {d.events.length > 0 && (
              <section className="mt-4" aria-labelledby="sec-ev">
                <h3 id="sec-ev" className="mb-2 border-b border-line pb-2 text-lg font-bold text-navy">Mốc thời gian</h3>
                <ul className="grid gap-2">
                  {d.events.sort((a, b) => a.date.localeCompare(b.date)).map((e) => {
                    const v = VERIF[e.verification] ?? ["?", "neutral"];
                    return (
                      <li key={e.id} className="rounded-lg border border-line p-2 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold tabular">{formatDateOnly(e.date)}</span>
                          <span>{EVENT_LABEL[e.type] ?? e.type}{e.provision ? ` · ${e.provision}` : ""}</span>
                          <Badge tone={v[1]}>{v[0]}</Badge>
                          {e.needsOwnerReview && <Badge tone="warn">Chưa nhắc hạn — cần xác nhận</Badge>}
                        </div>
                        {e.needsOwnerReview && e.evidenceIds.length > 0 && (
                          <div className="mt-2 flex gap-2">
                            <Button onClick={() => confirm.mutate({ ev: e.id, decision: "confirm" })} disabled={confirm.isPending}><Check size={14} aria-hidden /> Xác nhận theo bằng chứng</Button>
                            <Button variant="ghost" onClick={() => confirm.mutate({ ev: e.id, decision: "reject" })} disabled={confirm.isPending}>Bác bỏ</Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {d.evidence.length > 0 && (
              <section className="mt-4 grid gap-2" aria-labelledby="sec-evd">
                <h3 id="sec-evd" className="border-b border-line pb-2 text-lg font-bold text-navy">Bằng chứng</h3>
                {d.evidence.map((e) => <EvidenceLink key={e.id} url={e.sourceUrl} quote={e.quote} locator={`${e.locator ?? ""} · ${e.producedBy === "parser" ? "trích tự động" : e.producedBy === "ai" ? "AI trích, đã đối chiếu nguyên văn" : "chủ sở hữu"}`} />)}
              </section>
            )}

            <section className="mt-4" aria-labelledby="sec-meta">
              <h3 id="sec-meta" className="mb-2 border-b border-line pb-2 text-lg font-bold text-navy">Thời điểm</h3>
              <dl>
                <Row k="Ngày đăng (theo nguồn)" v={it.publishedAt ? formatVnDateTime(it.publishedAt) : null} />
                <Row k="EduIntel thu thập lúc" v={formatVnDateTime(it.collectedAt)} />
                <Row k="Kiểm tra gần nhất" v={it.lastCheckedAt ? formatVnDateTime(it.lastCheckedAt) : null} />
                <Row k="Thay đổi gần nhất" v={it.lastChangedAt ? formatVnDateTime(it.lastChangedAt) : null} />
                <Row k="AI phân tích" v={it.aiAnalyzedAt ? formatVnDateTime(it.aiAnalyzedAt) : null} />
                <Row k="Phiên bản" v={`v${it.version}`} />
              </dl>
              {d.versions.length > 1 && (
                <ol className={cx("mt-2 grid gap-1 text-xs")}>
                  {d.versions.sort((a, b) => b.version - a.version).map((v) => <li key={v.id}>v{v.version} · {formatVnDateTime(v.capturedAt)} · {v.diffSummary ?? "bản đầu"}</li>)}
                </ol>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

interface PdfResult {
  ok: boolean;
  message: string;
  needUpload?: boolean;
}

/** "AI tóm tắt PDF": the server fetches the official PDF; if it can't, the owner uploads it. */
function PdfAi({ itemId, hasPdf }: { itemId: string; hasPdf: boolean }) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [needUpload, setNeedUpload] = useState(!hasPdf);
  const run = useMutation({
    mutationFn: async (file?: File) => {
      if (!file) return post<PdfResult>(`/api/ai/analyze-pdf/${itemId}`);
      const r = await apiRaw("POST", `/api/ai/analyze-pdf/${itemId}`, file);
      const j = (await r.json()) as PdfResult & { message?: string };
      if (!r.ok) throw new ApiError(r.status, "pdf", j.message ?? `HTTP ${r.status}`);
      return j;
    },
    onSuccess: (r) => {
      if (r.needUpload) setNeedUpload(true);
      void qc.invalidateQueries({ queryKey: ["item", itemId] });
    },
  });
  return (
    <div className="page-panel mb-4 rounded-2xl border border-brand/20 bg-info-bg/40 p-4">
      <div className="flex flex-wrap items-center gap-2">
        {hasPdf && (
          <Button onClick={() => run.mutate(undefined)} disabled={run.isPending}>
            {run.isPending ? <Loader2 size={19} className="animate-spin" aria-hidden /> : <Sparkles size={19} aria-hidden />} {run.isPending ? "AI đang đọc PDF…" : "AI tóm tắt PDF"}
          </Button>
        )}
        {needUpload && (
          <>
            <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="sr-only" id={`pdf-${itemId}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) run.mutate(f); e.target.value = ""; }} />
            <Button variant={hasPdf ? "ghost" : "secondary"} onClick={() => fileRef.current?.click()} disabled={run.isPending}>
              <Upload size={18} aria-hidden /> Chọn tệp PDF để AI đọc
            </Button>
          </>
        )}
      </div>
      {run.data && <p className={`mt-2 text-sm ${run.data.ok ? "text-ok" : "text-warn"}`}>{run.data.message}</p>}
      {run.isError && <p className="mt-2 text-sm text-bad">{run.error instanceof ApiError ? run.error.message : "Lỗi"}</p>}
      <p className="mt-1 text-xs text-muted">Văn bản công khai; dùng hạn mức Gemini (~1 lần gọi). Mốc thời gian AI đọc được cần bạn xác nhận trước khi nhắc hạn.</p>
    </div>
  );
}

interface AnalyzeReport { analyzed: string[]; cached: string[]; failed: { itemId: string; reason: string }[]; stoppedReason: string | null }

/** Runs AI on this one item now (instead of waiting for the background queue) and says why if it can't. */
function AnalyzeNow({ itemId, upgrade }: { itemId: string; upgrade?: boolean }) {
  const qc = useQueryClient();
  const run = useMutation({
    mutationFn: () => post<AnalyzeReport>("/api/ai/analyze", { itemIds: [itemId] }),
    onSuccess: (r) => {
      if (r.analyzed.length || r.cached.length) void qc.invalidateQueries({ queryKey: ["item", itemId] });
    },
  });
  const r = run.data;
  const problem = run.error ? (run.error as Error).message : r && !r.analyzed.length && !r.cached.length ? (r.failed[0]?.reason ?? r.stoppedReason ?? "AI không trả kết quả") : null;
  return (
    <div className="grid gap-2 text-sm">
      {!upgrade && <p className="text-muted">Chưa được phân tích. Tin mới được AI phân tích dần ở chế độ nền (vài tin mỗi 10 phút).</p>}
      <div>
        <Button onClick={() => run.mutate()} disabled={run.isPending}>
          {run.isPending ? <Loader2 size={19} className="animate-spin" aria-hidden /> : <Sparkles size={19} aria-hidden />} {run.isPending ? "Đang phân tích… (10–30 giây)" : upgrade ? "Phân tích lại theo mẫu At a Glance" : "Phân tích ngay"}
        </Button>
      </div>
      {problem && <p className="text-bad">Không phân tích được: {problem}</p>}
    </div>
  );
}

/** Legal documents mentioned in the item or its AI summary → Google search, to open the full text. */
function MentionedDocs({ it, glance, summary }: { it: Detail["item"]; glance: StoredAnalysis["output"]["glance"] | null; summary: { text: string }[] }) {
  const own = it.legal?.identity.number ?? null;
  const texts = [it.title, it.excerpt, glance?.tldr, ...(glance?.sections.flatMap((s) => s.items.map((i) => `${i.label ?? ""} ${i.text} ${i.quote ?? ""}`)) ?? []), ...summary.map((x) => x.text)];
  const refs = legalRefs(...texts).filter((r) => r.label !== own);
  if (!refs.length) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Văn bản được nhắc đến">
      <span className="text-xs font-medium text-muted">Văn bản được nhắc đến:</span>
      {refs.map((r) => (
        <a key={r.label} href={r.url} target="_blank" rel="noopener noreferrer nofollow" title={`Tìm “${r.label}” trên Google`} className="inline-flex items-center gap-1 rounded-md border border-warn/40 bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn hover:underline">
          <FileText size={13} aria-hidden /> {r.label}
        </a>
      ))}
    </div>
  );
}
