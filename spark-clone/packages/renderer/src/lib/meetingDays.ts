/**
 * The days an email names for a meeting ("Let's talk on Friday", "next week",
 * "on Dec 15"), so suggested times land on them instead of the user's usual
 * meeting days. The assistant reads them as ISO dates; when it can't (no API
 * key, or a read cached before it learned to), a small phrase matcher stands
 * in. Pure: no IPC, no DOM.
 */

const DAY_MS = 86_400_000;

function midnight(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function plusDays(day: number, n: number): number {
  const d = new Date(day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

/** Most days a mention can cover ("next week" is five). */
const MAX_DAYS = 7;

/**
 * Local midnights from the assistant's "YYYY-MM-DD" list: valid dates only,
 * today or later, no more than ~2 months out, deduped and sorted.
 */
export function parseIsoDays(raw: unknown, now = Date.now()): number[] {
  if (!Array.isArray(raw)) return [];
  const today = midnight(now);
  const out = new Set<number>();
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const m = v.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) continue;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d.getMonth() !== Number(m[2]) - 1) continue; // 2026-02-31 and friends
    const day = d.getTime();
    if (day >= today && day - today <= 62 * DAY_MS) out.add(day);
  }
  return [...out].sort((a, b) => a - b).slice(0, MAX_DAYS);
}

/** Local midnights as "YYYY-MM-DD" (what the assistant's read is cached as). */
export function isoDay(day: number): string {
  const d = new Date(day);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, domingo: 0,
  monday: 1, mon: 1, lunes: 1,
  tuesday: 2, tue: 2, tues: 2, martes: 2,
  wednesday: 3, wed: 3, miercoles: 3, miércoles: 3,
  thursday: 4, thu: 4, thurs: 4, jueves: 4,
  friday: 5, fri: 5, viernes: 5,
  saturday: 6, sat: 6, sabado: 6, sábado: 6,
};

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, enero: 0,
  feb: 1, february: 1, febrero: 1,
  mar: 2, march: 2, marzo: 2,
  apr: 3, april: 3, abril: 3,
  may: 4, mayo: 4,
  jun: 5, june: 5, junio: 5,
  jul: 6, july: 6, julio: 6,
  aug: 7, august: 7, agosto: 7,
  sep: 8, sept: 8, september: 8, septiembre: 8,
  oct: 9, october: 9, octubre: 9,
  nov: 10, november: 10, noviembre: 10,
  dec: 11, december: 11, diciembre: 11,
};

const WD = Object.keys(WEEKDAYS)
  .sort((a, b) => b.length - a.length)
  .join('|');
const MO = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join('|');

/** Words before a date that make it a deadline or a past day, not a meeting day. */
const NOT_A_MEETING = /\b(until|till|by|before|deadline|due|since|from|last|ago|hasta|antes|desde)\s+(the\s+|el\s+)?$/i;

/**
 * Days a meeting is proposed for, read from plain phrases relative to when
 * the email was sent: "tomorrow", "(on|this|next) Friday", "next week",
 * "on Dec 15" / "on 15 December". Dates after "until", "by", "before"… are
 * deadlines and skipped. Days already past (relative to `now`) drop out.
 */
export function mentionedMeetingDays(text: string, sentAt: number, now = Date.now()): number[] {
  const sent = midnight(sentAt);
  const today = midnight(now);
  const out = new Set<number>();
  const lower = text.toLowerCase();
  const before = (i: number) => lower.slice(Math.max(0, i - 24), i);

  if (/\btomorrow\b|(?:^|[^\p{L}])(?<!la )mañana(?![\p{L}])/u.test(lower)) out.add(plusDays(sent, 1));
  if (/\b(next week|la semana que viene|la pr[oó]xima semana)\b/.test(lower)) {
    const monday = plusDays(sent, ((8 - new Date(sent).getDay()) % 7) || 7);
    for (let i = 0; i < 5; i++) out.add(plusDays(monday, i));
  }

  for (const m of lower.matchAll(new RegExp(`\\b(this coming |this |next |on |el |este |el próximo |el proximo )?(${WD})\\b`, 'g'))) {
    const i = m.index ?? 0;
    if (NOT_A_MEETING.test(before(i))) continue;
    // Bare 3-letter forms only count with a lead word ("on Fri"), not in prose ("sun").
    if (!m[1] && m[2]!.length <= 4) continue;
    const dow = WEEKDAYS[m[2]!]!;
    // The coming one ("next Friday" too: people mostly mean the nearest).
    out.add(plusDays(sent, (dow - new Date(sent).getDay() + 7) % 7 || 7));
  }

  const dated = (month: number, date: number, i: number) => {
    if (NOT_A_MEETING.test(before(i))) return;
    // Only dates introduced as a day to meet: "on Dec 15", "el 15 de diciembre".
    if (!/\b(on|el|for)\s+(the\s+)?$/.test(before(i))) return;
    const year = new Date(sent).getFullYear();
    let d = new Date(year, month, date).getTime();
    if (d < sent) d = new Date(year + 1, month, date).getTime();
    if (new Date(d).getDate() === date) out.add(d);
  };
  for (const m of lower.matchAll(new RegExp(`\\b(${MO})\\.?\\s+(\\d{1,2})(st|nd|rd|th)?\\b`, 'g'))) {
    dated(MONTHS[m[1]!]!, Number(m[2]), m.index ?? 0);
  }
  for (const m of lower.matchAll(new RegExp(`\\b(\\d{1,2})(st|nd|rd|th)?\\s+(de\\s+|of\\s+)?(${MO})\\b`, 'g'))) {
    dated(MONTHS[m[4]!]!, Number(m[1]), m.index ?? 0);
  }

  return [...out]
    .filter((d) => d >= today)
    .sort((a, b) => a - b)
    .slice(0, MAX_DAYS);
}

const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

/**
 * How the days read in a sentence: "Friday" (within the coming week),
 * "Monday, Dec 14" (further out), "next week" (a full Mon–Fri run), or a
 * short list.
 */
export function describeDays(days: number[], now = Date.now()): string {
  if (!days.length) return '';
  const today = midnight(now);
  const one = (d: number) => (d - today < 7 * DAY_MS ? weekdayFmt.format(d) : dateFmt.format(d));
  if (days.length === 5 && new Date(days[0]!).getDay() === 1 && days[4]! - days[0]! === 4 * DAY_MS) {
    return days[0]! - today < 7 * DAY_MS ? 'next week' : `the week of ${dateFmt.format(days[0]!)}`;
  }
  const names = days.map(one);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0]!;
}

/** "on Friday", "next week", "on Monday, Dec 14": ready to follow "free". */
export function daysPhrase(days: number[], now = Date.now()): string {
  const d = describeDays(days, now);
  return d === 'next week' || d.startsWith('the week of') ? d : `on ${d}`;
}
