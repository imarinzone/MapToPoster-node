import React, { useState } from 'react';
import {
  Archive,
  Check,
  Download,
  FileCode2,
  FileText,
  Image as ImageIcon,
  Loader2,
  X,
} from 'lucide-react';
import { googleZoomToDistance } from '../lib/googleMapsStyle';
import { renderMapLibreBatchZip, renderMapLibrePosterToBlob } from '../lib/mapLibreStyle';
import { formatCoordinates, renderPosterToCanvas } from '../lib/posterCanvas';
import type { PosterConfig, ThemeData, VectorMapData } from '../types';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  config: PosterConfig;
  themes: ThemeData[];
  mapData: VectorMapData | null;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_-]/g, '') || 'poster'
  );
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image data'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image data'));
    reader.readAsDataURL(blob);
  });
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  config,
  themes,
  mapData,
}) => {
  const [busyFormat, setBusyFormat] = useState<'png' | 'pdf' | 'svg' | 'zip' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [batchThemes, setBatchThemes] = useState<string[]>([
    config.themeId || 'terracotta',
    'noir',
    'midnight_blue',
  ]);

  if (!open) return null;

  const isTiles = config.mapSource === 'tiles';
  const isGoogle = config.mapSource === 'google';

  const buildServerPayload = (format: 'png' | 'pdf' | 'svg', forceOsm = false) => ({
    source: forceOsm || format === 'svg' ? 'osm' : isGoogle ? 'google' : 'osm',
    zoom: config.zoom,
    google_map_type: config.googleMapType,
    show_map_labels: config.showMapLabels,
    lat: config.lat,
    lon: config.lon,
    distance: config.distance,
    theme: config.themeId,
    custom_theme: config.colors,
    frame: config.frame,
    width: config.width,
    height: config.height,
    display_city: config.displayCity,
    display_country: config.displayCountry,
    include_roads: config.includeRoads,
    include_water: config.includeWater,
    include_parks: config.includeParks,
    include_railways: config.includeRailways,
    font: config.fontId,
    format,
    road_weight: config.roadWeight,
    railway_dashed: config.railwayDashed,
    top_fade: config.topFade,
    bottom_fade: config.bottomFade,
    layout_style: config.layoutStyle,
    margin_pct: config.marginPct,
    margin_color: config.marginColor,
    border_style: config.borderStyle,
    show_title: config.showTitle,
    show_subtitle: config.showSubtitle,
    show_divider: config.showDivider,
    show_coords: config.showCoords,
    custom_tagline: config.customTagline,
    coords_text: formatCoordinates(
      config.lat,
      config.lon,
      config.coordsFormat,
      config.customCoordsText
    ),
    marker_style: config.markerStyle === 'heart' ? 'pin' : config.markerStyle,
    title_scale: config.titleScale,
    letter_spacing: config.letterSpacing,
    uppercase_title: config.uppercaseTitle,
  });

  const handleExportPng = async () => {
    setBusyFormat('png');
    setError(null);
    setDoneMessage(null);
    try {
      const filename = `${slugify(config.displayCity)}_${slugify(config.themeId)}_${config.width}x${config.height}.png`;

      if (isTiles) {
        const blob = await renderMapLibrePosterToBlob(config);
        triggerDownload(blob, filename);
        setDoneMessage(`Downloaded ${filename}`);
      } else if (isGoogle) {
        const resp = await fetch('/api/v1/poster', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildServerPayload('png')),
        });
        if (!resp.ok) {
          const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `Export failed (${resp.status})`);
        }
        const blob = await resp.blob();
        triggerDownload(blob, filename);
        setDoneMessage(`Downloaded ${filename}`);
      } else {
        await document.fonts?.ready;
        const offscreen = document.createElement('canvas');
        offscreen.width = config.width;
        offscreen.height = config.height;
        const ctx = offscreen.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable');

        renderPosterToCanvas(ctx, config, mapData, config.width, config.height);

        const blob = await new Promise<Blob>((resolve, reject) => {
          offscreen.toBlob((b) => {
            if (b) resolve(b);
            else reject(new Error('Failed to encode PNG'));
          }, 'image/png');
        });

        triggerDownload(blob, filename);
        setDoneMessage(`Downloaded ${filename}`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyFormat(null);
    }
  };

  const handleExportPdf = async () => {
    setBusyFormat('pdf');
    setError(null);
    setDoneMessage(null);
    try {
      const filename = `${slugify(config.displayCity)}_${slugify(config.themeId)}.pdf`;

      if (isTiles) {
        const pngBlob = await renderMapLibrePosterToBlob(config);
        const imageBase64 = await blobToBase64(pngBlob);
        const resp = await fetch('/api/v1/poster/pdf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            image_base64: imageBase64,
            width: config.width,
            height: config.height,
            frame: config.frame,
            filename: `${slugify(config.displayCity)}_${slugify(config.themeId)}`,
          }),
        });
        if (!resp.ok) {
          const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `PDF export failed (${resp.status})`);
        }
        const pdfBlob = await resp.blob();
        triggerDownload(pdfBlob, filename);
        setDoneMessage(`Downloaded ${filename}`);
      } else {
        const resp = await fetch('/api/v1/poster', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildServerPayload('pdf')),
        });
        if (!resp.ok) {
          const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `Export failed (${resp.status})`);
        }
        const blob = await resp.blob();
        triggerDownload(blob, filename);
        setDoneMessage(`Downloaded ${filename}`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyFormat(null);
    }
  };

  const handleExportSvg = async () => {
    setBusyFormat('svg');
    setError(null);
    setDoneMessage(null);
    try {
      const resp = await fetch('/api/v1/poster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildServerPayload('svg', true)),
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Export failed (${resp.status})`);
      }
      const blob = await resp.blob();
      const filename = `${slugify(config.displayCity)}_${slugify(config.themeId)}.svg`;
      triggerDownload(blob, filename);
      setDoneMessage(`Downloaded ${filename}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyFormat(null);
    }
  };

  const handleBatchZip = async () => {
    if (batchThemes.length === 0) {
      setError('Select at least one theme for the ZIP bundle.');
      return;
    }
    setBusyFormat('zip');
    setError(null);
    setDoneMessage(null);
    try {
      const filename = `${slugify(config.displayCity)}_themes_pack.zip`;

      if (isTiles) {
        const selectedThemeObjs = batchThemes
          .map((id) => themes.find((t) => (t.id ?? t.name.toLowerCase().replace(/\s+/g, '_')) === id))
          .filter((t): t is ThemeData => Boolean(t));
        const zipBlob = await renderMapLibreBatchZip(config, selectedThemeObjs);
        triggerDownload(zipBlob, filename);
        setDoneMessage(`Downloaded ${filename} (${selectedThemeObjs.length} posters)`);
      } else {
        const basePayload = buildServerPayload('png');
        const { custom_theme: _omit, theme: _omitTheme, ...rest } = basePayload;
        const resp = await fetch('/api/v1/poster/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...rest, themes: batchThemes }),
        });
        if (!resp.ok) {
          const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `Batch export failed (${resp.status})`);
        }
        const blob = await resp.blob();
        triggerDownload(blob, filename);
        setDoneMessage(`Downloaded ${filename} (${batchThemes.length} posters)`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyFormat(null);
    }
  };

  const toggleBatchTheme = (id: string) => {
    setBatchThemes((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const radiusKm = (
    (isTiles || isGoogle ? googleZoomToDistance(config.zoom, config.lat) : config.distance) / 1000
  ).toFixed(1);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-neutral-950/45 backdrop-blur-[2px] p-0 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border-t sm:border border-neutral-200 rounded-t-2xl sm:rounded-xl shadow-2xl w-full max-w-lg overflow-hidden">
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-neutral-200">
          <div className="min-w-0 pr-2">
            <h2 className="text-base font-display font-semibold text-neutral-900">
              Export Poster
            </h2>
            <p className="text-xs text-neutral-500 font-mono-nums mt-0.5 truncate">
              {config.displayCity || 'Custom Map'} · {config.width}×{config.height} ·{' '}
              {isTiles
                ? `Fast Tiles · Z${config.zoom}`
                : isGoogle
                  ? `Google Maps · Z${config.zoom}`
                  : `${radiusKm} km`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-neutral-500 hover:text-neutral-900 rounded-lg hover:bg-neutral-100 transition-colors shrink-0"
            aria-label="Close export modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-5 max-h-[82dvh] sm:max-h-[75vh] overflow-y-auto studio-scroll">
          {/* Primary Fast Export Formats */}
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={busyFormat !== null}
              onClick={handleExportPng}
              className="w-full flex items-center justify-between gap-4 px-4 py-3.5 bg-neutral-900 hover:bg-neutral-800 text-white rounded-lg transition-colors disabled:opacity-60"
            >
              <div className="flex items-center gap-3 text-left min-w-0">
                <ImageIcon className="w-5 h-5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-medium">Download High-Res PNG</div>
                  <div className="text-xs text-neutral-300 truncate">
                    {isTiles
                      ? `Clean borderless print at ${config.width} × ${config.height} px`
                      : isGoogle
                        ? `Fast Google Maps print at ${config.width} × ${config.height} px`
                        : `WYSIWYG vector raster at ${config.width} × ${config.height} px`}
                  </div>
                </div>
              </div>
              {busyFormat === 'png' ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Download className="w-4 h-4 shrink-0" />
              )}
            </button>

            <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
              <button
                type="button"
                disabled={busyFormat !== null}
                onClick={handleExportPdf}
                className="flex items-center justify-between gap-2 px-3 sm:px-4 py-3 bg-white hover:bg-neutral-50 border border-neutral-200 rounded-lg transition-colors text-left disabled:opacity-60"
              >
                <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                  <FileText className="w-4 h-4 text-neutral-700 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-neutral-900">Print PDF</div>
                    <div className="text-[11px] text-neutral-500 truncate">
                      Physical mm sizing
                    </div>
                  </div>
                </div>
                {busyFormat === 'pdf' && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
              </button>

              <button
                type="button"
                disabled={busyFormat !== null}
                onClick={handleExportSvg}
                className="flex items-center justify-between gap-2 px-3 sm:px-4 py-3 bg-white hover:bg-neutral-50 border border-neutral-200 rounded-lg transition-colors text-left disabled:opacity-60"
              >
                <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                  <FileCode2 className="w-4 h-4 text-neutral-700 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-neutral-900">Vector SVG</div>
                    <div className="text-[11px] text-neutral-500 truncate">OSM vector paths</div>
                  </div>
                </div>
                {busyFormat === 'svg' && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
              </button>
            </div>
          </div>

          <hr className="border-neutral-100" />

          {/* Multi-Theme ZIP Pack */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-neutral-900">
                  Multi-Theme Bundle (ZIP)
                </div>
                <div className="text-[11px] text-neutral-500">
                  Export this location in multiple color editions at once
                </div>
              </div>
              <span className="text-xs font-mono-nums text-neutral-600">
                {batchThemes.length} selected
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto studio-scroll py-1">
              {themes.map((t) => {
                const id = t.id ?? t.name.toLowerCase().replace(/\s+/g, '_');
                const checked = batchThemes.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => toggleBatchTheme(id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border transition-colors ${
                      checked
                        ? 'bg-neutral-900 text-white border-neutral-900'
                        : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-white/40"
                      style={{ backgroundColor: t.road_motorway }}
                    />
                    <span>{t.name}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={busyFormat !== null || batchThemes.length === 0}
              onClick={handleBatchZip}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-neutral-900 bg-neutral-100 hover:bg-neutral-200 rounded-lg transition-colors disabled:opacity-50"
            >
              {busyFormat === 'zip' ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Generating ZIP pack…</span>
                </>
              ) : (
                <>
                  <Archive className="w-3.5 h-3.5" />
                  <span>Download {batchThemes.length} Themes as ZIP</span>
                </>
              )}
            </button>
          </div>

          {error && (
            <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          )}

          {doneMessage && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
              <Check className="w-4 h-4 shrink-0" />
              <span>{doneMessage}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
