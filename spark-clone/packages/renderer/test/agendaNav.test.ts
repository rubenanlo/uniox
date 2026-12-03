import { describe, expect, it } from 'vitest';
import { nextAgendaItem, type NavItem } from '../src/lib/agendaNav';

const items: NavItem[] = [
  { col: 'left', y: 100 },
  { col: 'left', y: 300 },
  { col: 'right', y: 90 },
  { col: 'right', y: 200 },
  { col: 'right', y: 310 },
];

describe('nextAgendaItem', () => {
  it('starts on the timeline, or on the left with ←', () => {
    expect(nextAgendaItem(items, -1, 'ArrowDown')).toBe(2);
    expect(nextAgendaItem(items, -1, 'ArrowDown', 3)).toBe(3);
    expect(nextAgendaItem(items, -1, 'ArrowLeft')).toBe(0);
  });
  it('walks within a column and stops at the ends', () => {
    expect(nextAgendaItem(items, 2, 'ArrowDown')).toBe(3);
    expect(nextAgendaItem(items, 3, 'ArrowUp')).toBe(2);
    expect(nextAgendaItem(items, 4, 'ArrowDown')).toBe(-1);
    expect(nextAgendaItem(items, 0, 'ArrowDown')).toBe(1);
  });
  it('jumps across to the level item', () => {
    expect(nextAgendaItem(items, 4, 'ArrowLeft')).toBe(1);
    expect(nextAgendaItem(items, 0, 'ArrowRight')).toBe(2);
    expect(nextAgendaItem(items, 1, 'ArrowRight')).toBe(4);
    expect(nextAgendaItem(items, 1, 'ArrowLeft')).toBe(-1);
  });
});
