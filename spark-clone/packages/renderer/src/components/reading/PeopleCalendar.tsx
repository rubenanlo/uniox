import { ChevronLeft, ChevronRight, LoaderCircle, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import {
  cellStatus,
  mergeIntervals,
  type GroupSlot,
  type Participant,
} from '../../lib/availability';
import type { Address, Calendar, CalendarEvent, PersonFreeBusy } from '@app/shared';
import { api } from '../../lib/api';
import { eventColor, softFill } from '../../lib/agenda';
import { layoutColumns } from '../../lib/eventLayout';
import { inviteDescriptionHtml, nextFreeFor } from '../../lib/inviteDraft';
import { agendaKey, agendaLines } from '../../lib/agendas/agenda';
import type { AgendaMeeting } from '../../lib/agendas/draft';
import { withAgenda } from '../../lib/brief/compose';
import { useAgendas } from '../../state/agendas';
import { closeInvitePopover, InvitePanel, inviteCalendars, type InviteForm } from './InvitePanel';
import { cn, hueOf, initials } from '../../lib/utils';
import { extendGrid, type AvailabilityGrid } from '../../state/availability';
import { useTimesCalendarOpen } from './TimesCalendar';

const STEP = 30 * 60_000;
const DAY_MS = 86_400_000;
const PAGE = 5; // weekdays shown at once
const INVITE_PAGE = 3; // days shown while the invite details are open
const HEAD = 40; // px of the day header row
const MIN_ROW = 18; // px per half hour, at the least
const EXTEND_DAYS = 21; // days read each time Find a time pages past what it has
const LABEL = 52; // px of the hour labels

function hm(ms: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(ms);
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
      style={{
        background: `linear-gradient(135deg, hsl(${h} 62% 58%), hsl(${(h + 40) % 360} 62% 48%))`,
      }}
    >
      {initials(label)}
    </span>
  );
}

/** A tiny face on a meeting block: whose meeting it is. */
function MiniFace({ label }: { label: string }) {
  const h = hueOf(label);
  return (
    <span
      title={label}
      className="flex h-3.5 min-w-3.5 shrink-0 items-center justify-center rounded-[4px] px-[2px] text-[8px] font-bold text-white"
      style={{ background: `hsl(${h} 55% 52%)` }}
    >
      {initials(label)}
    </span>
  );
}

/** One meeting on the grid: yours, someone's, or one you share. */
interface Block {
  ev: CalendarEvent;
  /** Ticked people whose calendar shows it (not you). */
  who: Participant[];
}

const blockKey = (title: string, startMs: number, endMs: number) =>
  `${title.trim().toLowerCase()}|${startMs}|${endMs}`;

/** "Alyson and Helen are busy" from ["Alyson is busy", "Helen is busy"]; other issues as a list. */
function clashLine(issues: string[]): string {
  const busy = issues.filter((i) => / is busy$/.test(i)).map((i) => i.replace(/ is busy$/, ''));
  const rest = issues.filter((i) => !/ is busy$/.test(i));
  const names =
    busy.length > 1
      ? `${busy.slice(0, -1).join(', ')} and ${busy[busy.length - 1]} are busy`
      : busy.length
        ? `${busy[0]} is busy`
        : '';
  return [names, ...rest].filter(Boolean).join(', ');
}

function blankForm(title: string, ai: boolean): InviteForm {
  return {
    title,
    description: '',
    writing: ai,
    ai,
    meet: ai,
    links: [],
    calendarId: '',
    agenda: null,
  };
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

/** "Add someone": type a name or address, pick from your contacts or press Enter. */
function AddPerson({ onAdd }: { onAdd: (a: Address) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<Address[]>([]);
  const [hi, setHi] = useState(0);
  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) return;
    let live = true;
    void api.query('contacts:suggest', { query, limit: 6 }).then((rows) => {
      if (live) {
        setHits(rows);
        setHi(0);
      }
    });
    return () => {
      live = false;
    };
  }, [q]);
  const shown = q.trim().length >= 2 ? hits : [];
  const add = (a: Address) => {
    onAdd(a);
    setQ('');
    setHits([]);
  };
  return (
    <div className="relative mt-1.5 px-1">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHi((i) => Math.min(shown.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHi((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const pick = shown[hi];
            if (pick) add(pick);
            else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q.trim()))
              add({ name: '', email: q.trim() });
          }
        }}
        placeholder="+ Add someone"
        aria-label="Add someone"
        className="border-hairline placeholder:text-ink-muted focus:border-accent/60 w-full rounded-[9px] border bg-transparent px-2.5 py-1.5 text-[13px] outline-none"
      />
      {open && shown.length > 0 && (
        <div className="border-hairline bg-surface absolute inset-x-1 top-full z-10 mt-1 overflow-hidden rounded-[10px] border shadow-lg">
          {shown.map((a, i) => (
            <button
              key={a.email}
              onMouseDown={(e) => {
                e.preventDefault();
                add(a);
              }}
              className={cn('block w-full px-2.5 py-1.5 text-left', i === hi && 'bg-sunken')}
            >
              <span className="block truncate text-[12.5px]">{a.name || a.email}</span>
              {a.name && (
                <span className="text-ink-faint block truncate text-[11px]">{a.email}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The bigger "Pick on calendar" picker: everyone on the email in a list with
 * tick boxes, beside a week where the accent marks the times that suit
 * everyone still ticked. Your own meetings show as grey blocks. Click an
 * accent spot to pick it (the meeting length), click a pick to drop it.
 * Nothing changes the reply until "Add to reply". With `invite`, a picked time
 * can instead become a Google Calendar invite: the details slide in on the
 * right and the people ticked on the left are the guests.
 */
export function PeopleCalendar({
  grid: startGrid,
  people: startPeople,
  initial,
  onDone,
  onClose,
  invite,
  startInvite = false,
}: {
  grid: AvailabilityGrid;
  people: Participant[];
  initial: GroupSlot[];
  /** "Add to reply": absent when there is no reply (Agenda's composer). */
  onDone?: (picks: GroupSlot[], cc: Address[]) => void;
  onClose: () => void;
  /** Open with the invite details already showing (Agenda's composer). */
  startInvite?: boolean;
  /** Offer "Create invite…": the starting title, the AI writer, the email's account. */
  invite?: {
    title: string;
    write?: () => Promise<{ title: string; description: string }>;
    accountId: string;
  };
}) {
  // The grid and people grow as you page past the last loaded week: no end date.
  const [data, setData] = useState({ grid: startGrid, people: startPeople });
  const { grid, people } = data;
  const [extending, setExtending] = useState(false);
  const [picks, setPicks] = useState<GroupSlot[]>(initial);
  const [withMe, setWithMe] = useState(true);
  const [off, setOff] = useState<Set<string>>(() => new Set());
  // People added here: their free/busy counts, and they join the reply's Cc.
  const [added, setAdded] = useState<Participant[]>([]);
  // People just added whose calendar is still being fetched.
  const [pending, setPending] = useState<Address[]>([]);
  const [drag, setDrag] = useState<{
    day: number;
    a: number;
    b: number;
  } | null>(null);
  const [now] = useState(() => Date.now());
  const [viewH, setViewH] = useState(() => window.innerHeight);
  // The invite details (null until "Create invite…").
  const [form, setForm] = useState<InviteForm | null>(() =>
    startInvite && invite ? blankForm(invite.title, !!invite.write) : null,
  );
  const [sending, setSending] = useState(false);
  const [choices, setChoices] = useState<{ id: string; label: string }[]>([]);
  // Calendar colours, so your own meetings wear the same tint as in Calendar.
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  useEffect(() => {
    void api
      .query('calendar:list', undefined)
      .then(setCalendars)
      .catch(() => {});
  }, []);
  const inviting = form !== null;
  const page = inviting ? INVITE_PAGE : PAGE;
  const pageRef = useRef(page);
  useLayoutEffect(() => {
    pageRef.current = page;
  }, [page]);

  // What the window-level keys act on, kept current each render.
  const keys = useRef({ inviting: false, send: () => {}, closeInvite: () => {} });
  // Esc closes this and nothing underneath (the composer checks the flag too).
  useEffect(() => {
    useTimesCalendarOpen.setState(true, true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && keys.current.inviting) {
        e.preventDefault();
        e.stopImmediatePropagation();
        keys.current.send();
        return;
      }
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (closeInvitePopover()) return;
      // Esc closes the invite details first, then the picker. Opened as the
      // new-event composer (Agenda, C), the details are the whole point, so
      // Esc closes everything at once.
      if (keys.current.inviting && !startInvite) keys.current.closeInvite();
      else onClose();
    };
    const onResize = () => setViewH(window.innerHeight);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    return () => {
      useTimesCalendarOpen.setState(false, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
    };
  }, [onClose, startInvite]);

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
  const days = useMemo(() => weeks.flat(), [weeks]);
  // Open on the week of the first pick, else the first chosen day.
  const [startWeek] = useState(() => {
    const target = initial[0]?.startMs ?? grid.chosenDays[0];
    const i =
      target === undefined
        ? 0
        : weeks.findIndex((w) => target >= w[0]! && target < w[PAGE - 1]! + DAY_MS);
    return i < 0 ? 0 : i;
  });
  // The days scroll sideways, five at a time on screen, snapping to a day.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [colW, setColW] = useState(0);
  const [startDay] = useState(() => {
    if (!startInvite) return startWeek * PAGE;
    const t = initial[0]?.startMs ?? 0;
    const idx = days.findIndex((d) => t >= d && t < d + DAY_MS);
    return Math.max(0, Math.min(days.length - INVITE_PAGE, idx - 1));
  });
  const [first, setFirst] = useState(startDay);
  const firstRef = useRef(first);
  useLayoutEffect(() => {
    firstRef.current = first;
  }, [first]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setColW(Math.max(80, (el.clientWidth - LABEL) / pageRef.current));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const placed = useRef(false);
  const keepDay = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!colW || !el) return;
    // On first open the day strip can still be laid out narrow, so the browser
    // clamps scrollLeft to 0 and the picker shows the wrong days. Keep trying
    // for a few frames until the target position sticks.
    const target = (placed.current ? (keepDay.current ?? firstRef.current) : startDay) * colW;
    placed.current = true;
    keepDay.current = null;
    let tries = 0;
    let raf = 0;
    const place = () => {
      el.scrollLeft = target;
      if (Math.abs(el.scrollLeft - target) > 1 && ++tries < 30) raf = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(raf);
  }, [colW, startDay]);
  // Page width changes with the panel; measure again (ResizeObserver may not fire first).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) setColW(Math.max(80, (el.clientWidth - LABEL) / page));
  }, [page]);
  const scrollToDay = (i: number) =>
    scrollRef.current?.scrollTo({
      left: Math.max(0, Math.min(days.length - page, i)) * colW,
      behavior: 'smooth',
    });
  const shown = days.slice(first, first + page);

  // Near the last loaded week, read three more; a "Later" click past the end waits for them.
  const afterLoad = useRef<number | null>(null);
  const addedRef = useRef(added);
  useLayoutEffect(() => {
    addedRef.current = added;
  }, [added]);
  const loading = useRef(false);
  // The furthest day asked for while a read was running: read on to it next.
  const wanted = useRef(0);
  const dataRef = useRef(data);
  useLayoutEffect(() => {
    dataRef.current = data;
  }, [data]);
  const extendTo = (until: number) => {
    const { grid: g, people: ppl } = dataRef.current;
    const last = g.days[g.days.length - 1];
    if (last === undefined || until <= last) return;
    if (loading.current) {
      wanted.current = Math.max(wanted.current, until);
      return;
    }
    loading.current = true;
    setExtending(true);
    void extendGrid(g, [...ppl, ...addedRef.current], until)
      .then((r) => {
        const mine = new Set(ppl.map((p) => p.email));
        const next = { grid: r.grid, people: r.people.filter((p) => mine.has(p.email)) };
        dataRef.current = next;
        setData(next);
        const grown = new Map(r.people.filter((p) => !mine.has(p.email)).map((p) => [p.email, p]));
        setAdded((a) => a.map((p) => grown.get(p.email) ?? p));
      })
      .catch(() => {})
      .finally(() => {
        loading.current = false;
        setExtending(false);
        const more = wanted.current;
        wanted.current = 0;
        if (more) extendTo(more);
      });
  };
  const extendFrom = (at: number) => {
    if (at + page * 2 < days.length) return;
    const last = grid.days[grid.days.length - 1];
    if (last === undefined) return;
    const lastDay = new Date(last);
    extendTo(
      new Date(
        lastDay.getFullYear(),
        lastDay.getMonth(),
        lastDay.getDate() + EXTEND_DAYS,
      ).getTime(),
    );
  };
  // A day picked in the invite's month picker: once it's loaded, bring it into view.
  const jumpTo = useRef<number | null>(null);
  useEffect(() => {
    if (jumpTo.current !== null && colW) {
      const i = days.indexOf(jumpTo.current);
      if (i >= 0) {
        jumpTo.current = null;
        afterLoad.current = i - 1;
      }
    }
    if (afterLoad.current === null || !colW) return;
    const to = afterLoad.current;
    afterLoad.current = null;
    scrollRef.current?.scrollTo({
      left: Math.max(0, Math.min(days.length - page, to)) * colW,
      behavior: 'smooth',
    });
  }, [days, colW, page]);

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

  const everybody = [...people, ...added];
  const selected = everybody.filter((p) => !off.has(p.email));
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
    (day: number, r: number, endRow?: number) => {
      const startMs = at(day, r);
      const hit = picks.find((p) => p.startMs <= startMs && startMs < p.endMs);
      if (hit && endRow === undefined && !inviting) {
        setPicks(picks.filter((p) => p !== hit));
        return;
      }
      if (startMs < now) {
        toast('That time has already passed.');
        return;
      }
      const slot = {
        startMs,
        endMs: endRow === undefined ? startMs + grid.durationMin * 60_000 : at(day, endRow),
      };
      const status = cellStatus(slot, ctx);
      if (inviting) {
        // One invite, one time: a click moves it.
        setPicks([{ ...slot, outsideMine: !status.inWindow }]);
        return;
      }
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
    [picks, now, grid, withMe, off, lo, added, inviting],
  );

  const everyone = [
    {
      key: 'me',
      label: 'You',
      sub: 'Your calendars',
      on: withMe,
      flip: () => setWithMe((v) => !v),
      remove: undefined as (() => void) | undefined,
    },
    ...everybody.map((p) => ({
      key: p.email,
      label: p.name || p.email,
      sub: !p.busy ? 'Calendar not shared' : p.name ? p.email : '',
      on: !off.has(p.email),
      flip: () => toggle(p.email),
      remove: added.includes(p) ? () => setAdded((a) => a.filter((x) => x !== p)) : undefined,
    })),
  ];
  const addPerson = async (who: Address) => {
    const email = who.email.trim().toLowerCase();
    if (
      !email.includes('@') ||
      everybody.some((p) => p.email.toLowerCase() === email) ||
      pending.some((p) => p.email === email)
    )
      return;
    setPending((l) => [...l, { email, name: who.name }]);
    const startMs = days[0] ?? now;
    const endMs = (days[days.length - 1] ?? now) + DAY_MS;
    const fb = await api
      .query('calendar:freebusy', { emails: [email], startMs, endMs })
      .catch(() => ({}) as Record<string, PersonFreeBusy>);
    const mine = fb[email];
    setPending((l) => l.filter((p) => p.email !== email));
    setAdded((a) => [
      ...a,
      {
        email,
        name: who.name || undefined,
        timeZone: mine?.timeZone ?? null,
        zoneSource: mine?.timeZone ? 'google' : undefined,
        busy: mine?.busy ?? null,
        events: mine?.events ?? null,
      },
    ]);
  };

  // The invite: one time, the ticked people as guests, a warning when someone can't make it.
  const pick = inviting ? (picks[0] ?? null) : null;
  const guests = selected;
  const meetingTitle = form?.title.trim() || invite?.title || '';
  const agendaMeeting: AgendaMeeting | null =
    form && pick && meetingTitle
      ? {
          eventId: '',
          title: meetingTitle,
          startMs: pick.startMs,
          endMs: pick.endMs,
          guests: guests.map((p) => ({ email: p.email, name: p.name })),
          description: form.description,
        }
      : null;
  const clash = pick ? cellStatus(pick, ctx) : null;
  const next = pick && clash && !clash.ok ? nextFreeFor(pick, grid.days, ctx, now) : null;
  const busyAtPick = (email: string) =>
    !!pick &&
    !!everybody
      .find((p) => p.email === email)
      ?.busy?.some((b) => b.startMs < pick.endMs && b.endMs > pick.startMs);

  // The invite details' date and time fields move the pick; the week follows it.
  const moveTo = (slot: { startMs: number; endMs: number }) => {
    setPicks([{ ...slot, outsideMine: !cellStatus(slot, ctx).inWindow }]);
    const d = new Date(slot.startMs);
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const i = days.indexOf(day);
    if (i >= 0) {
      if (i < first || i >= first + page) scrollToDay(i - 1);
      return;
    }
    jumpTo.current = day;
    extendTo(day + 14 * DAY_MS);
  };
  // The month picker's dots: a day with time free for everyone ticked, a day you have meetings.
  const dayInfo = (day: number) => {
    if (!known(day)) return null;
    const len = pick ? pick.endMs - pick.startMs : grid.durationMin * 60_000;
    const d = new Date(day);
    const at = (m: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, m).getTime();
    let everyone = false;
    for (let m = grid.startHour * 60; m * 60_000 + len <= grid.endHour * 3_600_000; m += 30) {
      const slot = { startMs: at(m), endMs: at(m) + len };
      if (slot.startMs < now) continue;
      const st = cellStatus(slot, ctx);
      if (st.ok && st.inWindow) {
        everyone = true;
        break;
      }
    }
    const mine = grid.myEvents.some((e) => e.startMs < day + DAY_MS && e.endMs > day);
    return { everyone, mine };
  };
  const showMonth = (monthStart: number) => {
    const m = new Date(monthStart);
    extendTo(new Date(m.getFullYear(), m.getMonth() + 1, 0).getTime());
  };

  // Which calendar it goes out from, and the AI's title and description.
  const loadInvite = () => {
    if (!invite) return;
    void Promise.all([api.query('calendar:list', undefined), api.query('accounts:list', undefined)])
      .then(([cals, accts]) => {
        const google = inviteCalendars(cals, accts);
        // Without a Google account an event can still go on a local calendar.
        const list = google.length
          ? google
          : cals.filter((c) => c.source === 'local').map((c) => ({ id: c.id, label: c.name }));
        setChoices(list);
        const preferred =
          list.find((c) => c.id === `acct:${invite.accountId}`)?.id ?? list[0]?.id ?? '';
        setForm((f) => (f && !f.calendarId ? { ...f, calendarId: preferred } : f));
      })
      .catch(() => {});
    if (!invite.write) return;
    invite
      .write()
      .then((r) =>
        setForm(
          (f) =>
            f && {
              ...f,
              writing: false,
              description: f.description || r.description,
              // Keep a title the user already changed.
              title: f.title === invite.title ? r.title : f.title,
            },
        ),
      )
      .catch(() => setForm((f) => f && { ...f, writing: false }));
  };
  const started = useRef(false);
  useEffect(() => {
    if (!startInvite || started.current) return;
    started.current = true;
    loadInvite();
    // Once, on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const openInvite = () => {
    if (!invite || !picks.length) return;
    const first0 = picks[0]!;
    setPicks([first0]);
    const idx = days.findIndex((d) => first0.startMs >= d && first0.startMs < d + DAY_MS);
    keepDay.current = Math.max(0, Math.min(days.length - INVITE_PAGE, idx - 1));
    setForm(blankForm(invite.title, !!invite.write));
    loadInvite();
  };
  const closeInvite = () => {
    keepDay.current = first;
    setForm(null);
  };
  const send = async () => {
    if (!form || !pick || sending) return;
    if (!form.calendarId) {
      toast('Add a calendar account first.');
      return;
    }
    setSending(true);
    const title = form.title.trim() || invite?.title || 'New event';
    const points = (form.agenda?.points ?? []).filter((p) => p.text.trim());
    const agenda = form.agenda && points.length ? { ...form.agenda, points } : null;
    const description = inviteDescriptionHtml(form.description, form.links);
    const res = await api
      .command('calendar:event:save', {
        event: {
          calendarId: form.calendarId,
          title,
          // The agenda stays in Uniox unless "Share with guests" is on.
          description: agenda?.shared ? withAgenda(description, agendaLines(points)) : description,
          startMs: pick.startMs,
          endMs: pick.endMs,
          allDay: false,
          addMeet: form.meet,
          guests: guests.map((p) => ({
            email: p.email,
            ...(p.name ? { name: p.name } : {}),
          })),
        },
      })
      .catch((e: unknown) => ({ ok: false, id: '', error: String(e) }));
    setSending(false);
    if (!res.ok) {
      toast.error(res.error || 'Couldn’t send the invite.');
      return;
    }
    if (agenda) {
      void useAgendas.getState().save({
        eventId: res.id || agendaKey({ title, startMs: pick.startMs }),
        title,
        startMs: pick.startMs,
        endMs: pick.endMs,
        points: agenda.points,
        madeAt: agenda.madeAt,
        readUntil: agenda.readUntil,
        shared: agenda.shared,
        asks: agenda.asks,
      });
    }
    toast.success(
      guests.length ? `Invite sent to ${guests.map(firstName).join(', ')}` : 'Event added',
    );
    onClose();
  };
  useLayoutEffect(() => {
    keys.current = { inviting, send: () => void send(), closeInvite };
  });
  const calendarLabel = choices.find((c) => c.id === form?.calendarId)?.label;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/25 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-label="Pick a time on everyone’s calendar"
        className="ai-glass chat-menu find-time qr-enter text-ink flex flex-col overflow-hidden rounded-[22px] select-none"
        style={{ height: modalH, width: `min(${inviting ? 1220 : 1040}px, 100%)` }}
      >
        {/* Header: title, week paging, close. */}
        <div className="border-hairline flex h-16 shrink-0 items-center gap-3 border-b px-5">
          <span className="text-[15px] font-semibold">Find a time</span>
          <span className="text-ink-muted truncate text-[12.5px]">
            {inviting ? 'Pick another spot to move the invite' : 'Hover a spot to see who’s busy'}
          </span>
          <span className="flex-1" />
          <button
            onClick={() => scrollToDay(first - page)}
            disabled={first === 0}
            aria-label="Earlier days"
            className="text-ink-muted hover:text-ink hover:bg-sunken rounded-md p-1 disabled:opacity-30"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            onClick={() => scrollToDay(0)}
            className="bg-sunken text-ink rounded-md px-2.5 py-1 text-[12.5px] font-semibold"
          >
            This week
          </button>
          <button
            onClick={() => {
              if (first + page * 2 > days.length) afterLoad.current = first + page;
              scrollToDay(first + page);
              extendFrom(first + page);
            }}
            aria-label="Later days"
            className="text-ink-muted hover:text-ink hover:bg-sunken rounded-md p-1 disabled:opacity-30"
          >
            <ChevronRight size={16} />
          </button>
          <span className="min-w-[180px] text-[13.5px] font-semibold whitespace-nowrap tabular-nums">
            {shown.length ? rangeLabel(shown[0]!, shown[shown.length - 1]!) : ''}
          </span>
          <button
            onClick={onClose}
            aria-label="Close"
            className="text-ink-faint hover:text-ink rounded-md p-1"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          {/* Everyone on the email, with a tick box each. */}
          <div className="border-hairline flex w-[220px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-3">
            <p className="text-ink-muted mx-2 mt-1 mb-1.5 text-[11.5px] font-semibold">
              {inviting ? (everybody.length ? 'Invite goes to' : 'People') : 'On this email'}
            </p>
            {everyone.map((p) => (
              <div key={p.key} className="group relative">
                <button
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
                  <span
                    className={cn(
                      'flex min-w-0 flex-1 items-center gap-2.5',
                      !p.on && 'opacity-40',
                    )}
                  >
                    <Face label={p.label} />
                    <span className="min-w-0 leading-tight">
                      <span className="block truncate text-[13px]">{p.label}</span>
                      {p.sub && (
                        <span className="text-ink-faint block truncate text-[11px]">{p.sub}</span>
                      )}
                    </span>
                  </span>
                  {p.on && p.key !== 'me' && busyAtPick(p.key) && (
                    <span className="shrink-0 text-[11px] font-medium text-[#e0794a] group-hover:hidden">
                      Busy
                    </span>
                  )}
                </button>
                {p.remove && (
                  <button
                    onClick={p.remove}
                    aria-label={`Remove ${p.label}`}
                    className="text-ink-faint hover:text-ink absolute top-1/2 right-1.5 hidden -translate-y-1/2 rounded p-0.5 group-hover:block"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            ))}
            {pending.map((p) => (
              <div
                key={`pending:${p.email}`}
                role="status"
                aria-label={`Checking ${p.name || p.email}'s calendar`}
                className="list-settle flex items-center gap-2.5 px-2 py-1.5"
              >
                <span className="border-ink-faint/50 h-4 w-4 shrink-0 rounded-[5px] border-[1.5px]" />
                <span className="find-time-pending flex min-w-0 flex-1 items-center gap-2.5">
                  <Face label={p.name || p.email} />
                  <span className="min-w-0 leading-tight">
                    <span className="block truncate text-[13px]">{p.name || p.email}</span>
                    <span className="text-ink-faint block truncate text-[11px]">Checking…</span>
                  </span>
                </span>
                <LoaderCircle size={14} className="text-accent shrink-0 animate-spin" aria-hidden />
              </div>
            ))}
            <AddPerson onAdd={(a) => void addPerson(a)} />
            <span className="flex-1" />
            <div className="text-ink-muted flex flex-col gap-1.5 px-2 pt-3 text-[11.5px]">
              <span className="flex items-center gap-2">
                <span
                  className="h-3 w-3 rounded-[3px]"
                  style={{
                    background: 'color-mix(in srgb, var(--color-accent) 34%, transparent)',
                  }}
                />
                Free for everyone ticked
              </span>
              <span className="flex items-center gap-2">
                <span
                  className="h-3 w-3 rounded-[3px]"
                  style={{
                    // Meetings wear their calendar's tint: hint at a couple of them.
                    background: 'linear-gradient(135deg, #e8834a55 50%, #7c5cf055 50%)',
                  }}
                />
                Your meetings
              </span>
              <span className="flex items-center gap-2">
                <span className="bg-accent h-3 w-3 rounded-[3px]" />
                Picked
              </span>
            </div>
          </div>

          {/* The week. */}
          <div className="relative flex min-w-0 flex-1 flex-col">
            {(pending.length > 0 || extending) && (
              // A thin sweep under the day names while someone's calendar loads.
              <div
                aria-hidden
                className="find-time-sweep pointer-events-none absolute right-3 z-[4] h-[2px] overflow-hidden rounded-full"
                style={{ top: HEAD - 2, left: LABEL }}
              />
            )}
            <div
              ref={scrollRef}
              onScroll={(e) => {
                if (!colW) return;
                const at = Math.round(e.currentTarget.scrollLeft / colW);
                setFirst(at);
                extendFrom(at);
              }}
              className="no-scrollbar min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain pr-3 pb-3"
              style={{ scrollSnapType: 'x mandatory', scrollPaddingLeft: LABEL }}
            >
              <div className="flex" style={{ width: LABEL + colW * days.length }}>
                <div
                  className="bg-surface/80 sticky left-0 z-[3] shrink-0 backdrop-blur"
                  style={{ width: LABEL }}
                >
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
                {days.map((day) => {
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
                  const free = runs(
                    cells.map((c) => (c.ok && !c.past ? (c.inWindow ? 'in' : 'out') : null)),
                  );
                  const inView = (b: { startMs: number; endMs: number }) =>
                    b.startMs < at(day, rows) && b.endMs > at(day, 0);
                  // Your own meetings by name; any busy time they don't explain stays "Busy".
                  // Your meetings, then ticked people's named ones; one shared meeting is one block.
                  const byKey = new Map<string, Block>();
                  if (withMe)
                    for (const ev of (grid.myEvents ?? []).filter(inView))
                      byKey.set(blockKey(ev.title || ev.id, ev.startMs, ev.endMs), { ev, who: [] });
                  for (const p of selected)
                    for (const e of (p.events ?? []).filter(inView)) {
                      // Untitled (private, or free/busy only): the free shading already says it.
                      if (!e.title) continue;
                      const k = blockKey(e.title, e.startMs, e.endMs);
                      const b = byKey.get(k);
                      if (b) {
                        if (!b.who.includes(p)) b.who.push(p);
                        continue;
                      }
                      byKey.set(k, {
                        ev: {
                          id: `${p.email}:${k}`,
                          calendarId: `person:${p.email}`,
                          source: 'google',
                          title: e.title,
                          startMs: e.startMs,
                          endMs: e.endMs,
                          allDay: false,
                          eventType: 'default',
                          readOnly: true,
                        },
                        who: [p],
                      });
                    }
                  const blocks = new Map([...byKey.values()].map((b) => [b.ev, b]));
                  const mine = layoutColumns([...blocks.keys()]);
                  const unnamed = withMe
                    ? mergeIntervals(
                        grid.myBusy
                          .filter(inView)
                          .filter(
                            (b) =>
                              !(grid.myEvents ?? []).some(
                                (m) => m.startMs <= b.startMs && m.endMs >= b.endMs,
                              ),
                          ),
                      )
                    : [];
                  const y = (ms: number) =>
                    Math.max(0, Math.min(bodyH, ((ms - at(day, 0)) / STEP) * row));
                  return (
                    <div
                      key={day}
                      className="shrink-0"
                      style={{ width: colW, scrollSnapAlign: 'start' }}
                    >
                      <div
                        className="border-hairline flex items-center justify-center gap-1.5 border-b"
                        style={{ height: HEAD }}
                      >
                        <span className="text-ink-muted text-[11px] font-semibold tracking-wide uppercase">
                          {date.toLocaleDateString(undefined, {
                            weekday: 'short',
                          })}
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
                        className={cn(
                          'border-hairline relative border-l',
                          outside ? 'cursor-not-allowed' : 'cursor-pointer',
                        )}
                        style={{
                          height: bodyH,
                          backgroundImage: outside
                            ? 'repeating-linear-gradient(135deg, transparent 0 4px, rgb(128 128 128 / 0.12) 4px 6px)'
                            : undefined,
                        }}
                        onMouseDown={(e) => {
                          if (e.button !== 0 || outside) return;
                          e.preventDefault();
                          // Click for the meeting length, or hold and drag for any length.
                          const col = e.currentTarget;
                          const rowAt = (ev: { clientY: number }) =>
                            Math.max(
                              0,
                              Math.min(
                                rows - 1,
                                Math.floor((ev.clientY - col.getBoundingClientRect().top) / row),
                              ),
                            );
                          const a = rowAt(e);
                          setDrag({ day, a, b: a });
                          const move = (ev: MouseEvent) => setDrag({ day, a, b: rowAt(ev) });
                          const up = (ev: MouseEvent) => {
                            window.removeEventListener('mousemove', move);
                            window.removeEventListener('mouseup', up);
                            setDrag(null);
                            const b = rowAt(ev);
                            if (a === b) pickAt(day, a);
                            else pickAt(day, Math.min(a, b), Math.max(a, b) + 1);
                          };
                          window.addEventListener('mousemove', move);
                          window.addEventListener('mouseup', up);
                        }}
                      >
                        {Array.from({ length: hi - lo }, (_, i) => (
                          <div
                            key={i}
                            className="border-hairline absolute inset-x-0 border-t"
                            style={{ top: i * 2 * row }}
                          />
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
                        {unnamed.map((b) => (
                          <div
                            key={`busy-${b.startMs}`}
                            className="border-hairline bg-surface/70 text-ink-muted absolute inset-x-1 overflow-hidden rounded-[7px] border px-2 py-0.5 text-[11px] leading-tight"
                            style={{
                              top: y(b.startMs) + 1,
                              height: Math.max(row - 2, y(b.endMs) - y(b.startMs) - 2),
                            }}
                          >
                            <span className="text-ink font-medium">Busy</span>
                          </div>
                        ))}
                        {mine.map(({ event: ev, col, cols }) => {
                          const h = Math.max(row - 2, y(ev.endMs) - y(ev.startMs) - 2);
                          const who = blocks.get(ev)?.who ?? [];
                          const theirs = ev.calendarId.startsWith('person:');
                          // Someone else's meeting wears their face colour; yours, the calendar's.
                          const color = theirs
                            ? `hsl(${hueOf(who[0]?.name || who[0]?.email || '')} 55% 55%)`
                            : eventColor(ev, calendars);
                          const faces = who.length > 0 && (
                            <span className="absolute top-[3px] right-1 flex gap-0.5">
                              {who.slice(0, 3).map((p) => (
                                <MiniFace key={p.email} label={p.name || p.email} />
                              ))}
                            </span>
                          );
                          const time = `${hm(ev.startMs)} – ${hm(ev.endMs)}`;
                          // Room for a second line once the block is about two lines tall.
                          const tall = h >= 30;
                          return (
                            <div
                              key={`${ev.id}-${ev.startMs}`}
                              className="bg-surface/80 text-ink absolute overflow-hidden rounded-[7px] px-2 py-0.5 text-[11px] leading-tight"
                              style={{
                                top: y(ev.startMs) + 1,
                                height: h,
                                paddingRight: who.length
                                  ? 8 + 16 * Math.min(3, who.length)
                                  : undefined,
                                left: `calc(${(col / cols) * 100}% + 4px)`,
                                width: `calc(${100 / cols}% - 8px)`,
                                // Soft tint of the calendar colour over an opaque base, as in Calendar.
                                backgroundImage: `linear-gradient(${softFill(color, 26)}, ${softFill(color, 26)})`,
                              }}
                            >
                              {faces}
                              {tall ? (
                                <>
                                  <div className="truncate font-semibold">{ev.title || 'Busy'}</div>
                                  <div className="text-ink-faint truncate tabular-nums">{time}</div>
                                </>
                              ) : (
                                <div className="truncate">
                                  <span className="font-semibold">{ev.title || 'Busy'}</span>
                                  <span className="text-ink-faint tabular-nums"> · {time}</span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                        {cells.map((c, r) => (
                          <div
                            key={r}
                            className="absolute inset-x-0"
                            style={{ top: r * row, height: row }}
                            title={`${hm(c.startMs)} · ${
                              c.past
                                ? outside
                                  ? 'not looked up'
                                  : 'already passed'
                                : c.ok
                                  ? 'free for everyone ticked'
                                  : c.issues.join(', ')
                            }`}
                          />
                        ))}
                        {drag?.day === day && (
                          <div
                            className="border-accent bg-accent/25 pointer-events-none absolute inset-x-1 z-[3] rounded-[7px] border"
                            style={{
                              top: Math.min(drag.a, drag.b) * row,
                              height: (Math.abs(drag.b - drag.a) + 1) * row,
                            }}
                          />
                        )}
                        {picks
                          .filter((p) => p.startMs >= day && p.startMs < day + DAY_MS)
                          .map((p) => (
                            <div
                              key={p.startMs}
                              className={cn(
                                'pointer-events-none absolute inset-x-1 z-[2] overflow-hidden rounded-[7px] px-2 py-0.5 text-[11px] leading-tight font-semibold whitespace-nowrap text-white shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.5)]',
                                inviting && clash && !clash.ok
                                  ? 'bg-[repeating-linear-gradient(135deg,#e0794a_0_6px,#d0683c_6px_12px)]'
                                  : 'bg-accent',
                              )}
                              style={{
                                top: y(p.startMs) + 1,
                                height: Math.max(row - 2, y(p.endMs) - y(p.startMs) - 2),
                              }}
                            >
                              {hm(p.startMs)}
                              {p.endMs - p.startMs > STEP && `–${hm(p.endMs)}`}
                            </div>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            {clash && !clash.ok && (
              <div className="mx-3 mb-3 flex items-center gap-3 rounded-[10px] border border-[#e0794a]/40 bg-[#e0794a]/12 px-3 py-2 text-[12.5px]">
                <span className="min-w-0 flex-1">
                  <span className="font-semibold text-[#e0794a]">
                    {clashLine(clash.issues)} at {hm(pick!.startMs)}.
                  </span>{' '}
                  {next
                    ? `Next time free for everyone: ${new Date(next.startMs).toLocaleDateString(undefined, { weekday: 'short' })} ${hm(next.startMs)}.`
                    : 'No later time this week suits everyone.'}
                </span>
                {next && (
                  <button
                    onClick={() => setPicks([{ ...next, outsideMine: false }])}
                    className="bg-accent shrink-0 rounded-[8px] px-3 py-1 text-[12px] font-semibold text-white"
                  >
                    Move
                  </button>
                )}
              </div>
            )}
          </div>
          {form && (
            <InvitePanel
              form={form}
              setForm={(fn) => setForm((f) => (f ? fn(f) : f))}
              slot={pick}
              onMove={moveTo}
              dayInfo={dayInfo}
              onShowMonth={showMonth}
              choices={choices}
              onClose={startInvite ? onClose : closeInvite}
              meeting={agendaMeeting}
            />
          )}
        </div>

        {/* Footer: who isn't counted, then the actions. */}
        <div className="border-hairline flex h-16 shrink-0 items-center gap-3 border-t px-5">
          <span className="text-ink-muted min-w-0 flex-1 truncate text-[12.5px]">
            {inviting
              ? guests.length
                ? `Google sends ${guests.map(firstName).join(', ')} a calendar invite${calendarLabel ? ` from ${calendarLabel}` : ''}`
                : 'Add people to send them an invite, or keep it just for you'
              : (added.length ? `${added.map(firstName).join(', ')} will be added to Cc. ` : '') +
                (hidden.length
                  ? `${hidden.map(firstName).join(', ')} ${hidden.length > 1 ? 'don’t' : 'doesn’t'} share a calendar, so only their working hours count`
                  : 'Click a free spot to pick it, click a pick to drop it')}
          </span>
          <button
            onClick={onClose}
            className="bg-sunken text-ink rounded-[9px] px-3.5 py-2 text-[13px] font-semibold"
          >
            Cancel
          </button>
          {onDone && (inviting || picks.length > 0 || !invite) && (
            <button
              onClick={() =>
                onDone?.(
                  picks,
                  added.map((p) => ({ name: p.name ?? '', email: p.email })),
                )
              }
              className={cn(
                'rounded-[9px] px-3.5 py-2 text-[13px] font-semibold',
                invite ? 'bg-sunken text-ink' : 'bg-accent text-white',
              )}
            >
              {inviting
                ? 'Add to reply instead'
                : picks.length
                  ? `Add ${picks.length} time${picks.length > 1 ? 's' : ''} to reply`
                  : 'Done'}
            </button>
          )}
          {invite &&
            (inviting ? (
              <button
                onClick={() => void send()}
                disabled={sending || !pick || form.writing}
                className="bg-accent flex items-center gap-2 rounded-[9px] px-3.5 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
              >
                {sending ? 'Sending…' : guests.length ? 'Send invite' : 'Add event'}
                <span className="rounded border border-white/40 px-1 text-[11px]">⌘↩</span>
              </button>
            ) : (
              <button
                onClick={openInvite}
                disabled={!picks.length}
                title={picks.length ? undefined : 'Pick a time first'}
                className="bg-accent rounded-[9px] px-3.5 py-2 text-[13px] font-semibold text-white disabled:opacity-50"
              >
                Create invite…
              </button>
            ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
