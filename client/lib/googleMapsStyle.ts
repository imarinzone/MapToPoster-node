import type { GoogleMapType, PosterConfig, ThemeData } from '../types';

export const GMP_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

function normalizeHex(color: string | undefined, fallback: string): string {
  if (color && /^#[0-9a-fA-F]{6}$/.test(color)) {
    return color.toLowerCase();
  }
  return fallback.toLowerCase();
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function distanceToGoogleZoom(distanceMeters: number, lat: number): number {
  const cosLat = Math.max(Math.abs(Math.cos((lat * Math.PI) / 180)), 0.1);
  const safeDist = Math.max(200, distanceMeters);
  const zoom = Math.log2((320 * 156543.03392 * cosLat) / safeDist);
  return Math.round(clamp(zoom, 3, 19));
}

export function googleZoomToDistance(zoom: number, lat: number): number {
  const cosLat = Math.max(Math.abs(Math.cos((lat * Math.PI) / 180)), 0.1);
  const metersPerPx = (156543.03392 * cosLat) / Math.pow(2, clamp(zoom, 1, 20));
  return Math.round(clamp(320 * metersPerPx, 250, 500000));
}

/**
 * Convert a PosterConfig theme & layer settings into Google Maps JS API MapTypeStyle[]
 * so the interactive <GoogleMap styles={...} mapId={null} /> matches the printed poster 1:1.
 */
export function themeToGoogleMapStyles(
  theme: ThemeData,
  opts: {
    includeRoads: boolean;
    includeWater: boolean;
    includeParks: boolean;
    includeRailways: boolean;
    showMapLabels: boolean;
    roadWeight: number;
    mapType: GoogleMapType;
  }
): google.maps.MapTypeStyle[] {
  if (opts.mapType === 'satellite' || opts.mapType === 'hybrid') {
    if (!opts.showMapLabels) {
      return [{ elementType: 'labels', stylers: [{ visibility: 'off' }] }];
    }
    return [{ featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] }];
  }

  const bg = normalizeHex(theme.bg, '#f5ede4');
  const text = normalizeHex(theme.text, '#8b4513');
  const water = normalizeHex(theme.water, '#a8c4c4');
  const parks = normalizeHex(theme.parks, '#e8e0d0');
  const motorway = normalizeHex(theme.road_motorway, '#a0522d');
  const primary = normalizeHex(theme.road_primary, '#b8653a');
  const secondary = normalizeHex(theme.road_secondary, '#c9846a');
  const residential = normalizeHex(theme.road_residential, '#e5c4b0');
  const railway = normalizeHex(theme.railway || theme.road_default, '#8b6914');

  const weight = clamp(opts.roadWeight, 0.4, 2.5);
  const styles: google.maps.MapTypeStyle[] = [];

  if (!opts.showMapLabels) {
    styles.push({ elementType: 'labels', stylers: [{ visibility: 'off' }] });
  } else {
    styles.push({ elementType: 'labels.icon', stylers: [{ visibility: 'off' }] });
    styles.push({ elementType: 'labels.text.fill', stylers: [{ color: text }] });
    styles.push({ elementType: 'labels.text.stroke', stylers: [{ color: bg }, { weight: 2 }] });
    styles.push({ featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] });
  }

  styles.push({ featureType: 'landscape', elementType: 'geometry', stylers: [{ color: bg }] });
  styles.push({ featureType: 'poi', elementType: 'geometry', stylers: [{ color: bg }] });
  styles.push({
    featureType: 'administrative',
    elementType: 'geometry.stroke',
    stylers: [{ visibility: 'off' }],
  });

  if (opts.includeParks) {
    styles.push({ featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: parks }] });
    styles.push({
      featureType: 'landscape.natural',
      elementType: 'geometry',
      stylers: [{ color: parks }],
    });
  } else {
    styles.push({ featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: bg }] });
    styles.push({
      featureType: 'landscape.natural',
      elementType: 'geometry',
      stylers: [{ color: bg }],
    });
  }

  if (opts.includeWater) {
    styles.push({ featureType: 'water', elementType: 'geometry', stylers: [{ color: water }] });
  } else {
    styles.push({ featureType: 'water', elementType: 'geometry', stylers: [{ color: bg }] });
  }

  if (!opts.includeRoads) {
    styles.push({ featureType: 'road', elementType: 'geometry', stylers: [{ visibility: 'off' }] });
  } else {
    styles.push({
      featureType: 'road',
      elementType: 'geometry.stroke',
      stylers: [{ visibility: 'off' }],
    });
    styles.push({
      featureType: 'road.local',
      elementType: 'geometry.fill',
      stylers: [{ color: residential }, { weight: clamp(Number((0.9 * weight).toFixed(1)), 0.4, 3.5) }],
    });
    styles.push({
      featureType: 'road.arterial',
      elementType: 'geometry.fill',
      stylers: [{ color: secondary }, { weight: clamp(Number((1.7 * weight).toFixed(1)), 0.6, 5) }],
    });
    styles.push({
      featureType: 'road.highway',
      elementType: 'geometry.fill',
      stylers: [{ color: primary }, { weight: clamp(Number((2.4 * weight).toFixed(1)), 0.8, 6) }],
    });
    styles.push({
      featureType: 'road.highway.controlled_access',
      elementType: 'geometry.fill',
      stylers: [{ color: motorway }, { weight: clamp(Number((3.0 * weight).toFixed(1)), 1.0, 7) }],
    });
  }

  if (opts.includeRailways) {
    styles.push({
      featureType: 'transit.line',
      elementType: 'geometry',
      stylers: [{ color: railway }, { visibility: 'on' }],
    });
    styles.push({
      featureType: 'transit.station',
      elementType: 'geometry',
      stylers: [{ visibility: 'off' }],
    });
  } else {
    styles.push({ featureType: 'transit', stylers: [{ visibility: 'off' }] });
  }

  return styles;
}

export function configToGoogleMapStyles(config: PosterConfig): google.maps.MapTypeStyle[] {
  return themeToGoogleMapStyles(config.colors, {
    includeRoads: config.includeRoads,
    includeWater: config.includeWater,
    includeParks: config.includeParks,
    includeRailways: config.includeRailways,
    showMapLabels: config.showMapLabels,
    roadWeight: config.roadWeight,
    mapType: config.googleMapType,
  });
}
