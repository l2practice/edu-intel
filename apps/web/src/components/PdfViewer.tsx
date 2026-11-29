import { ExternalLink, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiRaw } from "../lib/api";

/**
 * Full-screen (mobile) / large (desktop) PDF viewer.
 * 1) Fetch the file through our API (owner-authenticated) and show it from a blob URL.
 * 2) If that fails and a public `fallbackUrl` exists, embed the official URL directly — the
 *    browser can often load it even when our server can't (e.g. incomplete TLS chain).
 * Always offers "open in new tab".
 */
export function PdfViewer({ title, apiPath, fallbackUrl, onClose }: { title: string; apiPath: string; fallbackUrl?: string | null; onClose: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    closeRef.current?.focus();
    (async () => {
      try {
        const r = await apiRaw("GET", apiPath);
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message ?? `HTTP ${r.status}`);
        const blob = await r.blob();
        url = URL.createObjectURL(new Blob([blob], { type: blob.type || "application/pdf" }));
        if (!cancelled) setSrc(url);
      } catch (e) {
        if (cancelled) return;
        if (fallbackUrl) {
          setSrc(fallbackUrl);
          setNote("Hiển thị trực tiếp từ nguồn chính thức. Nếu khung trống hoặc trình duyệt tự tải file về, hãy bấm “Mở tab mới”.");
        } else setNote(e instanceof Error ? e.message : "Không mở được tệp");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    const esc = (ev: KeyboardEvent) => ev.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => {
      cancelled = true;
      window.removeEventListener("keydown", esc);
      if (url) URL.revokeObjectURL(url);
    };
  }, [apiPath, fallbackUrl, onClose]);
  return (
    <div className="fixed inset-0 z-[60] flex items-stretch justify-center bg-black/50 md:p-6" role="dialog" aria-modal="true" aria-label={`Xem ${title}`}>
      <div className="flex w-full max-w-6xl flex-col overflow-hidden bg-card md:rounded-xl">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
          {(fallbackUrl || (src && src.startsWith("blob:"))) && (
            <a href={src?.startsWith("blob:") ? src : fallbackUrl!} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm text-brand hover:bg-bg">
              Mở tab mới <ExternalLink size={14} aria-hidden />
            </a>
          )}
          <button ref={closeRef} type="button" onClick={onClose} className="grid h-11 w-11 place-items-center rounded-lg hover:bg-bg" aria-label="Đóng trình xem">
            <X size={18} aria-hidden />
          </button>
        </div>
        {note && <div className="bg-warn-bg px-3 py-1.5 text-xs text-warn">{note}</div>}
        <div className="relative flex-1 bg-bg">
          {loading && <div className="absolute inset-0 grid place-items-center text-muted"><Loader2 className="animate-spin" aria-label="Đang tải" /></div>}
          {src && <iframe title={title} src={src} className="h-full min-h-[70dvh] w-full" />}
        </div>
      </div>
    </div>
  );
}
