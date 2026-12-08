import { AgendaPlanner } from './AgendaPlanner';
import { ChevronLeft, ChevronRight, PanelLeft, PanelRight } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { freeSlots } from '../../lib/agenda';
import { moveAgendaFocus } from '../../lib/agendaNav';
import { api } from '../../lib/api';
import { addDays, rangeForView, startOfDay, viewTitle } from '../../lib/calendarMonth';
import { expandEvent } from '../../lib/rrule';
import { cn } from '../../lib/utils';
import { assistantOwnsEscape } from '../../state/assistant';
import { newDraft, useCalendar } from '../../state/calendar';
import { useUi } from '../../state/store';
import { AGENDA_PANE_W, AgendaPane, AgendaView } from './AgendaView';
import { CalendarSearch } from './CalendarSearch';
import { CalendarsDialog } from './CalendarsDialog';
import { CalendarSidebar } from './CalendarSidebar';
import { MonthView } from './MonthView';
import { RightPane } from './RightPane';
import { AssistantButton } from '../TopBar';
import { TimeGrid } from './TimeGrid';
import { ViewSwitcher } from './ViewSwitcher';

function inEditable(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return (
    !!t &&
    (t.tagName === 'INPUT' ||
      t.tagName === 'TEXTAREA' ||
      t.tagName === 'SELECT' ||
      t.isContentEditable)
  );
}

/** Focus a native select and pop its option list (Chromium's showPicker). */
function openSelect(select: HTMLSelectElement) {
  select.focus();
  try {
    select.showPicker();
  } catch {
    // No user activation or unsupported: focus alone still lets ↑/↓ change it.
  }
}

/** F in Agenda: open the form on the next free slot today, else tomorrow. */
/** Opens Find a time on the first free slot of `dayMs` (from now on, when
 *  that's today), or of the next day when the rest of it is booked. */
async function bookNextFreeSlot(dayMs = Date.now()) {
  const now = Date.now();
  const day = Math.max(startOfDay(dayMs), startOfDay(now));
  const end = addDays(day, 2);
  const rows = await api.query('calendar:events', { startMs: day, endMs: end });
  const events = rows.flatMap((e) => expandEvent(e, day, end));
  const slot = freeSlots(events, day, now)[0] ?? freeSlots(events, addDays(day, 1))[0];
  const st = useCalendar.getState();
  if (slot) st.bookSlot(slot);
  else st.openForm(newDraft(day, st.calendars));
}

export function CalendarView({ onAddAccount }: { onAddAccount(): void }) {
  const s = useCalendar();
  const { view, anchor } = s;

  // Every visit to the calendar opens with the right pane collapsed (⌘/
  // brings it back): tuck it away as the view unmounts.
  useEffect(() => () => useCalendar.getState().collapseRightPane(), []);

  // Capture-phase so calendar keys win over KeymapProvider's bubble listener.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useUi.getState().view !== 'calendar') return;
      if (e.key === 'Escape' && assistantOwnsEscape()) return; // it closes the assistant first
      const st = useCalendar.getState();
      const meta = e.metaKey || e.ctrlKey;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };

      // Agenda's composer (Find a time) handles its own keys.
      if (st.planner) return;
      // The calendars modal owns the keyboard while open: Esc or P closes it,
      // everything else (typing in its people search) passes through.
      if (st.calendarsOpen) {
        if (e.key === 'Escape' || (e.key === 'p' && !meta && !e.altKey && !inEditable(e))) {
          e.preventDefault();
          e.stopImmediatePropagation();
          st.setCalendarsOpen(false);
        }
        return;
      }
      if (meta && e.key === '\\') {
        stop();
        st.toggleSidebar();
        return;
      }
      if (meta && e.key === '/') {
        stop();
        st.toggleRightPane();
        return;
      }
      // ⇧⌘J joins the open event's meeting (plain ⌘J is the assistant).
      if (meta && e.shiftKey && e.key.toLowerCase() === 'j') {
        const pane = st.rightPane;
        if (pane.kind === 'details' && pane.event.meetingUrl) {
          stop();
          window.open(pane.event.meetingUrl, '_blank');
        }
        return;
      }
      // ⌥↓ opens the event form's Account dropdown from anywhere in the form.
      if (e.altKey && !meta && e.key === 'ArrowDown') {
        const select = document.querySelector<HTMLSelectElement>('select[data-account-select]');
        if (select) {
          stop();
          openSelect(select);
        }
        return;
      }
      if (meta || e.altKey || inEditable(e)) return;
      // The revealed mail rail owns its keys (arrows walk it, Esc tucks it
      // away), just like on Home — don't swallow them here.
      if ((e.target as HTMLElement | null)?.closest?.('nav[aria-label="Mailboxes"]')) return;

      switch (e.key) {
        case 't':
          stop();
          st.goToday();
          return;
        case 'c':
          stop();
          void bookNextFreeSlot(st.cursor);
          return;
        case 'm':
          stop();
          st.setView('month');
          return;
        case 'w':
          stop();
          st.setView('week');
          return;
        case 'd':
          stop();
          st.setView('day');
          return;
        case 'a':
          stop();
          st.setView('agenda');
          return;
        case 'p':
          stop();
          st.setCalendarsOpen(true);
          return;
        case 'e':
          if (st.rightPane.kind !== 'details') return;
          stop();
          st.editEvent(st.rightPane.event);
          return;
        case 'f':
          if (st.view !== 'agenda') return;
          stop();
          void bookNextFreeSlot();
          return;
        case 'Enter':
          if ((e.target as HTMLElement | null)?.closest?.('button, a, input')) return;
          stop();
          void bookNextFreeSlot(st.cursor);
          return;
        case 'ArrowRight':
          stop();
          if (st.view === 'agenda') {
            moveAgendaFocus('ArrowRight');
            return;
          }
          st.moveCursorBy(1);
          return;
        case 'ArrowLeft':
          // Mirrors →: steps back a day and pages into past weeks/months. The
          // mail rail stays reachable with / (never ← here, which used to
          // reveal it at the range's left edge and block going back).
          stop();
          if (st.view === 'agenda') {
            moveAgendaFocus('ArrowLeft');
            return;
          }
          st.moveCursorBy(-1);
          return;
        case 'ArrowDown':
        case 'ArrowUp': {
          stop();
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          // Agenda: arrows walk every event, free slot and chip in the view.
          if (st.view === 'agenda') {
            if (!moveAgendaFocus(e.key))
              document.querySelector('[data-agenda-list]')?.scrollBy({ top: dir * 48 });
          } else if (st.view === 'month') st.moveCursorBy(dir * 7);
          // Week/Day: arrows scroll the time grid by one hour step (spec §1).
          else document.querySelector('[data-timegrid]')?.scrollBy({ top: dir * 48 });
          return;
        }
        case 'Escape':
          // stopImmediatePropagation: the Sidebar drawer also listens
          // capture-phase on window; stopPropagation alone wouldn't stop a
          // same-target sibling, and one Esc must do exactly one thing.
          e.preventDefault();
          e.stopImmediatePropagation();
          if (st.rightPane.kind !== 'shortcuts') {
            st.closePane();
            return;
          }
          useUi.getState().setView('home');
          return;
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    s.refresh();
    void s.loadCalendars();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const days = useMemo(() => rangeForView(view, anchor).days, [view, anchor]);

  return (
    <div
      // In Agenda the glass now pane floats at the window's left edge; the
      // rest of the calendar (and the mini month, if opened with ⌘\\) starts
      // past it.
      style={
        view === 'agenda'
          ? {
              // Expanded, the pane overlays the agenda rather than pushing
              // it, so the layout holds still while it opens and closes.
              paddingLeft: AGENDA_PANE_W.collapsed,
            }
          : undefined
      }
      className="relative flex h-full min-w-0 flex-1 py-10 transition-[padding] duration-[220ms] ease-[cubic-bezier(0.2,0,0,1)]"
    >
      {view === 'agenda' && <AgendaPane />}
      <CalendarSidebar onAddAccount={onAddAccount} />
      <CalendarsDialog onAddAccount={onAddAccount} />
      <AgendaPlanner />
      <div className="flex h-full min-w-0 flex-1 flex-col">
        {/* With the TopBar hidden, this header is the window-drag surface; when
            the calendar sidebar is collapsed it also clears the macOS traffic
            lights (same 84px inset the TopBar uses). */}
        <header className={cn('titlebar-drag flex items-center gap-2 px-5 pt-4 pb-3')}>
          {/* Agenda's pane has its own toggle at its foot. */}
          {view !== 'agenda' && (
            <button
              onClick={s.toggleSidebar}
              aria-label="Toggle calendar sidebar"
              className={cn(
                '-ml-1.5 flex h-8 w-8 items-center justify-center rounded-lg',
                s.sidebarOpen ? 'text-ink' : 'text-ink-muted hover:text-ink',
              )}
            >
              <PanelLeft size={15} />
            </button>
          )}
          {/* The assistant sits between the sidebar toggle and the month in
              the grids, and just after the date in Agenda. */}
          {view !== 'agenda' && <AssistantButton />}
          <h1 className="text-ink text-[19px] font-bold tracking-tight">
            {view === 'agenda'
              ? new Date(anchor).toLocaleDateString(undefined, {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                })
              : viewTitle(anchor)}
          </h1>
          {view === 'agenda' && <AssistantButton />}
          <div className="ml-auto flex items-center gap-1.5">
            <ViewSwitcher view={view} onChange={s.setView} />
            <button
              onClick={s.goToday}
              className="border-hairline text-ink-muted hover:bg-sunken hover:text-ink h-8 rounded-lg border px-3 text-[12.5px] font-medium"
            >
              Today
            </button>
            <button
              onClick={() => s.page(-1)}
              aria-label="Previous"
              className="text-ink-muted hover:bg-sunken hover:text-ink flex h-8 w-8 items-center justify-center rounded-lg"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              onClick={() => s.page(1)}
              aria-label="Next"
              className="text-ink-muted hover:bg-sunken hover:text-ink flex h-8 w-8 items-center justify-center rounded-lg"
            >
              <ChevronRight size={16} />
            </button>
            <button
              onClick={s.toggleRightPane}
              aria-label="Toggle side panel"
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-lg',
                s.rightPaneOpen ? 'text-ink' : 'text-ink-muted hover:text-ink',
              )}
            >
              <PanelRight size={15} />
            </button>
          </div>
        </header>
        {view === 'month' ? (
          <MonthView />
        ) : view === 'agenda' ? (
          <AgendaView />
        ) : (
          <TimeGrid days={days} />
        )}
      </div>
      <RightPane />
      <CalendarSearch />
    </div>
  );
}
