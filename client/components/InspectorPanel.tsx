import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Compass,
  Frame as FrameIcon,
  Layers as LayersIcon,
  Loader2,
  MapPin,
  Minus,
  Palette,
  Plus,
  RotateCcw,
  Search,
  Shuffle,
  Type as TypeIcon,
  X,
} from 'lucide-react';
import { googleZoomToDistance } from '../lib/googleMapsStyle';
import {
  FEATURED_LOCATIONS,
  STUDIO_FONTS,
  type BorderStyle,
  type CoordsFormat,
  type FramePreset,
  type GeocodeItem,
  type GoogleMapType,
  type LayoutStyle,
  type MapSource,
  type MarkerStyle,
  type PosterConfig,
  type ThemeData,
} from '../types';

export type InspectorTab = 'location' | 'style' | 'layers' | 'type' | 'frame';

interface InspectorPanelProps {
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  config: PosterConfig;
  themes: ThemeData[];
  frames: FramePreset[];
  onUpdateConfig: (patch: Partial<PosterConfig>) => void;
  onUpdateColor: (key: keyof ThemeData, value: string) => void;
  onSelectTheme: (theme: ThemeData) => void;
  onSelectLocation: (
    lat: number,
    lon: number,
    city?: string,
    country?: string,
    distance?: number,
    zoom?: number
  ) => void;
  onAutoFillPlaceName: () => void;
  detectingName: boolean;
  mobileOpen?: boolean;
  mobileExpanded?: boolean;
  onSelectMobileTab?: (tab: InspectorTab) => void;
  onCloseMobile?: () => void;
  onToggleExpandMobile?: () => void;
}

const COLOR_FIELDS: Array<{ key: keyof ThemeData; label: string }> = [
  { key: 'bg', label: 'Canvas Background' },
  { key: 'text', label: 'Typography & Lines' },
  { key: 'gradient_color', label: 'Edge Fade Color' },
  { key: 'water', label: 'Water Bodies' },
  { key: 'parks', label: 'Parks & Green Space' },
  { key: 'road_motorway', label: 'Motorways' },
  { key: 'road_primary', label: 'Primary Roads' },
  { key: 'road_secondary', label: 'Secondary Roads' },
  { key: 'road_tertiary', label: 'Tertiary Roads' },
  { key: 'road_residential', label: 'Residential Streets' },
  { key: 'railway', label: 'Railways' },
];

const LAYOUT_OPTIONS: Array<{ id: LayoutStyle; label: string; desc: string }> = [
  { id: 'classic', label: 'Classic Fade', desc: 'Centered lockup over bottom fade' },
  { id: 'band', label: 'Gallery Band', desc: 'Solid editorial footer band' },
  { id: 'card', label: 'Floating Plaque', desc: 'Framed typography card' },
  { id: 'minimal', label: 'Swiss Left', desc: 'Minimal bottom-left alignment' },
  { id: 'none', label: 'Map Only', desc: 'Pure borderless cartography' },
];

const MARKER_OPTIONS: Array<{ id: MarkerStyle; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'dot', label: 'Dot' },
  { id: 'crosshair', label: 'Crosshair' },
  { id: 'pin', label: 'Pin' },
  { id: 'heart', label: 'Heart' },
];

const MAT_SWATCHES = ['#FFFFFF', '#F7F5F0', '#ECEBE6', '#18181B', '#0F172A'];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  activeTab,
  onChangeTab,
  config,
  themes,
  frames,
  onUpdateConfig,
  onUpdateColor,
  onSelectTheme,
  onSelectLocation,
  onAutoFillPlaceName,
  detectingName,
  mobileOpen = false,
  mobileExpanded = false,
  onSelectMobileTab,
  onCloseMobile,
  onToggleExpandMobile,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodeItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  // Close search dropdown on outside click
  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  // Debounced worldwide Nominatim + local city search
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const resp = await fetch(`/api/v1/geocode?q=${encodeURIComponent(q)}`, {
          signal: controller.signal,
        });
        if (resp.ok) {
          const data = (await resp.json()) as GeocodeItem[];
          setSearchResults(data);
          setSearchOpen(true);
        }
      } catch {
        // Ignore aborts
      } finally {
        setSearching(false);
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setGeoError('Browser geolocation is unavailable.');
      return;
    }
    setLocating(true);
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lon = Number(pos.coords.longitude.toFixed(5));
        try {
          const resp = await fetch(`/api/v1/reverse?lat=${lat}&lon=${lon}`);
          if (resp.ok) {
            const place = (await resp.json()) as { city: string; country: string };
            onSelectLocation(lat, lon, place.city, place.country, 4000);
          } else {
            onSelectLocation(lat, lon);
          }
        } catch {
          onSelectLocation(lat, lon);
        } finally {
          setLocating(false);
        }
      },
      () => {
        setGeoError('Location permission denied.');
        setLocating(false);
      },
      { timeout: 8000 }
    );
  };

  const handleRandomCity = () => {
    const candidates = FEATURED_LOCATIONS.filter(
      (c) => c.city.toLowerCase() !== config.displayCity.toLowerCase()
    );
    const pick = candidates[Math.floor(Math.random() * candidates.length)] ?? FEATURED_LOCATIONS[0];
    onSelectLocation(pick.lat, pick.lon, pick.city, pick.country, pick.distance, pick.zoom);
  };

  const resetPaletteToTheme = () => {
    const base = themes.find((t) => (t.id ?? t.name.toLowerCase()) === config.themeId);
    if (base) onSelectTheme(base);
  };

  const formatDist = (meters: number) =>
    meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`;

  const tabs: Array<{ id: InspectorTab; label: string; icon: React.ReactNode }> = [
    { id: 'location', label: 'Place', icon: <MapPin className="w-3.5 h-3.5" /> },
    { id: 'style', label: 'Style', icon: <Palette className="w-3.5 h-3.5" /> },
    { id: 'layers', label: 'Layers', icon: <LayersIcon className="w-3.5 h-3.5" /> },
    { id: 'type', label: 'Type', icon: <TypeIcon className="w-3.5 h-3.5" /> },
    { id: 'frame', label: 'Frame', icon: <FrameIcon className="w-3.5 h-3.5" /> },
  ];

  const activeTabMeta = tabs.find((t) => t.id === activeTab) ?? tabs[0];

  return (
    <aside className="order-2 lg:order-1 w-full lg:w-[376px] xl:w-[396px] shrink-0 bg-white border-t lg:border-t-0 lg:border-r border-neutral-200 flex flex-col lg:h-full overflow-hidden z-30 shadow-[0_-8px_24px_-10px_rgba(15,23,42,0.14)] lg:shadow-none">
      {/* Desktop Segmented Inspector Tabs */}
      <div className="hidden lg:block px-4 pt-3 pb-3 border-b border-neutral-200 bg-white">
        <div className="grid grid-cols-5 gap-1 p-1 bg-neutral-100 rounded-lg">
          {tabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTab(t.id)}
                className={`flex items-center justify-center gap-1 py-2 px-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Mobile Collapsible Drawer Header */}
      {mobileOpen && (
        <div className="lg:hidden flex items-center justify-between px-4 py-2 border-b border-neutral-200 bg-white shrink-0">
          <div className="flex items-center gap-2">
            <span className="text-neutral-700">{activeTabMeta.icon}</span>
            <span className="text-xs font-display font-semibold text-neutral-900">
              {activeTabMeta.label}
            </span>
          </div>
          <div className="flex items-center gap-1">
            {onToggleExpandMobile && (
              <button
                type="button"
                onClick={onToggleExpandMobile}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100 rounded-md transition-colors"
                aria-label={mobileExpanded ? 'Shrink panel' : 'Expand panel'}
              >
                {mobileExpanded ? (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" />
                    <span>Half</span>
                  </>
                ) : (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" />
                    <span>Expand</span>
                  </>
                )}
              </button>
            )}
            {onCloseMobile && (
              <button
                type="button"
                onClick={onCloseMobile}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-neutral-900 bg-neutral-100 hover:bg-neutral-200 rounded-md transition-colors"
                aria-label="Close inspector drawer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Done</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Scrollable Inspector Body (collapsible on mobile, always open on desktop) */}
      <div
        className={`${
          mobileOpen ? (mobileExpanded ? 'h-[66dvh]' : 'h-[42dvh]') : 'hidden'
        } lg:block lg:h-auto lg:flex-1 overflow-y-auto studio-scroll p-4 lg:p-5 space-y-5 lg:space-y-6`}
      >
        {/* ==================== LOCATION TAB ==================== */}
        {activeTab === 'location' && (
          <>
            <div ref={searchBoxRef} className="relative space-y-2">
              <label className="block text-xs font-semibold text-neutral-700">
                Search any location worldwide
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => searchResults.length > 0 && setSearchOpen(true)}
                  placeholder="City, neighborhood, landmark, or address…"
                  className="w-full pl-9 pr-9 py-2.5 text-sm bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 transition-all"
                />
                {searching && (
                  <Loader2 className="w-4 h-4 text-neutral-400 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
                )}
              </div>

              {searchOpen && searchResults.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-neutral-200 rounded-lg shadow-lg z-40 max-h-64 overflow-y-auto divide-y divide-neutral-100">
                  {searchResults.map((item, idx) => (
                    <button
                      key={`${item.lat}-${item.lon}-${idx}`}
                      type="button"
                      onClick={() => {
                        const defaultDist =
                          item.type === 'neighbourhood' || item.type === 'suburb'
                            ? 2200
                            : item.type === 'village' || item.type === 'town'
                              ? 3500
                              : 6500;
                        onSelectLocation(item.lat, item.lon, item.city, item.country, defaultDist);
                        setSearchQuery('');
                        setSearchOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-neutral-50 transition-colors flex flex-col gap-0.5"
                    >
                      <span className="text-sm font-medium text-neutral-900 truncate">
                        {item.city}
                        {item.country ? `, ${item.country}` : ''}
                      </span>
                      <span className="text-xs text-neutral-500 truncate">
                        {item.display_name}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleUseMyLocation}
                  disabled={locating}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-neutral-700 bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  {locating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Compass className="w-3.5 h-3.5" />
                  )}
                  My Location
                </button>
                <button
                  type="button"
                  onClick={handleRandomCity}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-neutral-700 bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  Random City
                </button>
              </div>
              {geoError && <p className="text-xs text-red-600">{geoError}</p>}
            </div>

            <hr className="border-neutral-100" />

            {/* Map Engine & Google Map Type */}
            <div className="space-y-3">
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-neutral-700">
                  Rendering Engine
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 bg-neutral-100 rounded-lg">
                  {(
                    [
                      { id: 'tiles', label: 'Fast Tiles' },
                      { id: 'google', label: 'Google Maps' },
                      { id: 'osm', label: 'OSM SVG' },
                    ] as Array<{ id: MapSource; label: string }>
                  ).map((eng) => (
                    <button
                      key={eng.id}
                      type="button"
                      onClick={() => onUpdateConfig({ mapSource: eng.id })}
                      className={`py-1.5 px-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        config.mapSource === eng.id
                          ? 'bg-white text-neutral-900 shadow-xs'
                          : 'text-neutral-600 hover:text-neutral-900'
                      }`}
                    >
                      {eng.label}
                    </button>
                  ))}
                </div>
              </div>

              {config.mapSource === 'google' && (
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-neutral-700">
                    Google Map Style
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        { id: 'roadmap', label: 'Roadmap' },
                        { id: 'satellite', label: 'Satellite' },
                        { id: 'terrain', label: 'Terrain' },
                        { id: 'hybrid', label: 'Hybrid' },
                      ] as Array<{ id: GoogleMapType; label: string }>
                    ).map((mt) => (
                      <button
                        key={mt.id}
                        type="button"
                        onClick={() => onUpdateConfig({ googleMapType: mt.id })}
                        className={`py-1.5 text-xs font-medium rounded-md border transition-colors ${
                          config.googleMapType === mt.id
                            ? 'bg-neutral-900 text-white border-neutral-900'
                            : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
                        }`}
                      >
                        {mt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <hr className="border-neutral-100" />

            {/* Map Zoom / Radius */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-neutral-700">
                  {config.mapSource !== 'osm' ? 'Map Zoom Level' : 'Map Zoom & Radius'}
                </label>
                <span className="text-xs font-mono-nums font-medium text-neutral-900">
                  {config.mapSource !== 'osm'
                    ? `Zoom ${config.zoom} · ~${formatDist(googleZoomToDistance(config.zoom, config.lat))}`
                    : formatDist(config.distance)}
                </span>
              </div>

              {config.mapSource !== 'osm' ? (
                <>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => onUpdateConfig({ zoom: Math.max(3, config.zoom - 1) })}
                      disabled={config.zoom <= 3}
                      className="p-2 border border-neutral-200 rounded-lg hover:bg-neutral-50 text-neutral-700 disabled:opacity-40"
                      title="Zoom out"
                      aria-label="Zoom out"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="range"
                      min={3}
                      max={19}
                      step={1}
                      value={config.zoom}
                      onChange={(e) => onUpdateConfig({ zoom: Number(e.target.value) })}
                      className="studio-slider flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => onUpdateConfig({ zoom: Math.min(19, config.zoom + 1) })}
                      disabled={config.zoom >= 19}
                      className="p-2 border border-neutral-200 rounded-lg hover:bg-neutral-50 text-neutral-700 disabled:opacity-40"
                      title="Zoom in"
                      aria-label="Zoom in"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { label: 'Street', zoom: 15 },
                      { label: 'District', zoom: 13 },
                      { label: 'City', zoom: 12 },
                      { label: 'Metro', zoom: 11 },
                    ].map((preset) => {
                      const active = config.zoom === preset.zoom;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => onUpdateConfig({ zoom: preset.zoom })}
                          className={`py-1.5 text-xs font-medium rounded-md border transition-colors ${
                            active
                              ? 'bg-neutral-900 text-white border-neutral-900'
                              : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          distance: Math.round(Math.min(30000, config.distance * 1.3)),
                        })
                      }
                      className="p-2 border border-neutral-200 rounded-lg hover:bg-neutral-50 text-neutral-700"
                      title="Zoom out"
                      aria-label="Zoom out"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="range"
                      min={500}
                      max={30000}
                      step={250}
                      value={config.distance}
                      onChange={(e) => onUpdateConfig({ distance: Number(e.target.value) })}
                      className="studio-slider flex-1"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          distance: Math.round(Math.max(500, config.distance * 0.75)),
                        })
                      }
                      className="p-2 border border-neutral-200 rounded-lg hover:bg-neutral-50 text-neutral-700"
                      title="Zoom in"
                      aria-label="Zoom in"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { label: 'Street', dist: 1500 },
                      { label: 'District', dist: 4000 },
                      { label: 'City', dist: 8500 },
                      { label: 'Metro', dist: 18000 },
                    ].map((preset) => {
                      const active = Math.abs(config.distance - preset.dist) < 400;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => onUpdateConfig({ distance: preset.dist })}
                          className={`py-1.5 text-xs font-medium rounded-md border transition-colors ${
                            active
                              ? 'bg-neutral-900 text-white border-neutral-900'
                              : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <hr className="border-neutral-100" />

            {/* Exact Coordinates */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-neutral-700">
                  Exact Coordinates
                </label>
                <button
                  type="button"
                  onClick={onAutoFillPlaceName}
                  disabled={detectingName}
                  className="text-xs font-medium text-[#1D4ED8] hover:underline disabled:opacity-50"
                >
                  {detectingName ? 'Detecting…' : 'Sync place name'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="block text-[11px] text-neutral-500 mb-1">Latitude</span>
                  <input
                    type="number"
                    step="0.001"
                    min={-85}
                    max={85}
                    value={config.lat}
                    onChange={(e) => {
                      const v = Number.parseFloat(e.target.value);
                      if (Number.isFinite(v)) {
                        onUpdateConfig({ lat: Math.max(-85, Math.min(85, v)) });
                      }
                    }}
                    className="w-full px-3 py-2 text-xs font-mono-nums bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <span className="block text-[11px] text-neutral-500 mb-1">Longitude</span>
                  <input
                    type="number"
                    step="0.001"
                    min={-180}
                    max={180}
                    value={config.lon}
                    onChange={(e) => {
                      const v = Number.parseFloat(e.target.value);
                      if (Number.isFinite(v)) {
                        onUpdateConfig({ lon: Math.max(-180, Math.min(180, v)) });
                      }
                    }}
                    className="w-full px-3 py-2 text-xs font-mono-nums bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                  />
                </div>
              </div>
            </div>

            <hr className="border-neutral-100" />

            {/* Quick Featured Places */}
            <div className="space-y-2.5">
              <span className="block text-xs font-semibold text-neutral-700">
                Featured Locations
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {FEATURED_LOCATIONS.map((loc) => {
                  const isCurrent =
                    Math.abs(config.lat - loc.lat) < 0.05 &&
                    Math.abs(config.lon - loc.lon) < 0.05;
                  return (
                    <button
                      key={loc.city}
                      type="button"
                      onClick={() =>
                        onSelectLocation(
                          loc.lat,
                          loc.lon,
                          loc.city,
                          loc.country,
                          loc.distance,
                          loc.zoom
                        )
                      }
                      className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors ${
                        isCurrent
                          ? 'border-neutral-900 bg-neutral-900 text-white'
                          : 'border-neutral-200 bg-white hover:bg-neutral-50 text-neutral-800'
                      }`}
                    >
                      <div className="font-medium truncate">{loc.city}</div>
                      <div
                        className={`text-[11px] truncate ${
                          isCurrent ? 'text-neutral-300' : 'text-neutral-500'
                        }`}
                      >
                        {loc.country}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* ==================== STYLE & COLORS TAB ==================== */}
        {activeTab === 'style' && (
          <>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-neutral-700">
                  Color Themes ({themes.length})
                </span>
                <button
                  type="button"
                  onClick={resetPaletteToTheme}
                  className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset colors
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {themes.map((theme) => {
                  const id = theme.id ?? theme.name.toLowerCase().replace(/\s+/g, '_');
                  const active = config.themeId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onSelectTheme(theme)}
                      className={`text-left p-2.5 rounded-lg border transition-all ${
                        active
                          ? 'border-[#1D4ED8] ring-2 ring-[#1D4ED8]/15 bg-neutral-50/70'
                          : 'border-neutral-200 hover:border-neutral-300 bg-white'
                      }`}
                    >
                      <div className="flex h-4 w-full rounded overflow-hidden border border-black/10 mb-2">
                        <span className="flex-1" style={{ backgroundColor: theme.bg }} />
                        <span className="flex-1" style={{ backgroundColor: theme.road_motorway }} />
                        <span className="flex-1" style={{ backgroundColor: theme.water }} />
                        <span className="flex-1" style={{ backgroundColor: theme.parks }} />
                        <span className="flex-1" style={{ backgroundColor: theme.text }} />
                      </div>
                      <div className="text-xs font-medium text-neutral-900 truncate">
                        {theme.name}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <hr className="border-neutral-100" />

            {/* Full Custom Color Palette Overrides */}
            <div className="space-y-3">
              <div>
                <span className="block text-xs font-semibold text-neutral-700">
                  Custom Palette Editor
                </span>
                <span className="block text-xs text-neutral-500 mt-0.5">
                  Override any map element color live
                </span>
              </div>

              <div className="space-y-2">
                {COLOR_FIELDS.map(({ key, label }) => {
                  const val =
                    (config.colors[key] as string) ||
                    (key === 'railway' ? config.colors.road_default : '#000000');
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-3 py-1"
                    >
                      <span className="text-xs text-neutral-700">{label}</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={val}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (/^#[0-9a-fA-F]{0,6}$/.test(v)) {
                              onUpdateColor(key, v);
                            }
                          }}
                          className="w-[74px] px-2 py-1 text-[11px] font-mono-nums uppercase bg-neutral-50 border border-neutral-200 rounded text-neutral-800 focus:outline-none focus:border-[#1D4ED8]"
                        />
                        <label className="relative w-7 h-7 rounded-md border border-neutral-300 overflow-hidden cursor-pointer shrink-0">
                          <input
                            type="color"
                            value={/^#[0-9a-fA-F]{6}$/.test(val) ? val : '#000000'}
                            onChange={(e) => onUpdateColor(key, e.target.value.toUpperCase())}
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                          />
                          <span
                            className="block w-full h-full"
                            style={{ backgroundColor: val }}
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* ==================== LAYERS TAB ==================== */}
        {activeTab === 'layers' && (
          <>
            <div className="space-y-2.5">
              <span className="block text-xs font-semibold text-neutral-700">
                Cartographic Layers
              </span>
              {[
                { key: 'includeRoads' as const, label: 'Roads & Highways', desc: 'Motorways to residential streets' },
                { key: 'includeWater' as const, label: 'Water Bodies', desc: 'Rivers, canals, lakes, and bays' },
                { key: 'includeParks' as const, label: 'Parks & Green Space', desc: 'Public parks and lawns' },
                { key: 'includeRailways' as const, label: 'Railways & Transit', desc: 'Rail, metro, and tram lines' },
              ].map((item) => {
                const checked = config[item.key];
                return (
                  <label
                    key={item.key}
                    className="flex items-center justify-between gap-3 py-2 cursor-pointer"
                  >
                    <div>
                      <div className="text-xs font-medium text-neutral-900">{item.label}</div>
                      <div className="text-[11px] text-neutral-500">{item.desc}</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      onClick={() => onUpdateConfig({ [item.key]: !checked })}
                      className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
                        checked ? 'bg-neutral-900' : 'bg-neutral-200'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                          checked ? 'translate-x-4.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </label>
                );
              })}
              {config.mapSource === 'tiles' && (
                <label className="flex items-center justify-between gap-3 py-2 cursor-pointer">
                  <div>
                    <div className="text-xs font-medium text-neutral-900">Building Footprints</div>
                    <div className="text-[11px] text-neutral-500">
                      Subtle architectural city blocks at street zoom
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={config.includeBuildings}
                    onClick={() => onUpdateConfig({ includeBuildings: !config.includeBuildings })}
                    className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
                      config.includeBuildings ? 'bg-neutral-900' : 'bg-neutral-200'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                        config.includeBuildings ? 'translate-x-4.5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </label>
              )}
              {config.mapSource !== 'osm' && (
                <label className="flex items-center justify-between gap-3 py-2 cursor-pointer">
                  <div>
                    <div className="text-xs font-medium text-neutral-900">Street & Place Labels</div>
                    <div className="text-[11px] text-neutral-500">
                      Show neighborhood and road names on map
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={config.showMapLabels}
                    onClick={() => onUpdateConfig({ showMapLabels: !config.showMapLabels })}
                    className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
                      config.showMapLabels ? 'bg-neutral-900' : 'bg-neutral-200'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                        config.showMapLabels ? 'translate-x-4.5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </label>
              )}
            </div>

            <hr className="border-neutral-100" />

            {/* Stroke & Railway Style */}
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-neutral-700">Road Line Weight</span>
                  <span className="text-xs font-mono-nums text-neutral-700">
                    {config.roadWeight.toFixed(1)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.4}
                  max={2.4}
                  step={0.1}
                  value={config.roadWeight}
                  onChange={(e) => onUpdateConfig({ roadWeight: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              <label className="flex items-center justify-between py-1 cursor-pointer">
                <span className="text-xs font-medium text-neutral-800">Dashed Railway Lines</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.railwayDashed}
                  onClick={() => onUpdateConfig({ railwayDashed: !config.railwayDashed })}
                  className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
                    config.railwayDashed ? 'bg-neutral-900' : 'bg-neutral-200'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                      config.railwayDashed ? 'translate-x-4.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </label>
            </div>

            <hr className="border-neutral-100" />

            {/* Edge Fade Gradients */}
            <div className="space-y-4">
              <span className="block text-xs font-semibold text-neutral-700">
                Edge Fade Gradients
              </span>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-neutral-600">Top Fade</span>
                  <span className="text-xs font-mono-nums text-neutral-700">
                    {Math.round(config.topFade * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.35}
                  step={0.01}
                  value={config.topFade}
                  onChange={(e) => onUpdateConfig({ topFade: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-neutral-600">Bottom Fade</span>
                  <span className="text-xs font-mono-nums text-neutral-700">
                    {Math.round(config.bottomFade * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.42}
                  step={0.01}
                  value={config.bottomFade}
                  onChange={(e) => onUpdateConfig({ bottomFade: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
            </div>

            <hr className="border-neutral-100" />

            {/* Center Location Marker */}
            <div className="space-y-2.5">
              <span className="block text-xs font-semibold text-neutral-700">
                Center Location Marker
              </span>
              <div className="grid grid-cols-5 gap-1.5">
                {MARKER_OPTIONS.map((m) => {
                  const active = config.markerStyle === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onUpdateConfig({ markerStyle: m.id })}
                      className={`py-2 text-xs font-medium rounded-md border transition-colors ${
                        active
                          ? 'bg-neutral-900 text-white border-neutral-900'
                          : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* ==================== TYPOGRAPHY & LAYOUT TAB ==================== */}
        {activeTab === 'type' && (
          <>
            <div className="space-y-2.5">
              <span className="block text-xs font-semibold text-neutral-700">Poster Layout</span>
              <div className="grid grid-cols-1 gap-1.5">
                {LAYOUT_OPTIONS.map((opt) => {
                  const active = config.layoutStyle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateConfig({ layoutStyle: opt.id })}
                      className={`text-left px-3 py-2 rounded-lg border transition-colors flex items-center justify-between ${
                        active
                          ? 'border-neutral-900 bg-neutral-900 text-white'
                          : 'border-neutral-200 bg-white hover:bg-neutral-50 text-neutral-900'
                      }`}
                    >
                      <span className="text-xs font-medium">{opt.label}</span>
                      <span
                        className={`text-[11px] ${
                          active ? 'text-neutral-300' : 'text-neutral-500'
                        }`}
                      >
                        {opt.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <hr className="border-neutral-100" />

            {/* Labels */}
            <div className="space-y-3">
              <span className="block text-xs font-semibold text-neutral-700">Poster Text</span>
              <div>
                <label className="block text-[11px] text-neutral-500 mb-1">Title (City)</label>
                <input
                  type="text"
                  value={config.displayCity}
                  onChange={(e) => onUpdateConfig({ displayCity: e.target.value })}
                  placeholder="Paris"
                  className="w-full px-3 py-2 text-sm bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-neutral-500 mb-1">
                  Subtitle (Country or Region)
                </label>
                <input
                  type="text"
                  value={config.displayCountry}
                  onChange={(e) => onUpdateConfig({ displayCountry: e.target.value })}
                  placeholder="France"
                  className="w-full px-3 py-2 text-sm bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-neutral-500 mb-1">
                  Custom Tagline or Date (optional)
                </label>
                <input
                  type="text"
                  value={config.customTagline}
                  onChange={(e) => onUpdateConfig({ customTagline: e.target.value })}
                  placeholder="e.g. Est. 2024 or Where We Met"
                  className="w-full px-3 py-2 text-sm bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                />
              </div>
            </div>

            <hr className="border-neutral-100" />

            {/* Font Family & Sizing */}
            <div className="space-y-3">
              <span className="block text-xs font-semibold text-neutral-700">Font Family</span>
              <div className="grid grid-cols-2 gap-1.5">
                {STUDIO_FONTS.map((f) => {
                  const active = config.fontId === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onUpdateConfig({ fontId: f.id })}
                      className={`text-left px-3 py-2 rounded-lg border transition-colors ${
                        active
                          ? 'border-neutral-900 bg-neutral-900 text-white'
                          : 'border-neutral-200 bg-white hover:bg-neutral-50 text-neutral-900'
                      }`}
                    >
                      <div className="text-xs font-medium truncate" style={{ fontFamily: f.cssFamily }}>
                        {f.label}
                      </div>
                      <div
                        className={`text-[10px] ${
                          active ? 'text-neutral-300' : 'text-neutral-500'
                        }`}
                      >
                        {f.category}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-neutral-600">Title Scale</span>
                  <span className="text-xs font-mono-nums text-neutral-700">
                    {Math.round(config.titleScale * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={1.6}
                  step={0.05}
                  value={config.titleScale}
                  onChange={(e) => onUpdateConfig({ titleScale: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-neutral-600">Letter Spacing</span>
                  <span className="text-xs font-mono-nums text-neutral-700">
                    {config.letterSpacing.toFixed(2)}em
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.45}
                  step={0.01}
                  value={config.letterSpacing}
                  onChange={(e) => onUpdateConfig({ letterSpacing: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
            </div>

            <hr className="border-neutral-100" />

            {/* Coordinates & Element Toggles */}
            <div className="space-y-3">
              <span className="block text-xs font-semibold text-neutral-700">
                Coordinates Format
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    { id: 'decimal', label: 'Decimal' },
                    { id: 'dms', label: 'DMS' },
                    { id: 'plain', label: 'Plain' },
                    { id: 'custom', label: 'Custom' },
                  ] as Array<{ id: CoordsFormat; label: string }>
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => onUpdateConfig({ coordsFormat: fmt.id })}
                    className={`py-1.5 text-xs font-medium rounded-md border transition-colors ${
                      config.coordsFormat === fmt.id
                        ? 'bg-neutral-900 text-white border-neutral-900'
                        : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>
              {config.coordsFormat === 'custom' && (
                <input
                  type="text"
                  value={config.customCoordsText}
                  onChange={(e) => onUpdateConfig({ customCoordsText: e.target.value })}
                  placeholder="Enter custom bottom line…"
                  className="w-full px-3 py-2 text-xs bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                />
              )}

              <div className="grid grid-cols-2 gap-2 pt-1">
                {[
                  { key: 'showTitle' as const, label: 'Show Title' },
                  { key: 'showSubtitle' as const, label: 'Show Subtitle' },
                  { key: 'showDivider' as const, label: 'Show Divider' },
                  { key: 'showCoords' as const, label: 'Show Coords' },
                  { key: 'uppercaseTitle' as const, label: 'Uppercase Title' },
                ].map((toggle) => (
                  <label
                    key={toggle.key}
                    className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer select-none py-1"
                  >
                    <input
                      type="checkbox"
                      checked={config[toggle.key]}
                      onChange={(e) => onUpdateConfig({ [toggle.key]: e.target.checked })}
                      className="rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                    />
                    <span>{toggle.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </>
        )}

        {/* ==================== FRAME & MAT TAB ==================== */}
        {activeTab === 'frame' && (
          <>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-neutral-700">Size Presets</span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig({
                      frame: 'custom',
                      width: config.height,
                      height: config.width,
                    })
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600 hover:text-neutral-900"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  Swap Orientation
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {frames.map((preset) => {
                  const active =
                    config.frame === preset.name &&
                    config.width === preset.width &&
                    config.height === preset.height;
                  return (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          frame: preset.name,
                          width: preset.width,
                          height: preset.height,
                        })
                      }
                      className={`text-left px-3 py-2.5 rounded-lg border transition-colors flex items-center justify-between ${
                        active
                          ? 'border-neutral-900 bg-neutral-900 text-white'
                          : 'border-neutral-200 bg-white hover:bg-neutral-50 text-neutral-900'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-medium">{preset.label}</div>
                        <div
                          className={`text-[11px] ${
                            active ? 'text-neutral-300' : 'text-neutral-500'
                          }`}
                        >
                          {preset.description}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-mono-nums shrink-0 ${
                          active ? 'text-neutral-200' : 'text-neutral-500'
                        }`}
                      >
                        {preset.width}×{preset.height}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <hr className="border-neutral-100" />

            {/* Custom Pixel Dimensions */}
            <div className="space-y-2.5">
              <span className="block text-xs font-semibold text-neutral-700">
                Custom Dimensions (px)
              </span>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="block text-[11px] text-neutral-500 mb-1">Width</span>
                  <input
                    type="number"
                    min={400}
                    max={6000}
                    step={20}
                    value={config.width}
                    onChange={(e) => {
                      const v = Number.parseInt(e.target.value, 10);
                      if (Number.isFinite(v) && v >= 200) {
                        onUpdateConfig({ frame: 'custom', width: Math.min(6000, v) });
                      }
                    }}
                    className="w-full px-3 py-2 text-xs font-mono-nums bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <span className="block text-[11px] text-neutral-500 mb-1">Height</span>
                  <input
                    type="number"
                    min={400}
                    max={6000}
                    step={20}
                    value={config.height}
                    onChange={(e) => {
                      const v = Number.parseInt(e.target.value, 10);
                      if (Number.isFinite(v) && v >= 200) {
                        onUpdateConfig({ frame: 'custom', height: Math.min(6000, v) });
                      }
                    }}
                    className="w-full px-3 py-2 text-xs font-mono-nums bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                  />
                </div>
              </div>
            </div>

            <hr className="border-neutral-100" />

            {/* Mat Margin & Inner Border */}
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-neutral-700">Gallery Mat Margin</span>
                  <span className="text-xs font-mono-nums text-neutral-700">
                    {Math.round(config.marginPct * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.12}
                  step={0.01}
                  value={config.marginPct}
                  onChange={(e) => onUpdateConfig({ marginPct: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              {config.marginPct > 0 && (
                <div className="space-y-2">
                  <span className="block text-xs text-neutral-600">Mat Paper Color</span>
                  <div className="flex items-center gap-2">
                    {MAT_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => onUpdateConfig({ marginColor: hex })}
                        className={`w-7 h-7 rounded-md border transition-transform ${
                          config.marginColor.toLowerCase() === hex.toLowerCase()
                            ? 'ring-2 ring-[#1D4ED8] ring-offset-1 scale-105'
                            : 'border-neutral-300'
                        }`}
                        style={{ backgroundColor: hex }}
                        aria-label={`Mat color ${hex}`}
                      />
                    ))}
                    <label className="relative w-7 h-7 rounded-md border border-neutral-300 overflow-hidden cursor-pointer">
                      <input
                        type="color"
                        value={config.marginColor}
                        onChange={(e) => onUpdateConfig({ marginColor: e.target.value.toUpperCase() })}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                      <span
                        className="block w-full h-full"
                        style={{ backgroundColor: config.marginColor }}
                      />
                    </label>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-neutral-700">
                  Architectural Border
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'none', label: 'None' },
                      { id: 'thin', label: 'Thin Line' },
                      { id: 'double', label: 'Double' },
                    ] as Array<{ id: BorderStyle; label: string }>
                  ).map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => onUpdateConfig({ borderStyle: b.id })}
                      className={`py-2 text-xs font-medium rounded-md border transition-colors ${
                        config.borderStyle === b.id
                          ? 'bg-neutral-900 text-white border-neutral-900'
                          : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Mobile Bottom Dock (always accessible beneath live poster/map) */}
      <nav
        aria-label="Poster customization tools"
        className="lg:hidden grid grid-cols-5 bg-white border-t border-neutral-200 pb-safe shrink-0"
      >
        {tabs.map((t) => {
          const isOpenActive = mobileOpen && activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => (onSelectMobileTab ? onSelectMobileTab(t.id) : onChangeTab(t.id))}
              className={`relative flex flex-col items-center justify-center gap-1 py-2.5 px-1 text-[11px] font-medium transition-colors ${
                isOpenActive ? 'text-neutral-950 bg-neutral-50' : 'text-neutral-500 active:bg-neutral-50'
              }`}
            >
              {isOpenActive && (
                <span className="absolute top-0 inset-x-3 h-0.5 bg-neutral-900 rounded-b-full" />
              )}
              <span className={isOpenActive ? 'text-neutral-950' : 'text-neutral-500'}>
                {t.icon}
              </span>
              <span className="leading-none">{t.label}</span>
            </button>
          );
        })}
      </nav>
    </aside>
  );
};
