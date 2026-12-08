import { afterEach, describe, expect, it, vi } from "vitest";
import { httpTransport } from "./api";

describe("httpTransport: an expired login token is refreshed once", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("retries a 401 invalid_token with a forced refresh, and only once", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const auth = (init.headers as Record<string, string>).Authorization!;
      seen.push(auth);
      return auth === "Bearer fresh" ? new Response("{}", { status: 200 }) : new Response(JSON.stringify({ error: "invalid_token" }), { status: 401 });
    }));
    const getToken = vi.fn(async (force?: boolean) => (force ? "fresh" : "stale"));
    const r = await httpTransport(getToken)("POST", "/api/import/ping", {});
    expect(r.status).toBe(200);
    expect(seen).toEqual(["Bearer stale", "Bearer fresh"]);
    const always = vi.fn(async () => "stale");
    expect((await httpTransport(always)("GET", "/api/docs")).status).toBe(401);
    expect(always).toHaveBeenCalledTimes(2);
  });
});
