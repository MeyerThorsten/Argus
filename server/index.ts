#!/usr/bin/env node
// ── ARGUS Data Capture Server ──
// Run this as a background service to continuously capture
// satellite, aircraft, and military data into SQLite.
//
// Usage:
//   npx tsx server/index.ts              # foreground
//   npx tsx server/index.ts &            # background
//   npm run capture                      # via package.json script
//
// The server exposes a REST API on port 3001 (configurable via PORT env var)
// that the browser frontend queries for historical data.

import dotenv from 'dotenv';
import { getDB, closeDB, compact, getStorageStats, getDatabaseSize } from './db.js';
import { startCapture, stopCapture } from './capture.js';
import { createAPI } from './api.js';

// Load .env from project root
dotenv.config();

const PORT = parseInt(process.env.ARGUS_API_PORT || '3001', 10);
const COMPACT_INTERVAL = 30 * 60 * 1000; // 30 minutes

// ── Init ──

console.log('');
console.log('  ╔═══════════════════════════════════════════╗');
console.log('  ║   ARGUS — Data Capture & History Server   ║');
console.log('  ╚═══════════════════════════════════════════╝');
console.log('');

// Initialize database
getDB();
console.log(`[DB] Database: data/argus-history.db (${getDatabaseSize()})`);

// Print existing stats
const stats = getStorageStats();
for (const [store, info] of Object.entries(stats)) {
  if (info.count > 0 && info.range) {
    const oldest = new Date(info.range.oldest).toLocaleDateString();
    const newest = new Date(info.range.newest).toLocaleDateString();
    console.log(`[DB] ${store}: ${info.count.toLocaleString()} snapshots (${oldest} — ${newest})`);
  } else {
    console.log(`[DB] ${store}: empty`);
  }
}
console.log('');

// Start API server
createAPI(PORT);

// Start data capture
startCapture();

// Periodic compaction
const compactTimer = setInterval(() => {
  const result = compact();
  if (result.deleted > 0) {
    console.log(`[COMPACT] Removed ${result.deleted} old snapshots (DB: ${getDatabaseSize()})`);
  }
}, COMPACT_INTERVAL);

// ── Graceful shutdown ──

function shutdown(): void {
  console.log('\n[ARGUS] Shutting down...');
  stopCapture();
  clearInterval(compactTimer);
  closeDB();
  console.log('[ARGUS] Goodbye.');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Keep alive
process.on('uncaughtException', (err) => {
  console.error('[ARGUS] Uncaught exception:', err);
  // Don't exit — keep capturing
});

process.on('unhandledRejection', (reason) => {
  console.error('[ARGUS] Unhandled rejection:', reason);
  // Don't exit — keep capturing
});
