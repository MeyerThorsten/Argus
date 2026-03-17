// ── REST API for Historical Data ──
// Serves stored snapshots to the browser frontend

import express from 'express';
import cors from 'cors';
import {
  getSnapshots,
  getSnapshotAt,
  getStorageStats,
  getCoverage,
  getDatabaseSize,
  compact,
  storeSnapshot,
  type StoreName,
} from './db.js';
import { getAisShips, getAisStatus } from './ais.js';
import {
  fetchTomTomRasterTile,
  fetch511NyCameras,
  fetchAircraftFeed,
  fetchMilitaryFeed,
  fetchTomTomTraffic,
  fetchTomTomTrafficIncidents,
  getProviderErrorMessage,
  getProviderErrorStatus,
  parseBoundingBox,
} from './providers.js';

const VALID_STORES: StoreName[] = ['satellites', 'aircraft', 'military', 'traffic', 'cctv'];

function isValidStore(s: string): s is StoreName {
  return VALID_STORES.includes(s as StoreName);
}

export function createAPI(port: number = 3001): express.Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '10mb' }));

  // ── Health ──
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', uptime: process.uptime(), dbSize: getDatabaseSize() });
  });

  // ── Storage stats ──
  app.get('/api/stats', (_req, res) => {
    const stats = getStorageStats();
    res.json({ ...stats, dbSize: getDatabaseSize() });
  });

  // ── Coverage heatmap for timeline ──
  // GET /api/coverage/:store?from=&to=&buckets=100
  app.get('/api/coverage/:store', (req, res) => {
    const store = req.params.store;
    if (!isValidStore(store)) {
      res.status(400).json({ error: `Invalid store. Use: ${VALID_STORES.join(', ')}` });
      return;
    }

    const now = Date.now();
    const from = parseInt(req.query.from as string, 10) || (now - 7 * 24 * 60 * 60 * 1000);
    const to = parseInt(req.query.to as string, 10) || now;
    const buckets = Math.min(Math.max(parseInt(req.query.buckets as string, 10) || 100, 10), 500);
    const source = String(req.query.source || 'merged');

    const coverage = getCoverage(store, from, to, buckets, source);
    res.json({ store, source, from, to, buckets: coverage.length, coverage });
  });

  app.get('/api/ais/status', (_req, res) => {
    res.json(getAisStatus());
  });

  app.get('/api/ais/ships', (req, res) => {
    const rawBbox = String(req.query.bbox || '');
    const parts = rawBbox.split(',').map((part) => Number.parseFloat(part));
    if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
      res.status(400).json({ error: 'bbox query must be west,south,east,north' });
      return;
    }

    const [west, south, east, north] = parts;
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || '250'), 10) || 250, 1), 1000);
    const status = getAisStatus();
    const ships = getAisShips({ west, south, east, north }, limit);

    res.json({
      ...status,
      requestedBox: { west, south, east, north },
      count: ships.length,
      ships,
    });
  });

  app.get('/api/traffic/tomtom', async (req, res) => {
    const lat = Number.parseFloat(String(req.query.lat || ''));
    const lng = Number.parseFloat(String(req.query.lng || ''));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'lat and lng are required numeric query params' });
      return;
    }

    const radiusKm = Math.max(2, Math.min(Number.parseFloat(String(req.query.radiusKm || '8')) || 8, 30));
    const sampleCount = Math.max(5, Math.min(Number.parseInt(String(req.query.samples || '9'), 10) || 9, 16));

    try {
      const segments = await fetchTomTomTraffic(lat, lng, radiusKm, sampleCount);
      res.json({
        source: 'tomtom',
        lat,
        lng,
        radiusKm,
        count: segments.length,
        segments,
      });
    } catch (error) {
      res.status(getProviderErrorStatus(error)).json({ error: getProviderErrorMessage(error) });
    }
  });

  app.get('/api/traffic/incidents', async (req, res) => {
    try {
      const bbox = parseBoundingBox(String(req.query.bbox || ''));
      const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || '120'), 10) || 120, 1), 500);
      const incidents = await fetchTomTomTrafficIncidents(bbox, limit);
      res.json({
        source: 'tomtom-incidents',
        count: incidents.length,
        incidents,
      });
    } catch (error) {
      res.status(getProviderErrorStatus(error)).json({ error: getProviderErrorMessage(error) });
    }
  });

  app.get('/api/traffic/flow-tile/:z/:x/:y.png', async (req, res) => {
    try {
      const z = Number.parseInt(String(req.params.z), 10);
      const x = Number.parseInt(String(req.params.x), 10);
      const y = Number.parseInt(String(req.params.y), 10);
      if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) {
        res.status(400).json({ error: 'z, x, and y must be integers' });
        return;
      }

      const tile = await fetchTomTomRasterTile('flow', z, x, y);
      res.setHeader('Content-Type', tile.contentType);
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.send(Buffer.from(tile.data));
    } catch (error) {
      res.status(getProviderErrorStatus(error)).json({ error: getProviderErrorMessage(error) });
    }
  });

  app.get('/api/traffic/incidents-tile/:z/:x/:y.png', async (req, res) => {
    try {
      const z = Number.parseInt(String(req.params.z), 10);
      const x = Number.parseInt(String(req.params.x), 10);
      const y = Number.parseInt(String(req.params.y), 10);
      if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) {
        res.status(400).json({ error: 'z, x, and y must be integers' });
        return;
      }

      const tile = await fetchTomTomRasterTile('incidents', z, x, y);
      res.setHeader('Content-Type', tile.contentType);
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.send(Buffer.from(tile.data));
    } catch (error) {
      res.status(getProviderErrorStatus(error)).json({ error: getProviderErrorMessage(error) });
    }
  });

  app.get('/api/cctv/511ny', async (req, res) => {
    try {
      const bbox = parseBoundingBox(String(req.query.bbox || ''));
      const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || '200'), 10) || 200, 1), 500);
      const cameras = await fetch511NyCameras(bbox, limit);
      res.json({
        source: '511ny',
        count: cameras.length,
        cameras,
      });
    } catch (error) {
      res.status(getProviderErrorStatus(error)).json({ error: getProviderErrorMessage(error) });
    }
  });

  app.get('/api/aircraft/live', async (req, res) => {
    const source = String(req.query.source || 'opensky');
    if (source !== 'adsbexchange' && source !== 'aviationedge') {
      res.status(400).json({ error: 'source must be adsbexchange or aviationedge' });
      return;
    }

    try {
      const bbox = parseBoundingBox(String(req.query.bbox || ''));
      const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || '400'), 10) || 400, 1), 1200);
      const aircraft = await fetchAircraftFeed(source, bbox, limit);
      res.json({
        source,
        count: aircraft.length,
        aircraft,
      });
    } catch (error) {
      res.status(getProviderErrorStatus(error)).json({ error: getProviderErrorMessage(error) });
    }
  });

  app.get('/api/military/live', async (req, res) => {
    const source = String(req.query.source || 'adsbexchange');
    if (source !== 'adsbexchange') {
      res.status(400).json({ error: 'source must be adsbexchange' });
      return;
    }

    try {
      const bbox = parseBoundingBox(String(req.query.bbox || ''));
      const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || '300'), 10) || 300, 1), 1000);
      const aircraft = await fetchMilitaryFeed(source, bbox, limit);
      res.json({
        source,
        count: aircraft.length,
        aircraft,
      });
    } catch (error) {
      res.status(getProviderErrorStatus(error)).json({ error: getProviderErrorMessage(error) });
    }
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
    const source = String(req.query.source || 'merged');

    const rows = getSnapshots(store, from, to, limit, source);
    const snapshots = rows.map((r) => ({
      source: r.source,
      timestamp: r.timestamp,
      entityCount: r.entity_count,
      data: JSON.parse(r.data),
    }));

    res.json({ store, source, from, to, count: snapshots.length, snapshots });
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
    const source = String(req.query.source || 'merged');
    const row = getSnapshotAt(store, at, source);

    if (!row) {
      res.json({ store, source, snapshot: null });
      return;
    }

    res.json({
      store,
      source,
      snapshot: {
        source: row.source,
        timestamp: row.timestamp,
        entityCount: row.entity_count,
        data: JSON.parse(row.data),
      },
    });
  });

  app.post('/api/snapshots/:store', (req, res) => {
    const store = req.params.store;
    if (!isValidStore(store)) {
      res.status(400).json({ error: `Invalid store. Use: ${VALID_STORES.join(', ')}` });
      return;
    }

    const source = typeof req.body?.source === 'string' && req.body.source.trim()
      ? req.body.source.trim()
      : 'merged';
    const timestamp = typeof req.body?.timestamp === 'number' && Number.isFinite(req.body.timestamp)
      ? req.body.timestamp
      : Date.now();
    const data = req.body?.data;

    if (!Array.isArray(data)) {
      res.status(400).json({ error: 'data must be an array' });
      return;
    }

    storeSnapshot(store, data, source, timestamp);
    res.status(202).json({ ok: true, store, source, count: data.length, timestamp });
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
    console.log(`  GET  /api/coverage/:store?from=&to=&buckets=`);
    console.log(`  GET  /api/ais/status`);
    console.log(`  GET  /api/ais/ships?bbox=west,south,east,north&limit=`);
    console.log(`  GET  /api/traffic/tomtom?lat=&lng=&radiusKm=&samples=`);
    console.log(`  GET  /api/traffic/incidents?bbox=west,south,east,north&limit=`);
    console.log(`  GET  /api/traffic/flow-tile/:z/:x/:y.png`);
    console.log(`  GET  /api/traffic/incidents-tile/:z/:x/:y.png`);
    console.log(`  GET  /api/cctv/511ny?bbox=west,south,east,north&limit=`);
    console.log(`  GET  /api/aircraft/live?source=adsbexchange|aviationedge&bbox=&limit=`);
    console.log(`  GET  /api/military/live?source=adsbexchange&bbox=&limit=`);
    console.log(`  GET  /api/snapshots/:store?from=&to=&limit=`);
    console.log(`  GET  /api/snapshot/:store?at=`);
    console.log(`  POST /api/snapshots/:store`);
    console.log(`  POST /api/compact`);
  });

  return app;
}
