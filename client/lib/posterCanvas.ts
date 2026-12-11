import {
  STUDIO_FONTS,
  type CoordsFormat,
  type PosterConfig,
  type ThemeData,
  type VectorMapData,
} from '../types';

export interface LiveTransform {
  panX: number; // pixel offset during active drag
  panY: number;
  zoomScale: number; // temporary scale factor during wheel zoom
}

export function formatCoordinates(
  lat: number,
  lon: number,
  format: CoordsFormat,
  customText?: string
): string {
  if (format === 'custom' && customText?.trim()) {
    return customText.trim();
  }
  const ns = lat < 0 ? 'S' : 'N';
  const ew = lon < 0 ? 'W' : 'E';
  const absLat = Math.abs(lat);
  const absLon = Math.abs(lon);

  if (format === 'dms') {
    const toDms = (deg: number) => {
      const d = Math.floor(deg);
      const minFloat = (deg - d) * 60;
      const m = Math.floor(minFloat);
      const s = Math.round((minFloat - m) * 60);
      return `${d}°${String(m).padStart(2, '0')}'${String(s).padStart(2, '0')}"`;
    };
    return `${toDms(absLat)}${ns}  ${toDms(absLon)}${ew}`;
  }

  if (format === 'plain') {
    return `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  }

  return `${absLat.toFixed(4)}° ${ns} / ${absLon.toFixed(4)}° ${ew}`;
}

function isLatinScript(s: string): boolean {
  if (!s) return true;
  let latin = 0;
  let total = 0;
  for (const ch of s) {
    if (/\p{L}/u.test(ch)) {
      total++;
      if ((ch.codePointAt(0) ?? 0) < 0x250) latin++;
    }
  }
  return total === 0 ? true : latin / total > 0.8;
}

function adjustedFontSize(base: number, cityLen: number): number {
  if (cityLen > 10) {
    const factor = 10.0 / cityLen;
    return Math.max(base * factor, base * 0.28);
  }
  return base;
}

function classifyRoad(hwType: string): { key: keyof ThemeData; baseWidth: number } {
  switch (hwType) {
    case 'motorway':
    case 'motorway_link':
      return { key: 'road_motorway', baseWidth: 2.5 };
    case 'trunk':
    case 'trunk_link':
    case 'primary':
    case 'primary_link':
      return { key: 'road_primary', baseWidth: 2.0 };
    case 'secondary':
    case 'secondary_link':
      return { key: 'road_secondary', baseWidth: 1.5 };
    case 'tertiary':
    case 'tertiary_link':
      return { key: 'road_tertiary', baseWidth: 1.0 };
    case 'residential':
    case 'living_street':
    case 'unclassified':
      return { key: 'road_residential', baseWidth: 0.6 };
    default:
      return { key: 'road_default', baseWidth: 0.6 };
  }
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(0,0,0,${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * Draw tracked text cleanly across all browsers by measuring glyphs individually.
 */
function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  trackingPx: number,
  align: 'center' | 'left' = 'center'
): void {
  if (!text) return;
  if (trackingPx <= 0.1 || !isLatinScript(text)) {
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
    return;
  }

  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalWidth =
    widths.reduce((sum, w) => sum + w, 0) + trackingPx * Math.max(0, chars.length - 1);

  let cursorX = align === 'center' ? x - totalWidth / 2 : x;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursorX, y);
    cursorX += widths[i] + trackingPx;
  }
}

export function createProjector(
  centerLat: number,
  centerLon: number,
  dist: number,
  width: number,
  height: number
) {
  const metersPerDeg = 111320.0;
  const latDelta = dist / metersPerDeg;
  const cosLat = Math.cos((centerLat * Math.PI) / 180);
  const safeCos = Math.max(Math.abs(cosLat), 0.01);
  const lonDelta = dist / (metersPerDeg * safeCos);

  const scaleX = width / (2 * lonDelta);
  const scaleY = height / (2 * latDelta);
  const scale = Math.min(scaleX, scaleY);

  const offX = width / 2 - centerLon * scale * safeCos;
  const offY = height / 2 + centerLat * scale;

  return {
    scale,
    cosLat: safeCos,
    project(lat: number, lon: number): [number, number] {
      return [lon * scale * safeCos + offX, -lat * scale + offY];
    },
    unprojectDelta(dxPx: number, dyPx: number): { dLat: number; dLon: number } {
      // Dragging right (dxPx > 0) moves the map right, so center moves West (dLon < 0)
      // Dragging down (dyPx > 0) moves the map down, so center moves North (dLat > 0)
      return {
        dLon: -dxPx / (scale * safeCos),
        dLat: dyPx / scale,
      };
    },
  };
}

export function renderPosterToCanvas(
  ctx: CanvasRenderingContext2D,
  config: PosterConfig,
  mapData: VectorMapData | null,
  canvasWidth: number,
  canvasHeight: number,
  transform: LiveTransform = { panX: 0, panY: 0, zoomScale: 1 }
): void {
  const w = canvasWidth;
  const h = canvasHeight;
  const scale = w / 1080;
  const colors = config.colors;

  const marginPct = Math.max(0, Math.min(0.14, config.marginPct));
  const marginPx = Math.round(Math.min(w, h) * marginPct);
  const innerX = marginPx;
  const innerY = marginPx;
  const innerW = w - marginPx * 2;
  const innerH = h - marginPx * 2;

  // Outer mat background
  ctx.save();
  ctx.fillStyle = marginPx > 0 ? config.marginColor || '#FFFFFF' : colors.bg;
  ctx.fillRect(0, 0, w, h);

  // Clip inner map frame
  ctx.beginPath();
  ctx.rect(innerX, innerY, innerW, innerH);
  ctx.clip();

  ctx.translate(innerX, innerY);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, innerW, innerH);

  // Apply interactive pan/zoom transform strictly to map geometry
  ctx.save();
  if (transform.panX !== 0 || transform.panY !== 0 || transform.zoomScale !== 1) {
    ctx.translate(innerW / 2 + transform.panX, innerH / 2 + transform.panY);
    ctx.scale(transform.zoomScale, transform.zoomScale);
    ctx.translate(-innerW / 2, -innerH / 2);
  }

  const proj = createProjector(config.lat, config.lon, config.distance, innerW, innerH);

  if (mapData) {
    // Subtle graticule lines if panning beyond fetched data
    if (
      Math.abs(transform.panX) > 20 ||
      Math.abs(transform.panY) > 20 ||
      transform.zoomScale < 0.9
    ) {
      ctx.strokeStyle = hexToRgba(colors.text, 0.06);
      ctx.lineWidth = Math.max(1, scale);
      const step = innerW / 8;
      for (let gx = -innerW; gx <= innerW * 2; gx += step) {
        ctx.beginPath();
        ctx.moveTo(gx, -innerH);
        ctx.lineTo(gx, innerH * 2);
        ctx.stroke();
      }
      for (let gy = -innerH; gy <= innerH * 2; gy += step) {
        ctx.beginPath();
        ctx.moveTo(-innerW, gy);
        ctx.lineTo(innerW * 2, gy);
        ctx.stroke();
      }
    }

    // Parks
    if (config.includeParks && mapData.parks.length > 0) {
      ctx.fillStyle = colors.parks;
      ctx.beginPath();
      for (const poly of mapData.parks) {
        if (poly.length < 3) continue;
        for (let i = 0; i < poly.length; i++) {
          const [x, y] = proj.project(poly[i][0], poly[i][1]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
      }
      ctx.fill();
    }

    // Water
    if (config.includeWater && mapData.water.length > 0) {
      ctx.fillStyle = colors.water;
      ctx.beginPath();
      for (const poly of mapData.water) {
        if (poly.length < 3) continue;
        for (let i = 0; i < poly.length; i++) {
          const [x, y] = proj.project(poly[i][0], poly[i][1]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
      }
      ctx.fill();
    }

    // Roads grouped by hierarchy (draw minor roads first, motorways on top)
    if (config.includeRoads && mapData.roads.length > 0) {
      const buckets: Record<string, Array<[number, number][]>> = {
        road_default: [],
        road_residential: [],
        road_tertiary: [],
        road_secondary: [],
        road_primary: [],
        road_motorway: [],
      };
      for (const road of mapData.roads) {
        const cls = classifyRoad(road.t);
        buckets[cls.key].push(road.p);
      }

      const drawOrder: Array<{ key: keyof ThemeData; width: number }> = [
        { key: 'road_default', width: 0.6 },
        { key: 'road_residential', width: 0.6 },
        { key: 'road_tertiary', width: 1.0 },
        { key: 'road_secondary', width: 1.5 },
        { key: 'road_primary', width: 2.0 },
        { key: 'road_motorway', width: 2.5 },
      ];

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const layer of drawOrder) {
        const lines = buckets[layer.key];
        if (!lines || lines.length === 0) continue;
        ctx.strokeStyle = (colors[layer.key] as string) || colors.road_default;
        ctx.lineWidth = Math.max(0.35, layer.width * scale * config.roadWeight);
        ctx.beginPath();
        for (const pts of lines) {
          if (pts.length < 2) continue;
          for (let i = 0; i < pts.length; i++) {
            const [x, y] = proj.project(pts[i][0], pts[i][1]);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }
    }

    // Railways
    if (config.includeRailways && mapData.railways.length > 0) {
      ctx.strokeStyle = colors.railway || colors.road_default;
      ctx.lineWidth = Math.max(0.5, 1.2 * scale * config.roadWeight);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (config.railwayDashed) {
        ctx.setLineDash([5 * scale, 4 * scale]);
      }
      ctx.beginPath();
      for (const rail of mapData.railways) {
        const pts = rail.p;
        if (pts.length < 2) continue;
        for (let i = 0; i < pts.length; i++) {
          const [x, y] = proj.project(pts[i][0], pts[i][1]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
  } else {
    // Subtle minimalist coordinate grid while first OSM load completes
    ctx.strokeStyle = hexToRgba(colors.text, 0.08);
    ctx.lineWidth = Math.max(1, 0.8 * scale);
    const step = innerW / 10;
    for (let x = step; x < innerW; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, innerH);
      ctx.stroke();
    }
    for (let y = step; y < innerH; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(innerW, y);
      ctx.stroke();
    }
  }

  // Optional Center Marker
  if (config.markerStyle !== 'none') {
    const [mx, my] = proj.project(config.lat, config.lon);
    if (config.markerStyle === 'dot') {
      ctx.fillStyle = colors.bg;
      ctx.strokeStyle = colors.text;
      ctx.lineWidth = 2.5 * scale;
      ctx.beginPath();
      ctx.arc(mx, my, 10 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = colors.text;
      ctx.beginPath();
      ctx.arc(mx, my, 4 * scale, 0, Math.PI * 2);
      ctx.fill();
    } else if (config.markerStyle === 'crosshair') {
      const r = 18 * scale;
      ctx.strokeStyle = hexToRgba(colors.text, 0.88);
      ctx.lineWidth = 1.6 * scale;
      ctx.beginPath();
      ctx.arc(mx, my, r, 0, Math.PI * 2);
      ctx.moveTo(mx - r * 1.45, my);
      ctx.lineTo(mx + r * 1.45, my);
      ctx.moveTo(mx, my - r * 1.45);
      ctx.lineTo(mx, my + r * 1.45);
      ctx.stroke();
    } else if (config.markerStyle === 'pin') {
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(1.2 * scale, 1.2 * scale);
      ctx.fillStyle = colors.text;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-7, -10, -12, -16, -12, -23);
      ctx.arc(0, -23, 12, Math.PI, 0, false);
      ctx.bezierCurveTo(12, -16, 7, -10, 0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = colors.bg;
      ctx.beginPath();
      ctx.arc(0, -23, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (config.markerStyle === 'heart') {
      ctx.save();
      ctx.translate(mx, my - 4 * scale);
      const s = 1.15 * scale;
      ctx.scale(s, s);
      ctx.fillStyle = colors.text;
      ctx.beginPath();
      ctx.moveTo(0, 12);
      ctx.bezierCurveTo(-18, -2, -16, -18, 0, -6);
      ctx.bezierCurveTo(16, -18, 18, -2, 0, 12);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  ctx.restore(); // end pan/zoom map geometry transform
  ctx.restore(); // end outer clip/translate

  renderPosterOverlayToCanvas(ctx, config, w, h, false);
}

/**
 * Draw only the poster overlay (center marker, smooth edge fades, typography layouts, and borders)
 * onto a canvas whose inner map region is already drawn at (innerX, innerY, innerW, mapH).
 */
export function renderPosterOverlayToCanvas(
  ctx: CanvasRenderingContext2D,
  config: PosterConfig,
  canvasWidth: number,
  canvasHeight: number,
  includeMarker = true
): void {
  const w = canvasWidth;
  const h = canvasHeight;
  const scale = w / 1080;
  const colors = config.colors;

  const marginPct = Math.max(0, Math.min(0.14, config.marginPct));
  const marginPx = Math.round(Math.min(w, h) * marginPct);
  const innerX = marginPx;
  const innerY = marginPx;
  const innerW = w - marginPx * 2;
  const innerH = h - marginPx * 2;
  const mapH = config.layoutStyle === 'band' ? Math.round(innerH * 0.77) : innerH;

  ctx.save();

  // Clip inner frame
  ctx.beginPath();
  ctx.rect(innerX, innerY, innerW, innerH);
  ctx.clip();
  ctx.translate(innerX, innerY);

  // Optional Center Marker (centered in map viewport)
  if (includeMarker && config.markerStyle !== 'none') {
    const mx = innerW / 2;
    const my = mapH / 2;
    if (config.markerStyle === 'dot') {
      ctx.fillStyle = colors.bg;
      ctx.strokeStyle = colors.text;
      ctx.lineWidth = 2.5 * scale;
      ctx.beginPath();
      ctx.arc(mx, my, 10 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = colors.text;
      ctx.beginPath();
      ctx.arc(mx, my, 4 * scale, 0, Math.PI * 2);
      ctx.fill();
    } else if (config.markerStyle === 'crosshair') {
      const r = 18 * scale;
      ctx.strokeStyle = hexToRgba(colors.text, 0.88);
      ctx.lineWidth = 1.6 * scale;
      ctx.beginPath();
      ctx.arc(mx, my, r, 0, Math.PI * 2);
      ctx.moveTo(mx - r * 1.45, my);
      ctx.lineTo(mx + r * 1.45, my);
      ctx.moveTo(mx, my - r * 1.45);
      ctx.lineTo(mx, my + r * 1.45);
      ctx.stroke();
    } else if (config.markerStyle === 'pin') {
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(1.2 * scale, 1.2 * scale);
      ctx.fillStyle = colors.text;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-7, -10, -12, -16, -12, -23);
      ctx.arc(0, -23, 12, Math.PI, 0, false);
      ctx.bezierCurveTo(12, -16, 7, -10, 0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = colors.bg;
      ctx.beginPath();
      ctx.arc(0, -23, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (config.markerStyle === 'heart') {
      ctx.save();
      ctx.translate(mx, my - 4 * scale);
      const s = 1.15 * scale;
      ctx.scale(s, s);
      ctx.fillStyle = colors.text;
      ctx.beginPath();
      ctx.moveTo(0, 12);
      ctx.bezierCurveTo(-18, -2, -16, -18, 0, -6);
      ctx.bezierCurveTo(16, -18, 18, -2, 0, 12);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // Smooth full-bleed edge fade gradients
  const topFadeH = Math.round(mapH * Math.max(0, Math.min(0.4, config.topFade)));
  const bottomFadeH = Math.round(innerH * Math.max(0, Math.min(0.45, config.bottomFade)));

  if (topFadeH > 0) {
    const gradTop = ctx.createLinearGradient(0, 0, 0, topFadeH);
    gradTop.addColorStop(0, hexToRgba(colors.gradient_color, 1));
    gradTop.addColorStop(1, hexToRgba(colors.gradient_color, 0));
    ctx.fillStyle = gradTop;
    ctx.fillRect(0, 0, innerW, topFadeH);
  }

  if (bottomFadeH > 0 && config.layoutStyle !== 'band') {
    const gradBottom = ctx.createLinearGradient(0, innerH - bottomFadeH, 0, innerH);
    gradBottom.addColorStop(0, hexToRgba(colors.gradient_color, 0));
    gradBottom.addColorStop(1, hexToRgba(colors.gradient_color, 1));
    ctx.fillStyle = gradBottom;
    ctx.fillRect(0, innerH - bottomFadeH, innerW, bottomFadeH);
  }

  // Typography Overlay
  if (config.layoutStyle !== 'none') {
    const fontMeta = STUDIO_FONTS.find((f) => f.id === config.fontId) ?? STUDIO_FONTS[0];
    const fontFamily = fontMeta.cssFamily;
    const rawCity = config.displayCity || '';
    const titleText = config.uppercaseTitle ? rawCity.toUpperCase() : rawCity;
    const subtitleText = (config.displayCountry || '').toUpperCase();
    const coordsStr = formatCoordinates(
      config.lat,
      config.lon,
      config.coordsFormat,
      config.customCoordsText
    );
    const tagline = config.customTagline.trim();
    const bottomMeta = tagline ? `${tagline.toUpperCase()}  ·  ${coordsStr}` : coordsStr;

    const cityFontSize = adjustedFontSize(
      48 * scale * config.titleScale,
      Array.from(rawCity).length
    );
    const subFontSize = 20 * scale;
    const coordsFontSize = 15 * scale;
    const titleTracking = cityFontSize * config.letterSpacing;
    const cx = innerW / 2;

    ctx.textBaseline = 'middle';

    if (config.layoutStyle === 'band') {
      const bandY = mapH;
      const bandH = innerH - mapH;
      ctx.fillStyle = colors.bg;
      ctx.fillRect(0, bandY, innerW, bandH);
      ctx.strokeStyle = hexToRgba(colors.text, 0.22);
      ctx.lineWidth = 1.2 * scale;
      ctx.beginPath();
      ctx.moveTo(0, bandY);
      ctx.lineTo(innerW, bandY);
      ctx.stroke();

      if (config.showTitle) {
        ctx.fillStyle = colors.text;
        ctx.font = `600 ${cityFontSize}px ${fontFamily}`;
        drawTrackedText(ctx, titleText, cx, bandY + bandH * 0.34, titleTracking, 'center');
      }
      if (config.showDivider) {
        const lw = innerW * 0.16;
        ctx.strokeStyle = colors.text;
        ctx.lineWidth = 1 * scale;
        ctx.beginPath();
        ctx.moveTo(cx - lw, bandY + bandH * 0.53);
        ctx.lineTo(cx + lw, bandY + bandH * 0.53);
        ctx.stroke();
      }
      if (config.showSubtitle) {
        ctx.fillStyle = hexToRgba(colors.text, 0.92);
        ctx.font = `400 ${subFontSize}px ${fontFamily}`;
        drawTrackedText(ctx, subtitleText, cx, bandY + bandH * 0.68, subFontSize * 0.16, 'center');
      }
      if (config.showCoords) {
        ctx.fillStyle = hexToRgba(colors.text, 0.72);
        ctx.font = `400 ${coordsFontSize}px ${fontFamily}`;
        drawTrackedText(ctx, bottomMeta, cx, bandY + bandH * 0.85, coordsFontSize * 0.08, 'center');
      }
    } else if (config.layoutStyle === 'card') {
      const cardW = innerW * 0.66;
      const cardH = innerH * 0.19;
      const cardX = (innerW - cardW) / 2;
      const cardY = innerH * 0.755;

      ctx.fillStyle = hexToRgba(colors.bg, 0.95);
      ctx.fillRect(cardX, cardY, cardW, cardH);
      ctx.strokeStyle = hexToRgba(colors.text, 0.35);
      ctx.lineWidth = 1.5 * scale;
      ctx.strokeRect(cardX, cardY, cardW, cardH);

      if (config.showTitle) {
        ctx.fillStyle = colors.text;
        ctx.font = `600 ${cityFontSize * 0.88}px ${fontFamily}`;
        drawTrackedText(ctx, titleText, cx, cardY + cardH * 0.32, titleTracking * 0.85, 'center');
      }
      if (config.showDivider) {
        const lw = cardW * 0.24;
        ctx.strokeStyle = colors.text;
        ctx.lineWidth = 1 * scale;
        ctx.beginPath();
        ctx.moveTo(cx - lw, cardY + cardH * 0.52);
        ctx.lineTo(cx + lw, cardY + cardH * 0.52);
        ctx.stroke();
      }
      if (config.showSubtitle) {
        ctx.fillStyle = hexToRgba(colors.text, 0.92);
        ctx.font = `400 ${subFontSize * 0.9}px ${fontFamily}`;
        drawTrackedText(ctx, subtitleText, cx, cardY + cardH * 0.68, subFontSize * 0.14, 'center');
      }
      if (config.showCoords) {
        ctx.fillStyle = hexToRgba(colors.text, 0.72);
        ctx.font = `400 ${coordsFontSize * 0.9}px ${fontFamily}`;
        drawTrackedText(ctx, bottomMeta, cx, cardY + cardH * 0.85, coordsFontSize * 0.06, 'center');
      }
    } else if (config.layoutStyle === 'minimal') {
      const padX = innerW * 0.065;
      const baseY = innerH * 0.835;

      if (config.showTitle) {
        ctx.fillStyle = colors.text;
        ctx.font = `600 ${cityFontSize * 0.88}px ${fontFamily}`;
        drawTrackedText(ctx, titleText, padX, baseY, titleTracking * 0.7, 'left');
      }
      if (config.showDivider) {
        ctx.strokeStyle = colors.text;
        ctx.lineWidth = 1.4 * scale;
        ctx.beginPath();
        ctx.moveTo(padX, baseY + innerH * 0.036);
        ctx.lineTo(padX + innerW * 0.14, baseY + innerH * 0.036);
        ctx.stroke();
      }
      if (config.showSubtitle) {
        ctx.fillStyle = hexToRgba(colors.text, 0.92);
        ctx.font = `500 ${subFontSize * 0.9}px ${fontFamily}`;
        drawTrackedText(ctx, subtitleText, padX, baseY + innerH * 0.064, subFontSize * 0.14, 'left');
      }
      if (config.showCoords) {
        ctx.fillStyle = hexToRgba(colors.text, 0.72);
        ctx.font = `400 ${coordsFontSize * 0.9}px ${fontFamily}`;
        drawTrackedText(ctx, bottomMeta, padX, baseY + innerH * 0.096, coordsFontSize * 0.06, 'left');
      }
    } else {
      // Classic layout
      if (config.showTitle) {
        ctx.fillStyle = colors.text;
        ctx.font = `600 ${cityFontSize}px ${fontFamily}`;
        drawTrackedText(ctx, titleText, cx, innerH * 0.82, titleTracking, 'center');
      }
      if (config.showDivider) {
        const lineW = innerW * 0.2;
        const lineY = innerH * 0.855;
        ctx.strokeStyle = colors.text;
        ctx.lineWidth = 1 * scale;
        ctx.beginPath();
        ctx.moveTo(cx - lineW, lineY);
        ctx.lineTo(cx + lineW, lineY);
        ctx.stroke();
      }
      if (config.showSubtitle) {
        ctx.fillStyle = colors.text;
        ctx.font = `400 ${subFontSize}px ${fontFamily}`;
        drawTrackedText(ctx, subtitleText, cx, innerH * 0.88, subFontSize * 0.14, 'center');
      }
      if (config.showCoords) {
        ctx.fillStyle = hexToRgba(colors.text, 0.72);
        ctx.font = `400 ${coordsFontSize}px ${fontFamily}`;
        drawTrackedText(ctx, bottomMeta, cx, innerH * 0.92, coordsFontSize * 0.08, 'center');
      }
    }
  }

  ctx.restore();

  // Optional Architectural Borders
  if (config.borderStyle === 'thin') {
    const inset = marginPx > 0 ? marginPx : Math.round(18 * scale);
    ctx.strokeStyle = hexToRgba(colors.text, 0.5);
    ctx.lineWidth = 1.5 * scale;
    ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
  } else if (config.borderStyle === 'double') {
    const inset1 = marginPx > 0 ? marginPx : Math.round(16 * scale);
    const gap = Math.round(8 * scale);
    const inset2 = inset1 + gap;
    ctx.strokeStyle = hexToRgba(colors.text, 0.6);
    ctx.lineWidth = 1.8 * scale;
    ctx.strokeRect(inset1, inset1, w - inset1 * 2, h - inset1 * 2);
    ctx.strokeStyle = hexToRgba(colors.text, 0.35);
    ctx.lineWidth = 1 * scale;
    ctx.strokeRect(inset2, inset2, w - inset2 * 2, h - inset2 * 2);
  }
}
