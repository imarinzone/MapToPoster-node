import React, { useCallback, useEffect, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { Download } from 'lucide-react';
import { ExportModal } from './components/ExportModal';
import { InspectorPanel, type InspectorTab } from './components/InspectorPanel';
import { PosterStage } from './components/PosterStage';
import { ThemesGallery } from './components/ThemesGallery';
import { WorldMapExplorer } from './components/WorldMapExplorer';
import { distanceToGoogleZoom, googleZoomToDistance } from './lib/googleMapsStyle';
import {
  DEFAULT_THEME_COLORS,
  INITIAL_POSTER_CONFIG,
  type FramePreset,
  type PosterConfig,
  type ThemeData,
  type VectorMapData,
} from './types';

type AppView = 'studio' | 'map' | 'themes';

const STORAGE_KEY = 'maptoposter_studio_config_v3';
const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

function loadSavedConfig(): PosterConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_POSTER_CONFIG;
    const parsed = JSON.parse(raw) as Partial<PosterConfig>;
    return {
      ...INITIAL_POSTER_CONFIG,
      ...parsed,
      colors: {
        ...DEFAULT_THEME_COLORS,
        ...(parsed.colors ?? {}),
      },
    };
  } catch {
    return INITIAL_POSTER_CONFIG;
  }
}

export function App() {
  const [view, setView] = useState<AppView>('studio');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('location');
  const [config, setConfig] = useState<PosterConfig>(loadSavedConfig);
  const [themes, setThemes] = useState<ThemeData[]>([DEFAULT_THEME_COLORS]);
  const [frames, setFrames] = useState<FramePreset[]>([]);
  const [mapData, setMapData] = useState<VectorMapData | null>(null);
  const [loadingMap, setLoadingMap] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [detectingName, setDetectingName] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [fetchNonce, setFetchNonce] = useState(0);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileDrawerExpanded, setMobileDrawerExpanded] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  // Persist user customizations locally (lightly debounced so 60fps map panning stays smooth)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
      } catch {
        // Ignore storage quota errors
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [config]);

  // Load available themes and frame presets from backend
  useEffect(() => {
    Promise.all([
      fetch('/api/v1/themes').then((r) => (r.ok ? r.json() : [])),
      fetch('/api/v1/frames').then((r) => (r.ok ? r.json() : [])),
    ])
      .then(([themeList, frameList]) => {
        if (Array.isArray(themeList) && themeList.length > 0) {
          setThemes(themeList as ThemeData[]);
        }
        if (Array.isArray(frameList) && frameList.length > 0) {
          setFrames(frameList as FramePreset[]);
        }
      })
      .catch(() => {
        // Keep defaults
      });
  }, []);

  // Only fetch Overpass OSM vector geometry when user explicitly switches to OSM Vector mode
  useEffect(() => {
    if (config.mapSource !== 'osm') {
      abortRef.current?.abort();
      setLoadingMap(false);
      setMapError(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoadingMap(true);
      setMapError(null);

      try {
        const resp = await fetch('/api/v1/map-data', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lat: config.lat,
            lon: config.lon,
            distance: config.distance,
            include_roads: true,
            include_water: true,
            include_parks: true,
            include_railways: true,
          }),
          signal: controller.signal,
        });

        if (!resp.ok) {
          const body = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `Server error (${resp.status})`);
        }

        const data = (await resp.json()) as VectorMapData;
        setMapData(data);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setMapError((err as Error).message);
      } finally {
        if (!controller.signal.aborted) {
          setLoadingMap(false);
        }
      }
    }, 320);

    return () => {
      window.clearTimeout(timer);
    };
  }, [config.mapSource, config.lat, config.lon, config.distance, fetchNonce]);

  const updateConfig = useCallback((patch: Partial<PosterConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      if (patch.zoom !== undefined && patch.distance === undefined) {
        next.distance = Math.min(30000, Math.max(500, googleZoomToDistance(patch.zoom, next.lat)));
      } else if (patch.distance !== undefined && patch.zoom === undefined) {
        next.zoom = distanceToGoogleZoom(patch.distance, next.lat);
      }
      return next;
    });
  }, []);

  const updateColor = useCallback((key: keyof ThemeData, value: string) => {
    setConfig((prev) => ({
      ...prev,
      colors: {
        ...prev.colors,
        [key]: value,
      },
    }));
  }, []);

  const selectTheme = useCallback((theme: ThemeData) => {
    const id = theme.id ?? theme.name.toLowerCase().replace(/\s+/g, '_');
    setConfig((prev) => ({
      ...prev,
      themeId: id,
      colors: { ...theme, id },
    }));
  }, []);

  const selectLocation = useCallback(
    (
      lat: number,
      lon: number,
      city?: string,
      country?: string,
      distance?: number,
      zoom?: number
    ) => {
      setConfig((prev) => {
        const nextZoom =
          zoom !== undefined
            ? zoom
            : distance !== undefined
              ? distanceToGoogleZoom(distance, lat)
              : prev.zoom;
        const nextDistance =
          distance !== undefined
            ? distance
            : zoom !== undefined
              ? Math.min(30000, Math.max(500, googleZoomToDistance(zoom, lat)))
              : prev.distance;
        return {
          ...prev,
          lat,
          lon,
          zoom: nextZoom,
          distance: nextDistance,
          ...(city !== undefined ? { displayCity: city } : {}),
          ...(country !== undefined ? { displayCountry: country } : {}),
        };
      });
    },
    []
  );

  const updateCamera = useCallback((lat: number, lon: number, zoom?: number) => {
    setConfig((prev) => {
      const nextZoom = zoom !== undefined ? Math.max(3, Math.min(19, Math.round(zoom))) : prev.zoom;
      const nextDistance = Math.min(30000, Math.max(500, googleZoomToDistance(nextZoom, lat)));
      if (
        Math.abs(prev.lat - lat) < 0.00001 &&
        Math.abs(prev.lon - lon) < 0.00001 &&
        prev.zoom === nextZoom
      ) {
        return prev;
      }
      return {
        ...prev,
        lat,
        lon,
        zoom: nextZoom,
        distance: nextDistance,
      };
    });
  }, []);

  const handleAutoFillPlaceName = useCallback(async () => {
    setDetectingName(true);
    try {
      const resp = await fetch(`/api/v1/reverse?lat=${config.lat}&lon=${config.lon}`);
      if (resp.ok) {
        const data = (await resp.json()) as { city: string; country: string };
        setConfig((prev) => ({
          ...prev,
          displayCity: data.city || prev.displayCity,
          displayCountry: data.country || prev.displayCountry,
        }));
      }
    } catch {
      // Keep existing labels
    } finally {
      setDetectingName(false);
    }
  }, [config.lat, config.lon]);

  const handleSwitchView = useCallback((nextView: AppView) => {
    setView(nextView);
    setMobileDrawerOpen(false);
    setMobileDrawerExpanded(false);
  }, []);

  const handleSelectMobileTab = useCallback(
    (tab: InspectorTab) => {
      if (mobileDrawerOpen && inspectorTab === tab) {
        setMobileDrawerOpen(false);
        setMobileDrawerExpanded(false);
      } else {
        setInspectorTab(tab);
        setMobileDrawerOpen(true);
      }
    },
    [mobileDrawerOpen, inspectorTab]
  );

  return (
    <APIProvider apiKey={GOOGLE_MAPS_API_KEY} language="en" region="US">
      <div className="h-[100dvh] flex flex-col bg-[#F6F6F3] text-neutral-900 overflow-hidden">
        {/* Strict 3-Zone Top Bar Contract */}
        <header className="h-12 sm:h-14 shrink-0 bg-white border-b border-neutral-200 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-8 z-30">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => handleSwitchView('studio')}
            className="text-sm sm:text-base font-display font-bold tracking-tight text-neutral-900 whitespace-nowrap shrink-0 hover:opacity-80 transition-opacity"
          >
            MapToPoster
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="flex items-center gap-3 sm:gap-6 text-xs sm:text-sm font-medium">
            <button
              type="button"
              onClick={() => handleSwitchView('studio')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                view === 'studio'
                  ? 'border-neutral-900 text-neutral-900'
                  : 'border-transparent text-neutral-500 hover:text-neutral-900'
              }`}
            >
              Studio
            </button>
            <button
              type="button"
              onClick={() => handleSwitchView('map')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                view === 'map'
                  ? 'border-neutral-900 text-neutral-900'
                  : 'border-transparent text-neutral-500 hover:text-neutral-900'
              }`}
            >
              <span className="sm:hidden">Map</span>
              <span className="hidden sm:inline">World Map</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchView('themes')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                view === 'themes'
                  ? 'border-neutral-900 text-neutral-900'
                  : 'border-transparent text-neutral-500 hover:text-neutral-900'
              }`}
            >
              Themes
            </button>
            <a
              href="/swagger/"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent text-neutral-500 hover:text-neutral-900 transition-colors"
            >
              API Docs
            </a>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-1.5 sm:py-2 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="sm:hidden">Export</span>
            <span className="hidden sm:inline">Export Poster</span>
          </button>
        </header>

        {/* Main Content Area */}
        {view === 'themes' ? (
          <ThemesGallery
            themes={themes}
            config={config}
            mapData={mapData}
            onSelectThemeAndOpenStudio={(theme) => {
              selectTheme(theme);
              handleSwitchView('studio');
            }}
          />
        ) : (
          <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
            <InspectorPanel
              activeTab={inspectorTab}
              onChangeTab={setInspectorTab}
              config={config}
              themes={themes}
              frames={frames}
              onUpdateConfig={updateConfig}
              onUpdateColor={updateColor}
              onSelectTheme={selectTheme}
              onSelectLocation={selectLocation}
              onAutoFillPlaceName={handleAutoFillPlaceName}
              detectingName={detectingName}
              mobileOpen={mobileDrawerOpen}
              mobileExpanded={mobileDrawerExpanded}
              onSelectMobileTab={handleSelectMobileTab}
              onCloseMobile={() => {
                setMobileDrawerOpen(false);
                setMobileDrawerExpanded(false);
              }}
              onToggleExpandMobile={() => setMobileDrawerExpanded((prev) => !prev)}
            />

            {view === 'map' ? (
              <WorldMapExplorer
                config={config}
                onSelectLocation={(lat, lon) => updateCamera(lat, lon)}
                onChangeZoom={(zoom) => updateConfig({ zoom })}
                onUpdateCamera={updateCamera}
                onAutoFillPlaceName={handleAutoFillPlaceName}
                detectingName={detectingName}
                onBackToPoster={() => handleSwitchView('studio')}
              />
            ) : (
              <PosterStage
                config={config}
                mapData={mapData}
                loadingMap={loadingMap}
                mapError={mapError}
                onChangeLocation={(lat, lon) => updateCamera(lat, lon)}
                onChangeDistance={(distance) => updateConfig({ distance })}
                onChangeZoom={(zoom) => updateConfig({ zoom })}
                onUpdateCamera={updateCamera}
                onRetryFetch={() => setFetchNonce((n) => n + 1)}
                onAutoFillPlaceName={handleAutoFillPlaceName}
                detectingName={detectingName}
                onSwitchToWorldMap={() => handleSwitchView('map')}
              />
            )}
          </div>
        )}

        <ExportModal
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          config={config}
          themes={themes}
          mapData={mapData}
        />
      </div>
    </APIProvider>
  );
}

export default App;
