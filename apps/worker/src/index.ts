import { dispatch } from "./api";
import type { Env } from "./env";
import { corsHeaders, errorResponse } from "./http";
import { cronTick } from "./scheduler";
import { FirestoreStore } from "./store/firestore";
import { MemoryStore } from "./store/memory";
import type { DocStore } from "./store/types";

let localStore: MemoryStore | null = null;

/** Firestore in production; an in-memory store only when explicitly running locally. */
export function makeStore(env: Env): DocStore {
  if (env.GCP_SERVICE_ACCOUNT_JSON) return new FirestoreStore(env.GCP_SERVICE_ACCOUNT_JSON, env.FIREBASE_PROJECT_ID);
  if (env.ENVIRONMENT === "local") return (localStore ??= new MemoryStore());
  throw new Error("GCP_SERVICE_ACCOUNT_JSON is not configured");
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const cors = corsHeaders(env, req);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let res: Response;
    try {
      // The Worker only serves the API; its bare address sends people to the web app.
      if (!url.pathname.startsWith("/api/")) res = url.pathname === "/" && env.APP_URL ? Response.redirect(env.APP_URL, 302) : new Response("Not found", { status: 404 });
      else res = await dispatch({ req, env, store: makeStore(env), url, now: new Date() });
    } catch (e) {
      res = errorResponse(e);
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  },

  async scheduled(_ev: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      cronTick(makeStore(env), env, new Date()).then(
        (r) => console.log(JSON.stringify({ cron: true, leased: r.leased, processed: r.processed.map((p) => `${p.sourceId}:${p.outcome}:${p.itemsNew}`), reminders: r.reminders, ai: r.ai, telegram: r.telegram ?? null, weekly: r.weekly ?? null })),
        (e) => console.error("cron failed", e instanceof Error ? e.name : "unknown"),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
