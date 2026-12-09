import { baseHost, feedLinksIn, guessSourceKind, inferListConfig, normalizePastedUrl, pageTitle, parseFeed, parseHtmlList, robotsAllows } from "@eduintel/shared";
import { FetchError, safeFetch } from "./fetcher";

/**
 * "Thêm nguồn": work out how to read a link the owner pasted. Respects robots.txt and never tries
 * to get past a block (403, challenge page, login): it says so and stops. At most ~5 requests.
 */
export interface SourceProposal {
  name: string;
  url: string;
  homepage: string;
  adapter: "rss" | "html_list";
  listConfig: { linkPattern: string; itemMarker: string | null } | null;
  allowedHosts: string[];
  type: ReturnType<typeof guessSourceKind>["type"];
  trustTier: ReturnType<typeof guessSourceKind>["trustTier"];
  region: ReturnType<typeof guessSourceKind>["region"];
  cadenceMinutes: number;
  robotsNote: string;
  how: string;
}
export type Discovery = { ok: true; proposal: SourceProposal; preview: { title: string; link: string; publishedAt: string | null }[] } | { ok: false; reason: string; message: string };

const fail = (reason: string, message: string): Discovery => ({ ok: false, reason, message });

function fetchMessage(e: unknown): string {
  if (!(e instanceof FetchError)) return "Không tải được trang.";
  if (e.kind === "http" && (e.status === 401 || e.status === 403 || e.status === 429 || (e.status ?? 0) >= 460))
    return `Trang từ chối bot (HTTP ${e.status}). EduIntel không vượt chặn, đăng nhập hay CAPTCHA, nên không thêm được nguồn này.`;
  if (e.kind === "http") return `Trang trả lỗi HTTP ${e.status ?? "?"}${e.status === 404 ? " (đường dẫn không tồn tại, hoặc trang không trả nội dung cho bot)" : ""}.`;
  if (e.kind === "timeout") return "Trang phản hồi quá chậm (hết thời gian chờ).";
  if (e.kind === "unsafe") return "Đường dẫn không hợp lệ hoặc chuyển hướng sang tên miền khác.";
  if (e.kind === "content_type") return "Đường dẫn không phải trang web hay RSS (có thể là tệp tải về).";
  return "Không kết nối được tới trang.";
}

/** Challenge / login pages served with HTTP 200. */
const BLOCK_PAGE = /captcha|cf-chl|challenge-platform|slg-box|safeline|just a moment|attention required|đăng nhập để tiếp tục/i;

export async function discoverSource(pasted: string, fetchImpl?: typeof fetch): Promise<Discovery> {
  const url = normalizePastedUrl(pasted);
  if (!url) return fail("bad_url", "Đường dẫn không hợp lệ.");
  const host = baseHost(url);
  const allowedHosts = [host];
  const origin = new URL(url).origin;
  const opt = { allowedHosts, fetchImpl, timeoutMs: 12_000 };

  // robots.txt: missing (4xx) means allowed; unreachable means unknown, and we still go on.
  let robots = "";
  let robotsNote = "robots.txt: không có (được phép).";
  try {
    const r = await safeFetch(`${origin}/robots.txt`, { ...opt, maxBytes: 200_000 });
    robots = r.body ?? "";
    robotsNote = "robots.txt: cho phép đường dẫn này.";
  } catch (e) {
    if (!(e instanceof FetchError && e.kind === "http" && (e.status ?? 0) >= 400 && (e.status ?? 0) < 500)) robotsNote = "robots.txt: không đọc được, coi như cho phép.";
  }
  const allowed = (u: string) => robotsAllows(robots, new URL(u).pathname + new URL(u).search);
  if (!allowed(url)) return fail("robots", "robots.txt của trang không cho bot đọc đường dẫn này, nên không thêm được.");

  let page;
  try {
    page = await safeFetch(url, opt);
  } catch (e) {
    return fail("fetch", fetchMessage(e));
  }
  const body = page.body ?? "";
  const base = { homepage: `${origin}/`, allowedHosts, robotsNote };

  // 1. The link is itself a feed.
  if (/<(rss|feed|rdf:RDF)[\s>]/i.test(body.slice(0, 3000))) {
    const f = parseFeed(body, 20);
    if (!f.items.length) return fail("empty_feed", "Đây là RSS nhưng đang trống (0 mục).");
    const k = guessSourceKind(url, f.title);
    return {
      ok: true,
      proposal: { ...base, ...k, name: f.title ?? host, url: page.url, adapter: "rss", listConfig: null, cadenceMinutes: k.trustTier === "press" ? 120 : 720, how: "Đường dẫn là RSS/Atom." },
      preview: f.items.slice(0, 5).map((i) => ({ title: i.title, link: i.link, publishedAt: i.publishedAt })),
    };
  }
  if (BLOCK_PAGE.test(body.slice(0, 20_000)) && !/<article|<h[23]/i.test(body.slice(0, 200_000))) return fail("blocked", "Trang trả về màn hình kiểm tra chống bot/đăng nhập. EduIntel không vượt chặn, nên không thêm được nguồn này.");

  const title = pageTitle(body);
  const k = guessSourceKind(url, title);
  const name = title ?? host;

  // 2. A feed the page announces, or WordPress's /feed/.
  const feeds = feedLinksIn(body, page.url, allowedHosts);
  if (!feeds.length && /wp-content|wp-includes/i.test(body)) feeds.push(`${new URL(page.url).origin}${new URL(page.url).pathname.replace(/\/?$/, "/")}feed/`);
  for (const f of feeds.slice(0, 3)) {
    if (!allowed(f)) continue;
    try {
      const r = await safeFetch(f, opt);
      const parsed = parseFeed(r.body ?? "", 20);
      if (/<(rss|feed|rdf:RDF)[\s>]/i.test((r.body ?? "").slice(0, 3000)) && parsed.items.length) {
        return {
          ok: true,
          proposal: { ...base, ...k, name: parsed.title ?? name, url: r.url, adapter: "rss", listConfig: null, cadenceMinutes: k.trustTier === "press" ? 120 : 720, how: "Trang có RSS; dùng RSS (ổn định hơn đọc trang)." },
          preview: parsed.items.slice(0, 5).map((i) => ({ title: i.title, link: i.link, publishedAt: i.publishedAt })),
        };
      }
    } catch {
      /* try the next one */
    }
  }

  // 3. A list page: the most common article-link shape.
  const inferred = inferListConfig(body, page.url, allowedHosts);
  let cfg = inferred;
  let items = cfg ? parseHtmlList(body, page.url, allowedHosts, cfg, 20) : [];
  if (cfg?.itemMarker && items.length < 3) {
    cfg = { linkPattern: cfg.linkPattern, itemMarker: null };
    items = parseHtmlList(body, page.url, allowedHosts, cfg, 20);
  }
  if (!cfg || items.length < 3)
    return fail("no_list", "Không tìm thấy RSS hay danh sách bài viết trong trang. Trang có thể dựng bằng JavaScript; thử dán link chuyên mục “Tin tức”/“Thông báo” hoặc link RSS của trang.");
  return {
    ok: true,
    proposal: { ...base, ...k, name, url: page.url, adapter: "html_list", listConfig: cfg, cadenceMinutes: 720, how: `Không có RSS; đọc danh sách bài trên trang (${items.length} liên kết cùng dạng).` },
    preview: items.slice(0, 5).map((i) => ({ title: i.title, link: i.link, publishedAt: i.publishedAt })),
  };
}
