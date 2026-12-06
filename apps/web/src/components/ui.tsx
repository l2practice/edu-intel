import { formatDateOnly, formatVnDateTime, type Item, relativeVi, stripBold, SYNC_STATE_LABEL, type SyncStatus as SyncStatusT } from "@eduintel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, CircleDashed, Clock3, CloudOff, Download, ExternalLink, FileText, Inbox, Loader2, Pin, RefreshCw, Star, WifiOff } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { ApiError, get, mode, post } from "../lib/api";
import { appNow } from "../lib/clock";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Card({ children, className, as: As = "section", ...rest }: { children: ReactNode; className?: string; as?: "section" | "article" | "div"; "aria-labelledby"?: string }) {
  return (
    <As className={cx("page-panel rounded-2xl border border-line bg-card p-5", className)} {...rest}>
      {children}
    </As>
  );
}

type Tone = "neutral" | "info" | "ok" | "warn" | "bad";
const TONE: Record<Tone, string> = {
  neutral: "bg-bg text-muted border-line",
  info: "bg-info-bg text-navy border-transparent",
  ok: "bg-ok-bg text-ok border-transparent",
  warn: "bg-warn-bg text-warn border-transparent",
  bad: "bg-bad-bg text-bad border-transparent",
};

export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title ?? (typeof children === "string" ? children : undefined)} className={cx("inline-flex max-w-full items-center gap-1 overflow-hidden text-ellipsis whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold", TONE[tone])}>
      {children}
    </span>
  );
}

export function Button({ children, onClick, variant = "secondary", disabled, type = "button", className, ariaLabel, title }: { children: ReactNode; onClick?: () => void; variant?: "primary" | "secondary" | "ghost" | "danger"; disabled?: boolean; type?: "button" | "submit"; className?: string; ariaLabel?: string; title?: string }) {
  const v = {
    primary: "bg-action text-white border-transparent shadow-[0_2px_8px_rgb(var(--c-shadow)/.16)] hover:brightness-110 hover:shadow-[0_6px_16px_rgb(var(--c-shadow)/.2)]",
    secondary: "bg-card text-ink border-line hover:border-brand hover:bg-info-bg",
    ghost: "bg-transparent text-ink border-transparent hover:bg-info-bg hover:text-navy",
    danger: "bg-bad text-white border-transparent hover:brightness-110",
  }[variant];
  return (
    <button type={type} onClick={onClick} disabled={disabled} aria-label={ariaLabel} title={title} className={cx("inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border-[1.5px] px-4 text-sm font-semibold transition duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50", v, className)}>
      {children}
    </button>
  );
}

// ───────────────────────── Sync status ─────────────────────────

const STATE_TONE: Record<SyncStatusT["state"], Tone> = { fresh: "ok", partial: "warn", stale: "warn", syncing: "info", ai_pending: "info", failed: "bad", offline: "bad", never_synced: "neutral" };
const STATE_ICON: Record<SyncStatusT["state"], ReactNode> = {
  fresh: <CheckCircle2 size={14} aria-hidden />,
  partial: <AlertTriangle size={14} aria-hidden />,
  stale: <AlertTriangle size={14} aria-hidden />,
  syncing: <Loader2 size={14} className="animate-spin" aria-hidden />,
  ai_pending: <CircleDashed size={14} aria-hidden />,
  failed: <AlertTriangle size={14} aria-hidden />,
  offline: <WifiOff size={14} aria-hidden />,
  never_synced: <CloudOff size={14} aria-hidden />,
};

export function useOnline() {
  const [on, setOn] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  useEffect(() => {
    const a = () => setOn(true);
    const b = () => setOn(false);
    window.addEventListener("online", a);
    window.addEventListener("offline", b);
    return () => {
      window.removeEventListener("online", a);
      window.removeEventListener("offline", b);
    };
  }, []);
  return on;
}

export function useStatus() {
  return useQuery({ queryKey: ["status"], queryFn: () => get<{ asOf: string; scopes: Record<string, SyncStatusT> }>("/api/status") });
}

function TimeRow({ label, value, now, future }: { label: string; value: string | null; now: Date; future?: boolean }) {
  return (
    <div className="flex flex-wrap gap-x-1.5">
      <dt className="text-muted">{label}:</dt>
      <dd className="tabular">
        {value ? (
          <>
            <time dateTime={value}>{formatVnDateTime(value)}</time>{" "}
            <span className="text-muted">· {future && Date.parse(value) < now.getTime() ? "đã đến hạn, chờ lượt chạy" : relativeVi(value, now)}</span>
          </>
        ) : (
          <span className="text-muted">chưa có</span>
        )}
      </dd>
    </div>
  );
}

/**
 * Exact sync metadata for a scope: last successful update, last attempt, next scheduled run,
 * state, and a throttled manual refresh. For owner-data scopes (tasks, settings…) pass
 * `loadedAt` instead: the time this device last loaded the data successfully.
 */
export function SyncStatus({ scope, loadedAt, compact }: { scope?: string; loadedAt?: string | null; compact?: boolean }) {
  const online = useOnline();
  const q = useStatus();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const now = appNow();
  const refresh = useMutation({
    mutationFn: () => post<{ queued?: number; skippedThrottled?: number; note?: string }>("/api/refresh", {}),
    onSuccess: (r) => {
      setMsg(r.queued ? `Đã xếp hàng ${r.queued} nguồn${r.skippedThrottled ? `, bỏ qua ${r.skippedThrottled} nguồn vừa kiểm tra` : ""}. Kết quả sẽ có sau lượt chạy kế tiếp.` : "Tất cả nguồn vừa được kiểm tra trong 10 phút qua.");
      void qc.invalidateQueries();
    },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : "Không thể yêu cầu làm mới"),
    onSettled: () => setCooldownUntil(Date.now() + 60_000),
  });
  const s = scope ? q.data?.scopes[scope] : undefined;
  const state: SyncStatusT["state"] = !online ? "offline" : s?.state ?? (loadedAt ? "fresh" : "never_synced");
  const label = scope ? SYNC_STATE_LABEL[state] : loadedAt ? "Đã tải" : "Chưa tải";
  return (
    <div className={cx("rounded-lg border border-line bg-card px-3 py-2 text-xs", compact && "border-0 bg-transparent p-0")} aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={scope ? STATE_TONE[state] : loadedAt ? "ok" : "neutral"}>
          {scope ? STATE_ICON[state] : null}
          {label}
        </Badge>
        {compact && (scope ? s?.lastSuccessAt : loadedAt) && (
          <span className="tabular text-muted" title="Cập nhật thành công gần nhất">
            {formatVnDateTime((scope ? s?.lastSuccessAt : loadedAt) ?? null, { suffix: false }).slice(0, 16)} · {relativeVi((scope ? s?.lastSuccessAt : loadedAt) ?? null, now)}
          </span>
        )}
        {mode === "demo" && !compact && <Badge tone="warn">DEMO · dữ liệu chụp 29/11/2026</Badge>}
        {scope && !compact && (
          <Button variant="ghost" className="ml-auto px-3 text-xs" disabled={!online || refresh.isPending || Date.now() < cooldownUntil || mode === "demo"} onClick={() => refresh.mutate()} ariaLabel="Làm mới dữ liệu" title={mode === "demo" ? "Không khả dụng trong DEMO" : "Yêu cầu kiểm tra lại các nguồn (giới hạn 1 lần/phút)"}>
            <RefreshCw size={14} className={refresh.isPending ? "animate-spin" : ""} aria-hidden /> Làm mới
          </Button>
        )}
      </div>
      {!compact && (
        <dl className="mt-1.5 grid gap-0.5">
          {scope ? (
            <>
              <TimeRow label="Cập nhật thành công gần nhất" value={s?.lastSuccessAt ?? null} now={now} />
              <TimeRow label="Lần thử gần nhất" value={s?.lastAttemptAt ?? null} now={now} />
              <TimeRow label="Có nội dung mới gần nhất" value={s?.lastNewContentAt ?? null} now={now} />
              <TimeRow label="Lượt kiểm tra kế tiếp" value={s?.nextScheduledAt ?? null} now={now} future />
              {s?.message && <div className="text-warn">{s.message}</div>}
              {q.isError && <div className="text-bad">Không tải được trạng thái đồng bộ.</div>}
            </>
          ) : (
            <TimeRow label="Tải thành công trên thiết bị này" value={loadedAt ?? null} now={now} />
          )}
          {!online && <div className="text-bad">Đang ngoại tuyến — dữ liệu hiển thị có thể đã cũ.</div>}
          {msg && <div className="text-muted">{msg}</div>}
        </dl>
      )}
    </div>
  );
}

/**
 * One-line sync indicator: "● Updated 29/11/2026 12:00". The dot colour carries the state;
 * a short word is appended only when something is wrong. Full details (last attempt, next run,
 * relative time) are in the tooltip, and the small ↻ button requests a refresh (throttled).
 */
export function SyncLine({ scope, loadedAt }: { scope?: string; loadedAt?: string | null }) {
  const online = useOnline();
  const q = useStatus();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const now = appNow();
  const refresh = useMutation({
    mutationFn: () => post<{ queued?: number }>("/api/refresh", {}),
    onSuccess: (r) => {
      setMsg(r.queued ? `Đã xếp hàng ${r.queued} nguồn` : "Các nguồn vừa được kiểm tra");
      void qc.invalidateQueries();
    },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : "Không làm mới được"),
    onSettled: () => setCooldownUntil(Date.now() + 60_000),
  });
  const s = scope ? q.data?.scopes[scope] : undefined;
  const state: SyncStatusT["state"] = !online ? "offline" : s?.state ?? (loadedAt ? "fresh" : "never_synced");
  const at = scope ? s?.lastSuccessAt ?? null : loadedAt ?? null;
  const dot = { ok: "bg-ok", warn: "bg-warn", bad: "bg-bad", info: "bg-brand", neutral: "bg-muted" }[STATE_TONE[state]];
  const short = at ? formatVnDateTime(at, { suffix: false }).slice(0, 16) : "—";
  const problem = state === "fresh" || state === "ai_pending" || state === "syncing" ? null : SYNC_STATE_LABEL[state].toLowerCase();
  const tip = [
    `Trạng thái: ${SYNC_STATE_LABEL[state]}`,
    `Cập nhật thành công: ${at ? `${formatVnDateTime(at)} (${relativeVi(at, now)})` : "chưa có"}`,
    scope && `Lần thử gần nhất: ${s?.lastAttemptAt ? formatVnDateTime(s.lastAttemptAt) : "chưa có"}`,
    scope && `Có nội dung mới: ${s?.lastNewContentAt ? formatVnDateTime(s.lastNewContentAt) : "chưa có"}`,
    scope && `Lượt kế tiếp: ${s?.nextScheduledAt ? formatVnDateTime(s.nextScheduledAt) : "chưa có"}`,
    s?.message,
    mode === "demo" && "DEMO: dữ liệu chụp 29/11/2026",
  ].filter(Boolean).join("\n");
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted" aria-live="polite">
      <span className={cx("h-2 w-2 shrink-0 rounded-full", dot, state === "syncing" && "animate-pulse")} aria-hidden />
      <span title={tip} className="tabular cursor-help">
        Cập nhật: {short}
        {problem && <span className={cx("ml-1", STATE_TONE[state] === "bad" ? "text-bad" : "text-warn")}>· {problem}</span>}
        <span className="sr-only">. {tip}</span>
      </span>
      {scope && (
        <button
          type="button"
          onClick={() => refresh.mutate()}
          disabled={!online || refresh.isPending || Date.now() < cooldownUntil || mode === "demo"}
          className="grid h-11 w-11 place-items-center rounded-xl border border-line bg-card hover:bg-bg disabled:opacity-40"
          aria-label="Làm mới dữ liệu"
          title={mode === "demo" ? "Không khả dụng trong DEMO" : "Làm mới (tối đa 1 lần/phút)"}
        >
          <RefreshCw size={14} className={refresh.isPending ? "animate-spin" : ""} aria-hidden />
        </button>
      )}
      {msg && <span className="text-muted">{msg}</span>}
    </div>
  );
}

export function PageHeader({ title, subtitle, scope, loadedAt, actions }: { title: string; subtitle?: string; scope?: string; loadedAt?: string | null; actions?: ReactNode }) {
  return (
    <header className="mb-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-navy md:text-3xl">{title}</h1>
        <SyncLine scope={scope} loadedAt={loadedAt} />
      </div>
      {subtitle && <p className="mt-1 max-w-4xl text-sm text-muted">{subtitle}</p>}
      {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

// ───────────────────────── Content primitives ─────────────────────────

const SOURCE_LABEL: Record<string, string> = {
  congbao_bgddt: "Công báo · Bộ GD&ĐT",
  congbao_chinhphu: "Công báo · Chính phủ",
  congbao_bnv: "Công báo · Bộ Nội vụ",
  tuoitre_giaoduc: "Tuổi Trẻ",
  thanhnien_giaoduc: "Thanh Niên",
  gdtd_home: "GD&TĐ",
  vnexpress_giaoduc: "VnExpress",
  baodongnai_giaoduc: "Báo Đồng Nai",
  dongnai_sgddt_tin: "Sở GD&ĐT Đồng Nai",
  dongnai_sgddt_vb: "Sở GD&ĐT Đồng Nai · Văn bản",
  uni_hutech: "HUTECH",
  uni_dntu: "ĐH Công nghệ Đồng Nai",
  uni_tdtu: "ĐH Tôn Đức Thắng",
  uni_uef: "UEF",
  uni_huflit: "HUFLIT",
  uni_hoasen: "ĐH Hoa Sen",
  uni_ntt: "ĐH Nguyễn Tất Thành",
  uni_eiu: "ĐH Quốc tế Miền Đông",
  uni_bvu: "ĐH Bà Rịa – Vũng Tàu",
  uni_tgu: "ĐH Tiền Giang",
  thanhnien_tuyensinh: "Thanh Niên · Tuyển sinh",
  vietnamnet_giaoduc: "VietNamNet",
  vietnamnet_tuyensinh: "VietNamNet · Tuyển sinh",
  h24_giaoduc: "24h",
  h24_tuyensinh: "24h · Tuyển sinh",
  moet_tuyensinh: "Bộ GD&ĐT · Tuyển sinh",
  uni_dnu: "ĐH Đồng Nai",
  uni_dnu_nn: "ĐH Đồng Nai · Ngoại ngữ",
  uni_hcmue: "ĐHSP TP.HCM",
  uni_sgu: "ĐH Sài Gòn",
  uni_ou: "ĐH Mở TP.HCM",
  uni_tdmu: "ĐH Thủ Dầu Một",
  uni_lhu: "ĐH Lạc Hồng",
  uni_ctu: "ĐH Cần Thơ",
  uni_dthu: "ĐH Đồng Tháp",
  uni_agu: "ĐH An Giang",
  uni_tvu: "ĐH Trà Vinh",
  uni_kgu: "ĐH Kiên Giang",
  uni_blu: "ĐH Bạc Liêu",
};

export function SourceBadge({ sourceId, official }: { sourceId: string; official?: boolean }) {
  return (
    <Badge tone={official ? "info" : "neutral"} title={official ? "Nguồn chính thức" : "Báo chí"}>
      {SOURCE_LABEL[sourceId] ?? sourceId}
    </Badge>
  );
}

export function EvidenceLink({ url, quote, locator }: { url: string; quote?: string | null; locator?: string | null }) {
  return (
    <figure className="rounded-lg border-l-4 border-brand bg-bg px-3 py-2 text-sm">
      {quote && <blockquote className="italic">“{quote}”</blockquote>}
      <figcaption className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
        {locator && <span>{locator}</span>}
        <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-brand underline-offset-2 hover:underline">
          Xem nguồn gốc <ExternalLink size={12} aria-hidden />
        </a>
      </figcaption>
    </figure>
  );
}

export type ItemView = Item & { read?: boolean; saved?: boolean; pinned?: boolean; policy?: { score: number; refs: string[]; terms: string[] } };

const LEGAL_STATUS: Record<string, { label: string; tone: Tone }> = {
  future_effective: { label: "Sắp có hiệu lực", tone: "warn" },
  active: { label: "Đang có hiệu lực", tone: "ok" },
  partially_active: { label: "Hiệu lực một phần", tone: "warn" },
  expired: { label: "Hết hiệu lực", tone: "neutral" },
  repealed: { label: "Đã bãi bỏ", tone: "neutral" },
  replaced: { label: "Đã bị thay thế", tone: "neutral" },
  draft: { label: "Dự thảo", tone: "neutral" },
  unknown: { label: "Chưa rõ hiệu lực", tone: "neutral" },
};

export function LegalStatusBadge({ status, verification }: { status: string; verification?: string }) {
  const s = LEGAL_STATUS[status] ?? LEGAL_STATUS.unknown!;
  return (
    <Badge tone={s.tone} title={verification === "source_stated" ? "Theo nhãn trên Công báo" : verification === "owner_confirmed" ? "Bạn đã xác nhận" : "Chưa xác minh"}>
      {s.label}
    </Badge>
  );
}

export function DocumentCard({ item, onOpen, selected }: { item: ItemView; onOpen?: (id: string) => void; selected?: boolean }) {
  const now = appNow();
  const when = item.publishedAt ?? item.collectedAt;
  return (
    <article className={cx("group relative rounded-2xl border bg-card p-4 shadow-[0_2px_10px_rgb(var(--c-shadow)/.05)] transition hover:-translate-y-0.5 hover:border-brand/50 hover:shadow-[0_8px_20px_rgb(var(--c-shadow)/.1)]", selected ? "border-brand bg-info-bg/60 ring-2 ring-brand/30" : "border-line")}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {!item.read && <span className="h-2 w-2 rounded-full bg-brand" aria-label="Chưa đọc" role="img" />}
        <SourceBadge sourceId={item.sourceId} official={item.kind === "legal"} />
        {item.legal && <LegalStatusBadge status={item.legal.status} verification={item.legal.statusVerification} />}
        {item.alsoSeenIn.length > 0 && <Badge>+{item.alsoSeenIn.length} nguồn</Badge>}
        {item.kind !== "legal" && item.policy && item.policy.score >= 3 && (
          item.policy.refs[0] ? (
            <a href={`https://www.google.com/search?q=${encodeURIComponent(`"${item.policy.refs[0]}"`)}`} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => e.stopPropagation()} title={`Tìm “${item.policy.refs[0]}” trên Google`} className="relative z-10 hover:underline">
              <Badge tone="warn"><FileText size={15} aria-hidden /> {item.policy.refs[0]}</Badge>
            </a>
          ) : (
            <Badge tone="warn" title="Tin có nhắc đến văn bản / quyết sách"><FileText size={15} aria-hidden /> Văn bản/chính sách</Badge>
          )
        )}
        {(item.aiBrief?.status === "draft" || item.aiBrief?.status === "proposal") && <Badge tone="warn">{item.aiBrief.status === "draft" ? "Dự thảo" : "Đề xuất"}</Badge>}
        {item.pinned && <Pin size={13} className="text-brand" aria-label="Đã ghim" />}
        {item.saved && <Star size={13} className="text-warn" aria-label="Đã lưu" />}
      </div>
      <h3 className={cx("text-[18px] leading-snug", item.read ? "font-medium" : "font-bold")}>
        <button type="button" onClick={() => onOpen?.(item.id)} className="text-left after:absolute after:inset-0 focus-visible:outline-none">
          {item.title}
        </button>
      </h3>
      {item.aiBrief ? (
        <div className="mt-2 grid gap-1 text-sm">
          <p className="line-clamp-3 rounded-xl bg-info-bg px-3 py-2 text-navy">
            <span className="mr-1 font-bold text-brand">TL;DR</span>
            {stripBold(item.aiBrief.tldr)}
          </p>
          {(item.aiBrief.do || item.aiBrief.when) && (
            <p className="line-clamp-1 text-muted">
              {item.aiBrief.do && <>☐ {stripBold(item.aiBrief.do)} </>}
              {item.aiBrief.when && <b className="ml-1 inline-flex items-center gap-1 text-bad"><Clock3 size={14} aria-hidden /> {stripBold(item.aiBrief.when)}</b>}
            </p>
          )}
        </div>
      ) : (
        item.excerpt && <p className="mt-1 line-clamp-2 text-xs text-muted">{item.excerpt}</p>
      )}
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted tabular">
        {item.legal?.identity.number && <span>Số: {item.legal.identity.number}</span>}
        {item.legal?.effectiveDate && <span>Hiệu lực: {formatDateOnly(item.legal.effectiveDate)}</span>}
        {item.legal?.attachments
          .filter((a) => /\.pdf$/i.test(a.label))
          .slice(0, 1)
          .map((a) => (
            <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer nofollow" className="relative z-10 font-medium text-brand hover:underline" onClick={(e) => e.stopPropagation()}>
              <Download size={15} aria-hidden /> PDF
            </a>
          ))}
        {item.publishedAt ? (
          <span title={formatVnDateTime(item.publishedAt)}>Đăng: {formatVnDateTime(item.publishedAt, { suffix: false }).slice(0, 10)} · {relativeVi(when, now)}</span>
        ) : item.kind === "legal" ? (
          <span title={formatVnDateTime(item.collectedAt)}>Ghi nhận: {formatVnDateTime(item.collectedAt, { suffix: false }).slice(0, 10)}</span>
        ) : (
          <span title={`Thu thập lúc ${formatVnDateTime(item.collectedAt)}`}>Ngày đăng: chưa rõ</span>
        )}
      </div>
    </article>
  );
}

export function PriorityTag({ priority }: { priority: "low" | "normal" | "high" | "urgent" }) {
  const m = { low: ["Thấp", "neutral"], normal: ["Bình thường", "info"], high: ["Cao", "warn"], urgent: ["Khẩn", "bad"] } as const;
  return <Badge tone={m[priority][1]}>{m[priority][0]}</Badge>;
}

export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-line bg-card px-4 py-8 text-center">
      <div className="mb-2 text-muted">{icon ?? <Inbox size={28} aria-hidden />}</div>
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 max-w-prose text-sm text-muted">{children}</div>}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const msg = error instanceof ApiError ? error.message : "Đã xảy ra lỗi";
  return (
    <div role="alert" className="rounded-xl border border-bad/30 bg-bad-bg px-4 py-3 text-sm text-bad">
      <div className="flex items-center gap-2 font-medium">
        <AlertTriangle size={16} aria-hidden /> {msg}
      </div>
      {error instanceof ApiError && error.status === 403 && <p className="mt-1">Tài khoản đang đăng nhập không phải chủ sở hữu của ứng dụng này.</p>}
      {retry && (
        <Button className="mt-2" onClick={retry}>
          Thử lại
        </Button>
      )}
    </div>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="grid gap-2" aria-busy="true" aria-label="Đang tải">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="h-16 animate-pulse rounded-lg bg-line/60" />
      ))}
    </div>
  );
}

export function Timeline({ events }: { events: { id: string; date: string; label: string; sub?: string | null; tone?: Tone; onClick?: () => void }[] }) {
  if (!events.length) return <EmptyState title="Không có mốc sắp tới" icon={<FileText size={24} aria-hidden />} />;
  return (
    <ol className="relative grid gap-4 border-l-2 border-line pl-4">
      {events.map((e) => (
        <li key={e.id} className="relative">
          <span className={cx("absolute -left-[23px] top-1 h-3 w-3 rounded-full border-2 border-card", e.tone === "bad" ? "bg-bad" : e.tone === "warn" ? "bg-warn" : "bg-brand")} aria-hidden />
          <div className="text-xs font-semibold tabular text-navy">{formatDateOnly(e.date)}</div>
          {e.onClick ? (
            <button type="button" className="text-left text-sm hover:underline" onClick={e.onClick}>
              {e.label}
            </button>
          ) : (
            <div className="text-sm">{e.label}</div>
          )}
          {e.sub && <div className="line-clamp-2 text-xs text-muted">{e.sub}</div>}
        </li>
      ))}
    </ol>
  );
}

export function StatTile({ label, value, hint, tone = "neutral" }: { label: string; value: number | string; hint?: string; tone?: Tone }) {
  return (
    <div className="page-panel rounded-2xl border border-line bg-card p-4">
      <div className="text-sm font-medium text-muted">{label}</div>
      <div className={cx("mt-1 text-3xl font-bold tabular tracking-tight", tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : tone === "ok" ? "text-ok" : "text-navy")}>{value}</div>
      {hint && <div className="text-sm text-muted">{hint}</div>}
    </div>
  );
}

/**
 * Instant hover/focus hint (the native `title` waits ~1 s). Shown above the element so it stays
 * inside scrollable tables; the text is also read by screen readers.
 */
export function Tip({ text, align = "left", children }: { text: string | null | undefined; align?: "left" | "right"; children: ReactNode }) {
  if (!text) return <>{children}</>;
  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span role="tooltip" className={`pointer-events-none absolute bottom-full z-30 mb-1 hidden whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs font-normal text-card shadow-lg group-focus-within/tip:block group-hover/tip:block ${align === "right" ? "right-0" : "left-0"}`}>
        {text}
      </span>
    </span>
  );
}
