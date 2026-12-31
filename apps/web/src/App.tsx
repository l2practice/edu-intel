import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { PERSIST_MAX_AGE, persister, shouldPersist } from "./lib/persist";
import { LogIn, PlayCircle, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Shell } from "./components/Shell";
import { Button, Card } from "./components/ui";
import { ApiError, clearTransport, get, httpTransport, setTransport } from "./lib/api";
import { idToken, onUser, signInWithGoogle, signOutAndClear } from "./lib/auth";
import { setFrozenNow } from "./lib/clock";
import { firebaseReady, isConfigured } from "./lib/config";
import { DnuDocsPage, UniversitiesPage, BenchmarkPage } from "./pages/dnu";
import { GlancePage } from "./pages/glance";
import { AdmissionsPage, ArchivePage, DongNaiPage, NewsPage, PolicyPage, SavedPage } from "./pages/lists";
import { MatrixPage } from "./pages/matrix";
import { SummaryPage } from "./pages/summary";
import { PlanPage } from "./pages/plan";
import { AiQuotaPage, LogsPage, SettingsPage, SourceHealthPage, SourcesPage } from "./pages/system";
import { AssistantPage, ChangesPage, DashboardPage, NotificationsPage, TasksPage } from "./pages/work";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Firestore free tier = 50k reads/day. Owner's choice: reuse loaded data (kept on this device,
      // see lib/persist.ts) for 1 hour; no refetch on tab focus. ↻ on each page forces a refresh,
      // and the owner's own actions (read, save, scan…) update or invalidate what they change.
      staleTime: 60 * 60_000,
      gcTime: PERSIST_MAX_AGE, // must be ≥ the persisted cache age
      retry: (n, e) => !(e instanceof ApiError && ([401, 403, 404].includes(e.status) || e.code === "firestore_quota")) && n < 2,
      refetchOnWindowFocus: false,
    },
  },
});

type Phase =
  | { k: "boot" }
  | { k: "setup" }
  | { k: "signin"; error?: string }
  | { k: "denied"; email: string; uid: string }
  | { k: "backend"; email: string; uid: string; reason: "not_configured" | "unreachable" }
  | { k: "ready"; user: string | null; demo: boolean };

function isDemoRequested(): boolean {
  try {
    return sessionStorage.getItem("eduintel:demo") === "1";
  } catch {
    return false;
  }
}

export function App() {
  const [phase, setPhase] = useState<Phase>({ k: "boot" });

  const startDemo = async () => {
    const [{ demoTransport, DEMO_NOW }] = await Promise.all([import("./demo/demoTransport")]);
    try {
      sessionStorage.setItem("eduintel:demo", "1");
    } catch {
      /* ignore */
    }
    setFrozenNow(DEMO_NOW);
    setTransport(demoTransport(), "demo");
    setPhase({ k: "ready", user: null, demo: true });
  };

  const exitDemo = () => {
    try {
      sessionStorage.removeItem("eduintel:demo");
    } catch {
      /* ignore */
    }
    queryClient.clear();
    clearTransport();
    setFrozenNow(null);
    window.location.href = import.meta.env.BASE_URL;
  };

  useEffect(() => {
    if (isDemoRequested()) {
      void startDemo();
      return;
    }
    if (!firebaseReady) {
      setPhase({ k: "setup" });
      return;
    }
    let unsub: (() => void) | undefined;
    void onUser(async (u) => {
      if (!u) {
        clearTransport();
        setPhase({ k: "signin" });
        return;
      }
      const who = { email: u.email ?? "(không có email)", uid: u.uid };
      if (!isConfigured) {
        setPhase({ k: "backend", ...who, reason: "not_configured" });
        return;
      }
      setTransport(httpTransport(idToken), "live");
      try {
        await get("/api/prefs"); // verifies owner on the server
        setPhase({ k: "ready", user: u.email ?? u.uid, demo: false });
      } catch (e) {
        if (e instanceof ApiError && e.status === 403) setPhase({ k: "denied", ...who });
        else if (e instanceof ApiError && (e.status === 0 || e.code === "misconfigured")) setPhase({ k: "backend", ...who, reason: "unreachable" });
        else setPhase({ k: "ready", user: u.email ?? u.uid, demo: false }); // other errors: pages show honest errors
      }
    }).then((f) => (unsub = f));
    return () => unsub?.();
  }, []);

  const signOut = async () => {
    queryClient.clear();
    await signOutAndClear();
    setPhase({ k: "signin" });
  };

  if (phase.k === "boot") return <Centered><p className="text-muted">Đang khởi động…</p></Centered>;
  if (phase.k === "setup") return <SetupScreen onDemo={startDemo} />;
  if (phase.k === "signin")
    return (
      <Centered>
        <Card className="w-full max-w-sm text-center">
          <h1 className="text-xl font-semibold text-navy">EduIntel</h1>
          <p className="mt-1 text-sm text-muted">Ứng dụng riêng tư cho một chủ sở hữu.</p>
          <Button variant="primary" className="mt-4 w-full" onClick={() => signInWithGoogle().catch((e) => setPhase({ k: "signin", error: String((e as Error).message) }))}>
            <LogIn size={16} aria-hidden /> Đăng nhập bằng Google
          </Button>
          {phase.error && <p className="mt-2 text-sm text-bad">{phase.error}</p>}
          <button type="button" onClick={startDemo} className="mt-4 text-sm text-brand hover:underline">Xem bản DEMO (dữ liệu mẫu, không cần đăng nhập)</button>
        </Card>
      </Centered>
    );
  if (phase.k === "denied" || phase.k === "backend")
    return (
      <Centered>
        <Card className="w-full max-w-md">
          {phase.k === "denied" ? (
            <>
              <ShieldCheck size={28} className="text-bad" aria-hidden />
              <h1 className="mt-2 font-semibold">Không có quyền truy cập</h1>
              <p className="mt-1 text-sm text-muted">{phase.email} không phải chủ sở hữu ứng dụng này.</p>
            </>
          ) : (
            <>
              <h1 className="font-semibold text-navy">Đã đăng nhập — {phase.reason === "not_configured" ? "phần máy chủ (Worker) chưa được cấu hình" : "chưa kết nối được máy chủ (Worker)"}</h1>
              <p className="mt-1 text-sm text-muted">Tài khoản: {phase.email}</p>
            </>
          )}
          <div className="mt-3 rounded-lg bg-bg p-3">
            <div className="text-xs text-muted">UID Firebase của tài khoản này (dùng để cấu hình chủ sở hữu, không phải mật khẩu)</div>
            <div className="mt-1 flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all text-sm">{phase.uid}</code>
              <Button onClick={() => void navigator.clipboard?.writeText(phase.uid)}>Copy</Button>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={signOut}>Đăng xuất</Button>
            <Button variant="ghost" onClick={startDemo}>Xem bản DEMO</Button>
          </div>
        </Card>
      </Centered>
    );

  return (
    <CacheProvider demo={phase.demo}>
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || "/"}>
        <Shell user={phase.user} onSignOut={phase.demo ? exitDemo : signOut}>
          <Routes>
            <Route path="/" element={<GlancePage />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/tong-hop" element={<SummaryPage />} />
            <Route path="/ke-hoach" element={<PlanPage />} />
            <Route path="/tin-giao-duc" element={<NewsPage />} />
            <Route path="/chinh-sach" element={<PolicyPage />} />
            <Route path="/dong-nai" element={<DongNaiPage />} />
            <Route path="/ma-tran" element={<MatrixPage />} />
            <Route path="/tuyen-sinh" element={<Navigate to="/tuyen-sinh/anh" replace />} />
            <Route path="/tuyen-sinh/anh" element={<AdmissionsPage level="anh" />} />
            <Route path="/tuyen-sinh/cu-nhan" element={<AdmissionsPage level="cu-nhan" />} />
            <Route path="/tuyen-sinh/thac-si" element={<AdmissionsPage level="thac-si" />} />
            <Route path="/tuyen-sinh/tien-si" element={<AdmissionsPage level="tien-si" />} />
            <Route path="/thay-doi" element={<ChangesPage />} />
            <Route path="/cong-van-dnu" element={<DnuDocsPage />} />
            <Route path="/dai-hoc" element={<UniversitiesPage />} />
            <Route path="/doi-sanh" element={<BenchmarkPage />} />
            <Route path="/tro-ly" element={<AssistantPage />} />
            <Route path="/viec-can-lam" element={<TasksPage />} />
            <Route path="/da-luu" element={<SavedPage />} />
            <Route path="/thong-bao" element={<NotificationsPage />} />
            <Route path="/kho-luu-tru" element={<ArchivePage />} />
            <Route path="/nguon" element={<SourcesPage />} />
            <Route path="/suc-khoe-nguon" element={<SourceHealthPage />} />
            <Route path="/nhat-ky" element={<LogsPage />} />
            <Route path="/ai-han-muc" element={<AiQuotaPage />} />
            <Route path="/cai-dat" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Shell>
      </BrowserRouter>
    </CacheProvider>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="grid min-h-dvh place-items-center p-4">{children}</div>;
}

function SetupScreen({ onDemo }: { onDemo: () => void }) {
  return (
    <Centered>
      <Card className="w-full max-w-xl">
        <h1 className="text-xl font-semibold text-navy">EduIntel chưa được cấu hình</h1>
        <p className="mt-1 text-sm text-muted">Bản build này không có cấu hình Firebase / Worker, nên không có dữ liệu thật. Danh sách việc cần làm:</p>
        <ol className="mt-3 list-decimal pl-5 text-sm">
          <li>Tạo dự án Firebase (Spark), bật Google sign-in, lấy UID chủ sở hữu.</li>
          <li>Tạo service account chỉ có quyền Firestore (roles/datastore.user).</li>
          <li>Deploy Worker (wrangler), đặt secrets; cập nhật OWNER_UID, ALLOWED_ORIGIN.</li>
          <li>Đặt VITE_FIREBASE_* và VITE_API_BASE rồi build lại trang (Cloudflare Pages).</li>
          <li>Tuỳ chọn: GEMINI_API_KEY (dự án không bật thanh toán), OAuth client cho Google Drive.</li>
        </ol>
        <p className="mt-2 text-xs text-muted">Chi tiết: README.md và docs/DEPLOY.md.</p>
        <div className="mt-4 rounded-lg border border-warn/40 bg-warn-bg p-3 text-sm text-warn">
          Chế độ DEMO chạy hoàn toàn trên trình duyệt với dữ liệu mẫu thu thập thật ngày 29/11/2026 (Công báo, Tuổi Trẻ, Thanh Niên). Không đồng bộ, không lưu, AI tắt.
        </div>
        <Button variant="primary" className="mt-3" onClick={onDemo}><PlayCircle size={16} aria-hidden /> Mở chế độ DEMO</Button>
      </Card>
    </Centered>
  );
}

/** Live mode keeps loaded data on this device (see lib/persist.ts); DEMO never persists. */
function CacheProvider({ demo, children }: { demo: boolean; children: React.ReactNode }) {
  if (demo || !persister) return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: PERSIST_MAX_AGE, buster: import.meta.env.VITE_BUILD_ID ?? "1", dehydrateOptions: { shouldDehydrateQuery: shouldPersist } }}>
      {children}
    </PersistQueryClientProvider>
  );
}
