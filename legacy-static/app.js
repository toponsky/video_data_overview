/* 视频数据中台 · 前端（零依赖，hash 路由，能力声明驱动，手绘 SVG 图表） */
(function () {
  const D = window.VIDEOSTATS || { platforms: [], matrix: [], topVideos: [], summary: {}, health: {} };
  const $ = (s, r = document) => r.querySelector(s);
  const app = $("#app");

  const fmt = (n) => (n === null || n === undefined) ? "—" : Number(n).toLocaleString("en-US");
  const dur = (s) => {
    if (!s) return "—";
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
  };
  const date = (iso) => iso ? new Date(iso).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const byId = (id) => D.platforms.find((p) => p.id === id);
  const cap = (p, k) => !!(p && p.capabilities && p.capabilities[k]);
  const has = (v, k) => v && v[k] !== null && v[k] !== undefined;
  const short = (s, n = 30) => s.length > n ? s.slice(0, n - 1) + "…" : s;

  const STATUS = {
    active: { txt: "已接入", cls: "ok" },
    pending: { txt: "待接入", cls: "" },
    blocked: { txt: "需登录", cls: "warn" },
    disabled: { txt: "已停用", cls: "" },
  };

  /* ================= 图表组件（纯 SVG） ================= */

  function donut(items, opts = {}) {
    const size = opts.size || 190, C = size / 2, R = C - 20, SW = 22;
    const total = items.reduce((a, b) => a + b.value, 0) || 1;
    const circ = 2 * Math.PI * R;
    let off = 0, arcs = "";
    items.forEach((it) => {
      const len = circ * (it.value / total);
      arcs += `<circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="${it.color}" stroke-width="${SW}"
        stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"
        transform="rotate(-90 ${C} ${C})" opacity=".92" stroke-linecap="butt"><title>${esc(it.label)}: ${fmt(it.value)}</title></circle>`;
      off += len;
    });
    return `<svg class="chart" viewBox="0 0 ${size} ${size}" style="width:${size}px;display:block;margin:2px auto 0">
      <circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="#0c131c" stroke-width="${SW}"/>
      ${arcs}
      <text x="${C}" y="${C - 2}" fill="#e8eff8" font-size="${opts.centerSize || 21}" font-weight="680" text-anchor="middle">${opts.centerValue ?? fmt(total)}</text>
      <text x="${C}" y="${C + 15}" fill="#8ea0b5" font-size="9.5" text-anchor="middle">${opts.centerLabel || "总播放"}</text>
    </svg>`;
  }

  function hbars(items, opts = {}) {
    const W = 620, rowH = 27, top = 8, X0 = 246, BW = 250;
    const max = Math.max(...items.map((i) => i.value), 1);
    const maxLabel = items.length;
    let s = `<defs><linearGradient id="hb" x1="0" x2="1">
      <stop offset="0" stop-color="${opts.from || "#1c9ad6"}"/><stop offset="1" stop-color="${opts.to || "#7dd3fc"}"/>
    </linearGradient></defs>`;
    items.forEach((it, i) => {
      const y = top + i * rowH;
      const w = Math.max(3, BW * it.value / max);
      s += `<text x="0" y="${y + 12}" fill="#5f7288" font-size="10">${i + 1}</text>`;
      s += `<text x="${X0 - 14}" y="${y + 12}" fill="#dbe7f4" font-size="11" text-anchor="end">${esc(short(it.label, 26))}</text>`;
      s += `<rect x="${X0}" y="${y + 3}" width="${BW}" height="13" rx="4" fill="#0a1119"/>`;
      s += `<rect x="${X0}" y="${y + 3}" width="${w}" height="13" rx="4" fill="url(#hb)" opacity="${(0.95 - i * 0.045).toFixed(2)}"><title>${esc(it.label)}: ${fmt(it.value)}</title></rect>`;
      s += `<text x="${X0 + BW + 52}" y="${y + 12}" fill="#cfe0f0" font-size="10.5" text-anchor="end">${fmt(it.value)}</text>`;
      s += `<text x="618" y="${y + 12}" fill="#7fa6c8" font-size="9.5" text-anchor="end">${it.note || ""}</text>`;
    });
    const H = top + maxLabel * rowH + 4;
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMin meet">${s}</svg>`;
  }

  function gauge(pct, opts = {}) {
    const W = 210, H = 120, cx = W / 2, cy = H - 12, R = 74;
    const a = Math.PI * (1 - pct / 100);
    const x = cx + R * Math.cos(a), y = cy - R * Math.sin(a);
    const col = pct >= 70 ? "#38bdf8" : pct >= 45 ? "#a78bfa" : "#f472b6";
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="width:${W}px">
      <path d="M ${cx - R} ${cy} A ${R} ${R} 0 0 1 ${cx + R} ${cy}" fill="none" stroke="#0c131c" stroke-width="14" stroke-linecap="round"/>
      <path d="M ${cx - R} ${cy} A ${R} ${R} 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}" fill="none" stroke="${col}" stroke-width="14" stroke-linecap="round" opacity=".9"/>
      <text x="${cx}" y="${cy - 22}" fill="#e8eff8" font-size="24" font-weight="680" text-anchor="middle">${pct}</text>
      <text x="${cx}" y="${cy - 4}" fill="#7f93a8" font-size="9.5" text-anchor="middle">平台内分位</text>
    </svg>`;
  }

  /* ================= 顶栏 ================= */
  function chrome(active) {
    const dots = D.platforms.map((p) =>
      `<span style="color:${p.videos.length ? "#8ea0b5" : "#4b5c6e"}"><i class="dot" style="background:${p.videos.length ? p.color : "#33414f"}"></i>${p.label}</span>`).join("");
    return `
      <div class="top">
        <div class="brand"><div class="mark">V</div><div class="logo">视频<span style="color:#8ea0b5;font-weight:400">数据中台</span></div></div>
        <div class="meta"><span>${dots}</span><span>更新 <b>${date(D.generated_at)}</b></span></div>
      </div>
      <nav class="nav">
        <a href="#/" class="${active === "home" ? "on" : ""}">总览</a>
        ${D.platforms.map((p) => `<a href="#/p/${p.id}" class="${active === p.id ? "on" : ""}">${p.label}</a>`).join("")}
        <a href="#/compare" class="${active === "compare" ? "on" : ""}">内容类型对比</a>
      </nav>`;
  }

  /* ================= 总览 ================= */
  function platformCard(p) {
    const st = STATUS[p.status] || STATUS.pending;
    const initial = (p.label_en || p.label || "?").slice(0, 1).toUpperCase();
    if (!p.videos.length) {
      return `<a class="plat" style="--c:${p.color};opacity:.66" href="#/p/${p.id}">
        <div class="hd"><span class="ic">${initial}</span><span class="nm">${p.label}</span><span class="st ${st.cls}">${st.txt}</span></div>
        <div class="empty">${esc(p.login || "采集器尚未接入。")}</div>
      </a>`;
    }
    const t = p.totals || {};
    const bits = [];
    if (cap(p, "impressions") && t.impressions != null) bits.push("曝光 " + fmt(t.impressions));
    if (cap(p, "ctr") && t.ctr != null) bits.push("CTR " + t.ctr + "%");
    if (!bits.length) bits.push(`${fmt(t.videos)} 条视频`);
    return `<a class="plat" style="--c:${p.color}" href="#/p/${p.id}">
      <div class="hd"><span class="ic">${initial}</span><span class="nm">${p.label}</span><span class="st ${st.cls}">${st.txt}</span></div>
      <div class="big">${fmt(t.views)}</div>
      <div class="sub">播放 · ${fmt(t.videos)} 条${p.followers != null ? " · " + fmt(p.followers) + " 粉丝" : ""}</div>
      <div class="sub" style="margin-top:4px;color:#6b8095">${bits.join(" · ")}</div>
    </a>`;
  }

  function viewHome() {
    const ok = D.platforms.filter((p) => p.videos.length);
    const totalViews = ok.reduce((a, p) => a + (p.totals?.views || 0), 0);
    const totalVideos = ok.reduce((a, p) => a + (p.totals?.videos || 0), 0);
    const totalFollowers = ok.reduce((a, p) => a + (p.followers || 0), 0);
    const warn = (D.health?.warnings || []).concat(D.health?.errors || []);
    const shareItems = ok.map((p) => ({ label: p.label, value: p.totals?.views || 0, color: p.color }));

    return chrome("home") + `
      ${warn.length ? `<div class="banner">⚠ ${warn.length} 条数据健康提示：${esc(warn.slice(0, 3).join("；"))}${warn.length > 3 ? " …" : ""}</div>` : ""}
      <div class="kpis">
        <div class="kpi"><div class="v">${fmt(totalViews)}</div><div class="k">总播放 · 各平台合计</div></div>
        <div class="kpi"><div class="v">${fmt(totalVideos)}<small>条</small></div><div class="k">已收录视频</div></div>
        <div class="kpi"><div class="v">${fmt(totalFollowers)}</div><div class="k">粉丝合计</div></div>
        <div class="kpi"><div class="v">${ok.length}<small> / ${D.platforms.length}</small></div><div class="k">已接入平台</div></div>
      </div>
      <div class="plats">${D.platforms.map(platformCard).join("")}</div>

      <div class="split">
        <div class="card">
          <h2>全平台播放 Top 12</h2>
          <div class="hint">点行进视频详情 · 分位＝该视频在所属平台内的播放排名百分位</div>
          <table><thead><tr>
            <th class="l">视频</th><th class="l">平台</th><th>播放</th><th>分位</th><th>类型</th><th class="l">标签</th>
          </tr></thead><tbody>
          ${D.topVideos.map((v) => `<tr onclick="location.hash='#/v/${v.pid}/${v.id}'">
            <td class="t">${esc(v.title)}</td>
            <td class="l"><span style="color:${v.color}">${v.plabel}</span></td>
            <td><b>${fmt(v.views)}</b></td>
            <td><div class="barwrap"><span>${v.views_pct ?? "—"}</span><span class="b"><div class="bar" style="width:${v.views_pct || 0}%"></div></span></div></td>
            <td>${v.type === "short" ? '<span class="pill s">Shorts</span>' : '<span class="pill">长</span>'}</td>
            <td class="l"><span class="tag">${v.tag}</span></td>
          </tr>`).join("") || `<tr><td class="l" colspan="6" style="color:#64778c;padding:20px 10px">还没有数据，先跑一次采集器</td></tr>`}
          </tbody></table>
        </div>

        <div class="card">
          <h2>播放量平台分布</h2>
          <div class="hint">各平台占总播放的比例</div>
          ${shareItems.length ? donut(shareItems, { size: 180 }) : ""}
          <div class="legend">
            ${shareItems.map((it) => `<div class="li"><i class="dot" style="background:${it.color};margin:0"></i>
              <span class="nm">${it.label}</span><span class="pct">${totalViews ? ((it.value / totalViews) * 100).toFixed(1) : 0}%</span>
              <span class="n">${fmt(it.value)}</span></div>`).join("")}
          </div>
        </div>
      </div>

      <div class="card">
        <h2>口径与读法</h2>
        <div class="note">
          「播放」是各平台自己的口径，跨平台不可直接相加比较（YouTube 有曝光/点击率，抖音是推荐流直接播放，小红书是曝光→阅读，视频号是推荐曝光）。
          真正可比的是「平台内分位」——它回答的是：这条视频在它所在的平台里，打败了多少同类。<br>
          每个平台的能力不同（有的没有曝光、没有完播），页面只显示该平台真实拥有的指标，不会用 0 或空值凑数。
        </div>
      </div>`;
  }

  /* ================= 平台详情 ================= */
  let sortKey = "views", sortDir = -1, filterType = "all", q = "";

  function viewPlatform(pid) {
    const p = byId(pid);
    if (!p) return chrome("") + `<div class="card">平台不存在</div>`;
    if (!p.videos.length) {
      const st = STATUS[p.status] || STATUS.pending;
      return chrome(p.id) + `
        <div class="card">
          <h2>${p.label} · ${st.txt}</h2>
          <div class="note">
            ${esc(p.login || "")}<br><br>
            ${esc(p.notes || "")}<br><br>
            采集器：<code>platforms/${pid}/collector.js</code>${p.has_collector ? "（已存在）" : "（尚未创建）"}<br>
            跑完采集器后重新构建，这个页面会自动出现数据——不需要改任何代码。
          </div>
        </div>`;
    }

    let vs = p.videos.filter((v) => (filterType === "all" || v.type === filterType) &&
      (!q || v.title.toLowerCase().includes(q.toLowerCase())));
    vs = vs.slice().sort((a, b) => {
      const A = a[sortKey] ?? -1, B = b[sortKey] ?? -1;
      return (A > B ? 1 : A < B ? -1 : 0) * sortDir;
    });
    const t = p.totals || {};
    const maxV = Math.max(...p.videos.map((v) => v.views), 1);
    const th = (k, label, cls = "") => `<th class="${cls} ${sortKey === k ? "sorted" : ""}" data-k="${k}">${label}${sortKey === k ? (sortDir < 0 ? " ↓" : " ↑") : ""}</th>`;

    const tiles = [
      `<div class="s"><div class="v">${fmt(t.views)}</div><div class="k">总播放</div></div>`,
      cap(p, "impressions") && t.impressions != null ? `<div class="s"><div class="v">${fmt(t.impressions)}</div><div class="k">曝光</div></div>` : "",
      cap(p, "ctr") && t.ctr != null ? `<div class="s"><div class="v">${t.ctr}%</div><div class="k">点击率</div></div>` : "",
      p.followers != null ? `<div class="s"><div class="v">${fmt(p.followers)}</div><div class="k">粉丝</div></div>` : "",
      (cap(p, "likes") || cap(p, "comments") || cap(p, "shares") || cap(p, "favorites"))
        ? `<div class="s"><div class="v">${fmt(t.engagement)}</div><div class="k">互动合计</div></div>` : "",
      `<div class="s"><div class="v">${fmt(t.videos)}</div><div class="k">视频数</div></div>`,
    ].filter(Boolean).join("");
    const tileCount = tiles.split('<div class="s"').length - 1;

    const top10 = p.videos.slice().sort((a, b) => b.views - a.views).slice(0, 10)
      .map((v) => ({ label: v.title, value: v.views, note: v.type === "short" ? "S" : "" }));

    return chrome(p.id) + `
      <div class="detail-head">
        <div>
          <h1 style="margin-bottom:2px">${p.label} <span style="font-size:13px;color:#8ea0b5;font-weight:400">${esc(p.account || "")}</span></h1>
          <div class="note">口径：${p.period === "lifetime" ? "全时段" : (p.period || "—")} · 最近采集 ${date(p.updated_at)}</div>
        </div>
      </div>
      <div class="detail-stats" style="grid-template-columns:repeat(${tileCount},1fr)">${tiles}</div>

      <div class="split">
        <div class="card">
          <h2>播放量 Top 10</h2>
          <div class="hint">右侧数字为播放量，S 代表 Shorts</div>
          ${hbars(top10)}
        </div>
        <div class="card">
          <h2>播放集中度</h2>
          <div class="hint">第一名占全平台播放的比例</div>
          ${donut([{ label: top10[0]?.label || "", value: top10[0]?.value || 0, color: p.color },
                   { label: "其余视频", value: Math.max((t.views || 0) - (top10[0]?.value || 0), 0), color: "#1b2735" }],
                  { size: 170, centerValue: t.views ? ((top10[0]?.value || 0) / t.views * 100).toFixed(1) + "%" : "0%", centerLabel: "第一名占比", centerSize: 19 })}
          <div class="legend">
            <div class="li"><i class="dot" style="background:${p.color};margin:0"></i><span class="nm">播放第一</span>
              <span class="n">${t.views ? ((top10[0]?.value || 0) / t.views * 100).toFixed(1) : 0}%</span></div>
            <div class="li"><i class="dot" style="background:#33414f;margin:0"></i><span class="nm">其余 ${p.videos.length - 1} 条</span>
              <span class="n">${t.views ? (100 - (top10[0]?.value || 0) / t.views * 100).toFixed(1) : 0}%</span></div>
          </div>
        </div>
      </div>

      <div class="card">
        <h2>视频列表</h2>
        <div class="hint">点表头排序，点行进详情；分位＝该视频在 ${p.label} 全部内容里的播放排名百分位</div>
        <div class="controls">
          <input type="search" id="q" placeholder="搜索标题…" value="${esc(q)}">
          <div class="seg">
            <button data-t="all" class="${filterType === "all" ? "on" : ""}">全部 ${p.videos.length}</button>
            <button data-t="short" class="${filterType === "short" ? "on" : ""}">Shorts ${p.videos.filter((v) => v.type === "short").length}</button>
            <button data-t="video" class="${filterType === "video" ? "on" : ""}">长视频 ${p.videos.filter((v) => v.type !== "short").length}</button>
          </div>
        </div>
        <table><thead><tr>
          <th class="l">视频</th>${th("duration_s", "时长")}${th("views", "播放")}${th("views_pct", "分位")}
          ${cap(p, "ctr") ? th("ctr", "点击率") : ""}${cap(p, "avg_view_duration") ? th("avg_view_s", "平均观看") : ""}
          ${cap(p, "likes") ? th("likes", "赞") : ""}${cap(p, "comments") ? th("comments", "评论") : ""}
          <th class="l">标签</th>
        </tr></thead><tbody>
        ${vs.map((v) => `<tr onclick="location.hash='#/v/${p.id}/${v.id}'">
          <td class="t">${esc(v.title)}</td>
          <td>${dur(v.duration_s)}</td>
          <td><b>${fmt(v.views)}</b></td>
          <td><div class="barwrap"><span>${v.views_pct}</span><span class="b"><div class="bar" style="width:${Math.round(v.views / maxV * 100)}%"></div></span></div></td>
          ${cap(p, "ctr") ? `<td>${has(v, "ctr") ? v.ctr + "%" : "—"}</td>` : ""}
          ${cap(p, "avg_view_duration") ? `<td>${dur(v.avg_view_s)}</td>` : ""}
          ${cap(p, "likes") ? `<td>${fmt(v.likes)}</td>` : ""}
          ${cap(p, "comments") ? `<td>${fmt(v.comments)}</td>` : ""}
          <td class="l"><span class="tag">${v.tag}</span></td>
        </tr>`).join("")}
        </tbody></table>
      </div>`;
  }

  /* ================= 视频详情 ================= */
  function viewVideo(pid, vid) {
    const p = byId(pid);
    const v = p?.videos.find((x) => x.id === vid);
    if (!v) return chrome("") + `<div class="card">视频不存在</div>`;
    const peers = p.videos.filter((x) => x.id !== v.id);
    const median = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] || 0; };
    const mv = median(peers.map((x) => x.views));
    const mult = mv ? (v.views / mv).toFixed(2) : "—";

    const stats = [
      `<div class="s"><div class="v">${fmt(v.views)}</div><div class="k">播放</div></div>`,
      cap(p, "impressions") ? `<div class="s"><div class="v">${fmt(v.impressions)}</div><div class="k">曝光</div></div>` : "",
      cap(p, "ctr") ? `<div class="s"><div class="v">${has(v, "ctr") ? v.ctr + "%" : "—"}</div><div class="k">点击率</div></div>` : "",
      cap(p, "avg_view_duration") ? `<div class="s"><div class="v">${dur(v.avg_view_s)}</div><div class="k">平均观看</div></div>` : "",
      cap(p, "comments") ? `<div class="s"><div class="v">${fmt(v.comments)}</div><div class="k">评论</div></div>` : "",
    ].filter(Boolean).join("");

    return chrome(p.id) + `
      <div class="crumb"><a href="#/">总览</a> / <a href="#/p/${p.id}">${p.label}</a> / 视频详情</div>
      <div class="detail-head"><div>
        <h1>${esc(v.title)}</h1>
        <div class="note">${p.label} · ${v.type === "short" ? "Shorts" : "长视频"} · 时长 ${dur(v.duration_s)} · <span class="tag">${v.tag}</span></div>
      </div></div>

      <div class="split">
        <div class="card">
          <h2>核心指标</h2>
          <div class="hint">与同平台其余 ${peers.length} 条视频的中位数对比</div>
          <div class="detail-stats" style="grid-template-columns:repeat(${stats.split('<div class="s"').length - 1},1fr);margin-top:0">${stats}</div>
          <table style="margin-top:6px"><tbody>
            <tr><td class="l">播放量倍数</td><td><b style="color:${v.views >= mv ? "#6ee7b7" : "#fca5a5"}">${mult}×</b></td><td class="l" style="color:#7f93a8">中位 ${fmt(mv)}</td></tr>
            ${cap(p, "impressions") ? `<tr><td class="l">曝光</td><td>${fmt(v.impressions)}</td><td class="l" style="color:#7f93a8">中位 ${fmt(median(peers.map((x) => x.impressions || 0)))}</td></tr>` : ""}
            ${cap(p, "ctr") ? `<tr><td class="l">点击率</td><td>${has(v, "ctr") ? v.ctr + "%" : "—"}</td><td class="l" style="color:#7f93a8">中位 ${median(peers.map((x) => Number(x.ctr) || 0)).toFixed(1)}%</td></tr>` : ""}
            <tr><td class="l">同标签</td><td>${peers.filter((x) => x.tag === v.tag).length + 1} 条</td><td class="l" style="color:#7f93a8">「${v.tag}」类</td></tr>
          </tbody></table>
        </div>
        <div class="card">
          <h2>平台内位置</h2>
          <div class="hint">播放量在 ${p.label} 全部 ${p.videos.length} 条里排第几</div>
          ${gauge(v.views_pct)}
          <div class="note" style="text-align:center;margin-top:2px">排第 <b style="color:#e8eff8">${p.videos.filter((x) => x.views > v.views).length + 1}</b> 名 / 共 ${p.videos.length} 条 · 超过 <b style="color:#e8eff8">${v.views_pct}%</b></div>
        </div>
      </div>

      <div class="card">
        <h2>同标签的其他视频</h2>
        <table><thead><tr><th class="l">视频</th><th>播放</th><th>分位</th></tr></thead><tbody>
        ${peers.filter((x) => x.tag === v.tag).sort((a, b) => b.views - a.views).slice(0, 8)
          .map((x) => `<tr onclick="location.hash='#/v/${p.id}/${x.id}'"><td class="t">${esc(x.title)}</td><td>${fmt(x.views)}</td><td>${x.views_pct}</td></tr>`).join("") ||
          `<tr><td class="l" colspan="3" style="color:#64778c;padding:16px 10px">这一类只有这一条</td></tr>`}
        </tbody></table>
      </div>`;
  }

  /* ================= 类型 × 平台 ================= */
  function heat(ix) {
    const c = ix >= 70 ? "rgba(56,189,248,.20)" : ix >= 45 ? "rgba(167,139,250,.14)" : "rgba(244,114,182,.13)";
    const b = ix >= 70 ? "#7dd3fc" : ix >= 45 ? "#c4b5fd" : "#f9a8d4";
    return `background:${c};color:${b}`;
  }

  function viewCompare() {
    return chrome("compare") + `
      <div class="card">
        <h2>内容类型 × 平台：谁更容易被推起来</h2>
        <div class="hint">数字＝该「类型 × 平台」组合下所有视频的<b>平台内播放分位均值</b>（0–100）。各平台播放口径不同，分位才可比。</div>
        <table class="matrix"><thead><tr><th class="l">内容类型</th>${D.platforms.map((p) => `<th>${p.label}</th>`).join("")}</tr></thead><tbody>
        ${D.matrix.map((row) => `<tr>
          <td class="rowh">${row.tag}</td>
          ${D.platforms.map((p) => {
            const c = row.cell[p.id];
            return c ? `<td><span class="cell" style="${heat(c.index)}"><span class="ix">${c.index}</span><span class="n">${c.n} 条</span></span></td>`
                     : `<td><span class="cell na">—</span></td>`;
          }).join("")}
        </tr>`).join("") || `<tr><td class="l" colspan="5" style="color:#64778c;padding:20px 10px">还没有足够的分类样本</td></tr>`}
        </tbody></table>
      </div>
      <div class="card">
        <h2>读法</h2>
        <div class="note">
          · 分位 70 以上＝这类内容在该平台稳定跑赢同平台大多数视频；45 以下＝明显拖后腿。<br>
          · 空格表示该平台还没有这类内容的样本，接入后会自动补上。<br>
          · 样本少（&lt;3 条）时结论不稳，先当趋势看。<br>
          · 当前 ${D.platforms.filter((p) => p.videos.length).length} / ${D.platforms.length} 个平台有数据。
        </div>
      </div>`;
  }

  /* ================= 路由 ================= */
  function parse() {
    const h = location.hash.replace(/^#\/?/, "");
    const parts = h.split("/").filter(Boolean);
    if (!parts.length) return { view: "home" };
    if (parts[0] === "p") return { view: "platform", pid: parts[1] };
    if (parts[0] === "v") return { view: "video", pid: parts[1], vid: parts[2] };
    if (parts[0] === "compare") return { view: "compare" };
    return { view: "home" };
  }

  function render() {
    const r = parse();
    app.classList.remove("app-anim");
    app.innerHTML = r.view === "platform" ? viewPlatform(r.pid)
      : r.view === "video" ? viewVideo(r.pid, r.vid)
      : r.view === "compare" ? viewCompare()
      : viewHome();
    void app.offsetWidth;
    app.classList.add("app-anim");
    window.scrollTo(0, 0);

    const inp = $("#q");
    if (inp) inp.addEventListener("input", (e) => {
      q = e.target.value; render();
      setTimeout(() => { const i = $("#q"); if (i) { i.focus(); i.setSelectionRange(q.length, q.length); } }, 0);
    });
    document.querySelectorAll("[data-t]").forEach((b) => b.addEventListener("click", () => { filterType = b.dataset.t; render(); }));
    document.querySelectorAll("th[data-k]").forEach((th) => th.addEventListener("click", () => {
      const k = th.dataset.k;
      if (sortKey === k) sortDir *= -1; else { sortKey = k; sortDir = -1; }
      render();
    }));
  }

  window.addEventListener("hashchange", render);
  render();
})();
