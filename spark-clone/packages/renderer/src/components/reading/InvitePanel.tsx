import { ChevronLeft, ChevronRight, Link2, Sparkles, Video, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Account, Calendar } from '@app/shared';
import { normalizeLink } from '../../lib/inviteDraft';
import { addMonths, monthGrid, monthLabel, startOfMonth } from '../../lib/calendarMonth';
import { cn } from '../../lib/utils';

/** What the invite panel edits; Find a time keeps it so the footer can send it. */
export interface InviteForm {
  title: string;
  description: string;
  /** The AI is still writing the description (and maybe the title). */
  writing: boolean;
  /** The description comes from the AI (an email); off for a blank event. */
  ai: boolean;
  meet: boolean;
  links: string[];
  calendarId: string;
}

/** The Google calendars an invite can go out from: each Google account's main calendar. */
export function inviteCalendars(calendars: Calendar[], accounts: Account[]) {
  return calendars
    .filter((c) => c.id.startsWith('acct:') && c.accountId)
    .map((c) => ({ cal: c, account: accounts.find((a) => a.id === c.accountId) }))
    .filter((x) => x.account?.authType === 'oauth-google')
    .map((x) => ({ id: x.cal.id, label: x.account!.email }));
}

function dayLabel(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const STEP_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

/**
 * A typed time on `day`: "2pm", "2:30 pm", "14:30", "1430", "9". A bare hour
 * from 1 to 6 means the afternoon (nobody meets at 3 AM). Null when unreadable.
 */
export function parseTime(text: string, day: number): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, '').replace(/\./g, '');
  const m = /^(\d{1,2})(?::?(\d{2}))?(a|am|p|pm)?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (min > 59 || h > 23) return null;
  const ap = m[3]?.[0];
  if (ap) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ap === 'p' ? 12 : 0);
  } else if (h >= 1 && h <= 6) h += 12;
  const d = new Date(day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, min).getTime();
}

const midnight = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

// One picker open at a time; Find a time's Esc closes it before the panel.
let closeOpenPopover: (() => void) | null = null;
/** Close the invite's date picker if it's open; true when it was. */
export function closeInvitePopover(): boolean {
  if (!closeOpenPopover) return false;
  closeOpenPopover();
  return true;
}

type DayInfo = { everyone: boolean; mine: boolean } | null;

/** The date pill: a month with a dot on days free for everyone, and one on days you have meetings. */
function DateField({
  slot,
  onMove,
  dayInfo,
  onShowMonth,
}: {
  slot: { startMs: number; endMs: number };
  onMove?: (s: { startMs: number; endMs: number }) => void;
  dayInfo?: (day: number) => DayInfo;
  onShowMonth?: (monthStart: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => startOfMonth(slot.startMs));
  const box = useRef<HTMLDivElement>(null);
  const [today] = useState(() => midnight(Date.now()));
  const picked = midnight(slot.startMs);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    closeOpenPopover = close;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    window.addEventListener('mousedown', away, true);
    return () => {
      if (closeOpenPopover === close) closeOpenPopover = null;
      window.removeEventListener('mousedown', away, true);
    };
  }, [open]);
  const showMonth = (m: number) => {
    setMonth(m);
    onShowMonth?.(m);
  };
  const pickDay = (day: number) => {
    // Same time of day, on the new day.
    const startMs = day + (slot.startMs - picked);
    onMove?.({ startMs, endMs: startMs + (slot.endMs - slot.startMs) });
    setOpen(false);
  };
  const { days } = monthGrid(month);
  const thisMonth = startOfMonth(today);
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => {
          if (!open) showMonth(startOfMonth(slot.startMs));
          setOpen((o) => !o);
        }}
        aria-expanded={open}
        aria-label="Change date"
        className={cn(
          'border-accent/50 bg-accent/10 hover:border-accent rounded-[9px] border px-2.5 py-1 whitespace-nowrap',
          open && 'border-accent ring-accent/25 ring-[3px]',
        )}
      >
        {dayLabel(slot.startMs)}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Pick a day"
          className="list-settle text-ink bg-surface/95 border-hairline absolute top-full left-0 z-30 mt-1.5 w-[272px] rounded-[16px] border p-3 shadow-[0_18px_50px_-12px_rgb(0_0_0/0.45)] backdrop-blur-xl"
        >
          <div className="mb-1.5 flex items-center gap-1">
            <span className="flex-1 pl-1 text-[13px] font-semibold">{monthLabel(month)}</span>
            <button
              onClick={() => showMonth(addMonths(month, -1))}
              disabled={month <= thisMonth}
              aria-label="Previous month"
              className="text-ink-muted hover:text-ink hover:bg-sunken/60 rounded-md p-1 disabled:opacity-30"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              onClick={() => showMonth(thisMonth)}
              className="text-ink-muted hover:text-ink hover:bg-sunken/60 rounded-md px-1.5 py-0.5 text-[12px]"
            >
              Today
            </button>
            <button
              onClick={() => showMonth(addMonths(month, 1))}
              aria-label="Next month"
              className="text-ink-muted hover:text-ink hover:bg-sunken/60 rounded-md p-1"
            >
              <ChevronRight size={14} />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
              <span key={i} className="text-ink-faint py-0.5 text-[10px] font-semibold">
                {d}
              </span>
            ))}
            {days.map((day) => {
              const date = new Date(day);
              const out = date.getMonth() !== new Date(month).getMonth();
              const weekend = date.getDay() === 0 || date.getDay() === 6;
              const past = day < today;
              const info = !out && !past && !weekend ? (dayInfo?.(day) ?? null) : null;
              const sel = day === picked;
              return (
                <button
                  key={day}
                  onClick={() => pickDay(day)}
                  // Find a time shows working days only.
                  disabled={past || weekend}
                  aria-label={date.toLocaleDateString(undefined, {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                  })}
                  aria-current={sel ? 'date' : undefined}
                  className={cn(
                    'relative flex h-[30px] items-center justify-center rounded-[8px] text-[12.5px] tabular-nums',
                    sel
                      ? 'bg-accent font-semibold text-white'
                      : 'hover:bg-sunken/70 disabled:hover:bg-transparent',
                    !sel && (out || past) && 'text-ink-faint/60',
                    !sel && !out && !past && weekend && 'text-ink-faint',
                    day === today && !sel && 'ring-ink-faint/60 ring-[1.5px] ring-inset',
                  )}
                >
                  {date.getDate()}
                  {info && (info.everyone || info.mine) && (
                    <span className="absolute bottom-[3px] flex gap-[3px]">
                      {info.everyone && (
                        <i className={cn('h-1 w-1 rounded-full', sel ? 'bg-white' : 'bg-accent')} />
                      )}
                      {info.mine && (
                        <i
                          className={cn(
                            'h-1 w-1 rounded-full',
                            sel ? 'bg-white/60' : 'bg-ink-faint',
                          )}
                        />
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="text-ink-muted mt-2 flex gap-3 px-1 text-[10.5px]">
            <span className="flex items-center gap-1.5">
              <i className="bg-accent h-1.5 w-1.5 rounded-full" />
              Everyone free
            </span>
            <span className="flex items-center gap-1.5">
              <i className="bg-ink-faint h-1.5 w-1.5 rounded-full" />
              You have meetings
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

/** One end of the time pill: shows the time, takes typing and ↑/↓ in 15-minute steps. */
function TimeInput({
  ms,
  day,
  label,
  onSet,
  onStep,
}: {
  ms: number;
  day: number;
  label: string;
  onSet: (ms: number) => void;
  onStep: (by: number) => void;
}) {
  // What's being typed; null shows the time itself.
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? TIME.format(ms);
  const bad = text !== null && parseTime(text, day) === null;
  return (
    <input
      value={shown}
      aria-label={label}
      // Only as wide as the time it shows.
      style={{ fieldSizing: 'content' } as React.CSSProperties}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setText(e.target.value);
        const t = parseTime(e.target.value, day);
        if (t !== null) onSet(t);
      }}
      onBlur={() => setText(null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          setText(null);
          onStep(e.key === 'ArrowUp' ? STEP_MS : -STEP_MS);
        } else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      className={cn(
        'focus:bg-accent/25 rounded-[5px] bg-transparent px-1 py-0.5 text-center tabular-nums outline-none',
        bad && 'text-[#e0794a]',
      )}
    />
  );
}

/** The time pill, typed over in place: start moves the meeting, end changes its length. */
function TimeField({
  slot,
  onMove,
}: {
  slot: { startMs: number; endMs: number };
  onMove: (s: { startMs: number; endMs: number }) => void;
}) {
  const len = slot.endMs - slot.startMs;
  const day = midnight(slot.startMs);
  const sameDay = (ms: number) => midnight(ms) === day && ms < day + DAY_MS;
  return (
    <span className="border-accent/50 bg-accent/10 focus-within:border-accent focus-within:ring-accent/25 inline-flex items-center rounded-[9px] border px-1 whitespace-nowrap focus-within:ring-[3px]">
      <TimeInput
        ms={slot.startMs}
        day={day}
        label="Start time"
        onSet={(t) => onMove({ startMs: t, endMs: t + len })}
        onStep={(by) =>
          sameDay(slot.startMs + by) &&
          onMove({ startMs: slot.startMs + by, endMs: slot.endMs + by })
        }
      />
      <span className="text-ink-faint">–</span>
      <TimeInput
        ms={slot.endMs}
        day={day}
        label="End time"
        onSet={(t) => t > slot.startMs && onMove({ startMs: slot.startMs, endMs: t })}
        onStep={(by) =>
          slot.endMs + by > slot.startMs && onMove({ startMs: slot.startMs, endMs: slot.endMs + by })
        }
      />
    </span>
  );
}

/**
 * The invite details beside the Find a time calendar: title, the picked time,
 * Google Meet, a description the AI writes from the email, and links. The
 * guests are the people ticked on the left.
 */
export function InvitePanel({
  form,
  setForm,
  slot,
  onMove,
  dayInfo,
  onShowMonth,
  choices,
  onClose,
}: {
  form: InviteForm;
  setForm: (f: (prev: InviteForm) => InviteForm) => void;
  slot: { startMs: number; endMs: number } | null;
  /** Move the invite to a new day or time (the calendar follows). */
  onMove?: (s: { startMs: number; endMs: number }) => void;
  /** The month picker's dots for a day; null when it isn't loaded yet. */
  dayInfo?: (day: number) => DayInfo;
  /** The month picker is showing this month: load its days. */
  onShowMonth?: (monthStart: number) => void;
  choices: { id: string; label: string }[];
  onClose: () => void;
}) {
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState(false);
  const addLink = () => {
    const url = normalizeLink(link);
    if (!url) {
      setLinkError(!!link.trim());
      return;
    }
    setForm((f) => ({ ...f, links: f.links.includes(url) ? f.links : [...f.links, url] }));
    setLink('');
    setLinkError(false);
  };
  const field =
    'border-hairline bg-sunken/50 focus:border-accent/60 w-full rounded-[10px] border px-3 py-2 text-[13px] outline-none';
  const label = 'text-ink-muted mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold';
  const minutes = slot ? Math.round((slot.endMs - slot.startMs) / 60_000) : 0;

  return (
    <div className="border-hairline flex w-[360px] shrink-0 flex-col gap-3 overflow-y-auto border-l px-4 py-3.5 select-text">
      <div className="flex items-center">
        <span className="text-[13px] font-semibold">Invite details</span>
        <span className="flex-1" />
        <button
          onClick={onClose}
          aria-label="Close invite details"
          className="text-ink-faint hover:text-ink rounded-md p-1"
        >
          <X size={14} />
        </button>
      </div>

      <input
        value={form.title}
        onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
        aria-label="Title"
        placeholder="Title"
        autoFocus={!form.title}
        className={cn(field, 'text-[15px] font-semibold')}
      />

      <div>
        <p className={label}>Time</p>
        {slot ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
            <DateField slot={slot} onMove={onMove} dayInfo={dayInfo} onShowMonth={onShowMonth} />
            {onMove ? (
              <TimeField slot={slot} onMove={onMove} />
            ) : (
              <span className="border-accent/50 bg-accent/10 rounded-[9px] border px-2.5 py-1 whitespace-nowrap tabular-nums">
                {TIME.format(slot.startMs)} – {TIME.format(slot.endMs)}
              </span>
            )}
            <span className="text-ink-faint">{minutes} min</span>
          </div>
        ) : (
          <p className="text-ink-muted text-[12.5px]">Pick a time on the calendar.</p>
        )}
      </div>

      {choices.length > 1 && (
        <div>
          <p className={label}>Calendar</p>
          <select
            value={form.calendarId}
            onChange={(e) => setForm((f) => ({ ...f, calendarId: e.target.value }))}
            aria-label="Calendar"
            className={cn(field, 'py-1.5')}
          >
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {form.meet ? (
        <div className="border-hairline bg-sunken/50 flex items-center gap-2.5 rounded-[10px] border px-3 py-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-[#1a73e8]/15 text-[#4c8df6]">
            <Video size={15} />
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block text-[13px]">Google Meet</span>
            <span className="text-ink-faint block text-[11.5px]">
              A link is created when the invite is sent
            </span>
          </span>
          <button
            onClick={() => setForm((f) => ({ ...f, meet: false }))}
            aria-label="Remove Google Meet"
            className="text-ink-faint hover:text-ink rounded p-0.5"
          >
            <X size={13} />
          </button>
        </div>
      ) : (
        <button
          onClick={() => setForm((f) => ({ ...f, meet: true }))}
          className="text-accent self-start text-[12.5px] font-semibold"
        >
          + Add Google Meet
        </button>
      )}

      <div>
        <p className={label}>
          Description
          {form.ai && (
          <span className="bg-accent/15 text-accent inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[10.5px] font-bold">
            <Sparkles size={9} />
            {form.writing ? 'Writing…' : 'Written by AI'}
          </span>
          )}
        </p>
        <textarea
          value={form.description}
          onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          aria-label="Description"
          rows={5}
          disabled={form.writing}
          placeholder={form.writing ? 'Writing a description from the email…' : 'What the meeting is for'}
          className={cn(field, 'resize-none leading-relaxed disabled:opacity-60')}
        />
      </div>

      <div>
        <p className={label}>Links</p>
        {form.links.map((l) => (
          <div key={l} className="group mb-1 flex items-center gap-2 text-[12.5px]">
            <Link2 size={13} className="text-ink-faint shrink-0" />
            <span className="text-accent min-w-0 flex-1 truncate">{l}</span>
            <button
              onClick={() => setForm((f) => ({ ...f, links: f.links.filter((x) => x !== l) }))}
              aria-label={`Remove ${l}`}
              className="text-ink-faint hover:text-ink rounded p-0.5"
            >
              <X size={12} />
            </button>
          </div>
        ))}
        <input
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            setLinkError(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              addLink();
            }
          }}
          onBlur={() => link.trim() && addLink()}
          placeholder="+ Paste a link (doc, sheet, agenda…)"
          aria-label="Add link"
          className={cn(
            'w-full rounded-[10px] border border-dashed bg-transparent px-3 py-2 text-[12.5px] outline-none',
            linkError ? 'border-[#e0794a]' : 'border-hairline focus:border-accent/60',
          )}
        />
        {linkError && <p className="mt-1 text-[11.5px] text-[#e0794a]">That doesn’t look like a link.</p>}
      </div>
    </div>
  );
}
