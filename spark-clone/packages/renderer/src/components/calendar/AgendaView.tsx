import {
  ChevronRight,
  Clock3,
  ListTodo,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Video,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Calendar, CalendarEvent } from "@app/shared";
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
} from "../../lib/agenda";
import { api } from "../../lib/api";
import {
  addDays,
  rangeForView,
  startOfDay,
  startOfWeek,
  timeLabel,
} from "../../lib/calendarMonth";
import { holidaysIn } from "../../lib/holidays";
import { cn } from "../../lib/utils";
import { useCalendar } from "../../state/calendar";
import { useVisibleEvents, useVisibleFrom } from "./useNotionEvents";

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
      .query("calendar:events", { startMs: today, endMs: end })
      .then((rows) => live && setStored(rows))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [today, end, storeEvents]);
  return useVisibleFrom(stored, today, end);
}

const Eyebrow = ({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) => (
  <p
    className={cn(
      "text-ink-faint font-mono text-[10.5px] font-semibold tracking-[0.16em] uppercase",
      className,
    )}
  >
    {children}
  </p>
);

/** "11:03" with any day-period ("AM") set small beside it. */
function BigClock({ now }: { now: number }) {
  const parts = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(now);
  const main = parts
    .filter((p) => p.type !== "dayPeriod")
    .map((p) => p.value)
    .join("")
    .trim();
  const period = parts.find((p) => p.type === "dayPeriod")?.value;
  return (
    <div className="text-ink flex items-baseline gap-2 tabular-nums">
      <span className="text-[68px] leading-[0.9] font-extralight tracking-[-0.04em]">
        {main}
      </span>
      {period && (
        <span className="text-ink-muted text-[18px] font-light">{period}</span>
      )}
    </div>
  );
}

/** The working day as a thin track: booked time washed, `lit` highlighted. */
export function DayTrack({
  events,
  lit,
  color = "var(--color-aqua)",
  now,
  size = "sm",
}: {
  events: CalendarEvent[];
  lit: Slot;
  color?: string;
  now?: number;
  size?: "sm" | "md";
}) {
  return (
    <div
      className={cn(
        "bg-sunken relative rounded-full",
        size === "md" ? "h-2" : "h-1.5 overflow-hidden",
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
          "absolute rounded-full",
          size === "md" ? "-top-0.5 -bottom-0.5" : "top-0 bottom-0",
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
      <div className="text-ink-muted mb-1 text-[11.5px] font-medium">
        {label}
      </div>
      {!slots.length && (
        <p className="text-ink-faint py-1 text-[12px]">No open time left</p>
      )}
      {slots.map((f) => (
        <button
          key={f.startMs}
          onClick={() => bookSlot(f)}
          data-agenda-nav="left"
          className={cn(
            "group/slot hover:bg-surface focus-visible:bg-accent-soft outline-none -mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-1.5 text-left",
            selected?.startMs === f.startMs &&
              "bg-surface ring-1 ring-[var(--color-aqua)]",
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

/** Today at this moment: what's on, what's next, and how far along. */
function useNowData(now: number) {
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
  return {
    today,
    tomorrow,
    events,
    todays,
    tomorrows,
    current,
    upcoming,
    next,
    progress,
  };
}
type NowData = ReturnType<typeof useNowData>;

/** The full pane: this moment, what's next, the rest of today and open time. */
function NowColumn({
  now,
  calendars,
  data,
}: {
  now: number;
  calendars: Calendar[];
  data: NowData;
}) {
  const openDetails = useCalendar((s) => s.openDetails);
  const rightPane = useCalendar((s) => s.rightPane);
  const {
    today,
    tomorrow,
    events,
    todays,
    tomorrows,
    current,
    upcoming,
    next,
    progress,
  } = data;
  const slotSel = rightPane.kind === "form" ? rightPane.slot : undefined;

  return (
    <div className="flex h-full w-[312px] flex-col overflow-x-hidden overflow-y-auto px-5 pt-2 pb-2">
      <BigClock now={now} />
      <p className="text-ink-muted mt-3 text-[14px]">
        {current ? (
          <>
            In{" "}
            <span className="text-ink font-medium">
              {current.title || "(untitled)"}
            </span>{" "}
            until {timeLabel(current.endMs)}
          </>
        ) : next ? (
          <>
            You're free for{" "}
            <span className="text-ink font-medium">
              {durationLabel(next.startMs - now)}
            </span>
          </>
        ) : (
          "Nothing else on today"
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
                {next.title || "(untitled)"}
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
                <span className="text-ink-muted truncate">
                  {e.title || "(untitled)"}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      <div className="mt-7">
        <div className="flex items-baseline">
          <Eyebrow>Free slots</Eyebrow>
          <span className="text-ink-faint ml-auto text-[11px] tabular-nums">
            {timeLabel(today + WORK_START * HOUR)}–
            {timeLabel(today + WORK_END * HOUR)}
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
                {a.title || "(untitled)"}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Minutes left, short enough for the rail's ring ("26m", "2h"). */
function shortLeft(ms: number): string {
  const mins = Math.max(0, Math.round(ms / MIN));
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h`;
}

/** A glass card floated beside the collapsed rail while its button is hovered
 *  or focused. Portalled, so the rail's clipping can't cut it off. */
function RailCard({
  label,
  children,
  card,
}: {
  label: string;
  children: ReactNode;
  card: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<DOMRect | null>(null);
  const show = () => setBox(ref.current?.getBoundingClientRect() ?? null);
  const hide = () => setBox(null);
  return (
    <span
      ref={ref}
      className="inline-flex"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocusCapture={show}
      onBlurCapture={hide}
    >
      {children}
      {box &&
        createPortal(
          <div
            role="tooltip"
            aria-label={label}
            style={{ top: box.top - 6, left: box.right + 10 }}
            className="tip-fade glass-float text-ink pointer-events-none fixed z-[200] w-60 rounded-2xl px-3.5 py-3 text-[12.5px]"
          >
            {card}
          </div>,
          document.body,
        )}
    </span>
  );
}

const RAIL_BTN =
  "glass-hover text-ink-muted hover:text-ink flex h-9 w-10 items-center justify-center rounded-full outline-none";

/** The folded pane: the time, a ring for the current stretch, the next event,
 *  and the rest of today / free slots on hover. */
function NowRail({
  now,
  calendars,
  data,
  onExpand,
}: {
  now: number;
  calendars: Calendar[];
  data: NowData;
  onExpand(): void;
}) {
  const openDetails = useCalendar((s) => s.openDetails);
  const { today, events, current, upcoming, next, progress } = data;
  const clock = splitTime(now);
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  const ringColor = current
    ? eventColor(current, calendars)
    : "var(--color-ink-muted)";
  const left = current ? current.endMs - now : next ? next.startMs - now : 0;
  const rest = upcoming.slice(1);
  const slots = freeSlots(events, today, now);
  const nextAt = next ? splitTime(next.startMs) : undefined;

  return (
    <div className="flex h-full flex-col items-center gap-4 overflow-hidden pt-2">
      <div className="text-ink text-center tabular-nums">
        <div className="text-[19px] leading-none font-semibold tracking-[-0.02em]">
          {clock.main}
        </div>
        {clock.period && (
          <div className="text-ink-muted mt-1 text-[10px]">{clock.period}</div>
        )}
      </div>

      {(current || next) && (
        <div
          role="img"
          aria-label={
            current
              ? `In ${current.title || "an event"}, ${durationLabel(left)} left`
              : `Free for ${durationLabel(left)}`
          }
          className="flex h-10 w-10 items-center justify-center rounded-full"
          style={{
            background: `conic-gradient(${ringColor} 0 ${pct}%, color-mix(in oklab, var(--color-ink) 12%, transparent) ${pct}% 100%)`,
          }}
        >
          <span className="bg-surface/90 text-ink-muted flex h-[30px] w-[30px] items-center justify-center rounded-full text-[10px] font-bold tabular-nums">
            {shortLeft(left)}
          </span>
        </div>
      )}

      {next && nextAt && (
        <button
          onClick={() => openDetails(next)}
          data-agenda-nav="left"
          aria-label={`Next: ${next.title || "(untitled)"} at ${timeLabel(next.startMs)}`}
          title={next.title || "(untitled)"}
          className="flex flex-col items-center gap-1 rounded-2xl px-1.5 py-2 outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
          style={{ background: softFill(eventColor(next, calendars), 16) }}
        >
          <span className="text-ink-muted text-[9px] font-bold tracking-[0.12em]">
            NEXT
          </span>
          <span
            className="h-2 w-2 rounded-full"
            style={{ background: eventColor(next, calendars) }}
          />
          <span className="text-ink text-[11px] font-semibold tabular-nums">
            {nextAt.main}
          </span>
        </button>
      )}

      <div className="h-px w-9 bg-black/[0.08] dark:bg-white/10" />

      <RailCard
        label="Rest of today"
        card={
          <>
            <Eyebrow className="mb-1.5">Rest of today</Eyebrow>
            {!rest.length && (
              <p className="text-ink-muted">Nothing else on today</p>
            )}
            {rest.slice(0, 5).map((e) => (
              <div key={e.id} className="flex h-[22px] items-center gap-2">
                <span className="text-ink-muted w-14 shrink-0 text-[11.5px] tabular-nums">
                  {timeLabel(e.startMs)}
                </span>
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: eventColor(e, calendars) }}
                />
                <span className="truncate">{e.title || "(untitled)"}</span>
              </div>
            ))}
            {rest.length > 5 && (
              <p className="text-ink-muted mt-1 text-[11.5px]">
                +{rest.length - 5} more
              </p>
            )}
          </>
        }
      >
        <button
          onClick={onExpand}
          aria-label="Rest of today"
          className={RAIL_BTN}
        >
          <ListTodo size={17} />
        </button>
      </RailCard>

      <RailCard
        label="Free slots"
        card={
          <>
            <Eyebrow className="mb-1.5">Free today</Eyebrow>
            {!slots.length && (
              <p className="text-ink-muted">No open time left</p>
            )}
            {slots.slice(0, 5).map((f) => (
              <div
                key={f.startMs}
                className="flex h-[22px] items-center justify-between gap-2"
              >
                <span className="tabular-nums">
                  {timeLabel(f.startMs)}–{timeLabel(f.endMs)}
                </span>
                <span className="text-ink-muted text-[11.5px] tabular-nums">
                  {durationLabel(f.endMs - f.startMs)}
                </span>
              </div>
            ))}
          </>
        }
      >
        <button onClick={onExpand} aria-label="Free slots" className={RAIL_BTN}>
          <Clock3 size={17} />
        </button>
      </RailCard>
    </div>
  );
}

/**
 * Agenda's left pane in Liquid glass (A2): flush with the window's left, top
 * and bottom edges, only its right edge floating over the agenda. `/` (as on
 * the mail views) folds it into a narrow rail.
 */
export function NowPane() {
  const calendars = useCalendar((s) => s.calendars);
  const open = useCalendar((s) => s.nowPaneOpen);
  const toggle = useCalendar((s) => s.toggleNowPane);
  const now = useNow();
  const data = useNowData(now);
  const isMac = navigator.platform.startsWith("Mac");
  return (
    <aside
      aria-label="Today"
      className={cn(
        "glass-pane relative z-20 flex h-full shrink-0 flex-col",
        "transition-[width] duration-[220ms] ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none",
        // Folded it still clears the traffic lights (x 16–68).
        open ? "w-[312px]" : isMac ? "w-[76px]" : "w-[60px]",
      )}
    >
      {isMac && <div className="titlebar-drag h-11 shrink-0" aria-hidden />}
      <div className="min-h-0 flex-1 overflow-hidden">
        {open ? (
          <NowColumn now={now} calendars={calendars} data={data} />
        ) : (
          <NowRail
            now={now}
            calendars={calendars}
            data={data}
            onExpand={toggle}
          />
        )}
      </div>
      <div
        className={cn(
          "mx-2.5 flex shrink-0 border-t border-black/[0.06] pt-2 pb-2.5 dark:border-white/10",
          open ? "justify-start" : "justify-center",
        )}
      >
        <button
          onClick={toggle}
          title={open ? "Fold to a rail  /" : "Open the pane  /"}
          aria-expanded={open}
          aria-label={open ? "Fold the today pane" : "Open the today pane"}
          className="glass-hover text-ink-muted hover:text-ink flex h-8 w-9 items-center justify-center rounded-full outline-none"
        >
          {open ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
        </button>
      </div>
    </aside>
  );
}

/** "4:30" and "PM" apart, so the time can be set big and the period small. */
function splitTime(ms: number): { main: string; period?: string } {
  const parts = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(ms);
  return {
    main: parts
      .filter((p) => p.type !== "dayPeriod")
      .map((p) => p.value)
      .join("")
      .trim(),
    period: parts.find((p) => p.type === "dayPeriod")?.value,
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
      data-agenda-start={start ? "" : undefined}
      className={cn(
        "group/ev flex w-full gap-3.5 text-left outline-none",
        done && "opacity-50",
      )}
    >
      <span className="w-[96px] shrink-0 text-right leading-[1.2] tabular-nums">
        <span className="text-ink block text-[19px] font-semibold tracking-[-0.01em]">
          {main}
        </span>
        <span className="text-ink-faint block text-[11.5px] font-medium">
          {period ? `${period} · ` : ""}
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
          "group-hover/ev:bg-surface group-focus-visible/ev:bg-accent-soft -mt-1 mb-2.5 min-w-0 flex-1 rounded-xl px-2.5 pt-1 pb-2",
          selected && "bg-surface",
        )}
        style={selected ? { boxShadow: `0 0 0 1.5px ${color}` } : undefined}
      >
        <span className="flex items-center gap-2">
          <span className="text-ink min-w-0 truncate text-[15px] font-semibold">
            {event.eventType === "outOfOffice" && "⊗ "}
            {event.title || "(untitled)"}
          </span>
          {event.meetingUrl && (
            <Video size={14} className="text-ink-faint shrink-0" />
          )}
        </span>
        <span className="text-ink-muted block text-[12.5px] tabular-nums">
          until {timeLabel(event.endMs)}
          {event.meetingUrl && " · Google Meet"}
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
              {durationLabel(now - event.startMs)} in ·{" "}
              {durationLabel(event.endMs - now)} left
            </span>
          </>
        )}
      </span>
    </button>
  );
}

/** Right column: the coming days as a timeline, start times first and big. */
function AgendaList({
  now,
  calendars,
}: {
  now: number;
  calendars: Calendar[];
}) {
  const anchor = useCalendar((s) => s.anchor);
  const cursor = useCalendar((s) => s.cursor);
  const rightPane = useCalendar((s) => s.rightPane);
  const setView = useCalendar((s) => s.setView);
  const openDetails = useCalendar((s) => s.openDetails);
  const today = startOfDay(now);
  const { days, start, end } = useMemo(
    () => rangeForView("agenda", anchor),
    [anchor],
  );
  const weekStart = startOfWeek(today);
  const events = useVisibleEvents(Math.min(start, weekStart), end);
  const holidays = useMemo(
    () => holidaysIn(events, start, end),
    [events, start, end],
  );
  const selectedId =
    rightPane.kind === "details" ? rightPane.event.id : undefined;
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the cursor day (arrow keys, go-to-date) in view.
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-day="${cursor}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [cursor]);

  const showsToday = today >= start && today < end;
  const behind = showsToday
    ? events.filter(
        (e) => e.endMs <= now && e.startMs >= weekStart && !e.allDay,
      ).length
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
        const timed = timedOn(events, day).filter(
          (e) => !isToday || e.endMs > now,
        );
        const allDay = allDayOn(events, day);
        const holiday = holidays.get(day);
        const free = past ? [] : freeSlots(events, day, isToday ? now : 0);
        const freeMs = free.reduce((n, s) => n + s.endMs - s.startMs, 0);
        let cur = isToday ? now : day + WORK_START * HOUR;
        const label = isToday
          ? "Today"
          : day === addDays(today, 1)
            ? "Tomorrow"
            : new Date(day).toLocaleDateString(undefined, { weekday: "long" });
        const d = new Date(day);
        const otherMonth = d.getMonth() !== new Date(today).getMonth();
        const date =
          isToday || day === addDays(today, 1)
            ? `${d.toLocaleDateString(undefined, { weekday: "short" })} ${d.getDate()}`
            : `${d.getDate()}`;
        const month = otherMonth
          ? ` ${d.toLocaleDateString(undefined, { month: "short" })}`
          : "";
        const meta = [
          timed.length
            ? `${timed.length} event${timed.length === 1 ? "" : "s"}`
            : "",
          freeMs ? `${durationLabel(freeMs)} free` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <div
            key={day}
            data-day={day}
            className={cn(
              "pt-5",
              holiday &&
                "holiday-day mt-3 -ml-3 rounded-xl border-l-2 border-accent pb-3 pl-[10px]",
            )}
          >
            <div
              className={cn(
                "mb-3 flex flex-wrap items-baseline gap-x-2.5 gap-y-1",
                past && "opacity-60",
              )}
            >
              <span
                className={cn(
                  "text-[12px] font-bold tracking-[0.1em] uppercase",
                  isToday
                    ? "text-danger"
                    : day === cursor
                      ? "text-accent"
                      : "text-ink-muted",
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
              {meta && (
                <span className="text-ink-faint text-[12.5px]">{meta}</span>
              )}
              {isToday && behind > 0 && (
                <button
                  onClick={() => setView("week")}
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
                    {a.title || "(untitled)"}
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
                label={isToday ? "Nothing else today" : "Free all day"}
              />
            )}
            {!timed.length && past && (
              <p className="text-ink-faint mb-3 ml-[124px] text-[12px]">
                Nothing scheduled
              </p>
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
  // The now pane sits beside the whole view (NowPane, rendered by CalendarView).
  return (
    <div className="flex min-h-0 flex-1 px-5 pt-2">
      <AgendaList now={now} calendars={calendars} />
    </div>
  );
}
