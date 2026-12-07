import type { GlassRect } from '@app/shared';

/** A screen rectangle (Electron's Rectangle, without importing electron). */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * macOS draws frameless windows with this corner radius (and clips their
 * vibrancy to it). Our panels are rounder, so each backdrop sits a little
 * inside its panel to keep its corners hidden under the panel's curve.
 */
const WINDOW_RADIUS = 10;

/** How far a backdrop sits inside a panel of radius `r` so its corners stay inside the panel's curve. */
export function backdropInset(radius: number): number {
  return Math.max(0, Math.ceil((radius - WINDOW_RADIUS) * (1 - Math.SQRT1_2)));
}

/** A panel's rect (in its window) moved to the screen and shrunk to where its blur goes. */
export function backdropBounds(rect: GlassRect, origin: { x: number; y: number }): Bounds | null {
  const d = backdropInset(rect.radius);
  const width = Math.round(rect.width - d * 2);
  const height = Math.round(rect.height - d * 2);
  if (width < 4 || height < 4) return null;
  return { x: Math.round(origin.x + rect.x + d), y: Math.round(origin.y + rect.y + d), width, height };
}


/**
 * A page's rects are in CSS pixels; windows are placed in screen points.
 * They differ by the page's zoom (View → Zoom In/Out). Chromium keeps zoom
 * per page URL, and the island loads the main window's page, so zooming the
 * main window zooms the island too: unscaled, every glass window came out
 * smaller and shifted toward the island's top-left corner (Ruben's Mac,
 * 2026-12-07, zoom level 0.5 ≈ 1.095×), leaving the text bare beside it.
 */
export function zoomRects(rects: GlassRect[], zoom: number): GlassRect[] {
  if (!Number.isFinite(zoom) || zoom <= 0 || zoom === 1) return rects;
  return rects.map((r) => ({
    x: r.x * zoom,
    y: r.y * zoom,
    width: r.width * zoom,
    height: r.height * zoom,
    radius: r.radius * zoom,
  }));
}
