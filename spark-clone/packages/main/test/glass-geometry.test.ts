import { describe, expect, it } from 'vitest';
import { backdropBounds, backdropInset, zoomRects } from '../src/glass-geometry';

describe('frosted island backdrops', () => {
  it('insets rounder panels further, so the blur window corners stay hidden', () => {
    expect(backdropInset(10)).toBe(0);
    expect(backdropInset(0)).toBe(0);
    expect(backdropInset(20)).toBe(3);
    expect(backdropInset(28)).toBe(6);
  });

  it('moves a panel to the screen and shrinks it by the inset', () => {
    expect(backdropBounds({ x: 310, y: 126, width: 820, height: 500, radius: 20 }, { x: 0, y: 25 })).toEqual({
      x: 313,
      y: 154,
      width: 814,
      height: 494,
    });
  });

  it('skips panels too small to blur', () => {
    expect(backdropBounds({ x: 0, y: 0, width: 3, height: 40, radius: 1 }, { x: 0, y: 0 })).toBeNull();
  });

  it('scales page rects by the zoom factor so the glass lands under a zoomed page', () => {
    const rect = { x: 100, y: 40, width: 680, height: 300, radius: 28 };
    expect(zoomRects([rect], 1)).toEqual([rect]);
    expect(zoomRects([rect], 1.25)).toEqual([{ x: 125, y: 50, width: 850, height: 375, radius: 35 }]);
    expect(zoomRects([rect], 0)).toEqual([rect]);
  });
});
