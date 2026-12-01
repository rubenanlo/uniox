import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { monthGrid } from '../src/lib/calendarMonth';
import { packLanes } from '../src/lib/eventLayout';

// Run in a zone with DST so the clocks-go-back day (25 h) falls inside the grid.
const ZONES = ['Europe/Madrid', 'America/New_York'];

describe.each(ZONES)('monthGrid in %s', (tz) => {
  const prev = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = tz;
  });
  afterAll(() => {
    process.env.TZ = prev;
  });

  it.each([
    [2026, 9], // October 2026: Europe falls back on the 25th
    [2026, 10], // November 2026: US falls back on the 1st
    [2026, 2], // March 2026: spring forward
    [2026, 11], // December 2026
  ])('%i-%i: 42 consecutive days, each in its weekday column', (y, m) => {
    const { days, gridStart, gridEnd } = monthGrid(new Date(y, m, 15).getTime());
    expect(days).toHaveLength(42);
    expect(new Set(days).size).toBe(42);
    days.forEach((ms, i) => {
      const d = new Date(ms);
      expect(d.getDay()).toBe(i % 7);
      expect(d.getHours()).toBe(0);
    });
    expect(gridStart).toBe(days[0]);
    const last = new Date(days[41]!);
    expect(gridEnd).toBe(
      new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).getTime(),
    );
    const first = days.findIndex((ms) => new Date(ms).getDate() === 1);
    expect(new Date(days[first]!).getDay()).toBe(new Date(y, m, 1).getDay());
  });

  it('December 2026 starts on Tuesday and the 18th is a Friday', () => {
    const { days } = monthGrid(new Date(2026, 11, 1).getTime());
    const idx1 = days.indexOf(new Date(2026, 11, 1).getTime());
    const idx18 = days.indexOf(new Date(2026, 11, 18).getTime());
    expect(idx1 % 7).toBe(2);
    expect(idx18 % 7).toBe(5);
  });

  it('places an all-day chip in the right columns across a DST week', () => {
    // Week of 2026-10-25 (Sun) to 2026-11-01 (Sun): Europe falls back on the 25th.
    // Week of 2026-03-29: Europe springs forward on the 29th.
    for (const [y, m, d] of [
      [2026, 9, 25],
      [2026, 2, 29],
      [2026, 2, 8],
    ] as const) {
      const rowStart = new Date(y, m, d).getTime();
      const rowEnd = new Date(y, m, d + 7).getTime();
      const ev = {
        startMs: new Date(y, m, d + 6).getTime(),
        endMs: new Date(y, m, d + 7).getTime(),
      } as never;
      const [p] = packLanes([ev], rowStart, rowEnd);
      expect(p!.startCol).toBe(6);
      expect(p!.span).toBe(1);
    }
  });
});
