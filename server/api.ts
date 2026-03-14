// ── REST API for Historical Data ──
// Serves stored snapshots to the browser frontend

import express from 'express';
import cors from 'cors';
import {
  getSnapshots,
  getSnapshotAt,
  getStorageStats,
  getDatabaseSize,
  compact,
  type StoreName,
} from './db.js';

const VALID_STORES: StoreName[] = ['satellites', 'aircraft', 'military'];

function isValidStore(s: string): s is StoreName {
  return VALID_STORES.includes(s as StoreName);
}

export function createAPI(port: number = 3001): express.Express {
  const app = express();
  app.use(cors());
  app.use(express.json());

  // ── Health ──
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', uptime: process.uptime(), dbSize: getDatabaseSize() });
  });

  // ── Storage stats ──
  app.get('/api/stats', (_req, res) => {
    const stats = getStorageStats();
    res.json({ ...stats, dbSize: getDatabaseSize() });
  });

  // ── Get snapshots in time range ──
  // GET /api/snapshots/:store?from=<ms>&to=<ms>&limit=500
  app.get('/api/snapshots/:store', (req, res) => {
    const store = req.params.store;
    if (!isValidStore(store)) {
      res.status(400).json({ error: `Invalid store. Use: ${VALID_STORES.join(', ')}` });
      return;
    }

    const from = parseInt(req.query.from as string, 10) || 0;
    const to = parseInt(req.query.to as string, 10) || Date.now();
    const limit = Math.min(parseInt(req.query.limit as string, 10) || 500, 5000);

    const rows = getSnapshots(store, from, to, limit);
    const snapshots = rows.map((r) => ({
      timestamp: r.timestamp,
      entityCount: r.entity_count,
      data: JSON.parse(r.data),
    }));

    res.json({ store, from, to, count: snapshots.length, snapshots });
  });

  // ── Get nearest snapshot at a specific time ──
  // GET /api/snapshot/:store?at=<ms>
  app.get('/api/snapshot/:store', (req, res) => {
    const store = req.params.store;
    if (!isValidStore(store)) {
      res.status(400).json({ error: `Invalid store. Use: ${VALID_STORES.join(', ')}` });
      return;
    }

    const at = parseInt(req.query.at as string, 10) || Date.now();
    const row = getSnapshotAt(store, at);

    if (!row) {
      res.json({ store, snapshot: null });
      return;
    }

    res.json({
      store,
      snapshot: {
        timestamp: row.timestamp,
        entityCount: row.entity_count,
        data: JSON.parse(row.data),
      },
    });
  });

  // ── Manual compaction ──
  app.post('/api/compact', (_req, res) => {
    const result = compact();
    res.json({ ...result, dbSize: getDatabaseSize() });
  });

  app.listen(port, () => {
    console.log(`[API] Historical data API running on http://localhost:${port}`);
    console.log(`[API] Endpoints:`);
    console.log(`  GET  /api/health`);
    console.log(`  GET  /api/stats`);
    console.log(`  GET  /api/snapshots/:store?from=&to=&limit=`);
    console.log(`  GET  /api/snapshot/:store?at=`);
    console.log(`  POST /api/compact`);
  });

  return app;
}
