import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import {
  cellStatus,
  mergeIntervals,
  type GroupSlot,
  type Participant,
} from '../../lib/availability';
import { cn, hueOf, initials } from '../../lib/utils';
import type { AvailabilityGrid } from '../../state/availability';
import { useTimesCalendarOpen } from './TimesCalendar';

const STEP = 30 * 60_000;
const DAY_MS = 86_400_000;
const PAGE = 5; // weekdays shown at once
const HEAD = 40; // px of the day header row
const MIN_ROW = 18; // px per half hour, at the least

function hm(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ms);
}

function hourLabel(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).format(ms).toLowerCase();
}

/** "4 – 8 January 2027", or "29 June – 3 July 2026" across months. */
function rangeLabel(a: number, b: number): string {
  const da = new Date(a);
  const db = new Date(b);
  const month = (d: Date) => d.toLocaleDateString(undefined, { month: 'long' });
  if (da.getMonth() === db.getMonth()) {
    return `${da.getDate()} – ${db.getDate()} ${month(db)} ${db.getFullYear()}`;
  }
  return `${da.getDate()} ${month(da)} – ${db.getDate()} ${month(db)} ${db.getFullYear()}`;
}

function firstName(p: { name?: string; email: string }): string {
  return (p.name || p.email).split(/[\s@]/)[0] ?? p.email;
}

function Face({ label }: { label: string }) {
  const h = hueOf(label);
  return (
    <span
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] text-[10px] font-bold text-white"
      style={{ background: `linear-gradient(135deg, hsl(${h} 62% 58%), hsl(${(h + 40) % 360} 62% 48%))` }}
    >
      {initials(label)}
    </span>
  );
}

/** Consecutive rows with the same truthy key, as [from, to) runs. */
function runs<T>(keys: (T | null)[]): { from: number; to: number; key: T }[] {
  const out: { from: number; to: number; key: T }[] = [];
  keys.forEach((k, i) => {
    if (k === null) return;
    const last = out[out.length - 1];
    if (last && last.to === i && last.key === k) last.to = i + 1;
    else out.push({ from: i, to: i + 1, key: k });
  });
  return out;
}

/**
 * The bigger "Pick on calendar" picker: everyone on the email in a list with
 * tick boxes, beside a week where the accent marks the times that suit
 * everyone still ticked. Your own meetings show as grey blocks. Click an
 * accent spot to pick it (the meeting length), click a pick to drop it.
 * Nothing changes the reply until "Add to reply".
 */
export function PeopleCalendar({
  grid,
  people,
  initial,
  onDone,
  onClose,
}: {
  grid: AvailabilityGrid;
  people: Participant[];
  initial: GroupSlot[];
  onDone: (picks: GroupSlot[]) => void;
  onClose: () => void;
}) {
  const [picks, setPicks] = useState<GroupSlot[]>(initial);
  const [withMe, setWithMe] = useState(true);
  const [off, setOff] = useState<Set<string>>(() => new Set());
  const [now] = useState(() => Date.now());
  const [viewH, setViewH] = useState(() => window.innerHeight);

  // Esc closes this and nothing underneath (the composer checks the flag too).
  useEffect(() => {
    useTimesCalendarOpen.setState(true, true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    const onResize = () => setViewH(window.innerHeight);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    return () => {
      useTimesCalendarOpen.setState(false, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
    };
  }, [onClose]);

  // Whole working weeks (Mon–Fri) covering the days the lookup read.
  const weeks = useMemo(() => {
    const mondays: number[] = [];
    for (const d of grid.days) {
      const date = new Date(d);
      const back = (date.getDay() + 6) % 7;
      const mon = new Date(date.getFullYear(), date.getMonth(), date.getDate() - back).getTime();
      if (!mondays.includes(mon)) mondays.push(mon);
    }
    return mondays.map((mon) =>
      Array.from({ length: PAGE }, (_, i) => {
        const m = new Date(mon);
        return new Date(m.getFullYear(), m.getMonth(), m.getDate() + i).getTime();
      }),
    );
  }, [grid.days]);
  const known = (day: number) => grid.days.includes(day);
  // Open on the week of the first pick, else the first chosen day.
  const [week, setWeek] = useState(() => {
    const target = initial[0]?.startMs ?? grid.chosenDays[0];
    const i = target === undefined ? 0 : weeks.findIndex((w) => target >= w[0]! && target < w[PAGE - 1]! + DAY_MS);
    return i < 0 ? 0 : i;
  });
  const shown = weeks[week] ?? [];

  const lo = Math.max(6, Math.floor(grid.startHour - 1));
  const hi = Math.min(22, Math.ceil(grid.endHour + 1));
  const rows = (hi - lo) * 2;
  const modalH = Math.min(760, viewH - 48);
  const row = Math.max(MIN_ROW, Math.floor((modalH - 64 - 64 - HEAD - 12) / rows));
  const bodyH = rows * row;
  const at = (day: number, r: number) => {
    const d = new Date(day);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), lo, r * 30).getTime();
  };

  const selected = people.filter((p) => !off.has(p.email));
  const ctx = {
    myBusy: withMe ? grid.myBusy : [],
    participants: selected,
    startHour: grid.startHour,
    endHour: grid.endHour,
  };
  const hidden = selected.filter((p) => !p.busy);

  const toggle = (email: string) =>
    setOff((s) => {
      const n = new Set(s);
      if (n.has(email)) n.delete(email);
      else n.add(email);
      return n;
    });

  const pickAt = useCallback(
    (day: number, r: number) => {
      const startMs = at(day, r);
      const hit = picks.find((p) => p.startMs <= startMs && startMs < p.endMs);
      if (hit) {
        setPicks(picks.filter((p) => p !== hit));
        return;
      }
      if (startMs < now) {
        toast('That time has already passed.');
        return;
      }
      const slot = { startMs, endMs: startMs + grid.durationMin * 60_000 };
      const status = cellStatus(slot, ctx);
      if (!status.ok) toast(`Heads up: ${status.issues.join(', ')}.`);
      setPicks(
        [
          ...picks.filter((p) => p.endMs <= slot.startMs || p.startMs >= slot.endMs),
          { ...slot, outsideMine: !status.inWindow },
        ].sort((a, b) => a.startMs - b.startMs),
      );
    },
    // at/ctx are derived from the props and state listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [picks, now, grid, withMe, off, lo],
  );

  const everyone = [
    { key: 'me', label: 'You', sub: 'Your calendars', on: withMe, flip: () => setWithMe((v) => !v) },
    ...people.map((p) => ({
      key: p.email,
      label: p.name || p.email,
      sub: !p.busy ? 'Calendar not shared' : p.name ? p.email : '',
      on: !off.has(p.email),
      flip: () => toggle(p.email),
    })),
  ];

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/25 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-label="Pick a time on everyone’s calendar"
        className="ai-glass chat-menu qr-enter text-ink flex w-[min(1040px,100%)] flex-col overflow-hidden rounded-[22px] select-none"
        style={{ height: modalH }}
      >
        {/* Header: title, week paging, close. */}
        <div className="border-hairline flex h-16 shrink-0 items-center gap-3 border-b px-5">
          <span className="text-[15px] font-semibold">Find a time</span>
          <span className="text-ink-muted truncate text-[12.5px]">
            Hover a spot to see who’s busy
          </span>
          <span className="flex-1" />
          <button
            onClick={() => setWeek((w) => Math.max(0, w - 1))}
            disabled={week === 0}
            aria-label="Earlier week"
            className="text-ink-muted hover:text-ink hover:bg-sunken rounded-md p-1 disabled:opacity-30"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            onClick={() => setWeek(0)}
            className="bg-sunken text-ink rounded-md px-2.5 py-1 text-[12.5px] font-semibold"
          >
            This week
          </button>
          <button
            onClick={() => setWeek((w) => Math.min(weeks.length - 1, w + 1))}
            disabled={week >= weeks.length - 1}
            aria-label="Later week"
            className="text-ink-muted hover:text-ink hover:bg-sunken rounded-md p-1 disabled:opacity-30"
          >
            <ChevronRight size={16} />
          </button>
          <span className="min-w-[180px] text-[13.5px] font-semibold whitespace-nowrap tabular-nums">
            {shown.length ? rangeLabel(shown[0]!, shown[shown.length - 1]!) : ''}
          </span>
          <button onClick={onClose} aria-label="Close" className="text-ink-faint hover:text-ink rounded-md p-1">
            <X size={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          {/* Everyone on the email, with a tick box each. */}
          <div className="border-hairline flex w-[220px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-3">
            <p className="text-ink-muted mx-2 mt-1 mb-1.5 text-[11.5px] font-semibold">On this email</p>
            {everyone.map((p) => (
              <button
                key={p.key}
                onClick={p.flip}
                aria-pressed={p.on}
                className="hover:bg-sunken/70 flex w-full items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-left"
              >
                <span
                  className={cn(
                    'flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border-[1.5px]',
                    p.on ? 'bg-accent border-accent' : 'border-ink-faint',
                  )}
                >
                  {p.on && (
                    <svg width="9" height="7" viewBox="0 0 9 7" aria-hidden>
                      <path d="M1 3.5 3.5 6 8 1" fill="none" stroke="white" strokeWidth="1.8" />
                    </svg>
                  )}
                </span>
                <span className={cn('flex min-w-0 flex-1 items-center gap-2.5', !p.on && 'opacity-40')}>
                  <Face label={p.label} />
                  <span className="min-w-0 leading-tight">
                    <span className="block truncate text-[13px]">{p.label}</span>
                    {p.sub && <span className="text-ink-faint block truncate text-[11px]">{p.sub}</span>}
                  </span>
                </span>
              </button>
            ))}
            <span className="flex-1" />
            <div className="text-ink-muted flex flex-col gap-1.5 px-2 pt-3 text-[11.5px]">
              <span className="flex items-center gap-2">
                <span
                  className="h-3 w-3 rounded-[3px]"
                  style={{ background: 'color-mix(in srgb, var(--color-accent) 34%, transparent)' }}
                />
                Free for everyone ticked
              </span>
              <span className="flex items-center gap-2">
                <span className="border-hairline bg-surface/70 h-3 w-3 rounded-[3px] border" />
                Your meetings
              </span>
              <span className="flex items-center gap-2">
                <span className="bg-accent h-3 w-3 rounded-[3px]" />
                Picked
              </span>
            </div>
          </div>

          {/* The week. */}
          <div className="min-w-0 flex-1 overflow-y-auto px-3 pb-3">
            <div className="flex">
              <div className="w-[52px] shrink-0">
                <div style={{ height: HEAD }} />
                <div className="relative" style={{ height: bodyH }}>
                  {Array.from({ length: hi - lo }, (_, i) => (
                    <span
                      key={i}
                      className={cn(
                        'text-ink-faint absolute right-2 text-[11px] whitespace-nowrap tabular-nums',
                        i === 0 ? 'translate-y-0' : '-translate-y-1/2',
                      )}
                      style={{ top: i * 2 * row }}
                    >
                      {hourLabel(at(shown[0] ?? now, i * 2))}
                    </span>
                  ))}
                </div>
              </div>
              {shown.map((day) => {
                const date = new Date(day);
                const isToday = day <= now && now < day + DAY_MS;
                const outside = !known(day);
                const cells = Array.from({ length: rows }, (_, r) => {
                  const startMs = at(day, r);
                  return {
                    startMs,
                    past: startMs < now || outside,
                    ...cellStatus({ startMs, endMs: startMs + STEP }, ctx),
                  };
                });
                const free = runs(cells.map((c) => (c.ok && !c.past ? (c.inWindow ? 'in' : 'out') : null)));
                const mine = withMe
                  ? mergeIntervals(grid.myBusy.filter((b) => b.startMs < at(day, rows) && b.endMs > at(day, 0)))
                  : [];
                const y = (ms: number) => Math.max(0, Math.min(bodyH, ((ms - at(day, 0)) / STEP) * row));
                return (
                  <div key={day} className="min-w-0 flex-1">
                    <div
                      className="border-hairline flex items-center justify-center gap-1.5 border-b"
                      style={{ height: HEAD }}
                    >
                      <span className="text-ink-muted text-[11px] font-semibold tracking-wide uppercase">
                        {date.toLocaleDateString(undefined, { weekday: 'short' })}
                      </span>
                      <span
                        className={cn(
                          'flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[14px] font-semibold tabular-nums',
                          isToday ? 'bg-accent text-white' : 'text-ink',
                        )}
                      >
                        {date.getDate()}
                      </span>
                    </div>
                    <div
                      className={cn('border-hairline relative border-l', outside ? 'cursor-not-allowed' : 'cursor-pointer')}
                      style={{
                        height: bodyH,
                        backgroundImage: outside
                          ? 'repeating-linear-gradient(135deg, transparent 0 4px, rgb(128 128 128 / 0.12) 4px 6px)'
                          : undefined,
                      }}
                      onMouseDown={(e) => {
                        if (e.button !== 0 || outside) return;
                        e.preventDefault();
                        const r = Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / row);
                        pickAt(day, Math.max(0, Math.min(rows - 1, r)));
                      }}
                    >
                      {Array.from({ length: hi - lo }, (_, i) => (
                        <div key={i} className="border-hairline absolute inset-x-0 border-t" style={{ top: i * 2 * row }} />
                      ))}
                      {isToday && !outside && (
                        <div
                          className="absolute inset-x-0 top-0"
                          style={{
                            height: y(now),
                            backgroundImage:
                              'repeating-linear-gradient(135deg, transparent 0 4px, rgb(128 128 128 / 0.12) 4px 6px)',
                          }}
                        />
                      )}
                      {free.map((f) => (
                        <div
                          key={f.from}
                          className="absolute inset-x-1 rounded-[7px]"
                          style={{
                            top: f.from * row + 1,
                            height: (f.to - f.from) * row - 2,
                            background: `color-mix(in srgb, var(--color-accent) ${f.key === 'in' ? 34 : 12}%, transparent)`,
                          }}
                        />
                      ))}
                      {mine.map((b) => (
                        <div
                          key={b.startMs}
                          className="border-hairline bg-surface/70 text-ink-muted absolute inset-x-1 overflow-hidden rounded-[7px] border px-2 py-0.5 text-[11px] leading-tight"
                          style={{ top: y(b.startMs) + 1, height: Math.max(row - 2, y(b.endMs) - y(b.startMs) - 2) }}
                        >
                          <span className="text-ink font-medium">Busy</span>
                        </div>
                      ))}
                      {cells.map((c, r) => (
                        <div
                          key={r}
                          className="absolute inset-x-0"
                          style={{ top: r * row, height: row }}
                          title={`${hm(c.startMs)} · ${
                            c.past ? (outside ? 'not looked up' : 'already passed') : c.ok ? 'free for everyone ticked' : c.issues.join(', ')
                          }`}
                        />
                      ))}
                      {picks
                        .filter((p) => p.startMs >= day && p.startMs < day + DAY_MS)
                        .map((p) => (
                          <div
                            key={p.startMs}
                            className="bg-accent pointer-events-none absolute inset-x-1 z-[2] overflow-hidden rounded-[7px] px-2 py-0.5 text-[11px] leading-tight font-semibold whitespace-nowrap text-white shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.5)]"
                            style={{ top: y(p.startMs) + 1, height: Math.max(row - 2, y(p.endMs) - y(p.startMs) - 2) }}
                          >
                            {hm(p.startMs)}
                          </div>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer: who isn't counted, then the actions. */}
        <div className="border-hairline flex h-16 shrink-0 items-center gap-3 border-t px-5">
          <span className="text-ink-muted min-w-0 flex-1 truncate text-[12.5px]">
            {hidden.length
              ? `${hidden.map(firstName).join(', ')} ${hidden.length > 1 ? 'don’t' : 'doesn’t'} share a calendar, so only their working hours count`
              : 'Click a free spot to pick it, click a pick to drop it'}
          </span>
          <button onClick={onClose} className="bg-sunken text-ink rounded-[9px] px-3.5 py-2 text-[13px] font-semibold">
            Cancel
          </button>
          <button
            onClick={() => onDone(picks)}
            className="bg-accent rounded-[9px] px-3.5 py-2 text-[13px] font-semibold text-white"
          >
            {picks.length ? `Add ${picks.length} time${picks.length > 1 ? 's' : ''} to reply` : 'Done'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
