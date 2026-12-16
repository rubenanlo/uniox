import type { CalendarEvent } from '@app/shared';
import { Search } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  agendaLines,
  applyChanges,
  type AgendaChange,
  type MeetingAgenda,
} from '../../lib/agendas/agenda';
import { newPointId, updateAgenda, type AgendaUpdate } from '../../lib/agendas/draft';
import { addAgendaToEvent } from '../../lib/brief/act';
import { eventsBetween } from '../../lib/brief/gather';
import { isMeeting } from '../../lib/brief/shape';
import { canEditEvent } from '../../lib/eventEdit';
import { useAgendas } from '../../state/agendas';
import { useCalendar } from '../../state/calendar';
import { FoldBox } from '../ai/BriefFold';
import { EventAgenda, meetingOf } from './EventAgenda';
import { openAgendaEvent, openAgendaSource } from './openSource';

const DAY = 86_400_000;
/** How far ahead "Prep an agenda for…" looks. */
const SEARCH_DAYS = 14;
/** ⌘J's ask for the search counts this long while the brief is still being made. */
const ASK_FRESH_MS = 60_000;

const TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const hour = (ms: number) => TIME.format(ms).replace(':00', '');
const dayName = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

function sinceLabel(ms: number, now = Date.now()): string {
  const start = new Date(now).setHours(0, 0, 0, 0);
  if (ms >= start) return `since ${TIME.format(ms)}`;
  if (ms >= start - DAY) return 'since yesterday';
  if (ms >= start - 6 * DAY)
    return `since ${new Date(ms).toLocaleDateString(undefined, { weekday: 'long' })}`;
  return `since ${new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

/** Meetings with other people (not holds, all-day or out-of-office) between two times. */
async function meetingsBetween(from: number, to: number): Promise<CalendarEvent[]> {
  const evs = await eventsBetween(from, to);
  return evs.filter(
    (e) => isMeeting(e) && e.eventType !== 'outOfOffice' && e.source !== 'notion' && e.endMs > from,
  );
}

/** The update for each agenda is read once per brief session, not on every render. */
const UPDATES = new Map<string, Promise<AgendaUpdate>>();

const TAG = { new: 'NEW', changed: 'CHANGED', done: 'DONE' } as const;

/**
 * One meeting in the Agendas section. With an agenda: what today's mail
 * changes (new, changed, done points) to accept or skip. Without one: a
 * one-click draft. Either way the agenda itself can be opened and edited here.
 */
function AgendaItem({ event, startOpen }: { event: CalendarEvent; startOpen?: boolean }) {
  const agenda = useAgendas((s) => (s.loaded ? s.get(event) : null));
  const has = !!agenda;
  const calendars = useCalendar((s) => s.calendars);
  const editable = canEditEvent(event, calendars);
  const [update, setUpdate] = useState<AgendaUpdate | null>(null);
  const [changes, setChanges] = useState<AgendaChange[]>([]);
  const [readFailed, setReadFailed] = useState(false);
  const [open, setOpen] = useState<'agenda' | 'draft' | null>(startOpen ? 'draft' : null);
  const [closing, setClosing] = useState(false);
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (!has) return;
    const a = useAgendas.getState().get(event);
    if (!a) return;
    let live = true;
    let job = UPDATES.get(a.eventId);
    if (!job) {
      job = updateAgenda(a, meetingOf(event).guests);
      UPDATES.set(a.eventId, job);
      job.catch(() => UPDATES.delete(a.eventId));
    }
    job.then(
      (u) => {
        if (!live) return;
        setUpdate(u);
        setChanges(u.changes);
        // New "Same topic?" questions join the agenda's own.
        const cur = useAgendas.getState().get(event);
        const fresh = u.asks.filter((x) => !cur?.asks.some((y) => y.threadId === x.threadId));
        if (cur && fresh.length)
          void useAgendas.getState().save({ ...cur, asks: [...cur.asks, ...fresh] });
      },
      () => live && setReadFailed(true),
    );
    return () => {
      live = false;
    };
  }, [has, event]);

  /** Write the agenda back; with nothing left to decide, mail up to this read counts as read. */
  const commit = (a: MeetingAgenda, points: MeetingAgenda['points'], left: AgendaChange[]) => {
    const next = {
      ...a,
      points,
      readUntil: left.length || !update ? a.readUntil : update.checkedAt,
    };
    void useAgendas.getState().save(next);
    if (a.shared && editable)
      void addAgendaToEvent(
        { eventId: event.id, startMs: event.startMs, endMs: event.endMs },
        agendaLines(points),
      ).then((err) => err && toast.error(err));
    if (!left.length) setSettled(true);
  };
  const accept = (cs: AgendaChange[]) => {
    const a = useAgendas.getState().get(event);
    if (!a) return;
    const left = changes.filter((c) => !cs.includes(c));
    setChanges(left);
    commit(a, applyChanges(a.points, cs, newPointId), left);
  };
  const skip = (c: AgendaChange) => {
    const a = useAgendas.getState().get(event);
    if (!a) return;
    const left = changes.filter((x) => x !== c);
    setChanges(left);
    commit(a, a.points, left);
  };

  const closed = useCallback(() => {
    setOpen(null);
    setClosing(false);
  }, []);

  const reading = has && !update && !readFailed;
  const asks = agenda?.asks.length ?? 0;
  const pointOf = (id?: string) => agenda?.points.find((p) => p.id === id)?.text;
  let line: string;
  if (!agenda)
    line = open === 'draft' ? 'Reading the last month of mail on the topic…' : 'No agenda yet.';
  else if (reading) line = `Reading new mail ${sinceLabel(agenda.readUntil)}…`;
  else if (changes.length)
    line = `${changes.length} update${changes.length === 1 ? '' : 's'} from mail ${sinceLabel(agenda.readUntil)}.`;
  else if (settled) line = 'Agenda updated.';
  else {
    const n = agenda.points.filter((p) => !p.done).length;
    line = `${n} point${n === 1 ? '' : 's'} · nothing new in your mail ${sinceLabel(agenda.readUntil)}.`;
  }

  return (
    <li data-mb-part className={open ? 'mb-on' : undefined}>
      <span className="mb-num mb-ag-time">{hour(event.startMs)}</span>
      <div className="min-w-0">
        <button className="mb-title" onClick={() => openAgendaEvent(event)}>
          {event.title || 'Meeting'}
          {new Date(event.startMs).toDateString() !== new Date().toDateString() && (
            <span className="mb-ag-day"> · {dayName(event.startMs)}</span>
          )}
        </button>
        <p>{line}</p>

        {changes.length > 0 && !open && (
          <div data-mb-fold className="mb-fold">
            <div className="mb-fold-lbl">
              <i />
              Suggested changes · read {update?.read} new email{update?.read === 1 ? '' : 's'}
            </div>
            <ul className="mb-ag-diff">
              {changes.map((c) => (
                <li key={c.id}>
                  <span className={`mb-ag-tag mb-ag-${c.kind}`}>{TAG[c.kind]}</span>
                  <span className="min-w-0">
                    {c.kind === 'done' ? <s>{c.text}</s> : c.text}
                    {c.kind === 'changed' && pointOf(c.pointId) && (
                      <small className="mb-ag-was">Was: {pointOf(c.pointId)}</small>
                    )}
                    {(c.why || c.source) && (
                      <small>
                        {c.source?.threadId ? (
                          <button className="mb-src" onClick={() => openAgendaSource(c.source!)}>
                            {c.why || c.source.label}
                          </button>
                        ) : (
                          c.why
                        )}
                      </small>
                    )}
                  </span>
                  <span className="mb-ag-acc">
                    <button className="mb-mini" onClick={() => accept([c])}>
                      Accept
                    </button>
                    <button className="mb-mini mb-mini-g" onClick={() => skip(c)}>
                      Skip
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <div className="mb-fold-bar">
              <button className="mb-btn" onClick={() => accept(changes)}>
                Accept all
              </button>
              <button className="mb-ghost" onClick={() => setOpen('agenda')}>
                Open agenda
                {asks > 0 && (
                  <span className="mb-fold-dim">
                    · {asks} question{asks === 1 ? '' : 's'}
                  </span>
                )}
              </button>
              <span className="flex-1" />
              <span className="mb-fold-dim text-[11px]">🔒 Only you</span>
            </div>
          </div>
        )}

        {open ? (
          <FoldBox
            label={agenda ? 'Agenda' : 'Draft agenda'}
            closing={closing}
            onClosed={closed}
            glideKey={agenda?.points.length ?? 0}
            bar={
              <button className="mb-ghost" onClick={() => setClosing(true)}>
                Done
              </button>
            }
          >
            <div className="mb-fold-body mb-ag-edit">
              <EventAgenda
                event={event}
                canShare={editable}
                autoDraft={open === 'draft'}
                onOpenSource={openAgendaSource}
              />
            </div>
          </FoldBox>
        ) : !agenda ? (
          <button className="mb-btn" onClick={() => setOpen('draft')}>
            ✨ Draft agenda
          </button>
        ) : (
          !changes.length &&
          !reading && (
            <button className="mb-ghost mb-ag-open" onClick={() => setOpen('agenda')}>
              Open agenda
            </button>
          )
        )}
      </div>
    </li>
  );
}

/** "Prep an agenda for…": any meeting in the next two weeks, by its title or a guest. */
function AgendaSearch({ onPick }: { onPick: (e: CalendarEvent) => void }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState<CalendarEvent[] | null>(null);
  const [hi, setHi] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const searchAt = useAgendas((s) => s.searchAt);

  const load = () => {
    if (all) return;
    const now = Date.now();
    void meetingsBetween(now, now + SEARCH_DAYS * DAY)
      .then(setAll)
      .catch(() => setAll([]));
  };
  // ⌘J → "Prep an agenda for…" lands here.
  useEffect(() => {
    if (!searchAt || Date.now() - searchAt > ASK_FRESH_MS) return;
    const el = input.current;
    if (!el) return;
    el.focus();
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [searchAt]);

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length
    ? (all ?? [])
        .filter((e) => {
          const hay = [e.title, ...(e.attendees ?? []).flatMap((a) => [a.name, a.email])]
            .join(' ')
            .toLowerCase();
          return words.every((w) => hay.includes(w));
        })
        .slice(0, 6)
    : [];
  const pick = (e: CalendarEvent) => {
    onPick(e);
    setQ('');
    input.current?.blur();
  };

  return (
    <div className="mb-ag-search-wrap" data-mb-part>
      <label className="mb-ag-search">
        <Search size={13} />
        <input
          ref={input}
          value={q}
          onFocus={load}
          onChange={(e) => {
            setQ(e.target.value);
            setHi(0);
            load();
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setHi((h) => Math.min(h + 1, found.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHi((h) => Math.max(h - 1, 0));
            } else if (e.key === 'Enter' && found[hi]) {
              e.preventDefault();
              pick(found[hi]);
            } else if (e.key === 'Escape' && q) {
              e.preventDefault();
              e.stopPropagation();
              setQ('');
            }
          }}
          placeholder="Prep an agenda for… a meeting or a person"
          aria-label="Prep an agenda for a meeting"
        />
        <kbd>⌘J</kbd>
      </label>
      {words.length > 0 && (
        <div className="mb-ag-drop" data-mb-menu role="listbox">
          {!all ? (
            <p>Looking through the next two weeks…</p>
          ) : !found.length ? (
            <p>No meeting in the next two weeks matches “{q.trim()}”.</p>
          ) : (
            found.map((e, i) => (
              <button
                key={e.id}
                role="option"
                aria-selected={i === hi}
                className={i === hi ? 'on' : undefined}
                onMouseEnter={() => setHi(i)}
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={() => pick(e)}
              >
                <span className="mb-ag-dot" />
                <span className="min-w-0 flex-1 truncate">{e.title || 'Meeting'}</span>
                <small>
                  {dayName(e.startMs)} · {hour(e.startMs)}
                  {e.attendees?.length
                    ? ` · ${e.attendees.length} guest${e.attendees.length === 1 ? '' : 's'}`
                    : ''}
                </small>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The brief's Agendas section: today's meetings, each with its agenda's
 * updates from new mail or a one-click draft, and "Prep an agenda for…" to
 * reach any meeting in the next two weeks.
 */
export function BriefAgendas({ madeAt }: { madeAt: number }) {
  const [today, setToday] = useState<CalendarEvent[] | null>(null);
  const [picked, setPicked] = useState<CalendarEvent[]>([]);

  useEffect(() => {
    void useAgendas.getState().load();
    let live = true;
    const now = Date.now();
    const end = new Date(now).setHours(24, 0, 0, 0);
    void meetingsBetween(now, end)
      .then((m) => live && setToday(m))
      .catch(() => live && setToday([]));
    return () => {
      live = false;
    };
  }, [madeAt]);

  if (!today) return null;
  const list = [...picked, ...today.filter((e) => !picked.some((p) => p.id === e.id))];
  return (
    <section className="mb-ag">
      <h2 data-mb-part>
        Agendas
        <span className="mb-ag-cnt">
          {' '}
          ·{' '}
          {today.length
            ? `${today.length} meeting${today.length === 1 ? '' : 's'} left today`
            : 'no more meetings today'}
        </span>
      </h2>
      <AgendaSearch onPick={(e) => setPicked((p) => [e, ...p.filter((x) => x.id !== e.id)])} />
      {list.length > 0 && (
        <ol className="mb-list mb-ag-list">
          {list.map((e) => (
            <AgendaItem key={e.id} event={e} startOpen={picked.some((p) => p.id === e.id)} />
          ))}
        </ol>
      )}
    </section>
  );
}
