import JSZip from 'jszip';
import {
  Map as MapLibreMap,
  setWorkerUrl,
  type LayerSpecification,
  type StyleSpecification,
} from 'maplibre-gl';
import type { PosterConfig, ThemeData } from '../types';
import { renderPosterOverlayToCanvas } from './posterCanvas';

if (typeof window !== 'undefined') {
  setWorkerUrl(new URL('/maplibre-worker/maplibre-gl-worker.mjs', window.location.origin).href);
}

const OPENFREEMAP_TILEJSON = 'https://tiles.openfreemap.org/planet';
const OPENFREEMAP_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

function safeHex(color: string | undefined, fallback: string): string {
  if (color && /^#[0-9a-fA-F]{6}$/.test(color)) return color;
  return fallback;
}

function mixHex(hexA: string, hexB: string, ratio: number): string {
  const a = safeHex(hexA, '#F5EDE4').replace('#', '');
  const b = safeHex(hexB, '#8B4513').replace('#', '');
  const r = Math.round(
    Number.parseInt(a.slice(0, 2), 16) * (1 - ratio) + Number.parseInt(b.slice(0, 2), 16) * ratio
  );
  const g = Math.round(
    Number.parseInt(a.slice(2, 4), 16) * (1 - ratio) + Number.parseInt(b.slice(2, 4), 16) * ratio
  );
  const bl = Math.round(
    Number.parseInt(a.slice(4, 6), 16) * (1 - ratio) + Number.parseInt(b.slice(4, 6), 16) * ratio
  );
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

/**
 * Map unified 256px zoom (3-19) to MapLibre 512px vector tile zoom (2-18).
 */
export function toMapLibreZoom(zoom: number): number {
  return Math.max(1, Math.min(18.5, zoom - 1));
}

export function fromMapLibreZoom(mlZoom: number): number {
  return Math.max(3, Math.min(19, Math.round(mlZoom + 1)));
}

/**
 * Build a complete OpenMapTiles / MapLibre GL vector style reflecting the active
 * MapToPoster theme, custom color overrides, layers, road weight, dashed rails, and labels.
 */
export function buildMapLibreStyle(
  config: PosterConfig,
  overrideTheme?: ThemeData
): StyleSpecification {
  const t = overrideTheme ?? config.colors;
  const bg = safeHex(t.bg, '#F5EDE4');
  const text = safeHex(t.text, '#8B4513');
  const water = safeHex(t.water, '#A8C4C4');
  const parks = safeHex(t.parks, '#E8E0D0');
  const motorway = safeHex(t.road_motorway, '#A0522D');
  const primary = safeHex(t.road_primary, '#B8653A');
  const secondary = safeHex(t.road_secondary, '#C9846A');
  const tertiary = safeHex(t.road_tertiary, '#D9A08A');
  const residential = safeHex(t.road_residential, '#E5C4B0');
  const roadDefault = safeHex(t.road_default, '#D9A08A');
  const railway = safeHex(t.railway || t.road_default, '#8B6914');

  const w = Math.max(0.4, Math.min(2.5, config.roadWeight || 1.0));
  const buildingFill = mixHex(bg, residential, 0.32);

  const layers: LayerSpecification[] = [
    {
      id: 'background',
      type: 'background',
      paint: { 'background-color': bg },
    },
  ];

  // Parks & natural green space
  if (config.includeParks) {
    layers.push(
      {
        id: 'landcover-green',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'class'], ['literal', ['grass', 'wood', 'forest', 'wetland']]],
        paint: { 'fill-color': parks, 'fill-opacity': 0.92 },
      },
      {
        id: 'landuse-parks',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landuse',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['park', 'cemetery', 'pitch', 'stadium', 'zoo', 'recreation_ground']],
        ],
        paint: { 'fill-color': parks, 'fill-opacity': 0.95 },
      },
      {
        id: 'park-areas',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'park',
        paint: { 'fill-color': parks, 'fill-opacity': 0.85 },
      }
    );
  }

  // Water bodies & waterways
  if (config.includeWater) {
    layers.push(
      {
        id: 'waterway-lines',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'waterway',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': water,
          'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.8, 12, 2.2, 16, 6],
        },
      },
      {
        id: 'water-polygons',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        paint: { 'fill-color': water },
      }
    );
  }

  // Optional architectural building footprints
  if (config.includeBuildings) {
    layers.push({
      id: 'buildings-fill',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 12,
      paint: {
        'fill-color': buildingFill,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.35, 14, 0.78],
      },
    });
  }

  // Road hierarchy (drawn minor -> major so motorways sit cleanly on top)
  if (config.includeRoads) {
    layers.push(
      {
        id: 'roads-path-service',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['service', 'track', 'path']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': roadDefault,
          'line-width': [
            'interpolate',
            ['exponential', 1.4],
            ['zoom'],
            11,
            0.3 * w,
            14,
            0.75 * w,
            17,
            2.2 * w,
          ],
          'line-opacity': 0.85,
        },
      },
      {
        id: 'roads-residential',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', ['get', 'class'], 'minor'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': residential,
          'line-width': [
            'interpolate',
            ['exponential', 1.4],
            ['zoom'],
            10,
            0.35 * w,
            13,
            0.9 * w,
            16,
            3.0 * w,
          ],
        },
      },
      {
        id: 'roads-tertiary',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', ['get', 'class'], 'tertiary'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': tertiary,
          'line-width': [
            'interpolate',
            ['exponential', 1.4],
            ['zoom'],
            9,
            0.45 * w,
            12,
            1.15 * w,
            15,
            3.2 * w,
          ],
        },
      },
      {
        id: 'roads-secondary',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', ['get', 'class'], 'secondary'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': secondary,
          'line-width': [
            'interpolate',
            ['exponential', 1.4],
            ['zoom'],
            8,
            0.55 * w,
            12,
            1.6 * w,
            15,
            4.2 * w,
          ],
        },
      },
      {
        id: 'roads-primary',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['primary', 'trunk']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': primary,
          'line-width': [
            'interpolate',
            ['exponential', 1.4],
            ['zoom'],
            7,
            0.7 * w,
            11,
            1.8 * w,
            14,
            3.4 * w,
            16,
            5.6 * w,
          ],
        },
      },
      {
        id: 'roads-motorway',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', ['get', 'class'], 'motorway'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': motorway,
          'line-width': [
            'interpolate',
            ['exponential', 1.4],
            ['zoom'],
            6,
            0.85 * w,
            10,
            2.1 * w,
            13,
            3.8 * w,
            16,
            6.8 * w,
          ],
        },
      }
    );
  }

  // Railways & transit lines
  if (config.includeRailways) {
    layers.push({
      id: 'railways',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['rail', 'transit']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': railway,
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.7 * w, 14, 1.6 * w],
        ...(config.railwayDashed ? { 'line-dasharray': [4, 3] } : {}),
      },
    });
  }

  // Optional clean street & neighborhood labels
  if (config.showMapLabels) {
    layers.push(
      {
        id: 'road-labels',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        minzoom: 12,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 9.5, 16, 12.5],
          'text-max-angle': 30,
        },
        paint: {
          'text-color': text,
          'text-halo-color': bg,
          'text-halo-width': 1.5,
          'text-opacity': 0.82,
        },
      },
      {
        id: 'place-labels',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['city', 'town', 'suburb', 'neighbourhood', 'quarter']],
        ],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': [
            'match',
            ['get', 'class'],
            'city',
            15,
            'town',
            12.5,
            10.5,
          ],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.12,
        },
        paint: {
          'text-color': text,
          'text-halo-color': bg,
          'text-halo-width': 2,
          'text-opacity': 0.85,
        },
      }
    );
  }

  return {
    version: 8,
    glyphs: OPENFREEMAP_GLYPHS,
    sources: {
      openmaptiles: {
        type: 'vector',
        url: OPENFREEMAP_TILEJSON,
      },
    },
    layers,
  };
}

function waitForMapIdle(map: MapLibreMap, timeoutMs = 12000): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      // Wait one animation frame so WebGL drawing buffer is fully flushed
      requestAnimationFrame(() => resolve());
    };
    const timer = window.setTimeout(finish, timeoutMs);
    map.once('idle', finish);
  });
}

function computeOffscreenViewport(config: PosterConfig) {
  const w = config.width;
  const h = config.height;
  const marginPct = Math.max(0, Math.min(0.14, config.marginPct));
  const marginPx = Math.round(Math.min(w, h) * marginPct);
  const innerX = marginPx;
  const innerY = marginPx;
  const innerW = Math.max(100, w - marginPx * 2);
  const innerH = Math.max(100, h - marginPx * 2);
  const mapH = config.layoutStyle === 'band' ? Math.round(innerH * 0.77) : innerH;

  // Keep base CSS viewport matching preview scale (~600px max edge) and boost pixelRatio for sharp print output
  const aspect = innerW / Math.max(1, mapH);
  let cssW: number;
  let cssH: number;
  if (aspect >= 1) {
    cssW = 600;
    cssH = Math.max(140, Math.round(600 / aspect));
  } else {
    cssH = 600;
    cssW = Math.max(140, Math.round(600 * aspect));
  }

  // Cap WebGL backing buffer cleanly around 3000px to respect WebGL MAX_TEXTURE_SIZE across all GPUs
  const desiredRatio = Math.max(innerW / cssW, mapH / cssH);
  const maxSafeRatio = Math.min(3000 / cssW, 3000 / cssH);
  const pixelRatio = Math.max(1.5, Math.min(4, desiredRatio, maxSafeRatio));

  return { w, h, marginPx, innerX, innerY, innerW, innerH, mapH, cssW, cssH, pixelRatio };
}

function createHiddenMapHost(cssW: number, cssH: number): HTMLDivElement {
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-10000px';
  host.style.top = '0';
  host.style.width = `${cssW}px`;
  host.style.height = `${cssH}px`;
  host.style.opacity = '0';
  host.style.pointerEvents = 'none';
  document.body.appendChild(host);
  return host;
}

async function compositeMapCanvasToBlob(
  mapCanvas: HTMLCanvasElement,
  config: PosterConfig,
  overrideTheme?: ThemeData
): Promise<Blob> {
  await document.fonts?.ready;
  const effectiveConfig: PosterConfig = overrideTheme
    ? { ...config, colors: overrideTheme }
    : config;
  const { w, h, marginPx, innerX, innerY, innerW, mapH } = computeOffscreenViewport(effectiveConfig);

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // Outer mat or background fill
  ctx.fillStyle =
    marginPx > 0 ? effectiveConfig.marginColor || '#FFFFFF' : effectiveConfig.colors.bg;
  ctx.fillRect(0, 0, w, h);

  // Draw crisp WebGL vector map directly into inner map region
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(mapCanvas, innerX, innerY, innerW, mapH);

  // Draw crisp watermark-free poster overlay (marker, smooth fades, typography, borders)
  renderPosterOverlayToCanvas(ctx, effectiveConfig, w, h);

  return new Promise<Blob>((resolve, reject) => {
    out.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PNG poster'));
    }, 'image/png');
  });
}

/**
 * Render a clean, watermark-free high-resolution PNG poster via offscreen WebGL MapLibre GL.
 */
export async function renderMapLibrePosterToBlob(
  config: PosterConfig,
  overrideTheme?: ThemeData
): Promise<Blob> {
  const { cssW, cssH, pixelRatio } = computeOffscreenViewport(config);
  const host = createHiddenMapHost(cssW, cssH);

  const map = new MapLibreMap({
    container: host,
    style: buildMapLibreStyle(config, overrideTheme),
    center: [config.lon, config.lat],
    zoom: toMapLibreZoom(config.zoom),
    interactive: false,
    attributionControl: false,
    fadeDuration: 0,
    pixelRatio,
    canvasContextAttributes: {
      preserveDrawingBuffer: true,
      antialias: true,
    },
  });

  try {
    await waitForMapIdle(map);
    return await compositeMapCanvasToBlob(map.getCanvas(), config, overrideTheme);
  } finally {
    map.remove();
    host.remove();
  }
}

/**
 * Render multiple color themes into a single ZIP bundle reusing one offscreen WebGL instance
 * so cached vector tiles render each extra edition in ~150ms.
 */
export async function renderMapLibreBatchZip(
  config: PosterConfig,
  themes: ThemeData[]
): Promise<Blob> {
  const { cssW, cssH, pixelRatio } = computeOffscreenViewport(config);
  const host = createHiddenMapHost(cssW, cssH);

  const firstTheme = themes[0] ?? config.colors;
  const map = new MapLibreMap({
    container: host,
    style: buildMapLibreStyle(config, firstTheme),
    center: [config.lon, config.lat],
    zoom: toMapLibreZoom(config.zoom),
    interactive: false,
    attributionControl: false,
    fadeDuration: 0,
    pixelRatio,
    canvasContextAttributes: {
      preserveDrawingBuffer: true,
      antialias: true,
    },
  });

  const zip = new JSZip();
  const citySlug =
    (config.displayCity || 'poster')
      .toLowerCase()
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_-]/g, '') || 'poster';

  try {
    for (let i = 0; i < themes.length; i++) {
      const theme = themes[i];
      if (i > 0) {
        map.setStyle(buildMapLibreStyle(config, theme));
      }
      await waitForMapIdle(map);
      const pngBlob = await compositeMapCanvasToBlob(map.getCanvas(), config, theme);
      const themeSlug =
        (theme.id ?? theme.name)
          .toLowerCase()
          .replace(/\s+/g, '_')
          .replace(/[^a-z0-9_-]/g, '') || `theme_${i + 1}`;
      zip.file(`${citySlug}_${themeSlug}_${config.width}x${config.height}.png`, pngBlob);
    }

    return await zip.generateAsync({ type: 'blob' });
  } finally {
    map.remove();
    host.remove();
  }
}
