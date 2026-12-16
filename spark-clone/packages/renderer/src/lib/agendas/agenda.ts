/**
 * Private meeting agendas: the shapes, the loose topic match that decides
 * which emails feed an agenda (and which ones to ask about), and applying the
 * morning brief's suggested changes. Pure, so it can be tested without Claude
 * or the database.
 */
import type { ThreadSummary } from '@app/shared';
import { keywords } from '../aiCards/text';

export interface AgendaSource {
  kind: 'mail' | 'note' | 'task';
  /** "Marc · Dec 14", "Your note · Dec 10". */
  label: string;
  threadId?: string;
  url?: string;
}

export interface AgendaPoint {
  id: string;
  text: string;
  source?: AgendaSource;
  /** Ticked off by an accepted "done" change: kept, struck through. */
  done?: boolean;
}

/** A question for the person: is this loosely matching email about the meeting? */
export interface TopicAsk {
  threadId: string;
  subject: string;
  who: string;
  at: number;
  /** Why it's only a maybe: "Marc wrote it, but it names another site." */
  why: string;
}

export interface MeetingAgenda {
  eventId: string;
  title: string;
  startMs: number;
  endMs: number;
  points: AgendaPoint[];
  madeAt: number;
  /** Mail up to here has been read into the agenda; the brief reads what came after. */
  readUntil: number;
  /** Copy it into the invite's description. Off unless the person turns it on. */
  shared: boolean;
  /** Questions still waiting for an answer. */
  asks: TopicAsk[];
}

export type AgendaChangeKind = 'new' | 'changed' | 'done';

export interface AgendaChange {
  id: string;
  kind: AgendaChangeKind;
  /** The point it changes or ticks off ("changed" / "done"). */
  pointId?: string;
  text: string;
  /** Where it comes from: "Ana asked in the handover thread at 7:40 AM". */
  why: string;
  source?: AgendaSource;
}

/** Answers to "Same topic?", per topic, so the next search counts or skips those emails. */
export interface TopicMemory {
  /** Subjects (cleaned, lower case) said to be the same topic. */
  same: string[];
  /** Subjects said not to be. */
  not: string[];
}
export type TopicMemories = Record<string, TopicMemory>;

/* ───────────── Keys ───────────── */

/** "Re: Fwd: Just in Clime – handover!" → "just in clime handover". */
export function subjectKey(subject: string): string {
  return subject
    .toLowerCase()
    .replace(/^((re|fwd?|fw|aw|tr)\s*:\s*)+/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The topic a meeting title stands for: its distinctive words, sorted. */
export function topicKey(title: string): string {
  return keywords(title).sort().join(' ') || subjectKey(title);
}

/**
 * Words loosened for search and matching: a short stem, so "handover" also
 * finds "handovers" and "handing over" finds "hand".
 */
export function stems(text: string): string[] {
  return [...new Set(keywords(text).map((w) => (w.length > 6 ? w.slice(0, 6) : w)))];
}

/** Agendas live under the event id; an unknown id falls back to title and start. */
export function agendaKey(e: {
  id?: string;
  eventId?: string;
  title: string;
  startMs: number;
}): string {
  return e.eventId || e.id || `${subjectKey(e.title)}@${e.startMs}`;
}

/* ───────────── Matching ───────────── */

export interface Scored {
  thread: ThreadSummary;
  /** How many of the title's stems the subject and snippet share. */
  overlap: number;
  /** A guest is on the thread. */
  guest: boolean;
  /** The person said it's the same topic before. */
  remembered: boolean;
  verdict: 'sure' | 'maybe' | 'skip';
}

function threadEmails(t: ThreadSummary): string[] {
  return [
    ...(t.fromEmails ?? []),
    ...t.participants.map((p) => p.email),
    ...(t.senders ?? []).map((p) => p.email),
  ].map((e) => e.toLowerCase());
}

/**
 * Sort the threads a loose search found. Sure: two or more of the title's
 * stems, or one plus a guest, or a subject the person tied to this topic.
 * Maybe (ask): one stem without a guest, or a guest with no stem but a subject
 * that shares a word with an alias. Everything else, and anything the person
 * said no to, is skipped.
 */
export function scoreThreads(
  threads: ThreadSummary[],
  title: string,
  guests: string[],
  memory: TopicMemory | undefined,
): Scored[] {
  const want = stems(title);
  const aliasStems = new Set((memory?.same ?? []).flatMap(stems));
  const same = new Set(memory?.same ?? []);
  const not = new Set(memory?.not ?? []);
  const guestSet = new Set(guests.map((g) => g.toLowerCase()));
  const seen = new Set<string>();
  const out: Scored[] = [];
  for (const t of threads) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    const key = subjectKey(t.subject);
    const hay = `${t.subject} ${t.snippet}`.toLowerCase();
    const overlap = want.filter((w) => hay.includes(w)).length;
    const alias = [...aliasStems].some((w) => hay.includes(w));
    const guest = threadEmails(t).some((e) => guestSet.has(e));
    const remembered = same.has(key);
    let verdict: Scored['verdict'] = 'skip';
    if (not.has(key)) verdict = 'skip';
    else if (remembered || overlap >= 2 || (overlap >= 1 && guest) || (alias && guest))
      verdict = 'sure';
    else if (overlap === 1 || alias || (guest && want.length > 0)) verdict = 'maybe';
    out.push({ thread: t, overlap, guest, remembered, verdict });
  }
  const rank = (s: Scored) =>
    (s.remembered ? 4 : 0) + s.overlap * 2 + (s.guest ? 3 : 0) + s.thread.lastMessageDate / 1e13;
  return out.sort((a, b) => rank(b) - rank(a));
}

/** Why an email is only a maybe, in a few words for the question. */
export function maybeWhy(s: Scored, guestName?: string): string {
  if (s.guest && !s.overlap) return `${guestName || 'A guest'} wrote it, but about something else?`;
  if (!s.guest) return 'It shares a word with the title, but none of the guests is on it.';
  return 'It only touches on the topic.';
}

/** Remember an answer: a yes counts that subject in from now on, a no keeps it out. */
export function rememberTopic(
  memories: TopicMemories,
  title: string,
  subject: string,
  same: boolean,
): TopicMemories {
  const k = topicKey(title);
  const s = subjectKey(subject);
  const cur = memories[k] ?? { same: [], not: [] };
  const next: TopicMemory = {
    same: same ? [...new Set([...cur.same, s])] : cur.same.filter((x) => x !== s),
    not: same ? cur.not.filter((x) => x !== s) : [...new Set([...cur.not, s])],
  };
  return { ...memories, [k]: next };
}

/* ───────────── Changes ───────────── */

/** Apply accepted changes: new points go to the end, changed ones are rewritten, done ones ticked. */
export function applyChanges(
  points: AgendaPoint[],
  changes: AgendaChange[],
  newId: () => string,
): AgendaPoint[] {
  let out = points.map((p) => ({ ...p }));
  for (const c of changes) {
    if (c.kind === 'new') out.push({ id: newId(), text: c.text, source: c.source });
    else if (c.kind === 'changed' && c.pointId)
      out = out.map((p) =>
        p.id === c.pointId ? { ...p, text: c.text, source: c.source ?? p.source, done: false } : p,
      );
    else if (c.kind === 'done' && c.pointId)
      out = out.map((p) => (p.id === c.pointId ? { ...p, done: true } : p));
  }
  return out;
}

/** The agenda as plain lines for the invite, done points left out. */
export function agendaLines(points: AgendaPoint[]): string[] {
  return points.filter((p) => !p.done && p.text.trim()).map((p) => p.text.trim());
}

/** Keep agendas for meetings that ended in the last 30 days or are still to come. */
export function pruneAgendas(
  all: Record<string, MeetingAgenda>,
  now = Date.now(),
): Record<string, MeetingAgenda> {
  return Object.fromEntries(Object.entries(all).filter(([, a]) => a.endMs > now - 30 * 86_400_000));
}

/**
 * The last agenda of the same series before this one (same title topic):
 * its points that weren't ticked off start the next occurrence.
 */
export function previousInSeries(
  all: Record<string, MeetingAgenda>,
  title: string,
  startMs: number,
): MeetingAgenda | null {
  const k = topicKey(title);
  return (
    Object.values(all)
      .filter((a) => a.startMs < startMs && topicKey(a.title) === k)
      .sort((a, b) => b.startMs - a.startMs)[0] ?? null
  );
}
