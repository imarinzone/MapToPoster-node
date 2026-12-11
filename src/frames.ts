export interface Frame {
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

export const DEFAULT_WIDTH = 1080;
export const DEFAULT_HEIGHT = 1350;

export const PRESETS: Record<string, Frame> = {
  instagram_post: {
    name: 'instagram_post',
    label: 'Instagram Post',
    width: 1080,
    height: 1350,
    aspect: '4:5',
    print_dpi: 96,
    physical_width_mm: 285.75,
    physical_height_mm: 357.19,
    description: 'Standard Instagram post size',
  },
  instagram_story: {
    name: 'instagram_story',
    label: 'Instagram Story',
    width: 1080,
    height: 1920,
    aspect: '9:16',
    print_dpi: 96,
    physical_width_mm: 285.75,
    physical_height_mm: 508.0,
    description: 'Instagram Stories and Reels',
  },
  a4_portrait: {
    name: 'a4_portrait',
    label: 'A4 Portrait',
    width: 2480,
    height: 3508,
    aspect: '1:1.41',
    print_dpi: 300,
    physical_width_mm: 210,
    physical_height_mm: 297,
    description: 'A4 paper at 300 DPI (210 × 297 mm)',
  },
  a3_portrait: {
    name: 'a3_portrait',
    label: 'A3 Portrait',
    width: 3508,
    height: 4961,
    aspect: '1:1.41',
    print_dpi: 300,
    physical_width_mm: 297,
    physical_height_mm: 420,
    description: 'A3 paper at 300 DPI (297 × 420 mm)',
  },
  square: {
    name: 'square',
    label: 'Square',
    width: 1080,
    height: 1080,
    aspect: '1:1',
    print_dpi: 96,
    physical_width_mm: 285.75,
    physical_height_mm: 285.75,
    description: 'Square format for social media',
  },
  desktop_wallpaper: {
    name: 'desktop_wallpaper',
    label: 'Desktop Wallpaper',
    width: 2560,
    height: 1440,
    aspect: '16:9',
    print_dpi: 96,
    physical_width_mm: 677.33,
    physical_height_mm: 381.0,
    description: 'QHD desktop wallpaper (landscape)',
  },
};

export const PRESET_NAMES = [
  'instagram_post',
  'instagram_story',
  'square',
  'a4_portrait',
  'a3_portrait',
  'desktop_wallpaper',
] as const;

export function listFrames(): Frame[] {
  return PRESET_NAMES.map((name) => PRESETS[name]);
}

function maxDimension(): number {
  const parsed = Number.parseInt(process.env.MAPTOPOSTER_MAX_DIMENSION || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 6000;
}

export function resolveSize(
  frame?: string,
  customW?: number,
  customH?: number
): { width: number; height: number } {
  const max = maxDimension();
  if (customW && customH && customW > 0 && customH > 0) {
    return {
      width: Math.min(Math.round(customW), max),
      height: Math.min(Math.round(customH), max),
    };
  }
  if (frame && PRESETS[frame]) {
    return { width: PRESETS[frame].width, height: PRESETS[frame].height };
  }
  return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
}
