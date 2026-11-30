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

export const setMeta = (k: string, v: string) =>
  db.prepare("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k, v);

export const getMeta = (k: string) =>
  (db.prepare("SELECT value FROM meta WHERE key=?").get(k) as { value?: string } | undefined)?.value ?? null;
