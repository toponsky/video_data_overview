import { DatabaseSync } from "node:sqlite";
import path from "node:path";

export const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), "data", "videostats.db");
export const db = new DatabaseSync(DB_PATH);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS platforms (
  id            TEXT PRIMARY KEY,
  label         TEXT NOT NULL,
  label_en      TEXT,
  color         TEXT NOT NULL,
  home          TEXT,
  status        TEXT NOT NULL,          -- active | pending | blocked | disabled
  account       TEXT,
  period        TEXT,
  followers     REAL,
  capabilities  TEXT,                   -- JSON
  notes         TEXT,
  login         TEXT,
  has_collector INTEGER DEFAULT 0,
  updated_at    TEXT,
  sort_order    INTEGER DEFAULT 99
);

CREATE TABLE IF NOT EXISTS videos (
  platform_id TEXT NOT NULL,
  id          TEXT NOT NULL,
  title       TEXT NOT NULL,
  published_at TEXT,
  duration_s  REAL DEFAULT 0,
  type        TEXT DEFAULT 'video',     -- video | short
  tag         TEXT,
  views       REAL DEFAULT 0,
  impressions REAL,
  ctr         REAL,
  avg_view_s  REAL,
  likes       REAL,
  comments    REAL,
  shares      REAL,
  favorites   REAL,
  url         TEXT,
  PRIMARY KEY (platform_id, id)
);

-- 每条视频每天的指标快照（趋势与增量的来源）
CREATE TABLE IF NOT EXISTS video_metrics (
  platform_id TEXT NOT NULL,
  video_id    TEXT NOT NULL,
  captured_on TEXT NOT NULL,          -- YYYY-MM-DD
  views       REAL,
  likes       REAL,
  comments    REAL,
  shares      REAL,
  favorites   REAL,
  impressions REAL,
  ctr         REAL,
  avg_view_s  REAL,
  updated_at  TEXT,
  PRIMARY KEY (platform_id, video_id, captured_on)
);

CREATE TABLE IF NOT EXISTS snapshots (
  platform_id TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  views       REAL,
  videos      REAL,
  followers   REAL,
  PRIMARY KEY (platform_id, captured_at)
);

-- 每次采集的流水（只追加，不覆盖）：同一天跑几次就有几行，带精确时间戳
CREATE TABLE IF NOT EXISTS collect_runs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  platform_id     TEXT NOT NULL,
  run_at          TEXT NOT NULL,        -- 本次导入的 ISO 时间戳（UTC），同一次采集的各平台共用
  data_updated_at TEXT,                 -- 采集器写进 data/<平台>.json 的时间
  videos          INTEGER,
  views           REAL,
  impressions     REAL,
  followers       REAL,
  source_file     TEXT,
  source_mtime    TEXT,
  note            TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_platform ON collect_runs(platform_id, run_at);
CREATE INDEX IF NOT EXISTS idx_runs_at ON collect_runs(run_at);
-- 同一轮数据只留一行：Pi 重新导入复用同一个 run_at，不会重复记账
CREATE UNIQUE INDEX IF NOT EXISTS idx_runs_once ON collect_runs(platform_id, run_at);

CREATE TABLE IF NOT EXISTS publish_events (
  id          TEXT PRIMARY KEY,
  platform    TEXT NOT NULL,
  day         TEXT NOT NULL,
  started_at  TEXT,
  finished_at TEXT,
  title       TEXT,
  status      TEXT,
  error       TEXT,
  url         TEXT,
  attempt     INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_pub_day ON publish_events(day, platform);

-- 素材归档台账：源文件 → NAS 落地时间。
-- 单独建表而不是往 publish_events 加列，因为 import-publish 每次都会 DELETE 整表重灌，
-- 归档时间必须独立保存才不会被下次导入冲掉。
CREATE TABLE IF NOT EXISTS video_archives (
  source_file TEXT PRIMARY KEY,
  archived_at TEXT,
  nas_path    TEXT,
  bytes       INTEGER,
  updated_at  TEXT
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE INDEX IF NOT EXISTS idx_videos_platform ON videos(platform_id);
CREATE INDEX IF NOT EXISTS idx_videos_views ON videos(platform_id, views DESC);
CREATE INDEX IF NOT EXISTS idx_vm_video ON video_metrics(platform_id, video_id, captured_on);
`);

/**
 * 每次请求新开连接：长连接在 WAL 模式下可能读到旧快照，
 * 导致导入新数据后 API 仍返回旧值。数据量很小，开销可忽略。
 */
export function q<T>(fn: (d: DatabaseSync) => T): T {
  const conn = new DatabaseSync(DB_PATH);
  try { return fn(conn); } finally { conn.close(); }
}

// 兼容旧库：缺列就补（必须在 SQL 模板外执行）
try { db.exec("ALTER TABLE videos ADD COLUMN url TEXT"); } catch { /* 已存在 */ }
try { db.exec("ALTER TABLE video_metrics ADD COLUMN updated_at TEXT"); } catch { /* 已存在 */ }

// 老库补列（幂等）
try { db.exec("ALTER TABLE videos ADD COLUMN thumb TEXT"); } catch { /* 已存在 */ }

export const setMeta = (k: string, v: string) =>
  db.prepare("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k, v);

export const getMeta = (k: string) =>
  (db.prepare("SELECT value FROM meta WHERE key=?").get(k) as { value?: string } | undefined)?.value ?? null;

/** 平台热榜扫描（多平台关键词 Top10 快照） */
db.exec(`
CREATE TABLE IF NOT EXISTS pulse_items (
  snapshot_date TEXT NOT NULL,        -- YYYY-MM-DD（Europe/Dublin 日界）
  scanned_at    TEXT NOT NULL,        -- ISO 时间
  keyword       TEXT NOT NULL,
  platform      TEXT NOT NULL,        -- douyin | tiktok | xhs
  rank          INTEGER,
  video_id      TEXT NOT NULL,
  title         TEXT,
  author        TEXT,
  fans          REAL,
  likes         REAL,
  comments      REAL,
  collects      REAL,
  shares        REAL,
  plays         REAL,
  duration_s    REAL,
  like_fan_ratio REAL,
  url           TEXT,
  cover         TEXT,
  published_at  TEXT,
  raw           TEXT,
  PRIMARY KEY (snapshot_date, keyword, platform, video_id)
);
CREATE TABLE IF NOT EXISTS pulse_authors (
  platform    TEXT NOT NULL,       -- xhs
  user_id     TEXT NOT NULL,
  fans        REAL,
  fetched_on  TEXT NOT NULL,       -- YYYY-MM-DD，缓存 7 天
  PRIMARY KEY (platform, user_id)
);
CREATE INDEX IF NOT EXISTS idx_pulse_date ON pulse_items(snapshot_date);
CREATE INDEX IF NOT EXISTS idx_pulse_kw ON pulse_items(snapshot_date, keyword, platform);
`);
