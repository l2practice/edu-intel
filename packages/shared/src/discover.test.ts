import { describe, expect, it } from "vitest";
import { feedLinksIn, guessSourceKind, inferListConfig, normalizePastedUrl, robotsAllows } from "./discover";
import { parseHtmlList } from "./adapters/htmlList";

describe("discover", () => {
  it("normalises pasted links", () => {
    expect(normalizePastedUrl(" dnpu.edu.vn/tin-tuc ")).toBe("https://dnpu.edu.vn/tin-tuc");
    expect(normalizePastedUrl("http://a.vn/x#top")).toBe("https://a.vn/x");
    expect(normalizePastedUrl("javascript:alert(1)")).toBeNull();
  });
  it("reads robots.txt: our group over *, longest rule wins, wildcards", () => {
    const r = "User-agent: *\nDisallow: /\nAllow: /tin-tuc\n\nUser-agent: BadBot\nDisallow: /tin-tuc\n";
    expect(robotsAllows(r, "/tin-tuc/a")).toBe(true);
    expect(robotsAllows(r, "/admin")).toBe(false);
    expect(robotsAllows("User-agent: EduIntelBot\nDisallow: /\n", "/x")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow: /*.pdf$\n", "/a.pdf")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow: /*.pdf$\n", "/a.pdf.html")).toBe(true);
    expect(robotsAllows("", "/x")).toBe(true);
  });
  it("finds announced feeds on the same host only, not comment feeds", () => {
    const h = `<link rel="alternate" type="application/rss+xml" href="/feed/"><link rel="alternate" type="application/rss+xml" href="/comments/feed/"><link rel="alternate" type="application/rss+xml" href="https://other.vn/rss">`;
    expect(feedLinksIn(h, "https://a.edu.vn/", ["a.edu.vn"])).toEqual(["https://a.edu.vn/feed/"]);
  });
  it("infers a list pattern that skips menus and query-id links", () => {
    const items = Array.from({ length: 5 }, (_, i) => `<a href='eView.aspx?idp=${100 + i}&idmn=1'><h4>Tin số ${i} của trường đại học mẫu</h4></a>`).join("");
    const cfg = inferListConfig(`<nav>${'<a href="/gioi-thieu-chung-ve-nha-truong-dai-hoc">Giới thiệu chung về nhà trường đại học</a>'.repeat(3)}</nav>${items}`, "https://a.edu.vn/News.aspx", ["a.edu.vn"])!;
    const got = parseHtmlList(`${items}`, "https://a.edu.vn/News.aspx", ["a.edu.vn"], cfg);
    expect(got).toHaveLength(5);
    expect(got[0]!.link).toContain("idp=100");
  });
  it("guesses the kind of a source", () => {
    expect(guessSourceKind("https://dnpu.edu.vn/", "Trường Đại học Đồng Nai")).toMatchObject({ type: "university", region: "dong_nai" });
    expect(guessSourceKind("https://sgddt.dongnai.gov.vn/", null)).toMatchObject({ type: "province", trustTier: "official_gov", region: "dong_nai" });
  });
});
