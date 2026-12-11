export interface ThemeData {
  id?: string;
  name: string;
  description: string;
  bg: string;
  text: string;
  gradient_color: string;
  water: string;
  parks: string;
  road_motorway: string;
  road_primary: string;
  road_secondary: string;
  road_tertiary: string;
  road_residential: string;
  road_default: string;
  railway: string;
}

export interface FramePreset {
  name: string;
  label: string;
  width: number;
  height: number;
  aspect: string;
  print_dpi: number;
  physical_width_mm: number;
  physical_height_mm: number;
  description: string;
}

export interface CityItem {
  name: string;
  country: string;
  country_code: string;
  lat: number;
  lon: number;
  alt_names?: string[];
}

export interface GeocodeItem {
  display_name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  type: string;
  source: 'local' | 'nominatim';
}

export interface VectorMapData {
  center: { lat: number; lon: number };
  distance: number;
  bbox: { south: number; west: number; north: number; east: number };
  roads: Array<{ t: string; p: [number, number][] }>;
  water: [number, number][][];
  parks: [number, number][][];
  railways: Array<{ t: string; p: [number, number][] }>;
}

export type MapSource = 'tiles' | 'google' | 'osm';
export type GoogleMapType = 'roadmap' | 'satellite' | 'terrain' | 'hybrid';
export type LayoutStyle = 'classic' | 'band' | 'card' | 'minimal' | 'none';
export type BorderStyle = 'none' | 'thin' | 'double';
export type MarkerStyle = 'none' | 'dot' | 'crosshair' | 'pin' | 'heart';
export type CoordsFormat = 'decimal' | 'dms' | 'plain' | 'custom';

export interface FontOption {
  id: string;
  label: string;
  cssFamily: string;
  category: string;
}

export const STUDIO_FONTS: FontOption[] = [
  { id: 'google_sans', label: 'Google Sans', cssFamily: '"Google Sans", sans-serif', category: 'Geometric' },
  { id: 'playfair', label: 'Playfair Display', cssFamily: '"Playfair Display", Georgia, serif', category: 'Editorial Serif' },
  { id: 'cormorant', label: 'Cormorant Garamond', cssFamily: '"Cormorant Garamond", Georgia, serif', category: 'Archival Serif' },
  { id: 'outfit', label: 'Outfit', cssFamily: '"Outfit", sans-serif', category: 'Modern Sans' },
  { id: 'dm_sans', label: 'DM Sans', cssFamily: '"DM Sans", sans-serif', category: 'Clean Grotesque' },
  { id: 'jetbrains_mono', label: 'JetBrains Mono', cssFamily: '"JetBrains Mono", monospace', category: 'Cartographic Mono' },
];

export interface PosterConfig {
  // Rendering engine
  mapSource: MapSource;
  googleMapType: GoogleMapType;
  showMapLabels: boolean;
  // Location & Zoom
  lat: number;
  lon: number;
  zoom: number; // Google Maps zoom level (3 - 19)
  distance: number; // radius in meters (500 - 30000) for OSM vector mode
  // Labels
  displayCity: string;
  displayCountry: string;
  customTagline: string;
  coordsFormat: CoordsFormat;
  customCoordsText: string;
  // Theme & Color overrides
  themeId: string;
  colors: ThemeData;
  // Layers & styling
  includeRoads: boolean;
  includeWater: boolean;
  includeParks: boolean;
  includeRailways: boolean;
  includeBuildings: boolean;
  roadWeight: number;
  railwayDashed: boolean;
  topFade: number;
  bottomFade: number;
  markerStyle: MarkerStyle;
  // Typography & Layout
  layoutStyle: LayoutStyle;
  fontId: string;
  titleScale: number;
  letterSpacing: number;
  uppercaseTitle: boolean;
  showTitle: boolean;
  showSubtitle: boolean;
  showDivider: boolean;
  showCoords: boolean;
  // Frame & Mat
  frame: string;
  width: number;
  height: number;
  marginPct: number;
  marginColor: string;
  borderStyle: BorderStyle;
}

export const DEFAULT_THEME_COLORS: ThemeData = {
  id: 'terracotta',
  name: 'Terracotta',
  description: 'Mediterranean warmth - burnt orange and clay tones on cream',
  bg: '#F5EDE4',
  text: '#8B4513',
  gradient_color: '#F5EDE4',
  water: '#A8C4C4',
  parks: '#E8E0D0',
  road_motorway: '#A0522D',
  road_primary: '#B8653A',
  road_secondary: '#C9846A',
  road_tertiary: '#D9A08A',
  road_residential: '#E5C4B0',
  road_default: '#D9A08A',
  railway: '#8B6914',
};

export const INITIAL_POSTER_CONFIG: PosterConfig = {
  mapSource: 'tiles',
  googleMapType: 'roadmap',
  showMapLabels: false,
  lat: 48.8566,
  lon: 2.3522,
  zoom: 13,
  distance: 4200,
  displayCity: 'Paris',
  displayCountry: 'France',
  customTagline: '',
  coordsFormat: 'decimal',
  customCoordsText: '',
  themeId: 'terracotta',
  colors: DEFAULT_THEME_COLORS,
  includeRoads: true,
  includeWater: true,
  includeParks: true,
  includeRailways: true,
  includeBuildings: false,
  roadWeight: 1.0,
  railwayDashed: false,
  topFade: 0.18,
  bottomFade: 0.22,
  markerStyle: 'none',
  layoutStyle: 'classic',
  fontId: 'google_sans',
  titleScale: 1.0,
  letterSpacing: 0.22,
  uppercaseTitle: true,
  showTitle: true,
  showSubtitle: true,
  showDivider: true,
  showCoords: true,
  frame: 'instagram_post',
  width: 1080,
  height: 1350,
  marginPct: 0,
  marginColor: '#FFFFFF',
  borderStyle: 'none',
};

export const FEATURED_LOCATIONS = [
  { city: 'Paris', country: 'France', lat: 48.8566, lon: 2.3522, distance: 4200, zoom: 13 },
  { city: 'Tokyo', country: 'Japan', lat: 35.6762, lon: 139.6503, distance: 8000, zoom: 12 },
  { city: 'Venice', country: 'Italy', lat: 45.4408, lon: 12.3155, distance: 2200, zoom: 14 },
  { city: 'New York', country: 'United States', lat: 40.7306, lon: -73.9866, distance: 4800, zoom: 13 },
  { city: 'Amsterdam', country: 'Netherlands', lat: 52.3676, lon: 4.9041, distance: 3800, zoom: 13 },
  { city: 'San Francisco', country: 'United States', lat: 37.7749, lon: -122.4194, distance: 5000, zoom: 13 },
  { city: 'Barcelona', country: 'Spain', lat: 41.3874, lon: 2.1686, distance: 4600, zoom: 13 },
  { city: 'Kyoto', country: 'Japan', lat: 35.0116, lon: 135.7681, distance: 5200, zoom: 13 },
];
