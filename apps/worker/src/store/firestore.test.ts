import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FirestoreStore } from "./firestore";

describe("FirestoreStore default fetch", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("calls the global fetch unbound (Workers throws 'Illegal invocation' when fetch is called as a method)", async () => {
    const { privateKey } = await generateKeyPair("RS256", { extractable: true });
    const sa = JSON.stringify({ client_email: "w@p.iam.gserviceaccount.com", private_key: await exportPKCS8(privateKey) });
    const calls: string[] = [];
    vi.stubGlobal("fetch", function (this: unknown, input: string) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      calls.push(String(input));
      if (String(input).includes("oauth2")) return Promise.resolve(new Response(JSON.stringify({ access_token: "t", expires_in: 3600 })));
      return Promise.resolve(new Response("{}", { status: 404 }));
    });
    const store = new FirestoreStore(sa, "p");
    await expect(store.get("prefs", "x")).resolves.toBeNull();
    expect(calls.some((u) => u.includes("firestore.googleapis.com"))).toBe(true);
  });

  it("rejects a malformed service-account secret with a classifiable error", () => {
    expect(() => new FirestoreStore("not json", "p")).toThrow("invalid service account json");
  });
});
