import { cellStatus, type Participant, type Slot } from './availability';

/** A subject without its Re:/Fwd: prefixes, as an event title. */
export function cleanSubject(subject: string): string {
  return subject.replace(/^((re|fwd?|aw|rv|tr)\s*:\s*)+/i, '').trim();
}

/** The AI's {title, description} for an invite; the subject when it gives no title. */
export function parseInviteText(
  raw: string,
  fallbackTitle: string,
): { title: string; description: string } {
  const json = raw.match(/\{[\s\S]*\}/)?.[0];
  if (json) {
    try {
      const v = JSON.parse(json) as Record<string, unknown>;
      const title = typeof v.title === 'string' ? v.title.trim() : '';
      const description = typeof v.description === 'string' ? v.description.trim() : '';
      return { title: title || fallbackTitle, description };
    } catch {
      // Fall through to the raw text.
    }
  }
  return { title: fallbackTitle, description: raw.trim() };
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The event description Google shows: the text, then the links on their own lines. */
export function inviteDescriptionHtml(text: string, links: string[]): string {
  const body = esc(text.trim()).replace(/\n/g, '<br>');
  const list = links.map((l) => `<a href="${esc(l)}">${esc(l)}</a>`).join('<br>');
  return [body, list].filter(Boolean).join('<br><br>');
}

/** A pasted link, with https:// added when it has no scheme; null when it isn't one. */
export function normalizeLink(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(url);
    return u.hostname.includes('.') ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * The first time after `slot`, same length, on the given days, inside your
 * hours and free for everyone in `ctx`; null when none is left.
 */
export function nextFreeFor(
  slot: Slot,
  days: number[],
  ctx: { myBusy: Slot[]; participants: Participant[]; startHour: number; endHour: number },
  now: number,
): Slot | null {
  const len = slot.endMs - slot.startMs;
  const step = 30 * 60_000;
  for (const day of [...days].sort((a, b) => a - b)) {
    const d = new Date(day);
    const open = new Date(d.getFullYear(), d.getMonth(), d.getDate(), ctx.startHour, 0).getTime();
    const close = new Date(d.getFullYear(), d.getMonth(), d.getDate(), ctx.endHour, 0).getTime();
    for (let s = open; s + len <= close; s += step) {
      if (s <= slot.startMs || s < now) continue;
      const cand = { startMs: s, endMs: s + len };
      const st = cellStatus(cand, ctx);
      if (st.ok && st.inWindow) return cand;
    }
  }
  return null;
}
