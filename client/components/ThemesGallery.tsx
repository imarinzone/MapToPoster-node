import React, { useEffect, useMemo, useRef } from 'react';
import { renderPosterToCanvas } from '../lib/posterCanvas';
import type { PosterConfig, ThemeData, VectorMapData } from '../types';

/**
 * Generates a lightweight deterministic architectural city map around the current center
 * for instant (<10ms) theme card previews when OSM vectors aren't loaded.
 */
function buildPreviewVectorSample(lat: number, lon: number, distance: number): VectorMapData {
  const metersPerDeg = 111320.0;
  const cosLat = Math.max(Math.abs(Math.cos((lat * Math.PI) / 180)), 0.1);
  const dLat = distance / metersPerDeg;
  const dLon = distance / (metersPerDeg * cosLat);
  const pt = (nx: number, ny: number): [number, number] => [lat + ny * dLat, lon + nx * dLon];

  // Sweeping river polygon across the composition
  const water: [number, number][][] = [
    [
      pt(-1.2, 0.25),
      pt(-0.6, 0.08),
      pt(-0.1, 0.14),
      pt(0.45, -0.08),
      pt(1.2, -0.25),
      pt(1.2, -0.05),
      pt(0.45, 0.12),
      pt(-0.1, 0.34),
      pt(-0.6, 0.26),
      pt(-1.2, 0.44),
    ],
  ];

  // Curated park blocks
  const parks: [number, number][][] = [
    [pt(-0.85, 0.55), pt(-0.35, 0.55), pt(-0.35, 0.85), pt(-0.85, 0.85)],
    [pt(0.28, 0.3), pt(0.76, 0.3), pt(0.76, 0.68), pt(0.28, 0.68)],
    [pt(-0.7, -0.58), pt(-0.22, -0.58), pt(-0.22, -0.25), pt(-0.7, -0.25)],
  ];

  const roads: Array<{ t: string; p: [number, number][] }> = [];

  // Motorway ring & diagonal arterial
  roads.push({
    t: 'motorway',
    p: [pt(-1.1, -0.75), pt(-0.35, -0.4), pt(0.25, -0.05), pt(0.85, 0.55), pt(1.15, 0.9)],
  });
  roads.push({
    t: 'motorway',
    p: [pt(-1.1, 0.65), pt(-0.2, 0.35), pt(0.45, 0.25), pt(1.15, 0.4)],
  });

  // Primary grid avenues
  for (const x of [-0.65, -0.15, 0.35, 0.8]) {
    roads.push({ t: 'primary', p: [pt(x, -1.1), pt(x + 0.06, 0), pt(x - 0.04, 1.1)] });
  }
  for (const y of [-0.6, -0.1, 0.45, 0.85]) {
    roads.push({ t: 'primary', p: [pt(-1.1, y), pt(0, y - 0.05), pt(1.1, y + 0.04)] });
  }

  // Secondary streets
  for (let i = -9; i <= 9; i += 2) {
    const v = i / 10;
    roads.push({ t: 'secondary', p: [pt(v, -1.0), pt(v, 1.0)] });
    roads.push({ t: 'secondary', p: [pt(-1.0, v), pt(1.0, v)] });
  }

  // Fine residential street mesh
  for (let i = -10; i <= 10; i++) {
    const v = i / 10 + 0.05;
    roads.push({ t: 'residential', p: [pt(v, -0.95), pt(v, 0.95)] });
    roads.push({ t: 'residential', p: [pt(-0.95, v), pt(0.95, v)] });
  }

  const railways: Array<{ t: string; p: [number, number][] }> = [
    { t: 'rail', p: [pt(-1.1, -0.2), pt(-0.3, -0.18), pt(0.3, -0.35), pt(1.1, -0.45)] },
  ];

  return {
    center: { lat, lon },
    distance,
    bbox: { south: lat - dLat, north: lat + dLat, west: lon - dLon, east: lon + dLon },
    roads,
    water,
    parks,
    railways,
  };
}

interface ThemeCardProps {
  theme: ThemeData;
  config: PosterConfig;
  previewData: VectorMapData;
  selected: boolean;
  onChoose: () => void;
}

const ThemePreviewCard: React.FC<ThemeCardProps> = ({
  theme,
  config,
  previewData,
  selected,
  onChoose,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const thumbConfig: PosterConfig = {
      ...config,
      colors: theme,
      width: 400,
      height: 500,
    };
    renderPosterToCanvas(ctx, thumbConfig, previewData, 400, 500);
  }, [theme, config, previewData]);

  return (
    <button
      type="button"
      onClick={onChoose}
      className={`group text-left flex flex-col bg-white border rounded-xl overflow-hidden transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
        selected
          ? 'border-[#1D4ED8] ring-2 ring-[#1D4ED8]/15'
          : 'border-neutral-200 hover:border-neutral-400'
      }`}
    >
      <div className="w-full aspect-[4/5] bg-neutral-100 overflow-hidden">
        <canvas
          ref={canvasRef}
          width={400}
          height={500}
          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
        />
      </div>
      <div className="p-2.5 sm:p-3.5 border-t border-neutral-100">
        <div className="flex items-center justify-between gap-1.5 sm:gap-2">
          <span className="text-xs sm:text-sm font-semibold text-neutral-900 truncate">
            {theme.name}
          </span>
          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            {[theme.bg, theme.road_motorway, theme.water, theme.text].map((hex, i) => (
              <span
                key={i}
                className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full border border-black/15"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        </div>
        <p className="hidden sm:block text-xs text-neutral-500 mt-1 line-clamp-1">
          {theme.description}
        </p>
      </div>
    </button>
  );
};

interface ThemesGalleryProps {
  themes: ThemeData[];
  config: PosterConfig;
  mapData: VectorMapData | null;
  onSelectThemeAndOpenStudio: (theme: ThemeData) => void;
}

export const ThemesGallery: React.FC<ThemesGalleryProps> = ({
  themes,
  config,
  mapData,
  onSelectThemeAndOpenStudio,
}) => {
  const previewData = useMemo(
    () => mapData ?? buildPreviewVectorSample(config.lat, config.lon, config.distance),
    [mapData, config.lat, config.lon, config.distance]
  );

  return (
    <main className="flex-1 overflow-y-auto bg-[#F6F6F3] px-3.5 sm:px-6 py-5 sm:py-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="max-w-7xl mx-auto">
        <div className="mb-5 sm:mb-8">
          <h1 className="text-xl sm:text-2xl font-display font-semibold tracking-tight text-neutral-900">
            Curated Cartographic Themes
          </h1>
          <p className="text-xs sm:text-sm text-neutral-600 mt-1">
            Preview {config.displayCity || 'your selected location'} across all {themes.length}{' '}
            built-in color systems. Tap any edition to apply it live in the studio.
          </p>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
          {themes.map((theme) => {
            const id = theme.id ?? theme.name.toLowerCase().replace(/\s+/g, '_');
            return (
              <ThemePreviewCard
                key={id}
                theme={theme}
                config={config}
                previewData={previewData}
                selected={config.themeId === id}
                onChoose={() => onSelectThemeAndOpenStudio(theme)}
              />
            );
          })}
        </div>
      </div>
    </main>
  );
};
