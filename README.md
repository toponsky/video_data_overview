# 视频数据中台

跨平台（YouTube / 视频号 / 抖音 / 小红书）视频数据看板。
采集在 **Mac mini**（复用已登录的浏览器会话），站点跑在 **Raspberry Pi 5**。

![总览](docs/home.png)

## 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 前端 | **React 18 + TypeScript + Vite 6** | 组件化、类型安全、HMR |
| 样式 | **Tailwind CSS v4** | `@theme` 定义设计令牌，零配置文件 |
| 图表 | **ECharts 5** | 环形图、横向条形、仪表盘、热力图 |
| 后端 | **Hono 4**（`@hono/node-server`） | 轻量、Node 原生、Pi 上内存占用低 |
| 数据库 | **SQLite（`node:sqlite`）** | Node 内置，**ARM 免编译**，单文件可备份 |
| 采集 | **ego-browser** 脚本 | 复用登录态抓创作者后台 |

> 为什么不用 `better-sqlite3`：Pi 5 是 ARM，原生模块要现场编译；`node:sqlite` 是 Node 22+ 内置模块，装上 Node 就能用。

## 结构

```
video-stats/
├── platforms/            # 插件式平台目录（清单 + 采集器）
│   ├── youtube/{platform.json, collector.js}
│   ├── channels/platform.json
│   ├── douyin/platform.json
│   ├── xhs/platform.json
│   └── _template/        # 新增平台的模板
├── data/                 # 采集产物 JSON + videostats.db
├── server/
│   ├── db.ts             # 建表 / 元数据
│   ├── import.ts         # JSON → SQLite
│   └── index.ts          # Hono API + 静态托管
├── app/                  # Vite + React 前端
│   └── src/{pages,components,lib}
├── scripts/              # run-daily / sync-to-pi
├── deploy/               # systemd + nginx
└── legacy-static/        # 上一版零依赖静态站（留档）
```

## 本地开发

```bash
npm install
npm run import     # JSON → SQLite（首次或采集后）
npm run dev        # 同时起 API(8787) 和 Vite(5173)
# 打开 http://localhost:5173
```

## 生产

```bash
npm run build      # 产物在 dist/
npm start          # Node 同时提供 API 和静态页面（8787）
```

## 已部署环境

| 项 | 值 |
|---|---|
| 访问地址 | **http://192.168.178.132:8080** |
| Pi | `pi5@192.168.178.132`，Raspberry Pi 5 / Debian 13 / aarch64 / Node 24.21 |
| 代码目录 | `/opt/videostats` |
| 服务 | systemd `videostats.service`（监听 127.0.0.1:8790） |
| 反向代理 | Caddy（80/8080 → 127.0.0.1:8790） |
| 数据库 | `/opt/videostats/data/videostats.db`（SQLite，WAL） |
| 备份 | `/etc/caddy/Caddyfile.bak.*` |

> 端口说明：Pi 的 8787 已被一个 Python 服务占用，所以本服务用 8790；80 被 Caddy 占用，走 8080。

### 首次部署（可复用）

```bash
ssh pi5@192.168.178.132 "sudo mkdir -p /opt/videostats && sudo chown pi5:pi5 /opt/videostats"
rsync -az --exclude node_modules --exclude dist --exclude 'data/*.db*' ./ pi5@192.168.178.132:/opt/videostats/
ssh pi5@192.168.178.132 "cd /opt/videostats && npm ci && npm run build && npm run import"

scp deploy/videostats.service pi5@192.168.178.132:/tmp/
ssh pi5@192.168.178.132 "sudo mv /tmp/videostats.service /etc/systemd/system/ && sudo systemctl enable --now videostats"
```

Caddy 追加一段（已加）：

```
http://192.168.178.132:8080 {
    reverse_proxy 127.0.0.1:8790
}
```

### 更新

```bash
rsync -az --exclude node_modules --exclude dist --exclude 'data/*.db*' ./ pi5@192.168.178.132:/opt/videostats/
ssh pi5@192.168.178.132 "cd /opt/videostats && npm ci && npm run build && sudo systemctl restart videostats"
```

## 移动端

窄屏（<1024px）自动切换：
- 顶栏换成汉堡菜单 + 抽屉，导航/时间范围/平台列表都收进抽屉
- 统计卡 2–3 列自适应，内边距收紧
- 表格保留横向滚动，单元格密度加大

验证方式：DevTools 设备模拟 390×844，检查 `document.documentElement.scrollWidth` 不超过视口。

## 每日运营简报

`scripts/digest.mjs` 每天随采集自动执行，把「昨日发布 + 近 7 天增量 + 增长 Top5 + 失败原因」推到飞书和邮箱。

通道复用发布任务那套 **DSH IM 投递**（`~/.config/videostats/notify.json` 的 `dsh_im`）：
- 飞书：`bot_83e6…` → `tgt_c618…`
- 邮箱：`email_20dd…` → `tgt_1326…`、`tgt_ddbd…`

手动发一次：`node scripts/digest.mjs`；只看内容不发：`node scripts/digest.mjs --dry`。

## 每日更新

Mac mini 上：

```bash
cp deploy/com.videostats.daily.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.videostats.daily.plist
```

流程：`run-daily.sh` → 串行跑各平台采集器 → `npm run import` → `sync-to-pi.sh`（rsync 数据 + 让 Pi 重新导入）。

已安装并手动验证通过：`launchctl list | grep videostats` 能看到 `com.videostats.daily`，日志在 `logs/YYYY-MM-DD.log`。

## API

| 路径 | 说明 |
|---|---|
| `GET /api/overview` | 总览：平台列表、汇总、Top12 |
| `GET /api/platforms/:id` | 平台详情 + 视频（含平台内分位） |
| `GET /api/videos/:pid/:vid` | 单条视频 + 同平台中位数 + 排名 |
| `GET /api/compare` | 类型 × 平台的分位矩阵 |
| `GET /api/snapshots/:id` | 历史快照（为时间序列预留） |
| `GET /api/top-delta` | 增量榜单：按区间内播放增长排名，含日均增速与发布时长（可加 `platform=` 过滤） |
| `GET /api/publish` | 发布记录：每日汇总 + 明细（成功/失败/重试） |
| `GET /api/health` | 最近导入时间 |

## 数据模型

`videos`（platform_id, id, title, url, duration_s, type, tag, views, impressions, ctr, avg_view_s, likes, comments, shares, favorites）
`platforms`（清单字段 + capabilities JSON）
`video_metrics`（platform_id, video_id, captured_on, views, likes, comments, shares, favorites, impressions, ctr, avg_view_s, updated_at）
—— **每条视频每天一条快照**，是趋势图和增量的来源；同一天重复采集只更新 `updated_at` 和数值，不新增行。
`publish_events`（id, platform, day, started_at, finished_at, title, status, error, url, attempt）
—— 从发布流程日志解析出来的每次发布尝试，是「发布记录」页的数据源。
`snapshots`（platform_id, captured_at, views, videos, followers）——平台级汇总。

## 新增平台

```bash
cp -r platforms/_template platforms/kuaishou
# 改 platform.json（id/label/color/capabilities）→ 写 collector.js → 产出 data/kuaishou.json
ego-browser nodejs < platforms/kuaishou/collector.js && npm run import
```

站点、API、日历任务都会自动发现，不需要改代码。

## 排障记录

- **导入后 API 仍是旧数据**：Pi 上的 Node 进程长期持有 SQLite 连接，在 WAL 模式下读到的是旧快照。已改为**每次请求新开连接**（`server/db.ts` 的 `q()`），代价可忽略，导入后立即生效。
- **ego-browser 访问不到局域网**：浏览器跑在独立网络命名空间里，直接用 `http://192.168.178.132:8080` 截图会 `ERR_ADDRESS_UNREACHABLE`。用 SSH 隧道绕过：
  `ssh -N -L 8090:127.0.0.1:8790 pi5@192.168.178.132`，然后访问 `http://localhost:8090`。
- **YouTube 发布时间**：内容页是虚拟列表，只给出 21 条；最终用 `watch?v=<id>` 页面里的 `"publishDate"` 兜底，40/40 全部拿到（同一源 fetch，不会踩 CORS）。
- **视频链接来源**：YouTube 从缩略图 URL 的 `/vi/<id>/`（还有 `/vi_webp/` 变体）取 videoId；小红书用 `data-impression` 的 noteId 拼 `explore` 链接；抖音创作者后台只提供「分享给好友」，视频号链接只能在微信内打开 —— 这两家没有可用的公开链接。
- **小红书卡片指标没有文字标签**：`.note-card__stat` 只有图标 + 数字，按后台固定顺序取：观看 / 点赞 / 收藏 / 评论 / 分享。单篇曝光拿不到，只有账号级。
- **小红书域名会漂**：`creator.xiaohongshu.com` 与 `creator.rednote.com` 会话不互通，采集器统一走 `creator.rednote.com`。
- **小红书是无限滚动**：一直滚到卡片数不再增长（当前 86 条），没有分页。
- **视频号是微前端（wujie）**：真实 DOM 在 `<wujie-app>` 的 `shadowRoot` 里，`document.body.innerText` 只有导航。必须从 shadowRoot 里取 `.post-feed-item`。
- **视频号视频 ID 要“真点”**：每条的视频 ID 在「⋯」弹层里，programmatic `.click()` 不会展开，必须用 `mouse.click(x, y)` 点真实坐标；弹层与卡片按索引一一对应（`popovers[i] ↔ items[i]`），取 ID 靠拦截 `navigator.clipboard.writeText`（不读用户剪贴板）。代价是每条多约 1 秒，整个平台从 40 秒变成约 2 分钟。
- **视频号分页**：每页 20 条，要主动点 `.weui-desktop-pagination__num` 翻页；采集前先点回第 1 页，否则会漏数据。
- **视频号有 4 条视频没有标题节点**：`.post-title` 为空，回退到描述块最长行；仍为空则标为「（无描述视频）· 日期」。
- **抖音作品卡片里「分享」既是按钮又是指标**：直接按文本匹配会抓到「删除作品」。采集器只在 `metric-container` 里取指标，避免撞名。
- **同步遗漏 platforms/**：`sync-to-pi.sh` 原先只推 `data/`，导致 Pi 上清单还是旧能力声明（抖音显示「待接入」、多出一列空的「平均观看」）。现在 `data/` 和 `platforms/` 一起推。
- **8787 端口冲突**：Pi 上已有一个 Python 服务占用，故本服务用 8790。

## YouTube 历史回填（OAuth）

日常采集只存当天快照；要补历史（最多 365 天）用 Analytics API：

```bash
# 一次性：把 Google Cloud 下载的 OAuth 客户端放好
cp ~/Downloads/client_secret_*.json ~/.config/videostats/youtube-oauth.json

# 授权（会打印链接，浏览器同意后自动落 token）
node scripts/yt-oauth.mjs

# 回填 365 天，并导出 data/yt-history.json 供 Pi 导入
node scripts/yt-backfill.mjs 365
node scripts/yt-export-history.mjs
./scripts/sync-to-pi.sh          # Pi 上跑 import:history 写入本地库
```

注意点：
- `dimensions=day,video` 不支持，必须**逐条视频**查（`dimensions=day&filters=video==<id>`），40 条约 1 分钟
- `filters` 要用**真实 YouTube videoId**（库里存的是哈希 id，真实 id 在 `videos.url`）
- API 给的是「每天增量」，脚本按「今天总量 − 该天之后的增量」换算成累计，和每日快照同语义
- token 存 `~/.config/videostats/youtube-token.json`，含 refresh_token，过期自动续
- **点赞/评论**：Studio 页面不提供，采集器每天用 Data API `videos.list?part=statistics` 补（50 个一批），token 失效会自动刷新

## 已知限制

- **YouTube 条数在 40/41 之间浮动**：Studio 高级模式表格按需渲染，个别 0–3 播放的视频偶尔不出行。采集器现在会对比「逐条合计 vs 总计行」，相差超过 2% 时告警；当前两者一致（4,241），说明只是行数波动，不是漏计大数。

- `node:sqlite` 目前是 experimental，Node 大版本升级时留意 API 变化
- ECharts 全量引入后 bundle ~400KB gzip；以后可按需 `echarts/core` 拆分
- 登录态过期会让采集器抓到 0 条；`platforms` 的 `updated_at` 超过 48 小时即为信号

## 日报模块（reports）

给看板加的一个通用「长文 / 日报」容器，目前装的是 ComfyUI 每日新闻。

- 表：`reports(id, kind, slug, title, summary, body_md, tags, published_at, source, created_at, updated_at)`，`UNIQUE(kind, slug)`
- 页面：`/reports` 列表（按 `published_at` 倒序、可搜索）、`/reports/:slug` 正文（前端 marked 渲染，标题与页头重复时自动去掉正文首个 H1）

### API

```bash
# 列表：kind / q / from / to / limit / offset
curl "http://192.168.178.132:8080/api/reports?kind=comfyui-daily&limit=20"

# 单篇：数字 id 或 slug
curl "http://192.168.178.132:8080/api/reports/2026-11-22"

# 写入（同 kind+slug 覆盖，幂等）
curl -X POST http://192.168.178.132:8080/api/reports \
  -H 'content-type: application/json' \
  -d '{"kind":"comfyui-daily","slug":"2026-11-22","title":"...","summary":"...","body_md":"# ...","tags":["ComfyUI"],"published_at":"2026-11-22T21:45:00+00:00"}'

# 删除
curl -X DELETE http://192.168.178.132:8080/api/reports/1
```

新增 kind 时在 `app/src/pages/Reports.tsx` 的 `KIND_LABEL` 里补中文名即可。

## 前端改动 / 重新构建注意（血泪）

**不要把 Pi 上的 `/opt/videostats/app/src` 当源头，也不要在 Pi 上直接 build。** 2026-11-22 那次就是这样丢了「热榜」页：Pi 的 `app/src` 是一份不完整快照（缺 `app/src/pages/Pulse.tsx`，`App.tsx` 也没有 `/pulse` 路由），在 Pi 上 `npm run build` 只用源码重建，dist 里那一页就静默消失了，接口还都正常，所以没人立刻发现。

正确顺序：

```bash
# 1) 以本地仓库为源，先全量对齐前端源码（别只挑几个文件）
rsync -av --delete app/src/ pi5@192.168.178.132:/opt/videostats/app/src/
# 2) 再构建 + 重启
ssh pi5@192.168.178.132 'cd /opt/videostats && npm run build && sudo systemctl restart videostats'
# 3) 构建后确认页面数量没变（当前：/, /compare, /pulse, /publish, /reports）
grep -o 'path="/[a-z]*"' /opt/videostats/app/src/App.tsx | sort -u
```

判断依据：`dist/assets/*.js` 里应同时出现「热榜」「日报」字样；只有其中一个，说明源码又缺页了。
