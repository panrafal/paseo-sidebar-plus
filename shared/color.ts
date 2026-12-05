/**
 * Small pure color helpers for the named palette (see `GROUP_COLORS`).
 */

/** A `#rrggbb` color as HSL: hue in degrees, saturation and lightness in 0..1. Null for any other format. */
function hexToHsl(hex: string): { h: number; s: number; l: number } | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  const r = ((value >> 16) & 255) / 255;
  const g = ((value >> 8) & 255) / 255;
  const b = (value & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
  return { h, s, l };
}

function hslToHex({ h, s, l }: { h: number; s: number; l: number }): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const channel = (value: number) =>
    Math.round(Math.min(1, Math.max(0, value + m)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** How far a muted color moves its lightness toward the theme's foreground (white on dark, black on light). */
const MUTED_LIGHTNESS_SHIFT = { dark: 0.35, light: 0.3 } as const;

/**
 * The muted twin of a palette color: half as saturated, and shifted toward the theme's foreground, lighter (closer
 * to white) on a dark theme and darker (closer to black) on a light one. Colors in other formats come back as they are.
 */
export function mutedColor(hex: string, scheme: "dark" | "light"): string {
  const hsl = hexToHsl(hex);
  if (!hsl) return hex;
  const shift = MUTED_LIGHTNESS_SHIFT[scheme];
  const l = scheme === "dark" ? hsl.l + (1 - hsl.l) * shift : hsl.l * (1 - shift);
  return hslToHex({ h: hsl.h, s: hsl.s / 2, l });
}
