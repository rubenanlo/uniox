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
