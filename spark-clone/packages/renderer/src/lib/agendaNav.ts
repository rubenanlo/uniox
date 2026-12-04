/**
 * Arrow-key focus across the Agenda view. Every event, free slot and chip is a
 * button marked `data-agenda-nav="left|right"`: ↑/↓ walk the items of the
 * column you're in, ←/→ jump to the item in the other column level with the
 * one focused. Enter then opens it like a click.
 */

export type NavKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

export interface NavItem {
  col: 'left' | 'right';
  /** Vertical centre on screen. */
  y: number;
}

/** Which item to focus next, or -1 to stay put. `current` is -1 when nothing in the view has focus. */
export function nextAgendaItem(
  items: NavItem[],
  current: number,
  key: NavKey,
  startAt = -1,
): number {
  if (!items.length) return -1;
  const inCol = (col: NavItem['col']) =>
    items.map((it, i) => ({ it, i })).filter((x) => x.it.col === col);
  if (current < 0) {
    // Nothing focused yet: ↑/↓ and → start on the timeline, ← on the left column.
    const col = key === 'ArrowLeft' ? 'left' : 'right';
    const list = inCol(col);
    if (!list.length) return inCol(col === 'left' ? 'right' : 'left')[0]?.i ?? -1;
    if (col === 'right' && startAt >= 0 && items[startAt]?.col === 'right') return startAt;
    return list[0]?.i ?? -1;
  }
  const cur = items[current];
  if (!cur) return -1;
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const list = inCol(cur.col);
    const at = list.findIndex((x) => x.i === current);
    const to = list[at + (key === 'ArrowDown' ? 1 : -1)];
    return to ? to.i : -1;
  }
  const other = key === 'ArrowLeft' ? 'left' : 'right';
  if (cur.col === other) return -1;
  const list = inCol(other);
  let best = list[0];
  if (!best) return -1;
  for (const x of list) if (Math.abs(x.it.y - cur.y) < Math.abs(best.it.y - cur.y)) best = x;
  return best.i;
}

/** Moves focus in the live Agenda DOM. Returns false when there was nothing to do. */
export function moveAgendaFocus(key: NavKey, root: ParentNode = document): boolean {
  const els = [...root.querySelectorAll<HTMLElement>('[data-agenda-nav]')].filter(
    (el) => el.offsetParent !== null,
  );
  const items = els.map((el) => {
    const r = el.getBoundingClientRect();
    return {
      col: el.dataset.agendaNav === 'left' ? 'left' : 'right',
      y: r.top + r.height / 2,
    } as NavItem;
  });
  const current = els.findIndex((el) => el === document.activeElement);
  const startAt = els.findIndex((el) => el.dataset.agendaStart !== undefined);
  const to = nextAgendaItem(items, current, key, startAt);
  const el = els[to];
  if (!el) return false;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  return true;
}
