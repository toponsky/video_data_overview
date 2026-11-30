import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import { useEffect } from "react";
import Overview from "./pages/Overview";
import PlatformPage from "./pages/Platform";
import VideoPage from "./pages/Video";
import ComparePage from "./pages/Compare";
import PublishPage from "./pages/Publish";
import { useApi, type Overview as OverviewData } from "./lib/api";
import { RangeProvider, RangeControl, useRange } from "./lib/range";

function Sidebar() {
  const { data } = useApi<OverviewData>("/api/overview");
  const nav = [
    { to: "/", label: "总览", end: true },
    { to: "/compare", label: "内容对比" },
    { to: "/publish", label: "发布记录" },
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

function TopBar() {
  const loc = useLocation();
  const { data } = useApi<OverviewData>("/api/overview");
  const title = loc.pathname === "/" ? "总览" : loc.pathname.startsWith("/compare") ? "内容类型对比" : loc.pathname.startsWith("/publish") ? "发布记录" : loc.pathname.startsWith("/p/") ? "平台详情" : "视频详情";
  return (
    <header className="flex items-center justify-between gap-4 border-b border-line/70 px-6 py-3.5">
      <div className="flex items-center gap-3">
        <span className="text-[13px] font-medium">{title}</span>
        {data && <span className="hidden text-[11px] text-dim-2 sm:inline">更新于 {new Date(data.generated_at ?? Date.now()).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>}
      </div>
      <div className="flex items-center gap-3 text-[11px] text-dim-2">
        <RangeControl />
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
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main key={loc.pathname} className="rise mx-auto w-full max-w-[1180px] px-6 py-6">
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/p/:id" element={<PlatformPage />} />
            <Route path="/v/:pid/:vid" element={<VideoPage />} />
            <Route path="/compare" element={<ComparePage />} />
            <Route path="/publish" element={<PublishPage />} />
          </Routes>
        </main>
      </div>
    </div>
    </RangeProvider>
  );
}
