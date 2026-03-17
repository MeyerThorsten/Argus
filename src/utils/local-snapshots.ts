import { LOCAL_API_BASE } from '../config/api';

export type LocalSnapshotStore = 'satellites' | 'aircraft' | 'military' | 'traffic' | 'cctv';

const lastPostedAt = new Map<string, number>();

export function persistLocalSnapshot(
  store: LocalSnapshotStore,
  source: string,
  data: unknown[],
  minIntervalMs = 20_000,
): void {
  if (!Array.isArray(data) || data.length === 0) return;

  const key = `${store}:${source}`;
  const now = Date.now();
  const lastPosted = lastPostedAt.get(key) ?? 0;
  if (now - lastPosted < minIntervalMs) return;

  lastPostedAt.set(key, now);

  void fetch(`${LOCAL_API_BASE}/snapshots/${store}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source,
      timestamp: now,
      data,
    }),
  }).catch(() => {
    // Local capture server is optional; persistence silently degrades when unavailable.
  });
}
