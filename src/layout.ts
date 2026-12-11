export class Projector {
  readonly centerLat: number;
  readonly centerLon: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly offX: number;
  readonly offY: number;
  readonly cosLat: number;

  constructor(centerLat: number, centerLon: number, dist: number, width: number, height: number) {
    const metersPerDeg = 111320.0;
    const latDelta = dist / metersPerDeg;
    const cosLat = Math.cos((centerLat * Math.PI) / 180);
    const lonDelta = dist / (metersPerDeg * Math.max(Math.abs(cosLat), 0.01));

    const scaleX = width / (2 * lonDelta);
    const scaleY = height / (2 * latDelta);
    const scale = Math.min(scaleX, scaleY);

    this.centerLat = centerLat;
    this.centerLon = centerLon;
    this.width = width;
    this.height = height;
    this.scale = scale;
    this.cosLat = cosLat;
    this.offX = width / 2 - centerLon * scale * cosLat;
    this.offY = height / 2 + centerLat * scale;
  }

  project(lat: number, lon: number): [number, number] {
    const x = lon * this.scale * this.cosLat + this.offX;
    const y = -lat * this.scale + this.offY;
    return [x, y];
  }
}

export function formatCoordinates(lat: number, lon: number): string {
  const ns = lat < 0 ? 'S' : 'N';
  const ew = lon < 0 ? 'W' : 'E';
  return `${Math.abs(lat).toFixed(4)}° ${ns} / ${Math.abs(lon).toFixed(4)}° ${ew}`;
}

export function isLatinScript(s: string): boolean {
  if (!s) return true;
  let latin = 0;
  let total = 0;
  for (const ch of s) {
    if (/\p{L}/u.test(ch)) {
      total++;
      const cp = ch.codePointAt(0) ?? 0;
      if (cp < 0x250) {
        latin++;
      }
    }
  }
  if (total === 0) return true;
  return latin / total > 0.8;
}

export function spaceCity(name: string): string {
  if (!isLatinScript(name)) return name;
  return Array.from(name.toUpperCase()).join('  ');
}

export function adjustedFontSize(base: number, cityLen: number): number {
  if (cityLen > 10) {
    const factor = 10.0 / cityLen;
    return Math.max(base * factor, base * 0.25);
  }
  return base;
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
