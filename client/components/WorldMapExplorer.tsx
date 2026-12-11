import React, { useEffect, useRef, useState } from 'react';
import {
  Map as GoogleMap,
  useMap,
  type MapCameraChangedEvent,
  type MapMouseEvent,
} from '@vis.gl/react-google-maps';
import { ArrowLeft, Crosshair, Loader2, MapPin, Minus, Plus } from 'lucide-react';
import { GMP_ATTRIBUTION_ID, googleZoomToDistance } from '../lib/googleMapsStyle';
import type { GoogleMapType, PosterConfig } from '../types';

interface WorldMapExplorerProps {
  config: PosterConfig;
  onSelectLocation: (lat: number, lon: number) => void;
  onChangeZoom: (zoom: number) => void;
  onUpdateCamera: (lat: number, lon: number, zoom?: number) => void;
  onAutoFillPlaceName: () => void;
  detectingName: boolean;
  onBackToPoster: () => void;
}

const EXPLORER_MAP_ID = 'world-explorer-google-map';

const BASEMAP_OPTIONS: Array<{ id: GoogleMapType; label: string }> = [
  { id: 'roadmap', label: 'Roadmap' },
  { id: 'satellite', label: 'Satellite' },
  { id: 'terrain', label: 'Terrain' },
  { id: 'hybrid', label: 'Hybrid' },
];

function computePosterBoundsLiteral(
  lat: number,
  lon: number,
  zoom: number,
  width: number,
  height: number
): google.maps.LatLngBoundsLiteral {
  const metersPerDeg = 111320.0;
  const cosLat = Math.max(Math.abs(Math.cos((lat * Math.PI) / 180)), 0.01);
  const aspect = width / Math.max(1, height);

  // Calibrated to the 640px Maps Static API base viewport
  const metersPerPx = (156543.03392 * cosLat) / Math.pow(2, Math.max(1, Math.min(20, zoom)));
  const staticW = aspect >= 1 ? 640 : 640 * aspect;
  const staticH = aspect >= 1 ? 640 / aspect : 640;

  const halfWidthMeters = (staticW / 2) * metersPerPx;
  const halfHeightMeters = (staticH / 2) * metersPerPx;

  const latDelta = halfHeightMeters / metersPerDeg;
  const lonDelta = halfWidthMeters / (metersPerDeg * cosLat);

  return {
    south: Math.max(-85, lat - latDelta),
    north: Math.min(85, lat + latDelta),
    west: lon - lonDelta,
    east: lon + lonDelta,
  };
}

/**
 * Imperatively manages the Google Maps poster-frame Rectangle and center marker
 * via useRef so overlays never duplicate or leak across re-renders.
 */
const PosterCropOverlay: React.FC<{ config: PosterConfig }> = ({ config }) => {
  const map = useMap(EXPLORER_MAP_ID);
  const rectRef = useRef<google.maps.Rectangle | null>(null);
  const dotRef = useRef<google.maps.Circle | null>(null);

  useEffect(() => {
    if (!map) return;

    const bounds = computePosterBoundsLiteral(
      config.lat,
      config.lon,
      config.zoom,
      config.width,
      config.height
    );
    const radiusMeters = Math.max(40, googleZoomToDistance(config.zoom, config.lat) * 0.035);

    if (!rectRef.current) {
      rectRef.current = new google.maps.Rectangle({
        map,
        bounds,
        strokeColor: '#1D4ED8',
        strokeOpacity: 0.9,
        strokeWeight: 2,
        fillColor: '#1D4ED8',
        fillOpacity: 0.1,
        clickable: false,
      });
    } else {
      rectRef.current.setBounds(bounds);
      if (rectRef.current.getMap() !== map) {
        rectRef.current.setMap(map);
      }
    }

    if (!dotRef.current) {
      dotRef.current = new google.maps.Circle({
        map,
        center: { lat: config.lat, lng: config.lon },
        radius: radiusMeters,
        strokeColor: '#FFFFFF',
        strokeWeight: 2,
        fillColor: '#1D4ED8',
        fillOpacity: 1,
        clickable: false,
      });
    } else {
      dotRef.current.setCenter({ lat: config.lat, lng: config.lon });
      dotRef.current.setRadius(radiusMeters);
      if (dotRef.current.getMap() !== map) {
        dotRef.current.setMap(map);
      }
    }
  }, [map, config.lat, config.lon, config.zoom, config.width, config.height]);

  useEffect(() => {
    return () => {
      rectRef.current?.setMap(null);
      rectRef.current = null;
      dotRef.current?.setMap(null);
      dotRef.current = null;
    };
  }, []);

  return null;
};

const ExplorerZoomControls: React.FC<{
  config: PosterConfig;
  onZoomStep: (delta: number) => void;
  onRecenter: () => void;
}> = ({ config, onZoomStep, onRecenter }) => {
  return (
    <div className="absolute right-3 top-3 sm:right-4 sm:top-4 z-20 flex flex-col bg-white border border-neutral-200 rounded-lg shadow-sm overflow-hidden">
      <button
        type="button"
        onClick={() => onZoomStep(1)}
        disabled={config.zoom >= 19}
        className="p-2.5 text-neutral-700 hover:bg-neutral-50 border-b border-neutral-200 disabled:opacity-40"
        aria-label="Zoom in"
      >
        <Plus className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => onZoomStep(-1)}
        disabled={config.zoom <= 3}
        className="p-2.5 text-neutral-700 hover:bg-neutral-50 border-b border-neutral-200 disabled:opacity-40"
        aria-label="Zoom out"
      >
        <Minus className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onRecenter}
        className="p-2.5 text-neutral-700 hover:bg-neutral-50"
        title="Re-center on poster frame"
        aria-label="Re-center"
      >
        <Crosshair className="w-4 h-4" />
      </button>
    </div>
  );
};

export const WorldMapExplorer: React.FC<WorldMapExplorerProps> = ({
  config,
  onSelectLocation,
  onChangeZoom,
  onUpdateCamera,
  onAutoFillPlaceName,
  detectingName,
  onBackToPoster,
}) => {
  const [mapType, setMapType] = useState<GoogleMapType>('roadmap');
  const [viewCenter, setViewCenter] = useState({ lat: config.lat, lng: config.lon });
  const [viewZoom, setViewZoom] = useState(Math.max(2, config.zoom - 1));

  // Track the last camera values pushed from this explorer to avoid feedback loops
  const lastEmittedRef = useRef({
    lat: config.lat,
    lon: config.lon,
    zoom: config.zoom,
  });

  // Sync explorer camera ONLY when config changes externally (e.g. place search, featured city, inspector slider)
  useEffect(() => {
    const latChanged = Math.abs(lastEmittedRef.current.lat - config.lat) > 0.0001;
    const lonChanged = Math.abs(lastEmittedRef.current.lon - config.lon) > 0.0001;
    const zoomChanged = lastEmittedRef.current.zoom !== config.zoom;

    if (latChanged || lonChanged) {
      setViewCenter({ lat: config.lat, lng: config.lon });
      lastEmittedRef.current.lat = config.lat;
      lastEmittedRef.current.lon = config.lon;
    }
    if (zoomChanged) {
      setViewZoom(Math.max(2, config.zoom - 1));
      lastEmittedRef.current.zoom = config.zoom;
    }
  }, [config.lat, config.lon, config.zoom]);

  const handleMapClick = (ev: MapMouseEvent) => {
    const ll = ev.detail.latLng;
    if (!ll) return;
    const nextLat = Number(ll.lat.toFixed(5));
    const nextLon = Number(ll.lng.toFixed(5));
    setViewCenter({ lat: nextLat, lng: nextLon });
    lastEmittedRef.current.lat = nextLat;
    lastEmittedRef.current.lon = nextLon;
    onSelectLocation(nextLat, nextLon);
  };

  const handleCameraChanged = (ev: MapCameraChangedEvent) => {
    const { center, zoom } = ev.detail;
    if (!center) return;

    setViewCenter(center);
    if (typeof zoom === 'number') {
      setViewZoom(zoom);
    }

    const nextLat = Number(center.lat.toFixed(5));
    const nextLon = Number(center.lng.toFixed(5));
    const nextPosterZoom =
      typeof zoom === 'number'
        ? Math.max(3, Math.min(19, Math.round(zoom) + 1))
        : lastEmittedRef.current.zoom;

    const moved =
      Math.abs(nextLat - lastEmittedRef.current.lat) > 0.00005 ||
      Math.abs(nextLon - lastEmittedRef.current.lon) > 0.00005 ||
      nextPosterZoom !== lastEmittedRef.current.zoom;

    if (moved) {
      lastEmittedRef.current = { lat: nextLat, lon: nextLon, zoom: nextPosterZoom };
      onUpdateCamera(nextLat, nextLon, nextPosterZoom);
    }
  };

  const handleZoomStep = (delta: number) => {
    const nextPosterZoom = Math.max(3, Math.min(19, config.zoom + delta));
    const nextExplorerZoom = Math.max(2, nextPosterZoom - 1);
    setViewZoom(nextExplorerZoom);
    lastEmittedRef.current.zoom = nextPosterZoom;
    onChangeZoom(nextPosterZoom);
  };

  const handleBackToPoster = () => {
    const lat = Number(viewCenter.lat.toFixed(5));
    const lon = Number(viewCenter.lng.toFixed(5));
    const posterZoom = Math.max(3, Math.min(19, Math.round(viewZoom) + 1));
    lastEmittedRef.current = { lat, lon, zoom: posterZoom };
    onUpdateCamera(lat, lon, posterZoom);
    onBackToPoster();
  };

  const formatDist = (meters: number) =>
    meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`;

  return (
    <div className="order-1 lg:order-2 flex flex-1 flex-col min-w-0 min-h-0 bg-[#F4F4F0] relative overflow-hidden">
      {/* Top Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 sm:px-6 py-2 sm:py-3 bg-white border-b border-neutral-200/80 z-20 shrink-0">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={handleBackToPoster}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-white bg-neutral-900 hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="sm:hidden">Preview</span>
            <span className="hidden sm:inline">Show Poster Preview</span>
          </button>
          <span className="text-xs text-neutral-500 hidden xl:inline truncate">
            Pan, zoom, or click anywhere to position your poster frame
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-0.5 p-0.5 bg-neutral-100 rounded-lg">
            {BASEMAP_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMapType(opt.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  mapType === opt.id
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center border border-neutral-200 rounded-lg bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => handleZoomStep(-1)}
              disabled={config.zoom <= 3}
              title="Widen poster area"
              className="p-1.5 sm:p-2 text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
              aria-label="Zoom poster out"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 sm:px-2.5 text-xs font-mono-nums text-neutral-800 border-x border-neutral-200 min-w-[58px] sm:min-w-[74px] text-center">
              <span className="sm:hidden">Z{config.zoom}</span>
              <span className="hidden sm:inline">Zoom {config.zoom}</span>
            </span>
            <button
              type="button"
              onClick={() => handleZoomStep(1)}
              disabled={config.zoom >= 19}
              title="Narrow poster area"
              className="p-1.5 sm:p-2 text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
              aria-label="Zoom poster in"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={onAutoFillPlaceName}
            disabled={detectingName}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 rounded-lg hover:bg-neutral-50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {detectingName ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <MapPin className="w-3.5 h-3.5" />
            )}
            <span className="sm:hidden">Detect</span>
            <span className="hidden sm:inline">Use Place Name</span>
          </button>
        </div>
      </div>

      {/* Interactive Google Maps World Explorer */}
      <div className="flex-1 relative min-h-0">
        {/* Mobile floating basemap switcher */}
        <div className="md:hidden absolute left-3 top-3 z-20 flex items-center gap-0.5 p-0.5 bg-white/95 backdrop-blur-sm border border-neutral-200 rounded-lg shadow-sm">
          {BASEMAP_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMapType(opt.id)}
              className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                mapType === opt.id
                  ? 'bg-neutral-900 text-white'
                  : 'text-neutral-600 active:bg-neutral-100'
              }`}
            >
              {opt.id === 'roadmap' ? 'Map' : opt.id === 'satellite' ? 'Sat' : opt.label}
            </button>
          ))}
        </div>

        <GoogleMap
          id={EXPLORER_MAP_ID}
          style={{ width: '100%', height: '100%' }}
          center={viewCenter}
          zoom={viewZoom}
          mapId={null}
          mapTypeId={mapType}
          disableDefaultUI={true}
          gestureHandling="greedy"
          clickableIcons={false}
          internalUsageAttributionIds={[GMP_ATTRIBUTION_ID]}
          onClick={handleMapClick}
          onCameraChanged={handleCameraChanged}
        />
        <PosterCropOverlay config={config} />
        <ExplorerZoomControls
          config={config}
          onZoomStep={handleZoomStep}
          onRecenter={() => {
            setViewCenter({ lat: config.lat, lng: config.lon });
            setViewZoom(Math.max(2, config.zoom - 1));
          }}
        />
      </div>

      {/* Bottom Coordinates Strip */}
      <div className="flex items-center justify-between gap-2 px-3 sm:px-6 py-1.5 sm:py-2.5 bg-white border-t border-neutral-200/80 text-[11px] sm:text-xs text-neutral-500 shrink-0">
        <div className="flex items-center gap-1.5 sm:gap-2 font-mono-nums truncate">
          <span>
            {config.lat.toFixed(4)}°, {config.lon.toFixed(4)}°
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Zoom {config.zoom} (~{formatDist(googleZoomToDistance(config.zoom, config.lat))})
          </span>
          <span className="hidden sm:inline" aria-hidden="true">
            ·
          </span>
          <span className="hidden sm:inline">Blue frame shows poster crop</span>
        </div>
      </div>
    </div>
  );
};
