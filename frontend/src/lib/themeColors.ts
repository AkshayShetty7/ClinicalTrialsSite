/**
 * Reads a CSS custom property so map / chart libraries (Leaflet, SVG charts)
 * that need literal colour strings still follow the theme tokens in
 * styles/index.css. Falls back to `fallback` (e.g. during SSR or tests).
 */
export function themeColor(token: string, fallback = "#000000"): string {
  if (typeof document === "undefined") return fallback;
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue(token.startsWith("--") ? token : `--${token}`)
    .trim();
  return raw || fallback;
}

/** Convert a #rrggbb token value into an rgba() string with the given alpha. */
export function themeColorAlpha(token: string, alpha: number, fallback = "#000000"): string {
  const hex = themeColor(token, fallback).replace("#", "");
  if (hex.length !== 6) return `rgba(0,0,0,${alpha})`;
  const n = parseInt(hex, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}