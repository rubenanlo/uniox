import { describe, expect, it } from 'vitest';
import { parseTime } from '../src/components/reading/InvitePanel';

const day = new Date(2026, 11, 16).getTime();
const at = (h: number, m = 0) => new Date(2026, 11, 16, h, m).getTime();

describe('parseTime', () => {
  it('reads typed times on the day', () => {
    expect(parseTime('2pm', day)).toBe(at(14));
    expect(parseTime('2:30 PM', day)).toBe(at(14, 30));
    expect(parseTime('9:15am', day)).toBe(at(9, 15));
    expect(parseTime('14:30', day)).toBe(at(14, 30));
    expect(parseTime('1430', day)).toBe(at(14, 30));
    expect(parseTime('12pm', day)).toBe(at(12));
    expect(parseTime('12am', day)).toBe(at(0));
  });
  it('takes a bare 1 to 6 as the afternoon', () => {
    expect(parseTime('3', day)).toBe(at(15));
    expect(parseTime('9', day)).toBe(at(9));
  });
  it('refuses what it cannot read', () => {
    expect(parseTime('', day)).toBeNull();
    expect(parseTime('2:75', day)).toBeNull();
    expect(parseTime('13pm', day)).toBeNull();
    expect(parseTime('soon', day)).toBeNull();
  });
});
