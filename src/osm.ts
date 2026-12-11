import crypto from 'node:crypto';
import { TTLCache } from './cache.js';

export interface NodePoint {
  lat: number;
  lon: number;
}

export interface Road {
  nodes: NodePoint[];
  highwayType: string;
}

export interface WaterFeature {
  nodes: NodePoint[];
}

export interface Park {
  nodes: NodePoint[];
}

export interface Railway {
  nodes: NodePoint[];
  type: string;
}

export interface Layers {
  roads: boolean;
  water: boolean;
  parks: boolean;
  railways: boolean;
}

export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface OSMData {
  roads: Road[];
  water: WaterFeature[];
  parks: Park[];
  railways: Railway[];
}

interface OverpassElement {
  type: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
}

interface OverpassResponse {
  elements?: OverpassElement[];
}

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BACKOFF_MS = 1500;
const MAX_RETRY_AFTER_MS = 30_000;

const ROAD_HIGHWAYS = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'residential',
  'living_street',
  'unclassified',
]);

const RAILWAYS = new Set(['rail', 'subway', 'tram', 'light_rail']);

export function newBBox(lat: number, lon: number, dist: number): BBox {
  const latDelta = dist / 111320.0;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const lonDelta = dist / (111320.0 * Math.max(Math.abs(cosLat), 0.01));
  return {
    south: lat - latDelta,
    west: lon - lonDelta,
    north: lat + latDelta,
    east: lon + lonDelta,
  };
}

function bboxCacheKey(bb: BBox, layers: Layers, majorOnly: boolean): string {
  const layerStr = `r${layers.roads} w${layers.water} p${layers.parks} rail${layers.railways} m${majorOnly}`;
  const raw = `${bb.south.toFixed(4)},${bb.west.toFixed(4)},${bb.north.toFixed(4)},${bb.east.toFixed(4)} ${layerStr}`;
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class OSMClient {
  private readonly endpoints: string[];
  private readonly timeoutMs: number;
  private readonly rateLimitMs: number;
  private readonly maxRetries: number;
  private readonly cache: TTLCache<OSMData>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(cache?: TTLCache<OSMData>) {
    const envUrl = process.env.OVERPASS_URL?.trim();
    this.endpoints = envUrl ? [envUrl, ...OVERPASS_MIRRORS.filter((u) => u !== envUrl)] : OVERPASS_MIRRORS;

    const timeoutSec = Number.parseInt(process.env.OVERPASS_TIMEOUT_SEC || '', 10);
    this.timeoutMs = (Number.isFinite(timeoutSec) && timeoutSec > 0 ? timeoutSec : 45) * 1000;

    const rateMs = Number.parseInt(process.env.OVERPASS_RATE_LIMIT_MS || '', 10);
    this.rateLimitMs = Number.isFinite(rateMs) && rateMs >= 0 ? rateMs : 350;

    const retries = Number.parseInt(process.env.OVERPASS_MAX_RETRIES || '', 10);
    this.maxRetries = Number.isFinite(retries) && retries >= 0 ? retries : DEFAULT_MAX_RETRIES;

    this.cache = cache ?? new TTLCache<OSMData>(24 * 60 * 60 * 1000, 500);
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async query(ql: string): Promise<OverpassResponse> {
    return this.enqueue(async () => {
      if (this.rateLimitMs > 0) {
        await sleep(this.rateLimitMs);
      }

      let lastErr: Error | null = null;
      let backoff = DEFAULT_RETRY_BACKOFF_MS;

      for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
        if (attempt > 0) {
          await sleep(backoff);
        }

        const endpoint = this.endpoints[attempt % this.endpoints.length];
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);

        try {
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': 'MapToPosterStudio/1.0',
            },
            body: `data=${encodeURIComponent(ql)}`,
            signal: controller.signal,
          });

          const text = await resp.text();
          if (resp.ok) {
            try {
              return JSON.parse(text) as OverpassResponse;
            } catch (err) {
              lastErr = new Error(`decoding overpass response: ${(err as Error).message}`);
              continue;
            }
          }

          lastErr = new Error(`overpass returned status ${resp.status}: ${text.slice(0, 240)}`);

          if (this.maxRetries === 0 || attempt === this.maxRetries) {
            break;
          }
          if (resp.status !== 429 && resp.status !== 503 && resp.status !== 504) {
            break;
          }

          const retryAfterHeader = resp.headers.get('retry-after');
          const retryAfterSec = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : NaN;
          if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
            backoff = Math.min(retryAfterSec * 1000, MAX_RETRY_AFTER_MS);
          } else {
            backoff = Math.min(backoff * 2, MAX_RETRY_AFTER_MS);
          }
        } catch (err) {
          if ((err as Error).name === 'AbortError') {
            lastErr = new Error(`overpass request timed out after ${this.timeoutMs}ms`);
          } else {
            lastErr = new Error(`overpass request failed: ${(err as Error).message}`);
          }
        } finally {
          clearTimeout(timer);
        }
      }

      throw lastErr ?? new Error('overpass request failed');
    });
  }

  async fetchAllWithLayers(lat: number, lon: number, dist: number, layers: Layers): Promise<OSMData> {
    const clampedDist = Math.max(250, Math.min(dist, 40000));
    const majorOnly = clampedDist > 20000;
    const bb = newBBox(lat, lon, clampedDist);
    const key = bboxCacheKey(bb, layers, majorOnly);
    const cached = this.cache.get(key);
    if (cached) return cached;

    const bboxStr = `${bb.south.toFixed(6)},${bb.west.toFixed(6)},${bb.north.toFixed(6)},${bb.east.toFixed(6)}`;
    const parts: string[] = [];

    if (layers.roads) {
      const roadRegex = majorOnly
        ? 'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link'
        : 'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|residential|living_street|unclassified';
      parts.push(`way["highway"~"${roadRegex}"](${bboxStr})`);
    }
    if (layers.water) {
      parts.push(`way["natural"~"water|bay|strait"](${bboxStr})`);
      parts.push(`relation["natural"~"water|bay|strait"](${bboxStr})`);
      parts.push(`way["waterway"="riverbank"](${bboxStr})`);
    }
    if (layers.parks) {
      parts.push(`way["leisure"="park"](${bboxStr})`);
      parts.push(`relation["leisure"="park"](${bboxStr})`);
      parts.push(`way["landuse"="grass"](${bboxStr})`);
    }
    if (layers.railways) {
      parts.push(`way["railway"~"rail|subway|tram|light_rail"](${bboxStr})`);
    }

    if (parts.length === 0) {
      return { roads: [], water: [], parks: [], railways: [] };
    }

    const ql = `[out:json][timeout:45];\n(${parts.join(';\n  ')};\n);\nout geom;`;
    const resp = await this.query(ql);

    const roads: Road[] = [];
    const water: WaterFeature[] = [];
    const parks: Park[] = [];
    const railways: Railway[] = [];

    for (const el of resp.elements ?? []) {
      const tags = el.tags ?? {};
      const geom = el.geometry ?? [];

      if (el.type === 'way') {
        const hw = tags.highway;
        if (hw && ROAD_HIGHWAYS.has(hw)) {
          if (geom.length === 0) continue;
          roads.push({
            nodes: geom.map((g) => ({ lat: g.lat, lon: g.lon })),
            highwayType: hw,
          });
          continue;
        }

        if (
          tags.natural === 'water' ||
          tags.natural === 'bay' ||
          tags.natural === 'strait' ||
          tags.waterway === 'riverbank'
        ) {
          if (geom.length < 3) continue;
          water.push({ nodes: geom.map((g) => ({ lat: g.lat, lon: g.lon })) });
          continue;
        }

        if (tags.leisure === 'park' || tags.landuse === 'grass') {
          if (geom.length < 3) continue;
          parks.push({ nodes: geom.map((g) => ({ lat: g.lat, lon: g.lon })) });
          continue;
        }

        const rt = tags.railway;
        if (rt && RAILWAYS.has(rt)) {
          if (geom.length === 0) continue;
          railways.push({
            nodes: geom.map((g) => ({ lat: g.lat, lon: g.lon })),
            type: rt,
          });
        }
      } else if (el.type === 'relation') {
        if (tags.natural === 'water' || tags.natural === 'bay' || tags.natural === 'strait') {
          if (geom.length < 3) continue;
          water.push({ nodes: geom.map((g) => ({ lat: g.lat, lon: g.lon })) });
          continue;
        }
        if (tags.leisure === 'park') {
          if (geom.length < 3) continue;
          parks.push({ nodes: geom.map((g) => ({ lat: g.lat, lon: g.lon })) });
        }
      }
    }

    const data: OSMData = { roads, water, parks, railways };
    this.cache.set(key, data);
    return data;
  }
}
