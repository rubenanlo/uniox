/**
 * The brief's Tasks section, worked out from the Sprint board in code (the
 * model never sees or picks tasks): the person's own urgent tasks, tasks new
 * since the last brief, and tasks the team holds, grouped by project. Pure,
 * so it can be tested without Notion.
 */
import {
  CLAUDE_STATUS,
  type Account,
  type Address,
  type KanbanBoard,
  type KanbanCard,
} from '@app/shared';

const DAY = 86_400_000;

export type DueTone = 'late' | 'today' | 'soon' | 'later';

export interface BriefTask {
  id: string;
  url: string;
  title: string;
  status: string;
  project: string;
  /** "2 days late", "Due today", "Due tomorrow", "Due Fri" or "" with no date. */
  due: string;
  tone: DueTone | null;
  high: boolean;
  requestedBy: string | null;
  /** Who holds it (see holdersOf): its Owner, else its Responsible names; empty: nobody. */
  assignees: string[];
  /** Waiting rows: how long it has sat ("3 days, no change", "due tomorrow"). */
  age?: string;
  /** Waiting rows: late, due within a day, or untouched for 3+ days. */
  stale?: boolean;
  /** Projects: the person holds it (no Nudge), as opposed to the team. */
  mine?: boolean;
}

export interface WaitingProject {
  project: string;
  people: string[];
  tasks: BriefTask[];
}

export interface BriefTasks {
  urgent: BriefTask[];
  fresh: BriefTask[];
  waiting: WaitingProject[];
}

const HIGH = /high|urgent|p0|p1/i;
export const DONE = /^(done|dropped|approved)$/i;

/** A due date ("2026-12-16" or a datetime) as the local midnight it falls on. */
function dueDay(due: string): number {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(due) ? new Date(`${due}T00:00:00`) : new Date(due);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function dueOf(
  card: Pick<KanbanCard, 'dueDate'>,
  today: number,
): { due: string; tone: DueTone | null } {
  if (!card.dueDate) return { due: '', tone: null };
  const days = Math.round((dueDay(card.dueDate) - today) / DAY);
  if (days < 0) return { due: `${-days} day${days === -1 ? '' : 's'} late`, tone: 'late' };
  if (days === 0) return { due: 'Due today', tone: 'today' };
  if (days === 1) return { due: 'Due tomorrow', tone: 'soon' };
  const d = new Date(dueDay(card.dueDate));
  const label =
    days < 7
      ? d.toLocaleDateString('en-US', { weekday: 'short' })
      : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return { due: `Due ${label}`, tone: 'later' };
}

/** Whether a name on the task is the person: the whole name, or the first name alone. */
export function isMe(name: string, me: string): boolean {
  const a = name.trim().toLowerCase();
  const b = me.trim().toLowerCase();
  if (!a || !b) return false;
  return a === b || a.split(/\s+/)[0] === b.split(/\s+/)[0];
}

/**
 * Who holds a task: its Owner (any people property), else the Responsible
 * names (people outside Notion, from meeting notes), else nobody.
 */
export function holdersOf(c: Pick<KanbanCard, 'assignees' | 'responsible'>): string[] {
  if (c.assignees?.length) return c.assignees;
  return c.responsible ?? [];
}

export function toTask(c: KanbanCard, today: number): BriefTask {
  return {
    id: c.id,
    url: c.url,
    title: c.title,
    status: c.status,
    project: c.projects[0] ?? 'No project',
    ...dueOf(c, today),
    high: c.priority.some((p) => HIGH.test(p)),
    requestedBy: c.requestedBy,
    assignees: holdersOf(c),
  };
}

/**
 * A task someone else holds, with how long it has waited: stale when late,
 * due within a day, or untouched for 3+ days (time to follow up).
 */
export function teamTask(c: KanbanCard, now: number, today: number): BriefTask {
  const t = toTask(c, today);
  const edited = Date.parse(c.editedTime ?? '') || Date.parse(c.createdTime) || now;
  const still = Math.floor((now - edited) / DAY);
  if (t.tone === 'late' || t.tone === 'today' || t.tone === 'soon') {
    t.age = t.due.replace(/^Due /, 'due ');
    t.stale = true;
  } else if (still >= 3) {
    t.age = `${still} days, no change`;
    t.stale = true;
  } else {
    t.age = t.due
      ? t.due.replace(/^Due /, 'due ')
      : still
        ? `${still} day${still > 1 ? 's' : ''}`
        : 'today';
    t.stale = false;
  }
  return t;
}

/** Whether a task counts as the person's: held by them by name, or held by nobody. */
export const mineFor = (me: string) => (c: KanbanCard) => {
  const held = holdersOf(c);
  return !me || !held.length || held.some((a) => isMe(a, me));
};

const TONE_RANK: Record<DueTone, number> = { late: 0, today: 1, soon: 2, later: 3 };

/**
 * `me` is the person's name on the board (empty: every task counts as theirs
 * and nothing as the team's). `since` is when the last brief was made.
 */
export function briefTasks(
  board: KanbanBoard,
  me: string,
  now: number,
  since: number,
  today: number,
): BriefTasks {
  const cards = board.columns.flatMap((c) => c.cards).filter((c) => !DONE.test(c.status));
  const mine = mineFor(me);

  const urgent = cards
    .filter((c) => mine(c) && c.status !== 'Requests' && c.status !== CLAUDE_STATUS)
    .map((c) => toTask(c, today))
    .filter((t) => t.tone === 'late' || t.tone === 'today' || t.tone === 'soon' || t.high)
    .sort(
      (a, b) =>
        (a.tone ? TONE_RANK[a.tone] : 4) - (b.tone ? TONE_RANK[b.tone] : 4) ||
        Number(b.high) - Number(a.high),
    )
    .slice(0, 5);

  const taken = new Set(urgent.map((t) => t.id));
  const fresh = cards
    .filter((c) => !taken.has(c.id) && Date.parse(c.createdTime) > since)
    .sort((a, b) => Date.parse(b.createdTime) - Date.parse(a.createdTime))
    .slice(0, 5)
    .map((c) => toTask(c, today));
  fresh.forEach((t) => taken.add(t.id));

  const groups = new Map<string, WaitingProject>();
  for (const c of cards) {
    if (!me || mine(c) || taken.has(c.id) || c.status === 'Requests') continue;
    const t = teamTask(c, now, today);
    const g = groups.get(t.project) ?? { project: t.project, people: [], tasks: [] };
    g.tasks.push(t);
    for (const a of t.assignees) if (!g.people.includes(a)) g.people.push(a);
    groups.set(t.project, g);
  }
  const waiting = [...groups.values()]
    .map((g) => ({
      ...g,
      tasks: g.tasks.sort((a, b) => Number(b.stale) - Number(a.stale)).slice(0, 5),
    }))
    .sort(
      (a, b) =>
        b.tasks.filter((t) => t.stale).length - a.tasks.filter((t) => t.stale).length ||
        b.tasks.length - a.tasks.length,
    )
    .slice(0, 6);

  return { urgent, fresh, waiting };
}

/** "Ana", "Ana and Tara", "Ana, Tara and Omar". */
export function nameList(names: string[]): string {
  const first = names.map((n) => n.split(/\s+/)[0]!);
  if (first.length < 2) return first[0] ?? '';
  return `${first.slice(0, -1).join(', ')} and ${first[first.length - 1]}`;
}

/* ───────────── Nudge recipients ───────────── */

const domain = (email: string) => email.split('@')[1]?.toLowerCase() ?? '';

/** The contact whose name matches best, or null. */
export function pickContact(name: string, hits: Address[]): Address | null {
  const want = name.trim().toLowerCase();
  const first = want.split(/\s+/)[0] ?? '';
  return (
    hits.find((h) => (h.name ?? '').trim().toLowerCase() === want) ??
    hits.find((h) => (h.name ?? '').trim().toLowerCase().split(/\s+/)[0] === first) ??
    null
  );
}

/** The account sharing a domain with most recipients; the first account otherwise. */
export function pickAccount(accounts: Pick<Account, 'id' | 'email'>[], to: Address[]): string {
  let best = accounts[0]?.id ?? '';
  let score = 0;
  for (const a of accounts) {
    const d = domain(a.email);
    const n = to.filter((t) => domain(t.email) === d).length;
    if (n > score) [best, score] = [a.id, n];
  }
  return best;
}
