import { ChevronRight, Plus, Video } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Calendar, CalendarEvent } from '@app/shared';
import {
  allDayOn,
  durationLabel,
  eventColor,
  freeSlots,
  MIN_SLOT_MINS,
  type Slot,
  softFill,
  timedOn,
  trackPct,
  WORK_END,
  WORK_START,
} from '../../lib/agenda';
import { api } from '../../lib/api';
import { addDays, rangeForView, startOfDay, startOfWeek, timeLabel } from '../../lib/calendarMonth';
import { holidaysIn } from '../../lib/holidays';
import { cn } from '../../lib/utils';
import { useCalendar } from '../../state/calendar';
import { useVisibleEvents, useVisibleFrom } from './useNotionEvents';

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Wall clock, re-rendered once a minute on the minute (no animation frames). */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let id: ReturnType<typeof setInterval> | undefined;
    const t = setTimeout(
      () => {
        setNow(Date.now());
        id = setInterval(() => setNow(Date.now()), MIN);
      },
      MIN - (Date.now() % MIN),
    );
    return () => {
      clearTimeout(t);
      if (id) clearInterval(id);
    };
  }, []);
  return now;
}

/** Today and tomorrow's events, whatever span the list is paged to. Re-queried
 *  whenever the main range reloads (saves, syncs) and when the day rolls over. */
function useTodayAndTomorrow(today: number): CalendarEvent[] {
  const storeEvents = useCalendar((s) => s.events);
  const [stored, setStored] = useState<CalendarEvent[]>([]);
  const end = addDays(today, 2);
  useEffect(() => {
    let live = true;
    void api
      .query('calendar:events', { startMs: today, endMs: end })
      .then((rows) => live && setStored(rows))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [today, end, storeEvents]);
  return useVisibleFrom(stored, today, end);
}

const Eyebrow = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <p
    className={cn(
      'text-ink-faint font-mono text-[10.5px] font-semibold tracking-[0.16em] uppercase',
      className,
    )}
  >
    {children}
  </p>
);

/** "11:03" with any day-period ("AM") set small beside it. */
function BigClock({ now }: { now: number }) {
  const parts = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).formatToParts(now);
  const main = parts
    .filter((p) => p.type !== 'dayPeriod')
    .map((p) => p.value)
    .join('')
    .trim();
  const period = parts.find((p) => p.type === 'dayPeriod')?.value;
  return (
    <div className="text-ink flex items-baseline gap-2 tabular-nums">
      <span className="text-[68px] leading-[0.9] font-extralight tracking-[-0.04em]">{main}</span>
      {period && <span className="text-ink-muted text-[18px] font-light">{period}</span>}
    </div>
  );
}

/** The working day as a thin track: booked time washed, `lit` highlighted. */
export function DayTrack({
  events,
  lit,
  color = 'var(--color-aqua)',
  now,
  size = 'sm',
}: {
  events: CalendarEvent[];
  lit: Slot;
  color?: string;
  now?: number;
  size?: 'sm' | 'md';
}) {
  return (
    <div
      className={cn(
        'bg-sunken relative rounded-full',
        size === 'md' ? 'h-2' : 'h-1.5 overflow-hidden',
      )}
    >
      {events.map((e) => (
        <span
          key={e.id}
          className="bg-ink-faint/45 absolute top-0 bottom-0"
          style={{
            left: `${trackPct(e.startMs)}%`,
            width: `${trackPct(e.endMs) - trackPct(e.startMs)}%`,
          }}
        />
      ))}
      <span
        className={cn(
          'absolute rounded-full',
          size === 'md' ? '-top-0.5 -bottom-0.5' : 'top-0 bottom-0',
        )}
        style={{
          left: `${trackPct(lit.startMs)}%`,
          width: `${Math.max(1.5, trackPct(lit.endMs) - trackPct(lit.startMs))}%`,
          background: color,
        }}
      />
      {now !== undefined && trackPct(now) > 0 && trackPct(now) < 100 && (
        <span
          className="bg-danger absolute -top-1 -bottom-1 w-[2px] rounded-full"
          style={{ left: `${trackPct(now)}%` }}
        />
      )}
    </div>
  );
}

function FreeSlotList({
  label,
  slots,
  dayEvents,
  selected,
}: {
  label: string;
  slots: Slot[];
  dayEvents: CalendarEvent[];
  selected?: Slot;
}) {
  const bookSlot = useCalendar((s) => s.bookSlot);
  return (
    <div>
      <div className="text-ink-muted mb-1 text-[11.5px] font-medium">{label}</div>
      {!slots.length && <p className="text-ink-faint py-1 text-[12px]">No open time left</p>}
      {slots.map((f) => (
        <button
          key={f.startMs}
          onClick={() => bookSlot(f)}
          data-agenda-nav="left"
          className={cn(
            'group/slot hover:bg-surface focus-visible:bg-accent-soft outline-none -mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-1.5 text-left',
            selected?.startMs === f.startMs && 'bg-surface ring-1 ring-[var(--color-aqua)]',
          )}
        >
          <span className="text-ink shrink-0 text-[11.5px] whitespace-nowrap tabular-nums">
            {timeLabel(f.startMs)}–{timeLabel(f.endMs)}
          </span>
          <span className="min-w-6 flex-1">
            <DayTrack events={dayEvents} lit={f} />
          </span>
          <span className="text-ink-muted w-12 text-right text-[11.5px] tabular-nums group-hover/slot:hidden">
            {durationLabel(f.endMs - f.startMs)}
          </span>
          <span className="text-ink hidden w-12 items-center justify-end gap-0.5 text-[11.5px] font-medium group-hover/slot:flex">
            <Plus size={12} /> Book
          </span>
        </button>
      ))}
    </div>
  );
}

/** Left column: this moment, what's next, the rest of today and open time. */
function NowColumn({ now, calendars }: { now: number; calendars: Calendar[] }) {
  const openDetails = useCalendar((s) => s.openDetails);
  const rightPane = useCalendar((s) => s.rightPane);
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const events = useTodayAndTomorrow(today);

  const todays = timedOn(events, today);
  const tomorrows = timedOn(events, tomorrow);
  const current = todays.find((e) => e.startMs <= now && e.endMs > now);
  const upcoming = todays.filter((e) => e.startMs > now);
  const next = upcoming[0];
  const prevEnd = Math.max(
    today + WORK_START * HOUR,
    ...todays.filter((e) => e.endMs <= now).map((e) => e.endMs),
  );
  const progress = current
    ? (now - current.startMs) / (current.endMs - current.startMs)
    : next && next.startMs > prevEnd
      ? (now - prevEnd) / (next.startMs - prevEnd)
      : 0;
  const slotSel = rightPane.kind === 'form' ? rightPane.slot : undefined;

  return (
    <aside className="flex w-[272px] shrink-0 flex-col overflow-x-hidden overflow-y-auto px-2 pb-2">
      <BigClock now={now} />
      <p className="text-ink-muted mt-3 text-[14px]">
        {current ? (
          <>
            In <span className="text-ink font-medium">{current.title || '(untitled)'}</span> until{' '}
            {timeLabel(current.endMs)}
          </>
        ) : next ? (
          <>
            You're free for{' '}
            <span className="text-ink font-medium">{durationLabel(next.startMs - now)}</span>
          </>
        ) : (
          'Nothing else on today'
        )}
      </p>
      {(current || next) && (
        <div className="bg-sunken mt-3 h-1.5 overflow-hidden rounded-full">
          <div
            className="bg-ink-muted h-full rounded-full"
            style={{
              width: `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`,
            }}
          />
        </div>
      )}

      {next && (
        <button
          onClick={() => openDetails(next)}
          data-agenda-nav="left"
          className="bg-surface border-hairline hover:border-ink-faint/50 focus-visible:bg-accent-soft mt-7 rounded-2xl border p-4 text-left outline-none"
        >
          <Eyebrow>Next · in {durationLabel(next.startMs - now)}</Eyebrow>
          <div className="mt-2 flex items-start gap-3">
            <span
              className="mt-0.5 h-9 w-1 shrink-0 rounded-full"
              style={{ background: eventColor(next, calendars) }}
            />
            <div className="min-w-0">
              <div className="text-ink truncate text-[16px] font-semibold">
                {next.title || '(untitled)'}
              </div>
              <div className="text-ink-muted text-[12.5px] tabular-nums">
                {timeLabel(next.startMs)} – {timeLabel(next.endMs)}
              </div>
            </div>
          </div>
        </button>
      )}

      {upcoming.length > 1 && (
        <>
          <Eyebrow className="mt-7">Rest of today</Eyebrow>
          <div className="mt-2 flex flex-col">
            {upcoming.slice(1).map((e) => (
              <button
                key={e.id}
                onClick={() => openDetails(e)}
                data-agenda-nav="left"
                className="hover:bg-surface -mx-2 flex items-center gap-3 rounded-lg px-2 py-1 text-left text-[13px] outline-none focus-visible:bg-accent-soft"
              >
                <span className="text-ink-faint w-16 shrink-0 text-[11.5px] tabular-nums">
                  {timeLabel(e.startMs)}
                </span>
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: eventColor(e, calendars) }}
                />
                <span className="text-ink-muted truncate">{e.title || '(untitled)'}</span>
              </button>
            ))}
          </div>
        </>
      )}

      <div className="mt-7">
        <div className="flex items-baseline">
          <Eyebrow>Free slots</Eyebrow>
          <span className="text-ink-faint ml-auto text-[11px] tabular-nums">
            {timeLabel(today + WORK_START * HOUR)}–{timeLabel(today + WORK_END * HOUR)}
          </span>
        </div>
        <div className="mt-2.5 flex flex-col gap-3">
          <FreeSlotList
            label="Today"
            slots={freeSlots(events, today, now)}
            dayEvents={todays}
            selected={slotSel}
          />
          <FreeSlotList
            label="Tomorrow"
            slots={freeSlots(events, tomorrow)}
            dayEvents={tomorrows}
            selected={slotSel}
          />
        </div>
      </div>

      {allDayOn(events, today).length > 0 && (
        <div className="mt-auto pt-7">
          <Eyebrow>All day</Eyebrow>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {allDayOn(events, today).map((a) => (
              <button
                key={a.id}
                onClick={() => openDetails(a)}
                data-agenda-nav="left"
                className="text-ink focus-visible:ring-accent max-w-full truncate rounded-full px-2.5 py-1 text-[11.5px] outline-none focus-visible:ring-2"
                style={{ background: softFill(eventColor(a, calendars), 22) }}
              >
                {a.title || '(untitled)'}
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}

/** "4:30" and "PM" apart, so the time can be set big and the period small. */
function splitTime(ms: number): { main: string; period?: string } {
  const parts = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).formatToParts(ms);
  return {
    main: parts
      .filter((p) => p.type !== 'dayPeriod')
      .map((p) => p.value)
      .join('')
      .trim(),
    period: parts.find((p) => p.type === 'dayPeriod')?.value,
  };
}

/** A free stretch on the timeline: a light striped band with "+ Book". */
function FreeBand({ slot, label }: { slot: Slot; label: string }) {
  const bookSlot = useCalendar((s) => s.bookSlot);
  return (
    <button
      onClick={() => bookSlot(slot)}
      data-agenda-nav="right"
      className="free-band outline-none text-ink-muted hover:text-ink mb-3.5 ml-[124px] flex w-[calc(100%-124px)] items-center rounded-[10px] px-3 py-[7px] text-left text-[12.5px] tabular-nums"
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-accent ml-3 flex shrink-0 items-center gap-0.5 font-semibold">
        <Plus size={12} /> Book
      </span>
    </button>
  );
}

function freeLabel(slot: Slot, fromNow: boolean): string {
  const len = durationLabel(slot.endMs - slot.startMs);
  return fromNow
    ? `Free until ${timeLabel(slot.endMs)} · ${len}`
    : `Free ${timeLabel(slot.startMs)} – ${timeLabel(slot.endMs)} · ${len}`;
}

/** One event: the start time big on the left, a dot on the river, the title. */
function TimelineEvent({
  event,
  color,
  selected,
  done,
  last,
  now,
  start,
}: {
  event: CalendarEvent;
  color: string;
  selected: boolean;
  done: boolean;
  last: boolean;
  now: number;
  /** Where ↓ lands first in the view: the event you're in or next today. */
  start?: boolean;
}) {
  const openDetails = useCalendar((s) => s.openDetails);
  const { main, period } = splitTime(event.startMs);
  const len = event.endMs - event.startMs;
  const current = event.startMs <= now && event.endMs > now;
  return (
    <button
      onClick={() => openDetails(event)}
      data-agenda-nav="right"
      data-agenda-start={start ? '' : undefined}
      className={cn('group/ev flex w-full gap-3.5 text-left outline-none', done && 'opacity-50')}
    >
      <span className="w-[96px] shrink-0 text-right leading-[1.2] tabular-nums">
        <span className="text-ink block text-[19px] font-semibold tracking-[-0.01em]">{main}</span>
        <span className="text-ink-faint block text-[11.5px] font-medium">
          {period ? `${period} · ` : ''}
          {durationLabel(len)}
        </span>
      </span>
      <span className="flex w-3.5 shrink-0 flex-col items-center">
        <span
          className="mt-1.5 h-3 w-3 shrink-0 rounded-full"
          style={{
            background: color,
            boxShadow: `0 0 0 4px ${softFill(color, 16)}`,
          }}
        />
        {!last && <span className="bg-hairline mt-1 w-[2px] flex-1" />}
      </span>
      <span
        className={cn(
          'group-hover/ev:bg-surface group-focus-visible/ev:bg-accent-soft -mt-1 mb-2.5 min-w-0 flex-1 rounded-xl px-2.5 pt-1 pb-2',
          selected && 'bg-surface',
        )}
        style={selected ? { boxShadow: `0 0 0 1.5px ${color}` } : undefined}
      >
        <span className="flex items-center gap-2">
          <span className="text-ink min-w-0 truncate text-[15px] font-semibold">
            {event.eventType === 'outOfOffice' && '⊗ '}
            {event.title || '(untitled)'}
          </span>
          {event.meetingUrl && <Video size={14} className="text-ink-faint shrink-0" />}
        </span>
        <span className="text-ink-muted block text-[12.5px] tabular-nums">
          until {timeLabel(event.endMs)}
          {event.meetingUrl && ' · Google Meet'}
        </span>
        {current && (
          <>
            <span className="bg-hairline mt-2 block h-1 w-full max-w-[260px] overflow-hidden rounded-full">
              <span
                className="block h-full rounded-full"
                style={{
                  width: `${Math.round(((now - event.startMs) / len) * 100)}%`,
                  background: color,
                }}
              />
            </span>
            <span className="text-ink-faint mt-1 block text-[11.5px] tabular-nums">
              {durationLabel(now - event.startMs)} in · {durationLabel(event.endMs - now)} left
            </span>
          </>
        )}
      </span>
    </button>
  );
}

/** Right column: the coming days as a timeline, start times first and big. */
function AgendaList({ now, calendars }: { now: number; calendars: Calendar[] }) {
  const anchor = useCalendar((s) => s.anchor);
  const cursor = useCalendar((s) => s.cursor);
  const rightPane = useCalendar((s) => s.rightPane);
  const setView = useCalendar((s) => s.setView);
  const openDetails = useCalendar((s) => s.openDetails);
  const today = startOfDay(now);
  const { days, start, end } = useMemo(() => rangeForView('agenda', anchor), [anchor]);
  const weekStart = startOfWeek(today);
  const events = useVisibleEvents(Math.min(start, weekStart), end);
  const holidays = useMemo(() => holidaysIn(events, start, end), [events, start, end]);
  const selectedId = rightPane.kind === 'details' ? rightPane.event.id : undefined;
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the cursor day (arrow keys, go-to-date) in view.
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-day="${cursor}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [cursor]);

  const showsToday = today >= start && today < end;
  const behind = showsToday
    ? events.filter((e) => e.endMs <= now && e.startMs >= weekStart && !e.allDay).length
    : 0;

  return (
    <section
      ref={listRef}
      data-agenda-list
      className="border-hairline min-w-0 flex-1 overflow-x-hidden overflow-y-auto border-l pr-2 pb-10 pl-5"
    >
      {days.map((day) => {
        const isToday = day === today;
        const past = day < today;
        const timed = timedOn(events, day).filter((e) => !isToday || e.endMs > now);
        const allDay = allDayOn(events, day);
        const holiday = holidays.get(day);
        const free = past ? [] : freeSlots(events, day, isToday ? now : 0);
        const freeMs = free.reduce((n, s) => n + s.endMs - s.startMs, 0);
        let cur = isToday ? now : day + WORK_START * HOUR;
        const label = isToday
          ? 'Today'
          : day === addDays(today, 1)
            ? 'Tomorrow'
            : new Date(day).toLocaleDateString(undefined, { weekday: 'long' });
        const d = new Date(day);
        const otherMonth = d.getMonth() !== new Date(today).getMonth();
        const date =
          isToday || day === addDays(today, 1)
            ? `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${d.getDate()}`
            : `${d.getDate()}`;
        const month = otherMonth ? ` ${d.toLocaleDateString(undefined, { month: 'short' })}` : '';
        const meta = [
          timed.length ? `${timed.length} event${timed.length === 1 ? '' : 's'}` : '',
          freeMs ? `${durationLabel(freeMs)} free` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        return (
          <div
            key={day}
            data-day={day}
            className={cn(
              'pt-5',
              holiday &&
                'holiday-day mt-3 -ml-3 rounded-xl border-l-2 border-accent pb-3 pl-[10px]',
            )}
          >
            <div
              className={cn(
                'mb-3 flex flex-wrap items-baseline gap-x-2.5 gap-y-1',
                past && 'opacity-60',
              )}
            >
              <span
                className={cn(
                  'text-[12px] font-bold tracking-[0.1em] uppercase',
                  isToday ? 'text-danger' : day === cursor ? 'text-accent' : 'text-ink-muted',
                )}
              >
                {label} · {date}
                {month}
              </span>
              {holiday && (
                <span className="text-accent text-[10.5px] font-semibold tracking-[0.1em] uppercase">
                  Holiday
                </span>
              )}
              {meta && <span className="text-ink-faint text-[12.5px]">{meta}</span>}
              {isToday && behind > 0 && (
                <button
                  onClick={() => setView('week')}
                  data-agenda-nav="right"
                  className="text-ink-faint hover:text-ink focus-visible:text-accent outline-none ml-auto flex items-center gap-0.5 text-[12px]"
                >
                  {behind} earlier this week <ChevronRight size={12} />
                </button>
              )}
            </div>
            {allDay.length > 0 && (
              <div className="mb-3 ml-[124px] flex flex-wrap gap-1.5">
                {allDay.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => openDetails(a)}
                    data-agenda-nav="right"
                    className="text-ink focus-visible:ring-accent max-w-full truncate rounded-full px-2.5 py-0.5 text-[11.5px] outline-none hover:brightness-110 focus-visible:ring-2"
                    style={{
                      background: softFill(eventColor(a, calendars), 22),
                    }}
                  >
                    {a.title || '(untitled)'}
                  </button>
                ))}
              </div>
            )}
            {!timed.length && !past && (
              <FreeBand
                slot={{
                  startMs: Math.max(cur, day + WORK_START * HOUR),
                  endMs: day + WORK_END * HOUR,
                }}
                label={isToday ? 'Nothing else today' : 'Free all day'}
              />
            )}
            {!timed.length && past && (
              <p className="text-ink-faint mb-3 ml-[124px] text-[12px]">Nothing scheduled</p>
            )}
            {timed.map((e, i) => {
              const gap = { startMs: cur, endMs: e.startMs };
              const fromNow = isToday && cur === now;
              cur = Math.max(cur, e.endMs);
              return (
                <div key={e.id}>
                  {!past && gap.endMs - gap.startMs >= MIN_SLOT_MINS * MIN && (
                    <FreeBand slot={gap} label={freeLabel(gap, fromNow)} />
                  )}
                  <TimelineEvent
                    event={e}
                    color={eventColor(e, calendars)}
                    selected={e.id === selectedId}
                    done={e.endMs <= now}
                    last={i === timed.length - 1}
                    now={now}
                    start={isToday && i === 0}
                  />
                </div>
              );
            })}
          </div>
        );
      })}
    </section>
  );
}

export function AgendaView() {
  const calendars = useCalendar((s) => s.calendars);
  const now = useNow();
  return (
    <div className="flex min-h-0 flex-1 gap-8 px-5 pt-2">
      <NowColumn now={now} calendars={calendars} />
      <AgendaList now={now} calendars={calendars} />
    </div>
  );
}
