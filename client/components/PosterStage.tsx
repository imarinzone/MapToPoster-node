import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Map as GoogleMap, type MapCameraChangedEvent } from '@vis.gl/react-google-maps';
import { Map as MapLibreMap } from 'maplibre-gl';
import {
  Compass,
  Globe,
  Loader2,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  GMP_ATTRIBUTION_ID,
  configToGoogleMapStyles,
  googleZoomToDistance,
} from '../lib/googleMapsStyle';
import { buildMapLibreStyle, fromMapLibreZoom, toMapLibreZoom } from '../lib/mapLibreStyle';
import {
  createProjector,
  formatCoordinates,
  renderPosterToCanvas,
  type LiveTransform,
} from '../lib/posterCanvas';
import { STUDIO_FONTS, type PosterConfig, type VectorMapData } from '../types';

interface PosterStageProps {
  config: PosterConfig;
  mapData: VectorMapData | null;
  loadingMap: boolean;
  mapError: string | null;
  onChangeLocation: (lat: number, lon: number) => void;
  onChangeDistance: (distance: number) => void;
  onChangeZoom: (zoom: number) => void;
  onUpdateCamera: (lat: number, lon: number, zoom?: number) => void;
  onRetryFetch: () => void;
  onAutoFillPlaceName: () => void;
  detectingName: boolean;
  onSwitchToWorldMap: () => void;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(0,0,0,${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function adjustedFontSize(base: number, cityLen: number): number {
  if (cityLen > 10) {
    const factor = 10.0 / cityLen;
    return Math.max(base * factor, base * 0.28);
  }
  return base;
}

/**
 * Interactive 60fps WebGL MapLibre GL map powered by OpenFreeMap vector tiles.
 * Renders cleanly with zero embedded logos/watermarks inside the poster frame.
 */
const MapLibrePosterMap: React.FC<{
  config: PosterConfig;
  width: number;
  height: number;
  onUpdateCamera: (lat: number, lon: number, zoom?: number) => void;
}> = ({ config, width, height, onUpdateCamera }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const onUpdateCameraRef = useRef(onUpdateCamera);
  onUpdateCameraRef.current = onUpdateCamera;

  const lastEmittedRef = useRef({
    lat: config.lat,
    lon: config.lon,
    zoom: config.zoom,
  });

  const styleSpec = useMemo(
    () => buildMapLibreStyle(config),
    [
      config.colors,
      config.includeRoads,
      config.includeWater,
      config.includeParks,
      config.includeRailways,
      config.includeBuildings,
      config.showMapLabels,
      config.roadWeight,
      config.railwayDashed,
    ]
  );

  // Mount MapLibre GL once
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const map = new MapLibreMap({
      container: el,
      style: styleSpec,
      center: [config.lon, config.lat],
      zoom: toMapLibreZoom(config.zoom),
      attributionControl: false,
      fadeDuration: 0,
      dragRotate: false,
      pitchWithRotate: false,
      canvasContextAttributes: {
        preserveDrawingBuffer: true,
        antialias: true,
      },
    });
    map.touchZoomRotate.disableRotation();

    const syncFromMap = () => {
      const c = map.getCenter();
      const nextLat = Number(c.lat.toFixed(5));
      const nextLon = Number(c.lng.toFixed(5));
      const nextZoom = fromMapLibreZoom(map.getZoom());

      const moved =
        Math.abs(nextLat - lastEmittedRef.current.lat) > 0.00005 ||
        Math.abs(nextLon - lastEmittedRef.current.lon) > 0.00005 ||
        nextZoom !== lastEmittedRef.current.zoom;

      if (moved) {
        lastEmittedRef.current = { lat: nextLat, lon: nextLon, zoom: nextZoom };
        onUpdateCameraRef.current(nextLat, nextLon, nextZoom);
      }
    };

    map.on('move', syncFromMap);
    map.on('moveend', syncFromMap);

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update vector style live whenever colors, theme, or layers change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStyle(styleSpec);
  }, [styleSpec]);

  // Resize WebGL viewport cleanly when aspect ratio or layout changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.resize();
  }, [width, height]);

  // Sync external location or zoom changes (search, World Map, Inspector zoom buttons)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const latChanged = Math.abs(lastEmittedRef.current.lat - config.lat) > 0.0001;
    const lonChanged = Math.abs(lastEmittedRef.current.lon - config.lon) > 0.0001;
    const zoomChanged = lastEmittedRef.current.zoom !== config.zoom;

    if (latChanged || lonChanged || zoomChanged) {
      lastEmittedRef.current = { lat: config.lat, lon: config.lon, zoom: config.zoom };
      map.jumpTo({
        center: [config.lon, config.lat],
        zoom: toMapLibreZoom(config.zoom),
      });
    }
  }, [config.lat, config.lon, config.zoom]);

  return <div ref={hostRef} className="w-full h-full" />;
};

/**
 * Live WYSIWYG poster overlay (fades, marker, typography, borders) positioned over interactive maps.
 * Strictly pointer-events-none so dragging & zooming underneath works natively at 60fps.
 */
const LivePosterOverlay: React.FC<{
  config: PosterConfig;
  stageWidth: number;
  stageHeight: number;
  marginPx: number;
  fullBleedBottom: boolean;
}> = ({ config, stageWidth, stageHeight, marginPx, fullBleedBottom }) => {
  const innerW = Math.max(100, stageWidth - marginPx * 2);
  const innerH = Math.max(100, stageHeight - marginPx * 2);
  const mapH = config.layoutStyle === 'band' ? Math.round(innerH * 0.77) : innerH;
  const scale = stageWidth / 1080;
  const colors = config.colors;

  const fontMeta = STUDIO_FONTS.find((f) => f.id === config.fontId) ?? STUDIO_FONTS[0];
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

  const cityFontSize = adjustedFontSize(48 * scale * config.titleScale, Array.from(rawCity).length);
  const subFontSize = 20 * scale;
  const coordsFontSize = 15 * scale;

  const topFadeH = Math.round(mapH * Math.max(0, Math.min(0.4, config.topFade)));
  const bottomFadeH = Math.round(innerH * Math.max(0, Math.min(0.45, config.bottomFade)));
  const attrReservePx = fullBleedBottom ? 0 : Math.round(innerH * 0.044);

  const thinInset = marginPx > 0 ? marginPx : Math.round(18 * scale);
  const doubleInset1 = marginPx > 0 ? marginPx : Math.round(16 * scale);
  const doubleInset2 = doubleInset1 + Math.round(8 * scale);

  return (
    <>
      {/* Inner clipped overlay */}
      <div
        className="absolute pointer-events-none overflow-hidden"
        style={{
          left: marginPx,
          top: marginPx,
          width: innerW,
          height: innerH,
        }}
      >
        {/* Optional Center Marker */}
        {config.markerStyle !== 'none' && (
          <svg
            className="absolute left-0 top-0 pointer-events-none"
            width={innerW}
            height={mapH}
            viewBox={`0 0 ${innerW} ${mapH}`}
          >
            {config.markerStyle === 'dot' && (
              <>
                <circle
                  cx={innerW / 2}
                  cy={mapH / 2}
                  r={10 * scale}
                  fill={colors.bg}
                  stroke={colors.text}
                  strokeWidth={2.5 * scale}
                />
                <circle cx={innerW / 2} cy={mapH / 2} r={4 * scale} fill={colors.text} />
              </>
            )}
            {config.markerStyle === 'crosshair' && (
              <g stroke={colors.text} strokeOpacity={0.88} strokeWidth={1.6 * scale} fill="none">
                <circle cx={innerW / 2} cy={mapH / 2} r={18 * scale} />
                <line
                  x1={innerW / 2 - 26 * scale}
                  y1={mapH / 2}
                  x2={innerW / 2 + 26 * scale}
                  y2={mapH / 2}
                />
                <line
                  x1={innerW / 2}
                  y1={mapH / 2 - 26 * scale}
                  x2={innerW / 2}
                  y2={mapH / 2 + 26 * scale}
                />
              </g>
            )}
            {config.markerStyle === 'pin' && (
              <g transform={`translate(${innerW / 2},${mapH / 2}) scale(${1.2 * scale})`}>
                <path
                  d="M0,0 C-7,-10 -12,-16 -12,-23 C-12,-29.6 -6.6,-35 0,-35 C6.6,-35 12,-29.6 12,-23 C12,-16 7,-10 0,0 Z"
                  fill={colors.text}
                />
                <circle cx="0" cy="-23" r="4.5" fill={colors.bg} />
              </g>
            )}
            {config.markerStyle === 'heart' && (
              <g
                transform={`translate(${innerW / 2},${mapH / 2 - 4 * scale}) scale(${1.15 * scale})`}
              >
                <path
                  d="M0,12 C-18,-2 -16,-18 0,-6 C16,-18 18,-2 0,12 Z"
                  fill={colors.text}
                />
              </g>
            )}
          </svg>
        )}

        {/* Top edge fade */}
        {topFadeH > 0 && (
          <div
            className="absolute left-0 right-0 top-0"
            style={{
              height: topFadeH,
              background: `linear-gradient(to bottom, ${hexToRgba(colors.gradient_color, 1)}, ${hexToRgba(colors.gradient_color, 0)})`,
            }}
          />
        )}

        {/* Bottom edge fade: seamless full-bleed on Fast Tiles, attribution-preserving on Google Maps */}
        {bottomFadeH > 0 && config.layoutStyle !== 'band' && config.layoutStyle !== 'none' && (
          <div
            className="absolute left-0 right-0"
            style={
              fullBleedBottom
                ? {
                    bottom: 0,
                    height: bottomFadeH,
                    background: `linear-gradient(to bottom, ${hexToRgba(colors.gradient_color, 0)} 0%, ${hexToRgba(colors.gradient_color, 1)} 100%)`,
                  }
                : {
                    top: Math.max(0, innerH - attrReservePx - bottomFadeH),
                    height: bottomFadeH + Math.round(attrReservePx * 0.35),
                    background: `linear-gradient(to bottom, ${hexToRgba(colors.gradient_color, 0)} 0%, ${hexToRgba(colors.gradient_color, 0.85)} 48%, ${hexToRgba(colors.gradient_color, 0.72)} 78%, ${hexToRgba(colors.gradient_color, 0)} 100%)`,
                  }
            }
          />
        )}

        {/* Typography Layouts */}
        {config.layoutStyle === 'band' && (
          <div
            className="absolute left-0 right-0 bottom-0 flex flex-col items-center justify-center text-center px-4"
            style={{
              height: innerH - mapH,
              backgroundColor: colors.bg,
              borderTop: `${Math.max(1, 1.2 * scale)}px solid ${hexToRgba(colors.text, 0.22)}`,
              fontFamily: fontMeta.cssFamily,
              color: colors.text,
            }}
          >
            {config.showTitle && (
              <div
                className="font-semibold leading-none whitespace-nowrap"
                style={{
                  fontSize: cityFontSize,
                  letterSpacing: `${config.letterSpacing}em`,
                  textIndent: `${config.letterSpacing}em`,
                }}
              >
                {titleText}
              </div>
            )}
            {config.showDivider && (
              <div
                style={{
                  width: innerW * 0.32,
                  height: Math.max(1, scale),
                  backgroundColor: colors.text,
                  marginTop: `${Math.max(4, 10 * scale)}px`,
                  marginBottom: `${Math.max(4, 10 * scale)}px`,
                }}
              />
            )}
            {config.showSubtitle && (
              <div
                className="leading-none whitespace-nowrap"
                style={{
                  fontSize: subFontSize,
                  letterSpacing: '0.16em',
                  textIndent: '0.16em',
                  opacity: 0.92,
                }}
              >
                {subtitleText}
              </div>
            )}
            {config.showCoords && (
              <div
                className="leading-none whitespace-nowrap"
                style={{
                  fontSize: coordsFontSize,
                  letterSpacing: '0.08em',
                  marginTop: `${Math.max(3, 8 * scale)}px`,
                  opacity: 0.72,
                }}
              >
                {bottomMeta}
              </div>
            )}
          </div>
        )}

        {config.layoutStyle === 'card' && (
          <div
            className="absolute flex flex-col items-center justify-center text-center px-3"
            style={{
              left: (innerW - innerW * 0.66) / 2,
              top: innerH * (fullBleedBottom ? 0.755 : 0.725),
              width: innerW * 0.66,
              height: innerH * 0.19,
              backgroundColor: hexToRgba(colors.bg, 0.95),
              border: `${Math.max(1, 1.5 * scale)}px solid ${hexToRgba(colors.text, 0.35)}`,
              fontFamily: fontMeta.cssFamily,
              color: colors.text,
            }}
          >
            {config.showTitle && (
              <div
                className="font-semibold leading-none whitespace-nowrap"
                style={{
                  fontSize: cityFontSize * 0.88,
                  letterSpacing: `${config.letterSpacing * 0.85}em`,
                  textIndent: `${config.letterSpacing * 0.85}em`,
                }}
              >
                {titleText}
              </div>
            )}
            {config.showDivider && (
              <div
                style={{
                  width: innerW * 0.66 * 0.48,
                  height: Math.max(1, scale),
                  backgroundColor: colors.text,
                  marginTop: `${Math.max(3, 8 * scale)}px`,
                  marginBottom: `${Math.max(3, 8 * scale)}px`,
                }}
              />
            )}
            {config.showSubtitle && (
              <div
                className="leading-none whitespace-nowrap"
                style={{
                  fontSize: subFontSize * 0.9,
                  letterSpacing: '0.14em',
                  textIndent: '0.14em',
                  opacity: 0.92,
                }}
              >
                {subtitleText}
              </div>
            )}
            {config.showCoords && (
              <div
                className="leading-none whitespace-nowrap"
                style={{
                  fontSize: coordsFontSize * 0.9,
                  letterSpacing: '0.06em',
                  marginTop: `${Math.max(3, 7 * scale)}px`,
                  opacity: 0.72,
                }}
              >
                {bottomMeta}
              </div>
            )}
          </div>
        )}

        {config.layoutStyle === 'minimal' && (
          <div
            className="absolute flex flex-col items-start text-left"
            style={{
              left: innerW * 0.065,
              top: innerH * (fullBleedBottom ? 0.81 : 0.775),
              fontFamily: fontMeta.cssFamily,
              color: colors.text,
            }}
          >
            {config.showTitle && (
              <div
                className="font-semibold leading-none whitespace-nowrap"
                style={{
                  fontSize: cityFontSize * 0.88,
                  letterSpacing: `${config.letterSpacing * 0.7}em`,
                }}
              >
                {titleText}
              </div>
            )}
            {config.showDivider && (
              <div
                style={{
                  width: innerW * 0.14,
                  height: Math.max(1, 1.4 * scale),
                  backgroundColor: colors.text,
                  marginTop: `${Math.max(4, 10 * scale)}px`,
                  marginBottom: `${Math.max(4, 9 * scale)}px`,
                }}
              />
            )}
            {config.showSubtitle && (
              <div
                className="font-medium leading-none whitespace-nowrap"
                style={{
                  fontSize: subFontSize * 0.9,
                  letterSpacing: '0.14em',
                  opacity: 0.92,
                }}
              >
                {subtitleText}
              </div>
            )}
            {config.showCoords && (
              <div
                className="leading-none whitespace-nowrap"
                style={{
                  fontSize: coordsFontSize * 0.9,
                  letterSpacing: '0.06em',
                  marginTop: `${Math.max(3, 8 * scale)}px`,
                  opacity: 0.72,
                }}
              >
                {bottomMeta}
              </div>
            )}
          </div>
        )}

        {config.layoutStyle === 'classic' && (
          <div
            className="absolute inset-x-0 flex flex-col items-center text-center px-4"
            style={{
              top: innerH * (fullBleedBottom ? 0.795 : 0.76),
              fontFamily: fontMeta.cssFamily,
              color: colors.text,
            }}
          >
            {config.showTitle && (
              <div
                className="font-semibold leading-none whitespace-nowrap"
                style={{
                  fontSize: cityFontSize,
                  letterSpacing: `${config.letterSpacing}em`,
                  textIndent: `${config.letterSpacing}em`,
                }}
              >
                {titleText}
              </div>
            )}
            {config.showDivider && (
              <div
                style={{
                  width: innerW * 0.4,
                  height: Math.max(1, scale),
                  backgroundColor: colors.text,
                  marginTop: `${Math.max(4, 11 * scale)}px`,
                  marginBottom: `${Math.max(4, 10 * scale)}px`,
                }}
              />
            )}
            {config.showSubtitle && (
              <div
                className="leading-none whitespace-nowrap"
                style={{
                  fontSize: subFontSize,
                  letterSpacing: '0.14em',
                  textIndent: '0.14em',
                }}
              >
                {subtitleText}
              </div>
            )}
            {config.showCoords && (
              <div
                className="leading-none whitespace-nowrap"
                style={{
                  fontSize: coordsFontSize,
                  letterSpacing: '0.08em',
                  marginTop: `${Math.max(3, 9 * scale)}px`,
                  opacity: 0.72,
                }}
              >
                {bottomMeta}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Optional Architectural Borders */}
      {config.borderStyle === 'thin' && (
        <div
          className="absolute pointer-events-none"
          style={{
            left: thinInset,
            top: thinInset,
            width: stageWidth - thinInset * 2,
            height: stageHeight - thinInset * 2,
            border: `${Math.max(1, 1.5 * scale)}px solid ${hexToRgba(colors.text, 0.5)}`,
          }}
        />
      )}
      {config.borderStyle === 'double' && (
        <>
          <div
            className="absolute pointer-events-none"
            style={{
              left: doubleInset1,
              top: doubleInset1,
              width: stageWidth - doubleInset1 * 2,
              height: stageHeight - doubleInset1 * 2,
              border: `${Math.max(1, 1.8 * scale)}px solid ${hexToRgba(colors.text, 0.6)}`,
            }}
          />
          <div
            className="absolute pointer-events-none"
            style={{
              left: doubleInset2,
              top: doubleInset2,
              width: stageWidth - doubleInset2 * 2,
              height: stageHeight - doubleInset2 * 2,
              border: `${Math.max(1, scale)}px solid ${hexToRgba(colors.text, 0.35)}`,
            }}
          />
        </>
      )}
    </>
  );
};

export const PosterStage: React.FC<PosterStageProps> = ({
  config,
  mapData,
  loadingMap,
  mapError,
  onChangeLocation,
  onChangeDistance,
  onChangeZoom,
  onUpdateCamera,
  onRetryFetch,
  onAutoFillPlaceName,
  detectingName,
  onSwitchToWorldMap,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [stageSize, setStageSize] = useState({ width: 520, height: 650 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [liveTransform, setLiveTransform] = useState<LiveTransform>({
    panX: 0,
    panY: 0,
    zoomScale: 1,
  });
  const wheelTimerRef = useRef<number | null>(null);
  const pendingDistanceRef = useRef<number>(config.distance);

  // Smooth local Google Maps camera state synced bidirectionally without snap-back
  const [mapCenter, setMapCenter] = useState({ lat: config.lat, lng: config.lon });
  const [mapZoom, setMapZoom] = useState(config.zoom);
  const lastEmittedRef = useRef({ lat: config.lat, lon: config.lon, zoom: config.zoom });

  const isTiles = config.mapSource === 'tiles';
  const isGoogle = config.mapSource === 'google';
  const usesZoom = isTiles || isGoogle;

  // Sync local Google Maps camera when config changes externally
  useEffect(() => {
    const latChanged = Math.abs(lastEmittedRef.current.lat - config.lat) > 0.0001;
    const lonChanged = Math.abs(lastEmittedRef.current.lon - config.lon) > 0.0001;
    const zoomChanged = lastEmittedRef.current.zoom !== config.zoom;

    if (latChanged || lonChanged) {
      setMapCenter({ lat: config.lat, lng: config.lon });
      lastEmittedRef.current.lat = config.lat;
      lastEmittedRef.current.lon = config.lon;
    }
    if (zoomChanged) {
      setMapZoom(config.zoom);
      lastEmittedRef.current.zoom = config.zoom;
    }
  }, [config.lat, config.lon, config.zoom]);

  const googleStyles = useMemo(
    () => configToGoogleMapStyles(config),
    [
      config.colors,
      config.includeRoads,
      config.includeWater,
      config.includeParks,
      config.includeRailways,
      config.showMapLabels,
      config.roadWeight,
      config.googleMapType,
    ]
  );

  useEffect(() => {
    pendingDistanceRef.current = config.distance;
  }, [config.distance]);

  // Compute responsive display size inside the gallery stage while maintaining exact poster aspect ratio
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const padX = rect.width < 520 ? 18 : 48;
      const padY = rect.height < 420 ? 14 : 40;
      const maxW = Math.max(120, rect.width - padX);
      const maxH = Math.max(140, rect.height - padY);
      const aspect = config.width / config.height;

      let displayW = maxW;
      let displayH = displayW / aspect;

      if (displayH > maxH) {
        displayH = maxH;
        displayW = displayH * aspect;
      }

      setStageSize({
        width: Math.round(displayW),
        height: Math.round(displayH),
      });
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [config.width, config.height]);

  // Reset live visual transform whenever fresh OSM map data arrives or center changes
  useEffect(() => {
    setLiveTransform({ panX: 0, panY: 0, zoomScale: 1 });
  }, [mapData, config.lat, config.lon, config.distance]);

  // Render OSM vector poster to HiDPI canvas when in OSM mode
  useEffect(() => {
    if (usesZoom) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const renderW = Math.round(stageSize.width * dpr);
    const renderH = Math.round(stageSize.height * dpr);

    if (canvas.width !== renderW || canvas.height !== renderH) {
      canvas.width = renderW;
      canvas.height = renderH;
    }

    const scaledTransform: LiveTransform = {
      panX: liveTransform.panX * dpr,
      panY: liveTransform.panY * dpr,
      zoomScale: liveTransform.zoomScale,
    };

    renderPosterToCanvas(ctx, config, mapData, renderW, renderH, scaledTransform);
  }, [usesZoom, config, mapData, stageSize, liveTransform]);

  // Re-render OSM canvas once fonts finish loading
  useEffect(() => {
    if (usesZoom) return;
    let active = true;
    document.fonts?.ready.then(() => {
      if (!active) return;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderPosterToCanvas(ctx, config, mapData, canvas.width, canvas.height, {
        panX: liveTransform.panX * dpr,
        panY: liveTransform.panY * dpr,
        zoomScale: liveTransform.zoomScale,
      });
    });
    return () => {
      active = false;
    };
  }, [usesZoom, config, mapData, liveTransform]);

  // Sync Google Maps camera drag & zoom back into config smoothly with zero snap-back
  const handleGoogleCameraChanged = (ev: MapCameraChangedEvent) => {
    const { center, zoom } = ev.detail;
    if (!center) return;

    setMapCenter(center);
    if (typeof zoom === 'number') {
      setMapZoom(zoom);
    }

    const nextLat = Number(center.lat.toFixed(5));
    const nextLon = Number(center.lng.toFixed(5));
    const nextZoom =
      typeof zoom === 'number'
        ? Math.max(3, Math.min(19, Math.round(zoom)))
        : lastEmittedRef.current.zoom;

    const moved =
      Math.abs(nextLat - lastEmittedRef.current.lat) > 0.00005 ||
      Math.abs(nextLon - lastEmittedRef.current.lon) > 0.00005 ||
      nextZoom !== lastEmittedRef.current.zoom;

    if (moved) {
      lastEmittedRef.current = { lat: nextLat, lon: nextLon, zoom: nextZoom };
      onUpdateCamera(nextLat, nextLon, nextZoom);
    }
  };

  // Pointer drag-to-pan for OSM vector mode
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = { x: e.clientX, y: e.clientY };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setLiveTransform((prev) => ({ ...prev, panX: dx, panY: dy }));
  };

  const commitPan = (dx: number, dy: number) => {
    if (Math.abs(dx) < 3 && Math.abs(dy) < 3) {
      setLiveTransform({ panX: 0, panY: 0, zoomScale: 1 });
      return;
    }

    const marginPx = Math.round(Math.min(stageSize.width, stageSize.height) * config.marginPct);
    const innerW = Math.max(100, stageSize.width - marginPx * 2);
    const innerH = Math.max(100, stageSize.height - marginPx * 2);

    const proj = createProjector(config.lat, config.lon, config.distance, innerW, innerH);
    const { dLat, dLon } = proj.unprojectDelta(dx, dy);

    const nextLat = Math.max(-85, Math.min(85, config.lat + dLat));
    let nextLon = config.lon + dLon;
    if (nextLon > 180) nextLon -= 360;
    if (nextLon < -180) nextLon += 360;

    onChangeLocation(Number(nextLat.toFixed(5)), Number(nextLon.toFixed(5)));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    dragStartRef.current = null;
    setDragging(false);
    commitPan(dx, dy);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.15 : 0.87;
    const nextDist = Math.round(
      Math.max(500, Math.min(30000, pendingDistanceRef.current * factor))
    );
    pendingDistanceRef.current = nextDist;

    const visualScale = config.distance / nextDist;
    setLiveTransform((prev) => ({
      ...prev,
      zoomScale: Math.max(0.35, Math.min(3.5, visualScale)),
    }));

    if (wheelTimerRef.current) {
      window.clearTimeout(wheelTimerRef.current);
    }
    wheelTimerRef.current = window.setTimeout(() => {
      onChangeDistance(pendingDistanceRef.current);
    }, 280);
  };

  const handleDoubleClick = () => {
    const nextDist = Math.round(Math.max(500, config.distance * 0.72));
    onChangeDistance(nextDist);
  };

  const zoomIn = () => {
    if (usesZoom) {
      onChangeZoom(Math.min(19, config.zoom + 1));
    } else {
      onChangeDistance(Math.round(Math.max(500, config.distance * 0.75)));
    }
  };

  const zoomOut = () => {
    if (usesZoom) {
      onChangeZoom(Math.max(3, config.zoom - 1));
    } else {
      onChangeDistance(Math.round(Math.min(30000, config.distance * 1.35)));
    }
  };

  const formatDist = (meters: number) =>
    meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`;

  const aspectLabel = (() => {
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const g = gcd(config.width, config.height);
    const rw = config.width / g;
    const rh = config.height / g;
    if (rw <= 20 && rh <= 20) return `${rw}:${rh}`;
    return `${(config.width / config.height).toFixed(2)}:1`;
  })();

  const marginPx = Math.round(
    Math.min(stageSize.width, stageSize.height) * Math.max(0, Math.min(0.14, config.marginPct))
  );
  const innerW = Math.max(100, stageSize.width - marginPx * 2);
  const innerH = Math.max(100, stageSize.height - marginPx * 2);
  const mapViewportH = config.layoutStyle === 'band' ? Math.round(innerH * 0.77) : innerH;

  return (
    <div className="order-1 lg:order-2 flex flex-1 flex-col min-w-0 min-h-0 bg-[#F4F4F0] relative overflow-hidden">
      {/* Studio Canvas Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 sm:px-6 py-2 sm:py-3 bg-white/90 backdrop-blur-sm border-b border-neutral-200/80 z-10 shrink-0">
        <div className="hidden md:flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
          <button
            type="button"
            className="px-3 py-1.5 text-xs font-medium rounded-md bg-white text-neutral-900 shadow-xs whitespace-nowrap shrink-0"
          >
            Poster Preview
          </button>
          <button
            type="button"
            onClick={onSwitchToWorldMap}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md text-neutral-600 hover:text-neutral-900 transition-colors whitespace-nowrap shrink-0"
          >
            <Globe className="w-3.5 h-3.5" />
            World Map
          </button>
        </div>

        {/* Zoom & Location Controls */}
        <div className="flex items-center justify-between md:justify-end gap-2 w-full md:w-auto">
          <div className="flex items-center border border-neutral-200 rounded-lg bg-white overflow-hidden">
            <button
              type="button"
              onClick={zoomOut}
              disabled={usesZoom ? config.zoom <= 3 : config.distance >= 30000}
              title="Zoom out (wider area)"
              className="p-2 text-neutral-700 hover:bg-neutral-50 disabled:opacity-40 transition-colors"
              aria-label="Zoom out"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 sm:px-2.5 text-xs font-mono-nums text-neutral-800 border-x border-neutral-200 min-w-[66px] sm:min-w-[74px] text-center select-none">
              {usesZoom ? `Zoom ${config.zoom}` : formatDist(config.distance)}
            </span>
            <button
              type="button"
              onClick={zoomIn}
              disabled={usesZoom ? config.zoom >= 19 : config.distance <= 500}
              title="Zoom in (closer streets)"
              className="p-2 text-neutral-700 hover:bg-neutral-50 disabled:opacity-40 transition-colors"
              aria-label="Zoom in"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onAutoFillPlaceName}
              disabled={detectingName}
              title="Detect city and country at current map center"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 rounded-lg hover:bg-neutral-50 hover:text-neutral-900 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {detectingName ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <MapPin className="w-3.5 h-3.5" />
              )}
              <span className="sm:hidden">Detect</span>
              <span className="hidden sm:inline">Detect Place</span>
            </button>

            {!usesZoom && (
              <button
                type="button"
                onClick={onRetryFetch}
                disabled={loadingMap}
                title="Refresh street map vectors"
                className="p-2 text-neutral-600 bg-white border border-neutral-200 rounded-lg hover:bg-neutral-50 hover:text-neutral-900 transition-colors disabled:opacity-50"
                aria-label="Refresh map data"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingMap ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Gallery Stage */}
      <div
        ref={containerRef}
        className="flex-1 min-h-0 flex items-center justify-center relative p-2.5 sm:p-6 overflow-hidden select-none"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(17,24,39,0.055) 1px, transparent 0)',
          backgroundSize: '24px 24px',
        }}
      >
        <div
          className="relative transition-shadow duration-200 overflow-hidden"
          style={{
            width: stageSize.width,
            height: stageSize.height,
            backgroundColor: marginPx > 0 ? config.marginColor || '#FFFFFF' : config.colors.bg,
            boxShadow:
              '0 24px 60px -16px rgba(15, 23, 42, 0.28), 0 4px 16px -4px rgba(15, 23, 42, 0.12)',
          }}
        >
          {isTiles ? (
            <>
              {/* Clean 60fps OpenFreeMap Vector Tiles inside exact poster frame */}
              <div
                className="absolute overflow-hidden"
                style={{
                  left: marginPx,
                  top: marginPx,
                  width: innerW,
                  height: mapViewportH,
                  backgroundColor: config.colors.bg,
                }}
              >
                <MapLibrePosterMap
                  config={config}
                  width={innerW}
                  height={mapViewportH}
                  onUpdateCamera={onUpdateCamera}
                />
              </div>

              <LivePosterOverlay
                config={config}
                stageWidth={stageSize.width}
                stageHeight={stageSize.height}
                marginPx={marginPx}
                fullBleedBottom={true}
              />
            </>
          ) : isGoogle ? (
            <>
              {/* Live Interactive Google Map inside exact poster frame */}
              <div
                className="absolute overflow-hidden"
                style={{
                  left: marginPx,
                  top: marginPx,
                  width: innerW,
                  height: mapViewportH,
                  backgroundColor: config.colors.bg,
                }}
              >
                <GoogleMap
                  id="poster-stage-google-map"
                  style={{ width: '100%', height: '100%' }}
                  center={mapCenter}
                  zoom={mapZoom}
                  mapId={null}
                  styles={googleStyles}
                  mapTypeId={config.googleMapType}
                  disableDefaultUI={true}
                  keyboardShortcuts={false}
                  gestureHandling="greedy"
                  clickableIcons={false}
                  backgroundColor={config.colors.bg}
                  internalUsageAttributionIds={[GMP_ATTRIBUTION_ID]}
                  onCameraChanged={handleGoogleCameraChanged}
                />
              </div>

              <LivePosterOverlay
                config={config}
                stageWidth={stageSize.width}
                stageHeight={stageSize.height}
                marginPx={marginPx}
                fullBleedBottom={false}
              />
            </>
          ) : (
            <>
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onWheel={handleWheel}
                onDoubleClick={handleDoubleClick}
                style={{ width: stageSize.width, height: stageSize.height }}
                className={`block bg-white touch-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
              />

              {loadingMap && (
                <div className="absolute top-3 right-3 flex items-center gap-2 px-3 py-1.5 bg-white/95 backdrop-blur-sm border border-neutral-200 rounded-md shadow-sm text-xs font-medium text-neutral-700 pointer-events-none">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                  <span>Loading map streets…</span>
                </div>
              )}

              {mapError && !loadingMap && (
                <div className="absolute inset-x-4 top-4 flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white/95 border border-red-200 rounded-lg shadow-sm text-xs text-red-700">
                  <span className="truncate">Could not load map streets: {mapError}</span>
                  <button
                    type="button"
                    onClick={onRetryFetch}
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-medium bg-red-50 hover:bg-red-100 rounded text-red-800 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Retry
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Quiet Unboxed Metadata Bar */}
      <div className="flex items-center justify-between gap-2 px-3 sm:px-6 py-1.5 sm:py-2.5 bg-white border-t border-neutral-200/80 text-[11px] sm:text-xs text-neutral-500 shrink-0">
        <div className="flex items-center gap-1.5 sm:gap-2 font-mono-nums truncate">
          <span>
            {config.width}×{config.height}
          </span>
          <span aria-hidden="true">·</span>
          <span>{aspectLabel}</span>
          <span className="hidden sm:inline" aria-hidden="true">
            ·
          </span>
          <span className="hidden sm:inline">
            {config.lat.toFixed(4)}°, {config.lon.toFixed(4)}°
          </span>
          <span aria-hidden="true">·</span>
          <span className="truncate">
            {isTiles
              ? `Vector Tiles · ~${formatDist(googleZoomToDistance(config.zoom, config.lat))}`
              : isGoogle
                ? `Google Maps · ~${formatDist(googleZoomToDistance(config.zoom, config.lat))}`
                : mapData
                  ? `${mapData.roads.length.toLocaleString()} roads`
                  : 'OSM Vector'}
          </span>
          {isTiles && <span className="hidden md:inline">· © OpenStreetMap</span>}
        </div>
        <div className="hidden md:flex items-center gap-1.5 text-neutral-500 shrink-0">
          <Compass className="w-3.5 h-3.5" />
          <span>Drag poster to pan · Scroll to zoom</span>
        </div>
      </div>
    </div>
  );
};
