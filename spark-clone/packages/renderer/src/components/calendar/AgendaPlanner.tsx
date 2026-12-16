import { useEffect, useState } from 'react';
import { extendGrid, suggestGroupSlots, type AvailabilityGrid } from '../../state/availability';
import { useCalendar } from '../../state/calendar';
import { PeopleCalendar } from '../reading/PeopleCalendar';

/**
 * Agenda's composer: a new event opens Find a time with the invite details
 * already showing, on the slot that was clicked. Add people to send them a
 * Google invite, or leave it as your own event.
 */
export function AgendaPlanner() {
  const planner = useCalendar((s) => s.planner);
  const setPlanner = useCalendar((s) => s.setPlanner);
  const refresh = useCalendar((s) => s.refresh);
  const [grid, setGrid] = useState<{ for: number; grid: AvailabilityGrid } | null>(null);

  useEffect(() => {
    if (!planner) return;
    let live = true;
    const minutes = Math.max(15, Math.round((planner.endMs - planner.startMs) / 60_000));
    void suggestGroupSlots([], minutes)
      // A new event weeks ahead: read up to two weeks past it so it opens there.
      .then((s) => extendGrid(s.grid, [], planner.startMs + 14 * 86_400_000))
      .then((s) => {
        if (live) setGrid({ for: planner.startMs, grid: s.grid });
      });
    return () => {
      live = false;
    };
  }, [planner]);

  if (!planner || grid?.for !== planner.startMs) return null;
  return (
    <PeopleCalendar
      key={planner.startMs}
      grid={grid.grid}
      people={[]}
      initial={[{ startMs: planner.startMs, endMs: planner.endMs, outsideMine: false }]}
      startInvite
      invite={{ title: '', accountId: '' }}
      onClose={() => {
        setPlanner(null);
        refresh();
      }}
    />
  );
}
