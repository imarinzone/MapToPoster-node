import type { Theme } from './theme.js';

export type GoogleMapType = 'roadmap' | 'satellite' | 'terrain' | 'hybrid';

export interface GoogleStyleOptions {
  theme: Theme;
  includeRoads?: boolean;
  includeWater?: boolean;
  includeParks?: boolean;
  includeRailways?: boolean;
  showMapLabels?: boolean;
  roadWeight?: number;
  mapType?: GoogleMapType;
}

export const GMP_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

function normalizeHex(color: string | undefined, fallback: string): string {
  if (color && /^#[0-9a-fA-F]{6}$/.test(color)) {
    return color.toLowerCase();
  }
  return fallback.toLowerCase();
}

function toStaticColor(hex: string): string {
  return `0x${hex.replace('#', '')}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Convert a distance radius (in meters) at a given latitude into an integer Google Maps zoom level.
 * Calibrated against a 640px static map viewport (half-width = 320px).
 */
export function distanceToGoogleZoom(distanceMeters: number, lat: number): number {
  const cosLat = Math.max(Math.abs(Math.cos((lat * Math.PI) / 180)), 0.1);
  const safeDist = Math.max(200, distanceMeters);
  const zoom = Math.log2((320 * 156543.03392 * cosLat) / safeDist);
  return Math.round(clamp(zoom, 3, 19));
}

/**
 * Convert a Google Maps zoom level at a given latitude back into an approximate radius in meters.
 */
export function googleZoomToDistance(zoom: number, lat: number): number {
  const cosLat = Math.max(Math.abs(Math.cos((lat * Math.PI) / 180)), 0.1);
  const metersPerPx = (156543.03392 * cosLat) / Math.pow(2, clamp(zoom, 1, 20));
  return Math.round(clamp(320 * metersPerPx, 250, 500000));
}

/**
 * Build Google Maps Static API `style=` query parameter strings matching the poster theme & layer toggles.
 */
export function buildStaticMapStyleParams(opts: GoogleStyleOptions): string[] {
  const mapType = opts.mapType ?? 'roadmap';
  const showLabels = opts.showMapLabels ?? false;

  // For satellite & hybrid imagery, preserve real aerial imagery and only control label visibility
  if (mapType === 'satellite' || mapType === 'hybrid') {
    if (!showLabels) {
      return ['element:labels|visibility:off'];
    }
    return ['feature:poi|element:labels|visibility:off'];
  }

  const bg = normalizeHex(opts.theme.bg, '#f5ede4');
  const text = normalizeHex(opts.theme.text, '#8b4513');
  const water = normalizeHex(opts.theme.water, '#a8c4c4');
  const parks = normalizeHex(opts.theme.parks, '#e8e0d0');
  const motorway = normalizeHex(opts.theme.road_motorway, '#a0522d');
  const primary = normalizeHex(opts.theme.road_primary, '#b8653a');
  const secondary = normalizeHex(opts.theme.road_secondary, '#c9846a');
  const residential = normalizeHex(opts.theme.road_residential, '#e5c4b0');
  const railway = normalizeHex(opts.theme.railway || opts.theme.road_default, '#8b6914');

  const includeRoads = opts.includeRoads ?? true;
  const includeWater = opts.includeWater ?? true;
  const includeParks = opts.includeParks ?? true;
  const includeRailways = opts.includeRailways ?? true;
  const weight = clamp(opts.roadWeight ?? 1.0, 0.4, 2.5);

  const rules: string[] = [];

  // Labels control
  if (!showLabels) {
    rules.push('element:labels|visibility:off');
  } else {
    rules.push('element:labels.icon|visibility:off');
    rules.push(`element:labels.text.fill|color:${toStaticColor(text)}`);
    rules.push(`element:labels.text.stroke|color:${toStaticColor(bg)}|weight:2`);
    rules.push('feature:poi|element:labels|visibility:off');
  }

  // Base canvas & administrative borders
  rules.push(`feature:landscape|element:geometry|color:${toStaticColor(bg)}`);
  rules.push(`feature:poi|element:geometry|color:${toStaticColor(bg)}`);
  rules.push('feature:administrative|element:geometry.stroke|visibility:off');

  // Parks & natural green space
  if (includeParks) {
    rules.push(`feature:poi.park|element:geometry|color:${toStaticColor(parks)}`);
    rules.push(`feature:landscape.natural|element:geometry|color:${toStaticColor(parks)}`);
  } else {
    rules.push(`feature:poi.park|element:geometry|color:${toStaticColor(bg)}`);
    rules.push(`feature:landscape.natural|element:geometry|color:${toStaticColor(bg)}`);
  }

  // Water bodies
  if (includeWater) {
    rules.push(`feature:water|element:geometry|color:${toStaticColor(water)}`);
  } else {
    rules.push(`feature:water|element:geometry|color:${toStaticColor(bg)}`);
  }

  // Road network hierarchy
  if (!includeRoads) {
    rules.push('feature:road|element:geometry|visibility:off');
  } else {
    const wLocal = clamp(Number((0.9 * weight).toFixed(1)), 0.4, 3.5);
    const wArterial = clamp(Number((1.7 * weight).toFixed(1)), 0.6, 5);
    const wHighway = clamp(Number((2.4 * weight).toFixed(1)), 0.8, 6);
    const wMotorway = clamp(Number((3.0 * weight).toFixed(1)), 1.0, 7);

    rules.push('feature:road|element:geometry.stroke|visibility:off');
    rules.push(
      `feature:road.local|element:geometry.fill|color:${toStaticColor(residential)}|weight:${wLocal}`
    );
    rules.push(
      `feature:road.arterial|element:geometry.fill|color:${toStaticColor(secondary)}|weight:${wArterial}`
    );
    rules.push(
      `feature:road.highway|element:geometry.fill|color:${toStaticColor(primary)}|weight:${wHighway}`
    );
    rules.push(
      `feature:road.highway.controlled_access|element:geometry.fill|color:${toStaticColor(motorway)}|weight:${wMotorway}`
    );
  }

  // Transit / Railways
  if (includeRailways) {
    rules.push(`feature:transit.line|element:geometry|color:${toStaticColor(railway)}|visibility:on`);
    rules.push('feature:transit.station|element:geometry|visibility:off');
  } else {
    rules.push('feature:transit|visibility:off');
  }

  return rules;
}
