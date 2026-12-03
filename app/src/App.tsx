import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import { Component, useEffect, useState, type ReactNode } from "react";
import Overview from "./pages/Overview";
import PlatformPage from "./pages/Platform";
import VideoPage from "./pages/Video";
import PublishPage from "./pages/Publish";
import PulsePage from "./pages/Pulse";
import { ReportsList, ReportDetail } from "./pages/Reports";
import CompanyPage from "./pages/Company";
import AssetsPage from "./pages/Assets";
import { useApi, type Overview as OverviewData } from "./lib/api";
import { RangeProvider, RangeControl, useRange } from "./lib/range";


/** 单个页面渲染出错时不白屏，给出可复制的错误信息 */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error("[videostats] 页面渲染失败", error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-rose-500/[.06] p-6">
        <h2 className="text-[15px] font-semibold text-rose-200">这个页面渲染失败了</h2>
        <p className="mt-1 text-[12px] text-dim">换个页面还能用。错误信息：</p>
        <pre className="mt-3 overflow-auto rounded-lg border border-line bg-[#0a1119] p-3 text-[11px] text-rose-200">
          {String(this.state.error?.message || this.state.error)}
        </pre>
        <button
          onClick={() => this.setState({ error: null })}
          className="mt-3 rounded-lg border border-line px-3 py-1.5 text-[12px] text-dim hover:text-ink"
        >
          重试
        </button>
      </div>
    );
  }
}

function Sidebar() {
  const { data } = useApi<OverviewData>("/api/overview");
  const nav = [
    { to: "/", label: "总览", end: true },
    { to: "/company", label: "公司发布" },
    { to: "/publish", label: "发布记录" },
    { to: "/pulse", label: "热榜" },
    { to: "/reports", label: "日报" },
  ];
  return (
    <aside className="hidden w-[228px] shrink-0 flex-col border-r border-line/70 bg-[#080d14]/80 px-4 py-5 lg:flex">
      <div className="mb-7 flex items-center gap-2.5 px-1">
        <div className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-sky-400 via-violet-400 to-pink-400 text-[13px] font-extrabold text-[#06121c] shadow-lg shadow-sky-500/20">
          V
        </div>
        <div>
          <div className="text-[13.5px] font-semibold leading-tight">视频数据中台</div>
          <div className="text-[10px] text-dim-2">GravityZero</div>
        </div>
      </div>

      <nav className="space-y-1">
        {nav.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={({ isActive }) =>
              `block rounded-lg px-3 py-2 text-[12.5px] transition ${
                isActive ? "bg-white/[.07] font-medium text-ink" : "text-dim hover:bg-white/[.04] hover:text-ink"
              }`
            }
          >
            {n.label}
          </NavLink>
        ))}
      </nav>

      <div className="mt-7 px-3 text-[10px] uppercase tracking-widest text-dim-2">平台</div>
      <nav className="mt-2 space-y-0.5">
        {(data?.platforms ?? []).map((p) => (
          <NavLink
            key={p.id}
            to={`/p/${p.id}`}
            className={({ isActive }) =>
              `flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12px] transition ${
                isActive ? "bg-white/[.07] text-ink" : "text-dim hover:bg-white/[.04] hover:text-ink"
              }`
            }
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: p.videos.length ? p.color : "#33414f" }} />
            {p.label}
            <span className="ml-auto text-[10px] text-dim-2">{p.videos.length || ""}</span>
          </NavLink>
        ))}
      </nav>

      <div className="mt-auto rounded-xl border border-line/70 bg-panel/50 p-3 text-[10.5px] leading-relaxed text-dim-2">
        每天 05:00 自动采集
        <br />
        数据源：4 个创作者后台
      </div>
    </aside>
  );
}


function MobileBar() {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const { data } = useApi<OverviewData>("/api/overview");

  useEffect(() => { setOpen(false); }, [loc.pathname]);

  const item = (to: string, label: string, end = false) => (
    <NavLink
      key={to}
      to={to}
      end={end}
      className={({ isActive }) =>
        `block rounded-lg px-3 py-2.5 text-[13.5px] ${isActive ? "bg-white/[.08] font-medium text-ink" : "text-dim"}`
      }
    >
      {label}
    </NavLink>
  );

  return (
    <>
      <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-line/70 bg-[#070a10]/95 px-4 py-2.5 backdrop-blur lg:hidden">
        <button
          onClick={() => setOpen(true)}
          aria-label="打开菜单"
          className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-panel text-dim"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
          </svg>
        </button>
        <div className="flex items-center gap-2">
          <div className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-sky-400 via-violet-400 to-pink-400 text-[12px] font-extrabold text-[#06121c]">V</div>
          <span className="text-[13.5px] font-semibold">视频数据中台</span>
        </div>
        <div className="ml-auto text-[11px] text-dim-2">
          {data ? new Date(data.generated_at ?? Date.now()).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" }) : ""}
        </div>
      </header>

      {open && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <div className="relative z-10 flex h-full w-[280px] flex-col overflow-y-auto border-r border-line bg-[#080d14] px-3 py-4">
            <div className="mb-3 flex items-center justify-between px-2">
              <span className="text-[13px] font-semibold">导航</span>
              <button onClick={() => setOpen(false)} aria-label="关闭菜单" className="text-dim">✕</button>
            </div>

            <div className="mb-4 rounded-xl border border-line/70 bg-panel/60 p-2.5">
              <div className="mb-2 px-1 text-[10px] uppercase tracking-widest text-dim-2">时间范围</div>
              <div className="flex flex-col gap-2">
                <RangeControl />
              </div>
            </div>

            <nav className="space-y-0.5">
              {item("/", "总览", true)}
              {item("/company", "公司发布")}
              {item("/publish", "发布记录")}
              {item("/pulse", "热榜")}
              {item("/reports", "日报")}
              <NavLink
                to="/assets"
                className={({ isActive }) =>
                  `ml-3 flex items-center gap-2 rounded-lg border-l border-line/70 py-2 pl-3 pr-3 text-[12.5px] ${isActive ? "bg-white/[.08] font-medium text-ink" : "text-dim"}`
                }
              >
                <span className="text-dim-2">└</span> 资产审查
              </NavLink>
            </nav>

            <div className="mt-5 px-3 text-[10px] uppercase tracking-widest text-dim-2">平台</div>
            <nav className="mt-1 space-y-0.5">
              {(data?.platforms ?? []).map((p) => (
                <NavLink
                  key={p.id}
                  to={`/p/${p.id}`}
                  className={({ isActive }) =>
                    `flex items-center gap-2 rounded-lg px-3 py-2 text-[12.5px] ${isActive ? "bg-white/[.07] text-ink" : "text-dim"}`
                  }
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: p.videos.length ? p.color : "#33414f" }} />
                  {p.label}
                  <span className="ml-auto text-[10px] text-dim-2">{p.videos.length || ""}</span>
                </NavLink>
              ))}
            </nav>
          </div>
        </div>
      )}
    </>
  );
}

function TopBar() {
  const loc = useLocation();
  const { data } = useApi<OverviewData>("/api/overview");
  const title = loc.pathname === "/" ? "总览" : loc.pathname.startsWith("/company") ? "公司发布" : loc.pathname.startsWith("/publish") ? "发布记录" : loc.pathname.startsWith("/pulse") ? "平台热榜" : loc.pathname.startsWith("/reports") ? "日报" : loc.pathname.startsWith("/assets") ? "资产审查" : loc.pathname.startsWith("/p/") ? "平台详情" : "视频详情";
  const dayView = loc.pathname.startsWith("/pulse") || loc.pathname.startsWith("/publish");
  return (
    <header className="hidden items-center justify-between gap-4 border-b border-line/70 px-6 py-3.5 lg:flex">
      <div className="flex items-center gap-3">
        <span className="text-[13px] font-medium">{title}</span>
        {data && <span className="hidden text-[11px] text-dim-2 sm:inline">更新于 {new Date(data.generated_at ?? Date.now()).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>}
      </div>
      <div className="hidden items-center gap-3 text-[11px] text-dim-2 lg:flex">
        {!dayView && <RangeControl />}
        {data?.platforms.map((p) => (
          <span key={p.id} className="hidden items-center gap-1.5 md:flex">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: p.videos.length ? p.color : "#33414f" }} />
            {p.label}
          </span>
        ))}
      </div>
    </header>
  );
}

export default function App() {
  const loc = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);

  return (
    <RangeProvider>
    <div className="flex min-h-screen flex-col lg:flex-row">
      <Sidebar />
      <MobileBar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main key={loc.pathname} className="rise mx-auto w-full max-w-[1180px] px-4 py-4 sm:px-6 sm:py-6">
          <ErrorBoundary key={loc.pathname}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/p/:id" element={<PlatformPage />} />
            <Route path="/v/:pid/:vid" element={<VideoPage />} />
            <Route path="/company" element={<CompanyPage />} />
            <Route path="/publish" element={<PublishPage />} />
            <Route path="/pulse" element={<PulsePage />} />
            <Route path="/assets" element={<AssetsPage />} />
            <Route path="/reports" element={<ReportsList />} />
            <Route path="/reports/:slug" element={<ReportDetail />} />
          </Routes>
          </ErrorBoundary>
        </main>
      </div>
    </div>
    </RangeProvider>
  );
}
