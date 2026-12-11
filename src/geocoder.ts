import fs from 'node:fs/promises';
import path from 'node:path';
import { TTLCache } from './cache.js';

export interface City {
  name: string;
  country: string;
  country_code: string;
  lat: number;
  lon: number;
  alt_names?: string[];
}

export interface GeocodeResult {
  display_name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  type: string;
  source: 'local' | 'nominatim';
}

interface NominatimAddress {
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  hamlet?: string;
  suburb?: string;
  neighbourhood?: string;
  county?: string;
  state?: string;
  country?: string;
}

interface NominatimSearchItem {
  display_name: string;
  lat: string;
  lon: string;
  name?: string;
  type?: string;
  addresstype?: string;
  address?: NominatimAddress;
}

interface NominatimReverseResponse {
  display_name?: string;
  name?: string;
  address?: NominatimAddress;
}

let cachedCities: City[] | null = null;
const geocodeCache = new TTLCache<GeocodeResult[]>(60 * 60 * 1000, 300);
const reverseCache = new TTLCache<{ city: string; country: string; display_name: string }>(
  60 * 60 * 1000,
  500
);

async function loadCities(baseDir: string): Promise<City[]> {
  if (cachedCities) return cachedCities;
  const citiesPath = path.join(baseDir, 'data', 'cities.json');
  const raw = await fs.readFile(citiesPath, 'utf-8');
  cachedCities = JSON.parse(raw) as City[];
  return cachedCities;
}

export async function listCities(baseDir: string): Promise<City[]> {
  const cities = await loadCities(baseDir);
  return cities.map((c) => ({
    name: c.name,
    country: c.country,
    country_code: c.country_code,
    lat: c.lat,
    lon: c.lon,
    ...(c.alt_names && c.alt_names.length > 0 ? { alt_names: c.alt_names } : {}),
  }));
}

function countryMatches(input: string, city: City): boolean {
  if (!input) return true;
  if (city.country.toLowerCase() === input) return true;
  if (city.country_code && city.country_code.toLowerCase() === input) return true;
  return false;
}

export async function lookupCity(
  baseDir: string,
  cityInput: string,
  countryInput: string
): Promise<{ lat: number; lon: number; displayName: string } | null> {
  const cities = await loadCities(baseDir);
  const city = cityInput.trim().toLowerCase();
  const country = countryInput.trim().toLowerCase();
  if (!city) return null;

  for (const c of cities) {
    if (!countryMatches(country, c)) continue;
    if (c.name.toLowerCase() === city) {
      return { lat: c.lat, lon: c.lon, displayName: `${c.name}, ${c.country}` };
    }
    if (c.alt_names) {
      for (const alt of c.alt_names) {
        if (alt.toLowerCase() === city) {
          return { lat: c.lat, lon: c.lon, displayName: `${c.name}, ${c.country}` };
        }
      }
    }
  }
  return null;
}

function extractPlaceParts(item: NominatimSearchItem): { city: string; country: string } {
  const addr = item.address ?? {};
  const primary =
    item.name ||
    addr.city ||
    addr.town ||
    addr.village ||
    addr.municipality ||
    addr.suburb ||
    addr.neighbourhood ||
    addr.county ||
    addr.state ||
    item.display_name.split(',')[0]?.trim() ||
    'Custom Location';
  const country = addr.country || addr.state || item.display_name.split(',').at(-1)?.trim() || '';
  return { city: primary, country };
}

export async function searchLocations(baseDir: string, rawQuery: string): Promise<GeocodeResult[]> {
  const query = rawQuery.trim();
  if (!query || query.length < 2) return [];

  const cacheKey = query.toLowerCase();
  const cached = geocodeCache.get(cacheKey);
  if (cached) return cached;

  const cities = await loadCities(baseDir);
  const qLower = query.toLowerCase();

  const localMatches: GeocodeResult[] = cities
    .filter(
      (c) =>
        c.name.toLowerCase().includes(qLower) ||
        c.country.toLowerCase().includes(qLower) ||
        c.alt_names?.some((a) => a.toLowerCase().includes(qLower))
    )
    .slice(0, 5)
    .map((c) => ({
      display_name: `${c.name}, ${c.country}`,
      city: c.name,
      country: c.country,
      lat: c.lat,
      lon: c.lon,
      type: 'city',
      source: 'local',
    }));

  let remoteMatches: GeocodeResult[] = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('limit', '8');
    url.searchParams.set('q', query);

    const resp = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'MapToPosterStudio/1.0 (https://openstreetmap.org)',
        'Accept-Language': 'en',
      },
      signal: controller.signal,
    });

    if (resp.ok) {
      const items = (await resp.json()) as NominatimSearchItem[];
      remoteMatches = items
        .map((item): GeocodeResult | null => {
          const lat = Number.parseFloat(item.lat);
          const lon = Number.parseFloat(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
          const { city, country } = extractPlaceParts(item);
          return {
            display_name: item.display_name,
            city,
            country,
            lat,
            lon,
            type: item.addresstype || item.type || 'place',
            source: 'nominatim',
          };
        })
        .filter((x): x is GeocodeResult => x !== null);
    }
  } catch {
    // Fall back gracefully to local matches if Nominatim is unreachable
  } finally {
    clearTimeout(timer);
  }

  // Merge: prefer Nominatim results for rich global locations, deduplicate near-identical coordinates
  const merged: GeocodeResult[] = [];
  const isDuplicate = (candidate: GeocodeResult) =>
    merged.some(
      (existing) =>
        Math.abs(existing.lat - candidate.lat) < 0.03 &&
        Math.abs(existing.lon - candidate.lon) < 0.03 &&
        existing.city.toLowerCase() === candidate.city.toLowerCase()
    );

  // Put exact local city name matches first for speed & familiarity, then remote global results
  for (const item of localMatches) {
    if (item.city.toLowerCase() === qLower && !isDuplicate(item)) {
      merged.push(item);
    }
  }
  for (const item of remoteMatches) {
    if (!isDuplicate(item)) {
      merged.push(item);
    }
  }
  for (const item of localMatches) {
    if (!isDuplicate(item)) {
      merged.push(item);
    }
  }

  const finalResults = merged.slice(0, 10);
  if (finalResults.length > 0) {
    geocodeCache.set(cacheKey, finalResults);
  }
  return finalResults;
}

export async function reverseGeocode(
  lat: number,
  lon: number
): Promise<{ city: string; country: string; display_name: string }> {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = reverseCache.get(key);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lon));
    url.searchParams.set('zoom', '12');
    url.searchParams.set('addressdetails', '1');

    const resp = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'MapToPosterStudio/1.0 (https://openstreetmap.org)',
        'Accept-Language': 'en',
      },
      signal: controller.signal,
    });

    if (resp.ok) {
      const data = (await resp.json()) as NominatimReverseResponse;
      const addr = data.address ?? {};
      const city =
        addr.city ||
        addr.town ||
        addr.village ||
        addr.municipality ||
        addr.suburb ||
        addr.county ||
        addr.state ||
        data.name ||
        'Custom Location';
      const country = addr.country || addr.state || '';
      const result = {
        city,
        country,
        display_name: data.display_name || `${city}${country ? `, ${country}` : ''}`,
      };
      reverseCache.set(key, result);
      return result;
    }
  } catch {
    // Fallback below
  } finally {
    clearTimeout(timer);
  }

  return {
    city: 'Custom Location',
    country: `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
    display_name: `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
  };
}
