// ── SQLite Historical Database ──
// Stores timestamped snapshots for satellite, aircraft, military data

import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '..', 'data', 'argus-history.db');
const DEFAULT_SNAPSHOT_SOURCE = 'merged';

let db: Database.Database | null = null;

export type StoreName = 'satellites' | 'aircraft' | 'military' | 'traffic' | 'cctv';

export function getDB(): Database.Database {
  if (db) return db;

  const dataDir = path.dirname(DB_PATH);
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');

  db.exec(`
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT '${DEFAULT_SNAPSHOT_SOURCE}',
      timestamp INTEGER NOT NULL,
      entity_count INTEGER NOT NULL,
      data TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_snapshots_store_time
      ON snapshots(store, timestamp);

    CREATE INDEX IF NOT EXISTS idx_snapshots_timestamp
      ON snapshots(timestamp);
  `);

  const columns = db.prepare('PRAGMA table_info(snapshots)').all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === 'source')) {
    db.exec(`ALTER TABLE snapshots ADD COLUMN source TEXT NOT NULL DEFAULT '${DEFAULT_SNAPSHOT_SOURCE}'`);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_snapshots_store_source_time
      ON snapshots(store, source, timestamp);
  `);

  return db;
}

// ── Write ──

export function storeSnapshot(
  store: StoreName,
  data: unknown[],
  source: string = DEFAULT_SNAPSHOT_SOURCE,
  timestamp: number = Date.now(),
): void {
  const database = getDB();
  const stmt = database.prepare(
    'INSERT INTO snapshots (store, source, timestamp, entity_count, data) VALUES (?, ?, ?, ?, ?)',
  );
  stmt.run(store, source, timestamp, data.length, JSON.stringify(data));
}

// ── Read ──

export interface SnapshotRow {
  id: number;
  store: string;
  source: string;
  timestamp: number;
  entity_count: number;
  data: string; // JSON
}

export function getSnapshots(
  store: StoreName,
  from: number,
  to: number,
  limit = 1000,
  source: string = DEFAULT_SNAPSHOT_SOURCE,
): SnapshotRow[] {
  const database = getDB();
  return database
    .prepare(
      'SELECT id, store, source, timestamp, entity_count, data FROM snapshots WHERE store = ? AND source = ? AND timestamp BETWEEN ? AND ? ORDER BY timestamp ASC LIMIT ?',
    )
    .all(store, source, from, to, limit) as SnapshotRow[];
}

export function getSnapshotAt(
  store: StoreName,
  timestamp: number,
  source: string = DEFAULT_SNAPSHOT_SOURCE,
): SnapshotRow | null {
  const database = getDB();
  const row = database
    .prepare(
      'SELECT id, store, source, timestamp, entity_count, data FROM snapshots WHERE store = ? AND source = ? AND timestamp <= ? ORDER BY timestamp DESC LIMIT 1',
    )
    .get(store, source, timestamp) as SnapshotRow | undefined;
  return row ?? null;
}

export function getSnapshotCount(store: StoreName, source: string = DEFAULT_SNAPSHOT_SOURCE): number {
  const database = getDB();
  const row = database
    .prepare('SELECT COUNT(*) as cnt FROM snapshots WHERE store = ? AND source = ?')
    .get(store, source) as { cnt: number };
  return row.cnt;
}

export function getTimeRange(store: StoreName, source: string = DEFAULT_SNAPSHOT_SOURCE): { oldest: number; newest: number } | null {
  const database = getDB();
  const row = database
    .prepare(
      'SELECT MIN(timestamp) as oldest, MAX(timestamp) as newest FROM snapshots WHERE store = ? AND source = ?',
    )
    .get(store, source) as { oldest: number | null; newest: number | null };
  if (!row.oldest || !row.newest) return null;
  return { oldest: row.oldest, newest: row.newest };
}

export function getStorageStats(): Record<
  StoreName,
  { count: number; range: { oldest: number; newest: number } | null }
> {
  const stores: StoreName[] = ['satellites', 'aircraft', 'military', 'traffic', 'cctv'];
  const stats = {} as Record<StoreName, { count: number; range: { oldest: number; newest: number } | null }>;
  for (const store of stores) {
    stats[store] = {
      count: getSnapshotCount(store),
      range: getTimeRange(store),
    };
  }
  return stats;
}

export function getCoverage(
  store: StoreName,
  from: number,
  to: number,
  buckets: number = 100,
  source: string = 'merged',
): { start: number; end: number; count: number }[] {
  const database = getDB();
  const bucketSize = Math.max(1, Math.floor((to - from) / buckets));
  const result: { start: number; end: number; count: number }[] = [];

  // Use a single SQL query with integer division for bucketing
  const rows = database
    .prepare(
      `SELECT
        (timestamp - ?) / ? AS bucket,
        COUNT(*) AS count
      FROM snapshots
      WHERE store = ? AND source = ? AND timestamp BETWEEN ? AND ?
      GROUP BY bucket
      ORDER BY bucket ASC`
    )
    .all(from, bucketSize, store, source, from, to) as { bucket: number; count: number }[];

  // Convert bucket indices to time ranges
  const rowMap = new Map(rows.map((r) => [r.bucket, r.count]));
  for (let i = 0; i < buckets; i++) {
    result.push({
      start: from + i * bucketSize,
      end: from + (i + 1) * bucketSize,
      count: rowMap.get(i) ?? 0,
    });
  }

  return result;
}

// ── Compaction ──

export function compact(): { deleted: number } {
  const database = getDB();
  const now = Date.now();

  const EXPIRE_MS = 24 * 30 * 24 * 60 * 60 * 1000;     // ~24 months
  const WARM_MS = 24 * 60 * 60 * 1000;                   // 24 hours
  const COLD_MS = 30 * 24 * 60 * 60 * 1000;              // 30 days

  let totalDeleted = 0;

  // 1. Delete expired data (>24 months)
  const expireResult = database
    .prepare('DELETE FROM snapshots WHERE timestamp < ?')
    .run(now - EXPIRE_MS);
  totalDeleted += expireResult.changes;

  // 2. Thin warm tier (24h–30d): keep one per 10 minutes
  const warmCutoff = now - WARM_MS;
  const coldCutoff = now - COLD_MS;
  totalDeleted += thinSnapshots(database, coldCutoff, warmCutoff, 10 * 60 * 1000);

  // 3. Thin cold tier (30d–24mo): keep one per hour
  const expireCutoff = now - EXPIRE_MS;
  totalDeleted += thinSnapshots(database, expireCutoff, coldCutoff, 60 * 60 * 1000);

  if (totalDeleted > 0) {
    database.exec('PRAGMA optimize');
  }

  return { deleted: totalDeleted };
}

function thinSnapshots(
  database: Database.Database,
  from: number,
  to: number,
  intervalMs: number,
): number {
  const stores: StoreName[] = ['satellites', 'aircraft', 'military', 'traffic', 'cctv'];
  let deleted = 0;

  for (const store of stores) {
    const rows = database
      .prepare(
        'SELECT id, source, timestamp FROM snapshots WHERE store = ? AND timestamp BETWEEN ? AND ? ORDER BY source ASC, timestamp ASC',
      )
      .all(store, from, to) as { id: number; source: string; timestamp: number }[];

    const lastKeptBySource = new Map<string, number>();
    const toDelete: number[] = [];

    for (const row of rows) {
      const lastKept = lastKeptBySource.get(row.source) ?? 0;
      if (row.timestamp - lastKept >= intervalMs) {
        lastKeptBySource.set(row.source, row.timestamp);
      } else {
        toDelete.push(row.id);
      }
    }

    if (toDelete.length > 0) {
      const deleteStmt = database.prepare('DELETE FROM snapshots WHERE id = ?');
      const deleteTx = database.transaction((ids: number[]) => {
        for (const id of ids) deleteStmt.run(id);
      });
      deleteTx(toDelete);
      deleted += toDelete.length;
    }
  }

  return deleted;
}

export function getDatabaseSize(): string {
  try {
    const stats = fs.statSync(DB_PATH);
    const mb = stats.size / (1024 * 1024);
    return mb < 1 ? `${(stats.size / 1024).toFixed(0)} KB` : `${mb.toFixed(1)} MB`;
  } catch {
    return '0 KB';
  }
}

export function closeDB(): void {
  if (db) {
    db.close();
    db = null;
  }
}
