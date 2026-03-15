interface BoundingBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface AisShipRecord {
  mmsi: string;
  name: string;
  lat: number;
  lng: number;
  sog: number | null;
  cog: number | null;
  heading: number | null;
  navStatus: string;
  lastSeen: number;
}

interface MinimalSocket {
  readyState: number;
  close(code?: number): void;
  send(data: string): void;
  addEventListener(type: string, listener: (event: any) => void): void;
}

const AISSTREAM_URL = 'wss://stream.aisstream.io/v0/stream';
const RECONNECT_DELAY_MS = 8_000;
const STALE_MS = 20 * 60 * 1000;
const MESSAGE_TYPES = [
  'PositionReport',
  'StandardClassBPositionReport',
  'ExtendedClassBPositionReport',
  'LongRangeAisBroadcastMessage',
  'ShipStaticData',
  'StaticDataReport',
];

const ships = new Map<string, AisShipRecord>();

let socket: MinimalSocket | null = null;
let socketState: 'idle' | 'connecting' | 'open' | 'error' = 'idle';
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let subscriptionBox: BoundingBox | null = null;
let pendingBox: BoundingBox | null = null;

function getApiKey(): string {
  return process.env.AISSTREAM_API_KEY || process.env.VITE_AISSTREAM_API_KEY || '';
}

function parseNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function pruneShips(): void {
  const cutoff = Date.now() - STALE_MS;
  for (const [mmsi, ship] of ships) {
    if (ship.lastSeen < cutoff) {
      ships.delete(mmsi);
    }
  }
}

function expandBox(box: BoundingBox, factor = 0.2): BoundingBox {
  const latPad = Math.max(0.4, (box.north - box.south) * factor);
  const lngPad = Math.max(0.4, (box.east - box.west) * factor);
  return {
    west: Math.max(-180, box.west - lngPad),
    south: Math.max(-85, box.south - latPad),
    east: Math.min(180, box.east + lngPad),
    north: Math.min(85, box.north + latPad),
  };
}

function containsBox(outer: BoundingBox, inner: BoundingBox): boolean {
  return outer.west <= inner.west
    && outer.south <= inner.south
    && outer.east >= inner.east
    && outer.north >= inner.north;
}

function isInBox(ship: AisShipRecord, box: BoundingBox): boolean {
  return ship.lng >= box.west
    && ship.lng <= box.east
    && ship.lat >= box.south
    && ship.lat <= box.north;
}

function scheduleReconnect(): void {
  if (reconnectTimer || !pendingBox) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (pendingBox) connect(pendingBox);
  }, RECONNECT_DELAY_MS);
}

function sendSubscription(box: BoundingBox): void {
  if (!socket || socket.readyState !== 1) return;
  const apiKey = getApiKey();
  if (!apiKey) return;

  const expanded = expandBox(box);
  subscriptionBox = expanded;
  pendingBox = expanded;
  socket.send(JSON.stringify({
    APIKey: apiKey,
    BoundingBoxes: [
      [
        [expanded.south, expanded.west],
        [expanded.north, expanded.east],
      ],
    ],
    FilterMessageTypes: MESSAGE_TYPES,
  }));
  console.log(
    `[AIS] Subscribed to bbox ${expanded.west.toFixed(2)},${expanded.south.toFixed(2)},${expanded.east.toFixed(2)},${expanded.north.toFixed(2)}`,
  );
}

function parseShipMessage(payload: Record<string, unknown>): AisShipRecord | null {
  const metadata = (payload.MetaData ?? payload.Metadata ?? {}) as Record<string, unknown>;
  const messageType = String(payload.MessageType ?? '');
  const messageRoot = (payload.Message ?? {}) as Record<string, unknown>;
  const body = messageType && typeof messageRoot[messageType] === 'object'
    ? (messageRoot[messageType] as Record<string, unknown>)
    : messageRoot;

  const mmsiValue = metadata.MMSI ?? body.UserID ?? body.MMSI ?? payload.MMSI;
  const mmsi = mmsiValue != null ? String(mmsiValue) : '';
  if (!mmsi) return null;

  const lat = parseNumber(metadata.latitude ?? metadata.Latitude ?? body.Latitude);
  const lng = parseNumber(metadata.longitude ?? metadata.Longitude ?? body.Longitude);

  const previous = ships.get(mmsi);
  const name = String(
    metadata.ShipName
      ?? body.Name
      ?? body.ShipName
      ?? previous?.name
      ?? '',
  ).trim();

  const navStatusValue = body.NavigationalStatus ?? body.NavStatus ?? previous?.navStatus ?? '';
  const navStatus = navStatusValue != null ? String(navStatusValue) : '';

  if (lat == null || lng == null) {
    if (!previous) return null;
    return {
      ...previous,
      name: name || previous.name,
      navStatus: navStatus || previous.navStatus,
      lastSeen: Date.now(),
    };
  }

  return {
    mmsi,
    name,
    lat,
    lng,
    sog: parseNumber(body.Sog ?? body.SOG ?? previous?.sog),
    cog: parseNumber(body.Cog ?? body.COG ?? previous?.cog),
    heading: parseNumber(body.TrueHeading ?? body.Heading ?? previous?.heading),
    navStatus,
    lastSeen: Date.now(),
  };
}

function attachSocketHandlers(ws: MinimalSocket): void {
  ws.addEventListener('open', () => {
    socketState = 'open';
    if (pendingBox) {
      sendSubscription(pendingBox);
    }
  });

  ws.addEventListener('message', (event: { data?: string }) => {
    try {
      const payload = JSON.parse(String(event.data ?? '{}')) as Record<string, unknown>;
      const ship = parseShipMessage(payload);
      if (!ship) return;
      ships.set(ship.mmsi, ship);
    } catch (err) {
      console.warn('[AIS] Failed to parse stream payload:', err);
    }
  });

  ws.addEventListener('error', (err: unknown) => {
    socketState = 'error';
    console.warn('[AIS] WebSocket error:', err);
  });

  ws.addEventListener('close', () => {
    socketState = 'idle';
    socket = null;
    scheduleReconnect();
  });
}

function connect(box: BoundingBox): void {
  const apiKey = getApiKey();
  if (!apiKey) return;

  pendingBox = expandBox(box);
  if (socketState === 'open' && socket) {
    if (!subscriptionBox || !containsBox(subscriptionBox, box)) {
      sendSubscription(box);
    }
    return;
  }

  if (socketState === 'connecting') return;

  socketState = 'connecting';
  const ws = new WebSocket(AISSTREAM_URL) as unknown as MinimalSocket;
  socket = ws;
  attachSocketHandlers(ws);
}

export function getAisShips(box: BoundingBox, limit = 250): AisShipRecord[] {
  pruneShips();

  if (getApiKey()) {
    if (!subscriptionBox || !containsBox(subscriptionBox, box)) {
      connect(box);
    } else if (!socket) {
      connect(subscriptionBox);
    }
  }

  return Array.from(ships.values())
    .filter((ship) => isInBox(ship, box))
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .slice(0, limit);
}

export function getAisStatus(): {
  configured: boolean;
  connected: boolean;
  bufferedShips: number;
  subscriptionBox: BoundingBox | null;
} {
  pruneShips();
  return {
    configured: Boolean(getApiKey()),
    connected: socketState === 'open',
    bufferedShips: ships.size,
    subscriptionBox,
  };
}
