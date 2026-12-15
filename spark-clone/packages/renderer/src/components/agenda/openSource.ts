import type { CalendarEvent } from '@app/shared';
import type { AgendaSource } from '../../lib/agendas/agenda';
import { useCalendar } from '../../state/calendar';
import { useBrief } from '../../state/brief';
import { useUi } from '../../state/store';

/** Open where an agenda point came from: its email in the inbox, or the Notion task. */
export function openAgendaSource(s: AgendaSource) {
  if (s.threadId) {
    useBrief.getState().close();
    const ui = useUi.getState();
    ui.setAccountFilter(undefined);
    ui.setView('inbox');
    ui.selectThread(s.threadId);
  } else if (s.url) {
    window.open(s.url, '_blank');
  }
}

/** Open a meeting's details in Calendar, leaving the brief. */
export function openAgendaEvent(e: CalendarEvent) {
  useBrief.getState().close();
  useUi.getState().setView('calendar');
  const cal = useCalendar.getState();
  cal.setCursor(e.startMs);
  cal.openDetails(e);
}
