import sharp from 'sharp';
import { DEFAULT_HEIGHT, DEFAULT_WIDTH, PRESETS } from './frames.js';
import {
  GMP_ATTRIBUTION_ID,
  buildStaticMapStyleParams,
  distanceToGoogleZoom,
  type GoogleMapType,
} from './googleMapsStyle.js';
import { adjustedFontSize, formatCoordinates, spaceCity } from './layout.js';
import {
  buildPdfFromPng,
  getFont,
  renderTextSvg,
  type BorderStyle,
  type LayoutStyle,
  type MarkerStyle,
  type RenderOptions,
} from './renderer.js';

export interface GooglePosterOptions extends RenderOptions {
  zoom?: number;
  googleMapType?: GoogleMapType;
  showMapLabels?: boolean;
  includeRoads?: boolean;
  includeWater?: boolean;
  includeParks?: boolean;
  includeRailways?: boolean;
}

function safeColor(color: string | undefined, fallback: string): string {
  if (color && /^#[0-9a-fA-F]{6}$/.test(color)) return color;
  return fallback;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function fmtCoord(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

function hexToRgbaObj(hex: string): { r: number; g: number; b: number; alpha: number } {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { r: 245, g: 237, b: 228, alpha: 1 };
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16),
    alpha: 1,
  };
}

/**
 * Fetch a styled HiDPI (scale=2) map tile directly from Google Maps Static API.
 * Per Google Maps Platform Terms of Service, Static API imagery is fetched fresh and not cached.
 */
async function fetchGoogleStaticMapBuffer(params: {
  lat: number;
  lon: number;
  zoom: number;
  mapWidth: number;
  mapHeight: number;
  opts: GooglePosterOptions;
}): Promise<Buffer> {
  const apiKey = process.env.VITE_GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Google Maps API key (VITE_GOOGLE_MAPS_API_KEY) is not configured.');
  }

  const aspect = params.mapWidth / Math.max(1, params.mapHeight);
  let staticW: number;
  let staticH: number;
  if (aspect >= 1) {
    staticW = 640;
    staticH = Math.max(120, Math.round(640 / aspect));
  } else {
    staticH = 640;
    staticW = Math.max(120, Math.round(640 * aspect));
  }

  const url = new URL('https://maps.googleapis.com/maps/api/staticmap');
  url.searchParams.set('center', `${params.lat.toFixed(6)},${params.lon.toFixed(6)}`);
  url.searchParams.set('zoom', String(Math.round(clamp(params.zoom, 1, 20))));
  url.searchParams.set('size', `${staticW}x${staticH}`);
  url.searchParams.set('scale', '2');
  url.searchParams.set('format', 'png32');
  url.searchParams.set('maptype', params.opts.googleMapType ?? 'roadmap');
  url.searchParams.set('solution_id', GMP_ATTRIBUTION_ID);

  const styleRules = buildStaticMapStyleParams({
    theme: params.opts.theme,
    includeRoads: params.opts.includeRoads,
    includeWater: params.opts.includeWater,
    includeParks: params.opts.includeParks,
    includeRailways: params.opts.includeRailways,
    showMapLabels: params.opts.showMapLabels,
    roadWeight: params.opts.roadWeight,
    mapType: params.opts.googleMapType,
  });
  for (const rule of styleRules) {
    url.searchParams.append('style', rule);
  }

  url.searchParams.set('key', apiKey);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetch(url.toString(), { signal: controller.signal });
    if (!resp.ok) {
      const detail = await resp.text().catch(() => '');
      const cleanMsg = detail.replace(/key=[^&\s]+/gi, 'key=REDACTED').slice(0, 220);
      throw new Error(
        `Google Maps Static API returned HTTP ${resp.status}${cleanMsg ? `: ${cleanMsg}` : ''}`
      );
    }
    const arrayBuf = await resp.arrayBuffer();
    return Buffer.from(arrayBuf);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Build a transparent SVG overlay for fades, center marker, typography, and architectural borders.
 * Carefully keeps Google Maps attribution at the bottom edge of the map unobstructed.
 */
function buildGooglePosterOverlaySvg(
  opts: GooglePosterOptions,
  w: number,
  h: number,
  innerX: number,
  innerY: number,
  innerW: number,
  innerH: number,
  mapH: number
): string {
  const scale = w / DEFAULT_WIDTH;
  const bgColor = safeColor(opts.theme.bg, '#F5EDE4');
  const gradColor = safeColor(opts.theme.gradient_color, bgColor);
  const textColor = safeColor(opts.theme.text, '#8B4513');
  const marginPx = innerX;

  const topFadeRatio = clamp(opts.topFade ?? 0.2, 0, 0.4);
  const bottomFadeRatio = clamp(opts.bottomFade ?? 0.22, 0, 0.45);
  const layoutStyle: LayoutStyle = opts.layoutStyle ?? 'classic';
  const borderStyle: BorderStyle = opts.borderStyle ?? 'none';
  const markerStyle: MarkerStyle = opts.markerStyle ?? 'none';

  const topFadeH = Math.round(mapH * topFadeRatio);
  const bottomFadeH = Math.round(innerH * bottomFadeRatio);

  const svgParts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    `<defs>`,
    `<clipPath id="innerClip"><rect x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}"/></clipPath>`,
    `<linearGradient id="topFade" x1="0" y1="0" x2="0" y2="1">`,
    `<stop offset="0%" stop-color="${gradColor}" stop-opacity="1"/>`,
    `<stop offset="100%" stop-color="${gradColor}" stop-opacity="0"/>`,
    `</linearGradient>`,
    // Taper bottom fade cleanly above the bottom attribution strip so Google watermark & copyright remain legible
    `<linearGradient id="bottomFadeSoft" x1="0" y1="0" x2="0" y2="1">`,
    `<stop offset="0%" stop-color="${gradColor}" stop-opacity="0"/>`,
    `<stop offset="48%" stop-color="${gradColor}" stop-opacity="0.85"/>`,
    `<stop offset="78%" stop-color="${gradColor}" stop-opacity="0.72"/>`,
    `<stop offset="100%" stop-color="${gradColor}" stop-opacity="0"/>`,
    `</linearGradient>`,
    `</defs>`,
  ];

  svgParts.push(`<g clip-path="url(#innerClip)">`);
  svgParts.push(`<g transform="translate(${innerX},${innerY})">`);

  // Center location marker centered in the map viewport
  if (markerStyle !== 'none') {
    const mx = innerW / 2;
    const my = mapH / 2;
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
        `<circle cx="${fmtCoord(mx)}" cy="${fmtCoord(my)}" r="${r.toFixed(1)}" fill="none" stroke="${textColor}" stroke-width="${sw}" stroke-opacity="0.88"/>`
      );
      svgParts.push(
        `<line x1="${fmtCoord(mx - r * 1.45)}" y1="${fmtCoord(my)}" x2="${fmtCoord(mx + r * 1.45)}" y2="${fmtCoord(my)}" stroke="${textColor}" stroke-width="${sw}" stroke-opacity="0.88"/>`
      );
      svgParts.push(
        `<line x1="${fmtCoord(mx)}" y1="${fmtCoord(my - r * 1.45)}" x2="${fmtCoord(mx)}" y2="${fmtCoord(my + r * 1.45)}" stroke="${textColor}" stroke-width="${sw}" stroke-opacity="0.88"/>`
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

  // Top edge fade
  if (topFadeH > 0) {
    svgParts.push(`<rect x="0" y="0" width="${innerW}" height="${topFadeH}" fill="url(#topFade)"/>`);
  }

  // Bottom typography fade (leaves bottom ~4.2% clear for Google attribution in non-band layouts)
  const attrReservePx = Math.round(innerH * 0.044);
  if (bottomFadeH > 0 && layoutStyle !== 'band' && layoutStyle !== 'none') {
    const fadeTop = Math.max(0, innerH - attrReservePx - bottomFadeH);
    const fadeHeight = bottomFadeH + Math.round(attrReservePx * 0.35);
    svgParts.push(
      `<rect x="0" y="${fadeTop}" width="${innerW}" height="${fadeHeight}" fill="url(#bottomFadeSoft)"/>`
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
      const bandY = mapH;
      const bandH = innerH - mapH;
      svgParts.push(
        `<rect x="0" y="${fmtCoord(bandY)}" width="${innerW}" height="${fmtCoord(bandH)}" fill="${bgColor}"/>`
      );
      svgParts.push(
        `<line x1="0" y1="${fmtCoord(bandY)}" x2="${innerW}" y2="${fmtCoord(bandY)}" stroke="${textColor}" stroke-opacity="0.22" stroke-width="${(1.2 * scale).toFixed(2)}"/>`
      );
      if (showTitle) {
        svgParts.push(
          renderTextSvg(font, spacedCity, cx, bandY + bandH * 0.34, baseCitySize, textColor, 1)
        );
      }
      if (showDivider) {
        const lw = innerW * 0.16;
        svgParts.push(
          `<line x1="${fmtCoord(cx - lw)}" y1="${fmtCoord(bandY + bandH * 0.53)}" x2="${fmtCoord(cx + lw)}" y2="${fmtCoord(bandY + bandH * 0.53)}" stroke="${textColor}" stroke-width="${(1 * scale).toFixed(2)}"/>`
        );
      }
      if (showSubtitle) {
        svgParts.push(
          renderTextSvg(font, upperCountry, cx, bandY + bandH * 0.67, subFontSize, textColor, 0.92)
        );
      }
      if (showCoords) {
        const bottomLine = tagline ? `${tagline.toUpperCase()}  ·  ${coords}` : coords;
        svgParts.push(
          renderTextSvg(font, bottomLine, cx, bandY + bandH * 0.84, coordsFontSize, textColor, 0.72)
        );
      }
    } else if (layoutStyle === 'card') {
      const cardW = innerW * 0.66;
      const cardH = innerH * 0.185;
      const cardX = (innerW - cardW) / 2;
      const cardY = innerH * 0.725;
      svgParts.push(
        `<rect x="${fmtCoord(cardX)}" y="${fmtCoord(cardY)}" width="${fmtCoord(cardW)}" height="${fmtCoord(cardH)}" fill="${bgColor}" fill-opacity="0.95" stroke="${textColor}" stroke-opacity="0.35" stroke-width="${(1.5 * scale).toFixed(2)}"/>`
      );
      if (showTitle) {
        svgParts.push(
          renderTextSvg(font, spacedCity, cx, cardY + cardH * 0.32, baseCitySize * 0.9, textColor, 1)
        );
      }
      if (showDivider) {
        const lw = cardW * 0.24;
        svgParts.push(
          `<line x1="${fmtCoord(cx - lw)}" y1="${fmtCoord(cardY + cardH * 0.52)}" x2="${fmtCoord(cx + lw)}" y2="${fmtCoord(cardY + cardH * 0.52)}" stroke="${textColor}" stroke-width="${(1 * scale).toFixed(2)}"/>`
        );
      }
      if (showSubtitle) {
        svgParts.push(
          renderTextSvg(
            font,
            upperCountry,
            cx,
            cardY + cardH * 0.68,
            subFontSize * 0.92,
            textColor,
            0.92
          )
        );
      }
      if (showCoords) {
        const bottomLine = tagline ? `${tagline.toUpperCase()}  ·  ${coords}` : coords;
        svgParts.push(
          renderTextSvg(
            font,
            bottomLine,
            cx,
            cardY + cardH * 0.85,
            coordsFontSize * 0.92,
            textColor,
            0.72
          )
        );
      }
    } else if (layoutStyle === 'minimal') {
      const padX = innerW * 0.065;
      const baseY = innerH * 0.795;
      if (showTitle) {
        svgParts.push(
          renderTextSvg(font, spacedCity, padX, baseY, baseCitySize * 0.88, textColor, 1, 'left')
        );
      }
      if (showDivider) {
        svgParts.push(
          `<line x1="${fmtCoord(padX)}" y1="${fmtCoord(baseY + innerH * 0.035)}" x2="${fmtCoord(padX + innerW * 0.14)}" y2="${fmtCoord(baseY + innerH * 0.035)}" stroke="${textColor}" stroke-width="${(1.4 * scale).toFixed(2)}"/>`
        );
      }
      if (showSubtitle) {
        svgParts.push(
          renderTextSvg(
            font,
            upperCountry,
            padX,
            baseY + innerH * 0.062,
            subFontSize * 0.92,
            textColor,
            0.92,
            'left'
          )
        );
      }
      if (showCoords) {
        const bottomLine = tagline ? `${tagline.toUpperCase()}  ·  ${coords}` : coords;
        svgParts.push(
          renderTextSvg(
            font,
            bottomLine,
            padX,
            baseY + innerH * 0.095,
            coordsFontSize * 0.9,
            textColor,
            0.72,
            'left'
          )
        );
      }
    } else {
      // Classic layout positioned cleanly above the bottom attribution strip
      if (showTitle) {
        svgParts.push(
          renderTextSvg(font, spacedCity, cx, innerH * 0.785, baseCitySize, textColor, 1)
        );
      }
      if (showDivider) {
        const lineW = innerW * 0.2;
        const lineY = innerH * 0.822;
        svgParts.push(
          `<line x1="${fmtCoord(cx - lineW)}" y1="${fmtCoord(lineY)}" x2="${fmtCoord(cx + lineW)}" y2="${fmtCoord(lineY)}" stroke="${textColor}" stroke-width="${(1 * scale).toFixed(2)}"/>`
        );
      }
      if (showSubtitle) {
        svgParts.push(
          renderTextSvg(font, upperCountry, cx, innerH * 0.85, subFontSize, textColor, 1)
        );
      }
      if (showCoords) {
        const bottomLine = tagline ? `${tagline.toUpperCase()}  ·  ${coords}` : coords;
        svgParts.push(
          renderTextSvg(font, bottomLine, cx, innerH * 0.89, coordsFontSize, textColor, 0.75)
        );
      }
    }
  }

  svgParts.push(`</g>`);
  svgParts.push(`</g>`);

  // Optional architectural borders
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

/**
 * Render a print-ready PNG or PDF poster powered by Google Maps Static API (~300–800ms total).
 */
export async function renderGooglePoster(opts: GooglePosterOptions): Promise<Buffer> {
  const w = opts.width > 0 ? opts.width : DEFAULT_WIDTH;
  const h = opts.height > 0 ? opts.height : DEFAULT_HEIGHT;
  const marginPct = clamp(opts.marginPct ?? 0, 0, 0.14);
  const marginPx = Math.round(Math.min(w, h) * marginPct);
  const innerX = marginPx;
  const innerY = marginPx;
  const innerW = Math.max(100, w - marginPx * 2);
  const innerH = Math.max(100, h - marginPx * 2);

  const layoutStyle: LayoutStyle = opts.layoutStyle ?? 'classic';
  const mapH = layoutStyle === 'band' ? Math.round(innerH * 0.77) : innerH;

  const zoom =
    typeof opts.zoom === 'number' && Number.isFinite(opts.zoom)
      ? Math.round(clamp(opts.zoom, 1, 20))
      : distanceToGoogleZoom(opts.dist, opts.lat);

  const staticMapPng = await fetchGoogleStaticMapBuffer({
    lat: opts.lat,
    lon: opts.lon,
    zoom,
    mapWidth: innerW,
    mapHeight: mapH,
    opts,
  });

  const resizedMap = await sharp(staticMapPng)
    .resize(innerW, mapH, { fit: 'cover', kernel: sharp.kernel.lanczos3 })
    .png()
    .toBuffer();

  const overlaySvg = buildGooglePosterOverlaySvg(
    opts,
    w,
    h,
    innerX,
    innerY,
    innerW,
    innerH,
    mapH
  );

  const bgHex =
    marginPx > 0
      ? safeColor(opts.marginColor, '#FFFFFF')
      : safeColor(opts.theme.bg, '#F5EDE4');

  let dpi = 96;
  if (opts.frame && PRESETS[opts.frame]?.print_dpi > 0) {
    dpi = PRESETS[opts.frame].print_dpi;
  } else if (w > 2000 || h > 2000) {
    dpi = 300;
  }

  const pngBuffer = await sharp({
    create: {
      width: w,
      height: h,
      channels: 4,
      background: hexToRgbaObj(bgHex),
    },
  })
    .composite([
      { input: resizedMap, left: innerX, top: innerY },
      { input: Buffer.from(overlaySvg, 'utf-8'), left: 0, top: 0 },
    ])
    .withMetadata({ density: dpi })
    .png()
    .toBuffer();

  if (opts.format === 'pdf') {
    return buildPdfFromPng(pngBuffer, opts, w, h);
  }

  return pngBuffer;
}
