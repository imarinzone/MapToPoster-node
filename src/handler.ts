import type { Request, Response } from 'express';
import JSZip from 'jszip';
import { TTLCache } from './cache.js';
import { listFrames, resolveSize } from './frames.js';
import { listCities, lookupCity, reverseGeocode, searchLocations } from './geocoder.js';
import { renderGooglePoster } from './googlePoster.js';
import type { GoogleMapType } from './googleMapsStyle.js';
import { OSMClient, newBBox, type Layers, type OSMData } from './osm.js';
import {
  availableFonts,
  buildPdfFromPng,
  renderPoster,
  type BorderStyle,
  type LayoutStyle,
  type MarkerStyle,
} from './renderer.js';
import { availableThemeNames, listThemes, loadTheme, type Theme } from './theme.js';

export interface PosterRequest {
  city?: string;
  country?: string;
  lat?: number;
  lon?: number;
  theme?: string;
  custom_theme?: Partial<Theme>;
  distance?: number;
  frame?: string;
  width?: number;
  height?: number;
  display_city?: string;
  display_country?: string;
  include_roads?: boolean;
  include_water?: boolean;
  include_parks?: boolean;
  include_railways?: boolean;
  font?: string;
  format?: string;
  road_weight?: number;
  railway_dashed?: boolean;
  top_fade?: number;
  bottom_fade?: number;
  layout_style?: LayoutStyle;
  margin_pct?: number;
  margin_color?: string;
  border_style?: BorderStyle;
  show_title?: boolean;
  show_subtitle?: boolean;
  show_divider?: boolean;
  show_coords?: boolean;
  custom_tagline?: string;
  coords_text?: string;
  marker_style?: MarkerStyle;
  title_scale?: number;
  letter_spacing?: number;
  uppercase_title?: boolean;
  // Fast Google Maps Static API rendering options
  source?: 'google' | 'osm';
  zoom?: number;
  google_map_type?: GoogleMapType;
  show_map_labels?: boolean;
}

export interface BatchRequest extends Omit<PosterRequest, 'theme'> {
  themes?: string[];
}

class BadRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadRequestError';
  }
}

function sanitizeFilenameSlug(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_-]/g, '');
  return slug || 'poster';
}

function formatTimestamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function roundCoord(n: number): number {
  return Math.round(n * 100000) / 100000;
}

export class ApiHandler {
  readonly baseDir: string;
  readonly osmClient: OSMClient;

  constructor(baseDir: string) {
    this.baseDir = baseDir;
    const osmCache = new TTLCache<OSMData>(24 * 60 * 60 * 1000, 500);
    this.osmClient = new OSMClient(osmCache);
  }

  health = (_req: Request, res: Response): void => {
    res.json({ status: 'ok' });
  };

  listThemes = async (_req: Request, res: Response): Promise<void> => {
    try {
      const themes = await listThemes(this.baseDir);
      const names = await availableThemeNames(this.baseDir);
      const enriched = themes.map((t, i) => ({
        ...t,
        id: names[i] ?? t.name.toLowerCase().replace(/\s+/g, '_'),
      }));
      res.json(enriched);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  };

  getTheme = async (req: Request, res: Response): Promise<void> => {
    const name = String(req.params.name ?? '');
    try {
      const theme = await loadTheme(name, this.baseDir, { fallbackToDefault: false });
      if (!theme) {
        res.status(404).json({ error: `theme "${name}" not found` });
        return;
      }
      res.json(theme);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  };

  listFrames = (_req: Request, res: Response): void => {
    res.json(listFrames());
  };

  listFonts = (_req: Request, res: Response): void => {
    res.json(availableFonts(this.baseDir));
  };

  listCities = async (_req: Request, res: Response): Promise<void> => {
    try {
      const cities = await listCities(this.baseDir);
      res.json(cities);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  };

  geocode = async (req: Request, res: Response): Promise<void> => {
    const q = String(req.query.q ?? '').trim();
    if (!q || q.length < 2) {
      res.json([]);
      return;
    }
    try {
      const results = await searchLocations(this.baseDir, q);
      res.json(results);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  };

  reverse = async (req: Request, res: Response): Promise<void> => {
    const lat = Number.parseFloat(String(req.query.lat ?? ''));
    const lon = Number.parseFloat(String(req.query.lon ?? ''));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      res.status(400).json({ error: 'valid lat and lon query parameters are required' });
      return;
    }
    try {
      const result = await reverseGeocode(lat, lon);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  };

  getMapData = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = (req.body ?? {}) as {
        lat?: number;
        lon?: number;
        distance?: number;
        include_roads?: boolean;
        include_water?: boolean;
        include_parks?: boolean;
        include_railways?: boolean;
      };

      const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : NaN;
      const lon = typeof body.lon === 'number' && Number.isFinite(body.lon) ? body.lon : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        res.status(400).json({ error: 'valid lat and lon are required' });
        return;
      }

      const rawDist = typeof body.distance === 'number' && body.distance > 0 ? body.distance : 8000;
      const distance = Math.max(250, Math.min(rawDist, 40000));

      const layers: Layers = {
        roads: body.include_roads ?? true,
        water: body.include_water ?? true,
        parks: body.include_parks ?? true,
        railways: body.include_railways ?? true,
      };

      const osmData = await this.osmClient.fetchAllWithLayers(lat, lon, distance, layers);
      const bbox = newBBox(lat, lon, distance);

      res.json({
        center: { lat, lon },
        distance,
        bbox,
        roads: osmData.roads.map((r) => ({
          t: r.highwayType,
          p: r.nodes.map((n) => [roundCoord(n.lat), roundCoord(n.lon)]),
        })),
        water: osmData.water.map((w) => w.nodes.map((n) => [roundCoord(n.lat), roundCoord(n.lon)])),
        parks: osmData.parks.map((p) => p.nodes.map((n) => [roundCoord(n.lat), roundCoord(n.lon)])),
        railways: osmData.railways.map((r) => ({
          t: r.type,
          p: r.nodes.map((n) => [roundCoord(n.lat), roundCoord(n.lon)]),
        })),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  };

  listFeatures = (_req: Request, res: Response): void => {
    res.json([
      { key: 'include_roads', default: true, description: 'Highways and streets' },
      { key: 'include_water', default: true, description: 'Water bodies' },
      { key: 'include_parks', default: true, description: 'Parks and green areas' },
      { key: 'include_railways', default: true, description: 'Railway lines' },
    ]);
  };

  generatePoster = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = (req.body ?? {}) as PosterRequest;
      const { buffer, filename, contentType } = await this.generateSinglePoster(body);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Type', contentType);
      res.send(buffer);
    } catch (err) {
      if (err instanceof BadRequestError) {
        res.status(400).json({ error: err.message });
      } else {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  };

  wrapPngToPdf = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = (req.body ?? {}) as {
        image_base64?: string;
        width?: number;
        height?: number;
        frame?: string;
        filename?: string;
      };
      const rawB64 = String(body.image_base64 ?? '').replace(/^data:image\/png;base64,/, '');
      if (!rawB64) {
        res.status(400).json({ error: 'image_base64 is required' });
        return;
      }
      const pngBuffer = Buffer.from(rawB64, 'base64');
      const { width, height } = resolveSize(body.frame, body.width, body.height);
      const baseTheme = await loadTheme('terracotta', this.baseDir, { fallbackToDefault: true });
      const pdfBuffer = await buildPdfFromPng(
        pngBuffer,
        {
          baseDir: this.baseDir,
          lat: 0,
          lon: 0,
          dist: 1000,
          theme: baseTheme!,
          width,
          height,
          displayCity: '',
          displayCountry: '',
          frame: body.frame,
          format: 'pdf',
        },
        width,
        height
      );
      const slug = sanitizeFilenameSlug(body.filename || 'poster');
      res.setHeader('Content-Disposition', `attachment; filename="${slug}.pdf"`);
      res.setHeader('Content-Type', 'application/pdf');
      res.send(pdfBuffer);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  };

  generateBatch = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = (req.body ?? {}) as BatchRequest;
      let themes = Array.isArray(body.themes) && body.themes.length > 0 ? body.themes : [];

      if (themes.length === 0) {
        themes = await availableThemeNames(this.baseDir);
        if (themes.length === 0) {
          res.status(500).json({ error: 'no themes available' });
          return;
        }
      }

      const zip = new JSZip();
      const useParallel = body.source === 'google' && body.format !== 'svg';
      if (useParallel) {
        const concurrency = 4;
        for (let i = 0; i < themes.length; i += concurrency) {
          const chunk = themes.slice(i, i + concurrency);
          const results = await Promise.all(
            chunk.map(async (themeName) => {
              const singleReq: PosterRequest = {
                ...body,
                theme: themeName,
              };
              return this.generateSinglePoster(singleReq);
            })
          );
          for (const result of results) {
            zip.file(result.filename, result.buffer);
          }
        }
      } else {
        for (const themeName of themes) {
          try {
            const singleReq: PosterRequest = {
              ...body,
              theme: themeName,
            };
            const result = await this.generateSinglePoster(singleReq);
            zip.file(result.filename, result.buffer);
          } catch (err) {
            const msg = `theme ${themeName}: ${(err as Error).message}`;
            if (err instanceof BadRequestError) {
              res.status(400).json({ error: msg });
            } else {
              res.status(500).json({ error: msg });
            }
            return;
          }
        }
      }

      const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });
      const slug = sanitizeFilenameSlug(body.display_city || body.city || 'poster');
      const zipFilename = `${slug}_batch_${formatTimestamp()}.zip`;
      res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);
      res.setHeader('Content-Type', 'application/zip');
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  };

  private async generateSinglePoster(
    req: PosterRequest
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const themeName =
      req.theme && req.theme.trim() !== ''
        ? req.theme.trim()
        : process.env.MAPTOPOSTER_DEFAULT_THEME || 'terracotta';

    let distance = typeof req.distance === 'number' && req.distance > 0 ? req.distance : 0;
    if (distance <= 0) {
      const envDist = Number.parseInt(process.env.MAPTOPOSTER_DEFAULT_DISTANCE || '', 10);
      distance = Number.isFinite(envDist) && envDist > 0 ? envDist : 18000;
    }

    const { width, height } = resolveSize(req.frame, req.width, req.height);

    let lat = typeof req.lat === 'number' && Number.isFinite(req.lat) ? req.lat : 0;
    let lon = typeof req.lon === 'number' && Number.isFinite(req.lon) ? req.lon : 0;

    if (lat === 0 && lon === 0) {
      if (!req.city || !req.country) {
        throw new BadRequestError('provide lat/lon or city/country');
      }
      const match = await lookupCity(this.baseDir, req.city, req.country);
      if (!match) {
        throw new BadRequestError(`location not found: ${req.city}, ${req.country}`);
      }
      lat = match.lat;
      lon = match.lon;
    }

    const displayCity = (req.display_city ?? req.city ?? '').trim();
    const displayCountry = (req.display_country ?? req.country ?? '').trim();

    if (req.layout_style !== 'none') {
      if (!displayCity && req.show_title !== false) {
        throw new BadRequestError('display_city is required (or city for fallback)');
      }
      if (!displayCountry && req.show_subtitle !== false) {
        throw new BadRequestError('display_country is required (or country for fallback)');
      }
    }

    const baseTheme = await loadTheme(themeName, this.baseDir, { fallbackToDefault: true });
    if (!baseTheme) {
      throw new BadRequestError(`loading theme: theme "${themeName}" not found`);
    }

    const mergedTheme: Theme = req.custom_theme
      ? { ...baseTheme, ...req.custom_theme }
      : baseTheme;

    const layers: Layers = {
      roads: req.include_roads ?? true,
      water: req.include_water ?? true,
      parks: req.include_parks ?? true,
      railways: req.include_railways ?? true,
    };

    const format = req.format === 'pdf' ? 'pdf' : req.format === 'svg' ? 'svg' : 'png';
    const useGoogle = req.source === 'google' && format !== 'svg';

    const commonOpts = {
      baseDir: this.baseDir,
      lat,
      lon,
      dist: distance,
      theme: mergedTheme,
      width,
      height,
      displayCity,
      displayCountry,
      font: req.font,
      format,
      frame: req.frame,
      roadWeight: req.road_weight,
      railwayDashed: req.railway_dashed,
      topFade: req.top_fade,
      bottomFade: req.bottom_fade,
      layoutStyle: req.layout_style,
      marginPct: req.margin_pct,
      marginColor: req.margin_color,
      borderStyle: req.border_style,
      showTitle: req.show_title,
      showSubtitle: req.show_subtitle,
      showDivider: req.show_divider,
      showCoords: req.show_coords,
      customTagline: req.custom_tagline,
      coordsText: req.coords_text,
      markerStyle: req.marker_style,
      titleScale: req.title_scale,
      letterSpacing: req.letter_spacing,
      uppercaseTitle: req.uppercase_title,
    };

    let buffer: Buffer;
    if (useGoogle) {
      buffer = await renderGooglePoster({
        ...commonOpts,
        zoom: req.zoom,
        googleMapType: req.google_map_type ?? 'roadmap',
        showMapLabels: req.show_map_labels ?? false,
        includeRoads: layers.roads,
        includeWater: layers.water,
        includeParks: layers.parks,
        includeRailways: layers.railways,
      });
    } else {
      const osmData = await this.osmClient.fetchAllWithLayers(lat, lon, distance, layers);
      buffer = await renderPoster(
        commonOpts,
        osmData.roads,
        osmData.water,
        osmData.parks,
        osmData.railways
      );
    }

    const slug = sanitizeFilenameSlug(displayCity || 'map');
    const themeSlug = sanitizeFilenameSlug(themeName);
    const ext = format === 'pdf' ? '.pdf' : format === 'svg' ? '.svg' : '.png';
    const filename = `${slug}_${themeSlug}_${formatTimestamp()}${ext}`;
    const contentType =
      format === 'pdf'
        ? 'application/pdf'
        : format === 'svg'
          ? 'image/svg+xml'
          : 'image/png';

    return { buffer, filename, contentType };
  }
}
