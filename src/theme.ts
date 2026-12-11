import fs from 'node:fs/promises';
import path from 'node:path';

export interface Theme {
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

export function defaultTheme(): Theme {
  return {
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
}

function normalizeTheme(raw: Partial<Theme>): Theme {
  return {
    name: raw.name ?? '',
    description: raw.description ?? '',
    bg: raw.bg ?? '#FFFFFF',
    text: raw.text ?? '#000000',
    gradient_color: raw.gradient_color ?? raw.bg ?? '#FFFFFF',
    water: raw.water ?? '#A8C4C4',
    parks: raw.parks ?? '#E8E0D0',
    road_motorway: raw.road_motorway ?? '#333333',
    road_primary: raw.road_primary ?? '#444444',
    road_secondary: raw.road_secondary ?? '#666666',
    road_tertiary: raw.road_tertiary ?? '#888888',
    road_residential: raw.road_residential ?? '#AAAAAA',
    road_default: raw.road_default ?? '#888888',
    railway: raw.railway ?? '',
  };
}

function isValidThemeName(name: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(name);
}

export async function availableThemeNames(baseDir: string): Promise<string[]> {
  const dir = path.join(baseDir, 'themes');
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && e.name.endsWith('.json'))
      .map((e) => e.name.slice(0, -'.json'.length))
      .sort((a, b) => a.localeCompare(b));
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

export async function loadTheme(
  name: string,
  baseDir: string,
  options: { fallbackToDefault?: boolean } = {}
): Promise<Theme | null> {
  if (!isValidThemeName(name)) {
    return options.fallbackToDefault ? defaultTheme() : null;
  }

  const themesDir = path.resolve(baseDir, 'themes');
  const filePath = path.resolve(themesDir, `${name}.json`);
  if (!filePath.startsWith(themesDir + path.sep)) {
    return options.fallbackToDefault ? defaultTheme() : null;
  }

  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<Theme>;
    return normalizeTheme(parsed);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return options.fallbackToDefault ? defaultTheme() : null;
    }
    throw new Error(`parsing theme "${name}": ${(err as Error).message}`);
  }
}

export async function listThemes(baseDir: string): Promise<Theme[]> {
  const names = await availableThemeNames(baseDir);
  const themes: Theme[] = [];
  for (const name of names) {
    try {
      const t = await loadTheme(name, baseDir, { fallbackToDefault: false });
      if (t) themes.push(t);
    } catch {
      // Skip malformed theme JSON files just like the Go implementation
    }
  }
  return themes;
}
