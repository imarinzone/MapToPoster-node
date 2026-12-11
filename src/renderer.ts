import fs from 'node:fs';
import path from 'node:path';
import opentype from 'opentype.js';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { DEFAULT_HEIGHT, DEFAULT_WIDTH, PRESETS } from './frames.js';
import {
  Projector,
  adjustedFontSize,
  escapeXml,
  formatCoordinates,
  spaceCity,
} from './layout.js';
import type { NodePoint, Park, Railway, Road, WaterFeature } from './osm.js';
import type { Theme } from './theme.js';

export interface FontMeta {
  id: string;
  name: string;
}

interface FontRegistryEntry {
  id: string;
  name: string;
  filePath: string;
}

const FONT_REGISTRY: FontRegistryEntry[] = [
  {
    id: 'google_sans',
    name: 'Google Sans',
    filePath: path.join('fonts', 'GoogleSans-VariableFont.ttf'),
  },
];

const DEFAULT_FONT_ID = 'google_sans';
const loadedFontCache = new Map<string, opentype.Font | null>();

export function availableFonts(baseDir: string): FontMeta[] {
  const out: FontMeta[] = [];
  for (const entry of FONT_REGISTRY) {
    const full = path.join(baseDir, entry.filePath);
    if (fs.existsSync(full)) {
      out.push({ id: entry.id, name: entry.name });
    }
  }
  return out;
}

export function getFont(baseDir: string, fontId?: string): opentype.Font | null {
  const target =
    FONT_REGISTRY.find((f) => f.id === fontId) ??
    FONT_REGISTRY.find((f) => f.id === DEFAULT_FONT_ID);
  if (!target) return null;

  const fullPath = path.join(baseDir, target.filePath);
  if (loadedFontCache.has(fullPath)) {
    return loadedFontCache.get(fullPath) ?? null;
  }

  try {
    const font = opentype.loadSync(fullPath);
    loadedFontCache.set(fullPath, font);
    return font;
  } catch {
    loadedFontCache.set(fullPath, null);
    return null;
  }
}

export type LayoutStyle = 'classic' | 'band' | 'card' | 'minimal' | 'none';
export type BorderStyle = 'none' | 'thin' | 'double';
export type MarkerStyle = 'none' | 'dot' | 'crosshair' | 'pin';

export interface RenderOptions {
  baseDir: string;
  lat: number;
  lon: number;
  dist: number;
  theme: Theme;
  width: number;
  height: number;
  displayCity: string;
  displayCountry: string;
  font?: string;
  format?: string;
  frame?: string;
  // Extended studio customization options
  roadWeight?: number;
  railwayDashed?: boolean;
  topFade?: number;
  bottomFade?: number;
  layoutStyle?: LayoutStyle;
  marginPct?: number;
  marginColor?: string;
  borderStyle?: BorderStyle;
  showTitle?: boolean;
  showSubtitle?: boolean;
  showDivider?: boolean;
  showCoords?: boolean;
  customTagline?: string;
  coordsText?: string;
  markerStyle?: MarkerStyle;
  titleScale?: number;
  letterSpacing?: number;
  uppercaseTitle?: boolean;
}

type RoadBucket = 'motorway' | 'primary' | 'secondary' | 'tertiary' | 'residential' | 'default';

function classifyRoad(hwType: string): RoadBucket {
  switch (hwType) {
    case 'motorway':
    case 'motorway_link':
      return 'motorway';
    case 'trunk':
    case 'trunk_link':
    case 'primary':
    case 'primary_link':
      return 'primary';
    case 'secondary':
    case 'secondary_link':
      return 'secondary';
    case 'tertiary':
    case 'tertiary_link':
      return 'tertiary';
    case 'residential':
    case 'living_street':
    case 'unclassified':
      return 'residential';
    default:
      return 'default';
  }
}

function fmtCoord(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

function buildPolygonsPath(items: Array<{ nodes: NodePoint[] }>, proj: Projector): string {
  const parts: string[] = [];
  for (const item of items) {
    if (item.nodes.length < 3) continue;
    let d = '';
    for (let i = 0; i < item.nodes.length; i++) {
      const [x, y] = proj.project(item.nodes[i].lat, item.nodes[i].lon);
      d += i === 0 ? `M${fmtCoord(x)},${fmtCoord(y)}` : `L${fmtCoord(x)},${fmtCoord(y)}`;
    }
    d += 'Z';
    parts.push(d);
  }
  return parts.join('');
}

function buildPolylinesPath(items: Array<{ nodes: NodePoint[] }>, proj: Projector): string {
  const parts: string[] = [];
  for (const item of items) {
    if (item.nodes.length < 2) continue;
    let d = '';
    for (let i = 0; i < item.nodes.length; i++) {
      const [x, y] = proj.project(item.nodes[i].lat, item.nodes[i].lon);
      d += i === 0 ? `M${fmtCoord(x)},${fmtCoord(y)}` : `L${fmtCoord(x)},${fmtCoord(y)}`;
    }
    parts.push(d);
  }
  return parts.join('');
}

export function renderTextSvg(
  font: opentype.Font | null,
  text: string,
  x: number,
  cy: number,
  fontSize: number,
  fill: string,
  opacity = 1,
  align: 'center' | 'left' = 'center'
): string {
  if (!text) return '';
  if (font) {
    try {
      const rawPath = font.getPath(text, 0, 0, fontSize);
      const bb = rawPath.getBoundingBox();
      const textWidth = bb.x2 - bb.x1;
      const textHeight = bb.y2 - bb.y1;
      if (Number.isFinite(textWidth) && Number.isFinite(textHeight) && textWidth > 0) {
        const offsetX = align === 'center' ? x - (bb.x1 + textWidth / 2) : x - bb.x1;
        const offsetY = cy - (bb.y1 + textHeight / 2);
        const positionedPath = font.getPath(text, offsetX, offsetY, fontSize);
        const d = positionedPath.toPathData(2);
        if (d) {
          return `<path d="${d}" fill="${escapeXml(fill)}" fill-opacity="${opacity.toFixed(3)}"/>`;
        }
      }
    } catch {
      // Fall through to SVG text element
    }
  }

  const anchor = align === 'center' ? 'middle' : 'start';
  return `<text x="${fmtCoord(x)}" y="${fmtCoord(cy)}" text-anchor="${anchor}" dominant-baseline="central" font-family="sans-serif" font-size="${fmtCoord(fontSize)}" fill="${escapeXml(fill)}" fill-opacity="${opacity.toFixed(3)}">${escapeXml(text)}</text>`;
}

function safeColor(color: string | undefined, fallback: string): string {
  if (color && /^#[0-9a-fA-F]{6}$/.test(color)) return color;
  return fallback;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function buildPosterSvg(
  opts: RenderOptions,
  roads: Road[],
  water: WaterFeature[],
  parks: Park[],
  railways: Railway[]
): string {
  const w = opts.width > 0 ? opts.width : DEFAULT_WIDTH;
  const h = opts.height > 0 ? opts.height : DEFAULT_HEIGHT;
  const scale = w / DEFAULT_WIDTH;

  const marginPct = clamp(opts.marginPct ?? 0, 0, 0.14);
  const marginPx = Math.round(Math.min(w, h) * marginPct);
  const innerX = marginPx;
  const innerY = marginPx;
  const innerW = w - marginPx * 2;
  const innerH = h - marginPx * 2;

  const proj = new Projector(opts.lat, opts.lon, opts.dist, innerW, innerH);

  const bgColor = safeColor(opts.theme.bg, '#F5EDE4');
  const marginColor = safeColor(opts.marginColor, '#FFFFFF');
  const parkColor = safeColor(opts.theme.parks, '#E8E0D0');
  const waterColor = safeColor(opts.theme.water, '#A8C4C4');
  const gradColor = safeColor(opts.theme.gradient_color, bgColor);
  const textColor = safeColor(opts.theme.text, '#8B4513');
  const railColor = safeColor(opts.theme.railway || opts.theme.road_default, '#8B6914');

  const roadWeight = clamp(opts.roadWeight ?? 1.0, 0.3, 3.0);
  const topFadeRatio = clamp(opts.topFade ?? 0.2, 0, 0.4);
  const bottomFadeRatio = clamp(opts.bottomFade ?? 0.2, 0, 0.45);
  const layoutStyle: LayoutStyle = opts.layoutStyle ?? 'classic';
  const borderStyle: BorderStyle = opts.borderStyle ?? 'none';
  const markerStyle: MarkerStyle = opts.markerStyle ?? 'none';

  const roadBuckets: Record<RoadBucket, Road[]> = {
    default: [],
    residential: [],
    tertiary: [],
    secondary: [],
    primary: [],
    motorway: [],
  };
  for (const road of roads) {
    roadBuckets[classifyRoad(road.highwayType)].push(road);
  }

  const roadConfigs: Array<{ bucket: RoadBucket; color: string; width: number }> = [
    {
      bucket: 'default',
      color: safeColor(opts.theme.road_default, '#D9A08A'),
      width: 0.6 * scale * roadWeight,
    },
    {
      bucket: 'residential',
      color: safeColor(opts.theme.road_residential, '#E5C4B0'),
      width: 0.6 * scale * roadWeight,
    },
    {
      bucket: 'tertiary',
      color: safeColor(opts.theme.road_tertiary, '#D9A08A'),
      width: 1.0 * scale * roadWeight,
    },
    {
      bucket: 'secondary',
      color: safeColor(opts.theme.road_secondary, '#C9846A'),
      width: 1.5 * scale * roadWeight,
    },
    {
      bucket: 'primary',
      color: safeColor(opts.theme.road_primary, '#B8653A'),
      width: 2.0 * scale * roadWeight,
    },
    {
      bucket: 'motorway',
      color: safeColor(opts.theme.road_motorway, '#A0522D'),
      width: 2.5 * scale * roadWeight,
    },
  ];

  const parksPath = buildPolygonsPath(parks, proj);
  const waterPath = buildPolygonsPath(water, proj);
  const railPath = buildPolylinesPath(railways, proj);

  const topFadeH = Math.round(innerH * topFadeRatio);
  const bottomFadeH = Math.round(innerH * bottomFadeRatio);

  const svgParts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    `<defs>`,
    `<clipPath id="mapClip"><rect x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}"/></clipPath>`,
    `<linearGradient id="topFade" x1="0" y1="0" x2="0" y2="1">`,
    `<stop offset="0%" stop-color="${gradColor}" stop-opacity="1"/>`,
    `<stop offset="100%" stop-color="${gradColor}" stop-opacity="0"/>`,
    `</linearGradient>`,
    `<linearGradient id="bottomFade" x1="0" y1="0" x2="0" y2="1">`,
    `<stop offset="0%" stop-color="${gradColor}" stop-opacity="0"/>`,
    `<stop offset="100%" stop-color="${gradColor}" stop-opacity="1"/>`,
    `</linearGradient>`,
    `</defs>`,
  ];

  // Outer mat background
  svgParts.push(
    `<rect width="${w}" height="${h}" fill="${marginPx > 0 ? marginColor : bgColor}"/>`
  );

  // Map content inside clipped inner frame
  svgParts.push(`<g clip-path="url(#mapClip)">`);
  svgParts.push(
    `<rect x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" fill="${bgColor}"/>`
  );
  svgParts.push(`<g transform="translate(${innerX},${innerY})">`);

  if (parksPath) {
    svgParts.push(`<path d="${parksPath}" fill="${parkColor}"/>`);
  }
  if (waterPath) {
    svgParts.push(`<path d="${waterPath}" fill="${waterColor}"/>`);
  }

  for (const cfg of roadConfigs) {
    const items = roadBuckets[cfg.bucket];
    if (items.length === 0) continue;
    const d = buildPolylinesPath(items, proj);
    if (d) {
      svgParts.push(
        `<path d="${d}" fill="none" stroke="${cfg.color}" stroke-width="${cfg.width.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`
      );
    }
  }

  if (railPath) {
    const dashAttr = opts.railwayDashed
      ? ` stroke-dasharray="${(5 * scale).toFixed(1)},${(4 * scale).toFixed(1)}"`
      : '';
    svgParts.push(
      `<path d="${railPath}" fill="none" stroke="${railColor}" stroke-width="${(1.2 * scale * roadWeight).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}/>`
    );
  }

  // Optional center marker
  if (markerStyle !== 'none') {
    const [mx, my] = proj.project(opts.lat, opts.lon);
    if (markerStyle === 'dot') {
      svgParts.push(
        `<circle cx="${fmtCoord(mx)}" cy="${fmtCoord(my)}" r="${(10 * scale).toFixed(1)}" fill="${bgColor}" stroke="${textColor}" stroke-width="${(2.5 * scale).toFixed(1)}"/>`
      );
      svgParts.push(
        `<circle cx="${fmtCoord(mx)}" cy="${fmtCoord(my)}" r="${(4 * scale).toFixed(1)}" fill="${textColor}"/>`
      );
    } else if (markerStyle === 'crosshair') {
      const r = 18 * scale;
      const sw = (1.6 * scale).toFixed(1);
      svgParts.push(
        `<circle cx="${fmtCoord(mx)}" cy="${fmtCoord(my)}" r="${r.toFixed(1)}" fill="none" stroke="${textColor}" stroke-width="${sw}" stroke-opacity="0.85"/>`
      );
      svgParts.push(
        `<line x1="${fmtCoord(mx - r * 1.45)}" y1="${fmtCoord(my)}" x2="${fmtCoord(mx + r * 1.45)}" y2="${fmtCoord(my)}" stroke="${textColor}" stroke-width="${sw}" stroke-opacity="0.85"/>`
      );
      svgParts.push(
        `<line x1="${fmtCoord(mx)}" y1="${fmtCoord(my - r * 1.45)}" x2="${fmtCoord(mx)}" y2="${fmtCoord(my + r * 1.45)}" stroke="${textColor}" stroke-width="${sw}" stroke-opacity="0.85"/>`
      );
    } else if (markerStyle === 'pin') {
      const s = 1.2 * scale;
      svgParts.push(
        `<g transform="translate(${fmtCoord(mx)},${fmtCoord(my)}) scale(${s.toFixed(2)})">` +
          `<path d="M0,0 C-7,-10 -12,-16 -12,-23 C-12,-29.6 -6.6,-35 0,-35 C6.6,-35 12,-29.6 12,-23 C12,-16 7,-10 0,0 Z" fill="${textColor}"/>` +
          `<circle cx="0" cy="-23" r="4.5" fill="${bgColor}"/>` +
          `</g>`
      );
    }
  }

  // Edge fade gradients
  if (topFadeH > 0) {
    svgParts.push(`<rect x="0" y="0" width="${innerW}" height="${topFadeH}" fill="url(#topFade)"/>`);
  }
  if (bottomFadeH > 0 && layoutStyle !== 'band') {
    svgParts.push(
      `<rect x="0" y="${innerH - bottomFadeH}" width="${innerW}" height="${bottomFadeH}" fill="url(#bottomFade)"/>`
    );
  }

  // Typography layouts
  if (layoutStyle !== 'none') {
    const font = getFont(opts.baseDir, opts.font);
    const titleScale = clamp(opts.titleScale ?? 1.0, 0.5, 1.8);
    const uppercaseTitle = opts.uppercaseTitle ?? true;
    const showTitle = opts.showTitle ?? true;
    const showSubtitle = opts.showSubtitle ?? true;
    const showDivider = opts.showDivider ?? true;
    const showCoords = opts.showCoords ?? true;

    const rawCity = opts.displayCity || '';
    const spacedCity =
      uppercaseTitle && (opts.letterSpacing ?? 0.2) >= 0.15
        ? spaceCity(rawCity)
        : uppercaseTitle
          ? rawCity.toUpperCase()
          : rawCity;
    const upperCountry = (opts.displayCountry || '').toUpperCase();
    const coords = opts.coordsText?.trim() || formatCoordinates(opts.lat, opts.lon);
    const tagline = (opts.customTagline || '').trim();

    const baseCitySize = adjustedFontSize(48 * scale * titleScale, Array.from(rawCity).length);
    const subFontSize = 20 * scale;
    const coordsFontSize = 15 * scale;
    const cx = innerW / 2;

    if (layoutStyle === 'band') {
      const bandH = innerH * 0.23;
      const bandY = innerH - bandH;
      svgParts.push(`<rect x="0" y="${fmtCoord(bandY)}" width="${innerW}" height="${fmtCoord(bandH)}" fill="${bgColor}"/>`);
      svgParts.push(
        `<line x1="0" y1="${fmtCoord(bandY)}" x2="${innerW}" y2="${fmtCoord(bandY)}" stroke="${textColor}" stroke-opacity="0.22" stroke-width="${(1.2 * scale).toFixed(2)}"/>`
      );
      if (showTitle) {
        svgParts.push(renderTextSvg(font, spacedCity, cx, bandY + bandH * 0.34, baseCitySize, textColor, 1));
      }
      if (showDivider) {
        const lw = innerW * 0.16;
        svgParts.push(
          `<line x1="${fmtCoord(cx - lw)}" y1="${fmtCoord(bandY + bandH * 0.53)}" x2="${fmtCoord(cx + lw)}" y2="${fmtCoord(bandY + bandH * 0.53)}" stroke="${textColor}" stroke-width="${(1 * scale).toFixed(2)}"/>`
        );
      }
      if (showSubtitle) {
        svgParts.push(renderTextSvg(font, upperCountry, cx, bandY + bandH * 0.67, subFontSize, textColor, 0.92));
      }
      if (showCoords) {
        const bottomLine = tagline ? `${tagline.toUpperCase()}  ·  ${coords}` : coords;
        svgParts.push(renderTextSvg(font, bottomLine, cx, bandY + bandH * 0.84, coordsFontSize, textColor, 0.72));
      }
    } else if (layoutStyle === 'card') {
      const cardW = innerW * 0.64;
      const cardH = innerH * 0.185;
      const cardX = (innerW - cardW) / 2;
      const cardY = innerH * 0.76;
      svgParts.push(
        `<rect x="${fmtCoord(cardX)}" y="${fmtCoord(cardY)}" width="${fmtCoord(cardW)}" height="${fmtCoord(cardH)}" fill="${bgColor}" fill-opacity="0.95" stroke="${textColor}" stroke-opacity="0.35" stroke-width="${(1.5 * scale).toFixed(2)}"/>`
      );
      if (showTitle) {
        svgParts.push(renderTextSvg(font, spacedCity, cx, cardY + cardH * 0.32, baseCitySize * 0.9, textColor, 1));
      }
      if (showDivider) {
        const lw = cardW * 0.24;
        svgParts.push(
          `<line x1="${fmtCoord(cx - lw)}" y1="${fmtCoord(cardY + cardH * 0.52)}" x2="${fmtCoord(cx + lw)}" y2="${fmtCoord(cardY + cardH * 0.52)}" stroke="${textColor}" stroke-width="${(1 * scale).toFixed(2)}"/>`
        );
      }
      if (showSubtitle) {
        svgParts.push(renderTextSvg(font, upperCountry, cx, cardY + cardH * 0.68, subFontSize * 0.92, textColor, 0.92));
      }
      if (showCoords) {
        const bottomLine = tagline ? `${tagline.toUpperCase()}  ·  ${coords}` : coords;
        svgParts.push(renderTextSvg(font, bottomLine, cx, cardY + cardH * 0.85, coordsFontSize * 0.92, textColor, 0.72));
      }
    } else if (layoutStyle === 'minimal') {
      const padX = innerW * 0.065;
      const baseY = innerH * 0.835;
      if (showTitle) {
        svgParts.push(renderTextSvg(font, spacedCity, padX, baseY, baseCitySize * 0.88, textColor, 1, 'left'));
      }
      if (showDivider) {
        svgParts.push(
          `<line x1="${fmtCoord(padX)}" y1="${fmtCoord(baseY + innerH * 0.035)}" x2="${fmtCoord(padX + innerW * 0.14)}" y2="${fmtCoord(baseY + innerH * 0.035)}" stroke="${textColor}" stroke-width="${(1.4 * scale).toFixed(2)}"/>`
        );
      }
      if (showSubtitle) {
        svgParts.push(
          renderTextSvg(font, upperCountry, padX, baseY + innerH * 0.062, subFontSize * 0.92, textColor, 0.92, 'left')
        );
      }
      if (showCoords) {
        const bottomLine = tagline ? `${tagline.toUpperCase()}  ·  ${coords}` : coords;
        svgParts.push(
          renderTextSvg(font, bottomLine, padX, baseY + innerH * 0.095, coordsFontSize * 0.9, textColor, 0.72, 'left')
        );
      }
    } else {
      // Classic layout (original MapToPoster proportions)
      if (showTitle) {
        svgParts.push(renderTextSvg(font, spacedCity, cx, innerH * 0.82, baseCitySize, textColor, 1));
      }
      if (showDivider) {
        const lineW = innerW * 0.2;
        const lineY = innerH * 0.855;
        svgParts.push(
          `<line x1="${fmtCoord(cx - lineW)}" y1="${fmtCoord(lineY)}" x2="${fmtCoord(cx + lineW)}" y2="${fmtCoord(lineY)}" stroke="${textColor}" stroke-width="${(1 * scale).toFixed(2)}"/>`
        );
      }
      if (showSubtitle) {
        svgParts.push(renderTextSvg(font, upperCountry, cx, innerH * 0.88, subFontSize, textColor, 1));
      }
      if (showCoords) {
        const bottomLine = tagline ? `${tagline.toUpperCase()}  ·  ${coords}` : coords;
        svgParts.push(renderTextSvg(font, bottomLine, cx, innerH * 0.92, coordsFontSize, textColor, 180 / 255));
      }
    }
  }

  svgParts.push(`</g>`); // end translate
  svgParts.push(`</g>`); // end clip

  // Optional inner/outer architectural borders
  if (borderStyle === 'thin') {
    const inset = marginPx > 0 ? marginPx : Math.round(18 * scale);
    svgParts.push(
      `<rect x="${inset}" y="${inset}" width="${w - inset * 2}" height="${h - inset * 2}" fill="none" stroke="${textColor}" stroke-opacity="0.5" stroke-width="${(1.5 * scale).toFixed(2)}"/>`
    );
  } else if (borderStyle === 'double') {
    const inset1 = marginPx > 0 ? marginPx : Math.round(16 * scale);
    const gap = Math.round(8 * scale);
    const inset2 = inset1 + gap;
    svgParts.push(
      `<rect x="${inset1}" y="${inset1}" width="${w - inset1 * 2}" height="${h - inset1 * 2}" fill="none" stroke="${textColor}" stroke-opacity="0.6" stroke-width="${(1.8 * scale).toFixed(2)}"/>`
    );
    svgParts.push(
      `<rect x="${inset2}" y="${inset2}" width="${w - inset2 * 2}" height="${h - inset2 * 2}" fill="none" stroke="${textColor}" stroke-opacity="0.35" stroke-width="${(1 * scale).toFixed(2)}"/>`
    );
  }

  svgParts.push('</svg>');
  return svgParts.join('');
}

export async function renderPoster(
  opts: RenderOptions,
  roads: Road[],
  water: WaterFeature[],
  parks: Park[],
  railways: Railway[]
): Promise<Buffer> {
  const w = opts.width > 0 ? opts.width : DEFAULT_WIDTH;
  const h = opts.height > 0 ? opts.height : DEFAULT_HEIGHT;
  const svg = buildPosterSvg(opts, roads, water, parks, railways);

  if (opts.format === 'svg') {
    return Buffer.from(svg, 'utf-8');
  }

  const svgBuffer = Buffer.from(svg, 'utf-8');

  let dpi = 96;
  if (opts.frame && PRESETS[opts.frame]?.print_dpi > 0) {
    dpi = PRESETS[opts.frame].print_dpi;
  } else if (w > 2000 || h > 2000) {
    dpi = 300;
  }

  const pngBuffer = await sharp(svgBuffer, { unlimited: true })
    .resize(w, h)
    .withMetadata({ density: dpi })
    .png()
    .toBuffer();

  if (opts.format === 'pdf') {
    return buildPdfFromPng(pngBuffer, opts, w, h);
  }

  return pngBuffer;
}

export async function buildPdfFromPng(
  pngBuffer: Buffer,
  opts: RenderOptions,
  w: number,
  h: number
): Promise<Buffer> {
  let widthMM: number;
  let heightMM: number;
  if (opts.frame && PRESETS[opts.frame]?.physical_width_mm > 0) {
    widthMM = PRESETS[opts.frame].physical_width_mm;
    heightMM = PRESETS[opts.frame].physical_height_mm;
  } else {
    widthMM = (w / 300.0) * 25.4;
    heightMM = (h / 300.0) * 25.4;
  }

  const mmToPt = 72 / 25.4;
  const pageWidthPt = widthMM * mmToPt;
  const pageHeightPt = heightMM * mmToPt;

  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
  const pngImage = await pdfDoc.embedPng(pngBuffer);
  page.drawImage(pngImage, {
    x: 0,
    y: 0,
    width: pageWidthPt,
    height: pageHeightPt,
  });

  const pdfBytes = await pdfDoc.save();
  return Buffer.from(pdfBytes);
}
