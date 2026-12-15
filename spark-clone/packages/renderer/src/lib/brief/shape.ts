/**
 * The morning brief's day, worked out from the calendar alone: what kind of
 * day it is and the line that draws it. Pure, so the drawing always matches
 * the calendar and never depends on what the model says.
 */

export type DayKind = 'heavy' | 'normal' | 'open';

/** The fields of a calendar event the brief needs. */
export interface BriefEvent {
  id: string;
  title: string;
  startMs: number;
  endMs: number;
  allDay?: boolean;
  transparency?: 'opaque' | 'transparent';
  attendees?: { name: string; email: string }[];
  meetingUrl?: string;
}

export interface TerrainDot {
  x: number;
  y: number;
  r: number;
  /** A hold, a tentative slot or a block with nobody else: weightless. */
  grey: boolean;
  /** Overlaps another meeting: drawn as one of two hollow circles. */
  hollow: boolean;
}

export type Motif = 'sun' | 'birds' | 'moon' | 'dawn';

export interface DayShape {
  kind: DayKind;
  /** SVG path for the one unbroken stroke, in an 840×150 box. */
  path: string;
  dots: TerrainDot[];
  /** At most one per act; index 0..2 sits above that act's column. */
  motifs: (Motif | null)[];
}

export const TERRAIN_W = 840;
export const TERRAIN_H = 150;
const BASE_Y = 112;
const HOUR = 3_600_000;
const MIN = 60_000;

/** Holds and blocks: "Busy", "Hold", "Focus", "Blocked", "OOO" and the like. */
export function isHoldTitle(title: string): boolean {
  return /^\s*(busy|hold|blocked?|focus( time)?|ooo|out of office|tentative|placeholder)\b/i.test(
    title,
  );
}

/** A real meeting: timed, busy, and either with people or a call link. */
export function isMeeting(e: BriefEvent): boolean {
  if (e.allDay || e.transparency === 'transparent' || isHoldTitle(e.title)) return false;
  return (e.attendees?.length ?? 0) > 0 || !!e.meetingUrl;
}

/** Light events drawn grey: holds, free/transparent blocks. */
function isGrey(e: BriefEvent): boolean {
  return e.transparency === 'transparent' || isHoldTitle(e.title);
}

/**
 * HEAVY: 5h+ in meetings or a cluster of 3+ back to back (gaps of 15 min or
 * less). OPEN: at most one short (≤ 1h) meeting. NORMAL otherwise.
 */
export function classifyDay(events: BriefEvent[]): DayKind {
  const meetings = events.filter(isMeeting).sort((a, b) => a.startMs - b.startMs);
  const busy = meetings.reduce((s, e) => s + Math.max(0, e.endMs - e.startMs), 0);
  if (busy >= 5 * HOUR) return 'heavy';
  let run = 1;
  for (let i = 1; i < meetings.length; i++) {
    run = meetings[i]!.startMs - meetings[i - 1]!.endMs <= 15 * MIN ? run + 1 : 1;
    if (run >= 3) return 'heavy';
  }
  if (meetings.length === 0) return 'open';
  if (meetings.length === 1 && meetings[0]!.endMs - meetings[0]!.startMs <= HOUR) return 'open';
  return 'normal';
}

/**
 * The window the line spans: 8 AM to 7 PM, stretched to the first start and
 * last end of the day's timed events.
 */
export function dayWindow(events: BriefEvent[], dayStart: number): [number, number] {
  let from = dayStart + 8 * HOUR;
  let to = dayStart + 19 * HOUR;
  for (const e of events) {
    if (e.allDay) continue;
    if (e.startMs >= dayStart && e.startMs < from) from = e.startMs;
    if (e.endMs <= dayStart + 24 * HOUR && e.endMs > to) to = e.endMs;
  }
  return [from, to];
}

/** Draw the day. `events` are today's, already deduped. */
export function dayShape(events: BriefEvent[], dayStart: number): DayShape {
  const kind = classifyDay(events);
  const timed = events
    .filter((e) => !e.allDay && e.endMs > dayStart && e.startMs < dayStart + 24 * HOUR)
    .sort((a, b) => a.startMs - b.startMs);
  const [from, to] = dayWindow(timed, dayStart);
  const span = Math.max(HOUR, to - from);
  const xOf = (ms: number) => ((Math.min(Math.max(ms, from), to) - from) / span) * TERRAIN_W;
  // How tall a hill a whole day of meetings may build; a calm day stays near flat.
  const scale = kind === 'heavy' ? 70 : kind === 'normal' ? 44 : 22;

  const bumps = timed.map((e) => {
    const hours = (e.endMs - e.startMs) / HOUR;
    const people = e.attendees?.length ?? 0;
    // Solo blocks (lunch, focus work) sit on the line lightly; meetings build hills.
    const weight = isGrey(e)
      ? 0.08
      : isMeeting(e)
        ? Math.min(1, 0.35 + hours * 0.3 + Math.min(people, 6) * 0.05)
        : 0.3;
    return {
      e,
      center: xOf((e.startMs + Math.min(e.endMs, to)) / 2),
      // Long solo blocks don't spread into plateaus.
      width: Math.max(
        28,
        Math.min(
          isMeeting(e) ? TERRAIN_W : 70,
          ((Math.min(e.endMs, to) - Math.max(e.startMs, from)) / span) * TERRAIN_W,
        ),
      ),
      height: weight * scale,
      weight,
    };
  });

  const yAt = (x: number) =>
    BASE_Y -
    bumps.reduce((s, b) => {
      const d = (x - b.center) / (b.width * 0.75);
      return s + b.height * Math.exp(-(d * d));
    }, 0);

  const pts: string[] = [];
  for (let i = 0; i <= 84; i++) {
    const x = (i / 84) * TERRAIN_W;
    pts.push(`${x.toFixed(1)} ${Math.max(18, yAt(x)).toFixed(1)}`);
  }
  const path = `M${pts.join(' L')}`;

  const dots: TerrainDot[] = bumps.map((b, i) => {
    const overlaps = bumps.some(
      (o, j) =>
        j !== i &&
        isMeeting(o.e) &&
        isMeeting(b.e) &&
        o.e.startMs < b.e.endMs &&
        b.e.startMs < o.e.endMs,
    );
    return {
      x: b.center,
      y: Math.max(18, yAt(b.center)),
      r: isGrey(b.e) ? 5 : Math.round(6 + b.weight * 7),
      grey: isGrey(b.e),
      hollow: overlaps,
    };
  });

  return { kind, path, dots, motifs: motifsFor(timed, dayStart, kind) };
}

/** One motif per act at most: dawn for an early start, sun/birds for open time, moon for a late end. */
function motifsFor(timed: BriefEvent[], dayStart: number, kind: DayKind): (Motif | null)[] {
  const acts: [number, number][] = [
    [dayStart + 8 * HOUR, dayStart + 12 * HOUR],
    [dayStart + 12 * HOUR, dayStart + 15 * HOUR],
    [dayStart + 15 * HOUR, dayStart + 19 * HOUR],
  ];
  const meetings = timed.filter(isMeeting);
  const busyIn = ([a, b]: [number, number]) => meetings.some((e) => e.startMs < b && e.endMs > a);
  const out: (Motif | null)[] = [null, null, null];
  if (meetings.some((e) => e.startMs < dayStart + 7.5 * HOUR)) out[0] = 'dawn';
  if (meetings.some((e) => e.endMs > dayStart + 19 * HOUR)) out[2] = 'moon';
  // The sun is the one clay accent: the first free act gets it, a later one gets birds.
  let sun = out[0] === 'dawn';
  acts.forEach((act, i) => {
    if (out[i] || busyIn(act)) return;
    if (!sun) {
      out[i] = 'sun';
      sun = true;
    } else if (kind !== 'heavy') out[i] = 'birds';
  });
  return out;
}

/* ───────────── Time zone helpers ───────────── */

/** Offset of `timeZone` from UTC at `ms`, in ms (Paris in winter: +3_600_000). */
export function zoneOffset(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(ms);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Midnight of the day `ms` falls on, in `timeZone`. */
export function zonedDayStart(ms: number, timeZone: string): number {
  const local = ms + zoneOffset(ms, timeZone);
  const midnightLocal = Math.floor(local / 86_400_000) * 86_400_000;
  // Correct for a DST change between midnight and now.
  return midnightLocal - zoneOffset(midnightLocal - zoneOffset(ms, timeZone), timeZone);
}

/** "Tuesday · December 15 2026" in the home time zone. */
export function dateLine(ms: number, timeZone: string, locale = 'en-US'): string {
  const f = (o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone, ...o }).format(ms);
  return `${f({ weekday: 'long' })} · ${f({ month: 'long' })} ${f({ day: 'numeric' })} ${f({ year: 'numeric' })}`;
}

/** "9 AM", "9:30", "12 PM" pieces for a time range, in the home time zone. */
function clockParts(ms: number, timeZone: string): { t: string; pm: boolean } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(ms);
  const h = parts.find((p) => p.type === 'hour')?.value ?? '';
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const pm = (parts.find((p) => p.type === 'dayPeriod')?.value ?? '').toUpperCase() === 'PM';
  return { t: m === '00' ? h : `${h}:${m}`, pm };
}

/**
 * The skill's range style: AM/PM on the trailing time, and on the leading
 * time too when the range crosses noon. "1 – 3:30 PM", "9:30 AM – 1 PM".
 */
export function timeRange(startMs: number, endMs: number, timeZone: string): string {
  const a = clockParts(startMs, timeZone);
  const b = clockParts(endMs, timeZone);
  const lead = a.pm === b.pm ? a.t : `${a.t} ${a.pm ? 'PM' : 'AM'}`;
  return `${lead} – ${b.t} ${b.pm ? 'PM' : 'AM'}`;
}
