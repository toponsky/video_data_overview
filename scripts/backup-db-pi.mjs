/**
 * Pi 上备份看板数据库（服务运行中也可安全执行）
 * 运行：node scripts/backup-db-pi.mjs
 */
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

const DB = process.env.PULSE_DB || "/opt/videostats/data/videostats.db";
const DIR = path.join(path.dirname(DB), "backups");
fs.mkdirSync(DIR, { recursive: true });

const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
const dest = path.join(DIR, `db-${stamp}.db`);

if (fs.existsSync(dest)) fs.unlinkSync(dest);

const db = new DatabaseSync(DB, { readOnly: true });
db.exec(`VACUUM INTO '${dest}'`);
db.close();

// 只保留最近 14 份
const files = fs.readdirSync(DIR).filter((f) => f.startsWith("db-") && f.endsWith(".db")).sort();
for (const f of files.slice(0, Math.max(0, files.length - 14))) fs.unlinkSync(path.join(DIR, f));

console.log(`backup ok → ${dest}（共 ${Math.min(files.length, 14)} 份）`);
