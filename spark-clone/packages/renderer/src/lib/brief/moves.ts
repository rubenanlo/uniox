/**
 * The phone brief's Projects section (design D2b): every open task the
 * projects bring up, sorted by whose move it is. "Your move" is what waits on
 * the person (theirs and pressing, or a review someone asked for), "Waiting on
 * the team" is what someone else holds and has let sit, and "Claude is on" is
 * what was handed to Claude. Built from the same project lines as the Mac's
 * Projects section, so both agree on what counts. Pure.
 */
import { CLAUDE_STATUS, type KanbanBoard } from '@app/shared';
import { DONE, toTask, type BriefTask } from './tasks';
import { bare, type Health, type ProjectLine } from './projects';

export interface MoveTask extends BriefTask {
  /** The project it is listed under (the line's name, not the card's first project). */
  project: string;
  health: Health;
  /** Why it is here, in a few words: "Ana asked for your review", "2 days late". */
  why: string;
  /** The why is pressing (late, due today, untouched for days): drawn in red. */
  urgent: boolean;
}

export interface ProjectChip {
  id: string;
  name: string;
  url: string;
  health: Health;
}

export interface Moves {
  projects: ProjectChip[];
  you: MoveTask[];
  team: MoveTask[];
  claude: MoveTask[];
}

const first = (name: string) => name.split(/\s+/)[0] ?? name;

function whyYours(t: BriefTask): { why: string; urgent: boolean } {
  if (t.status === 'Review requested')
    return {
      why: t.assignees[0] ? `${first(t.assignees[0])} asked for your review` : 'Review requested',
      urgent: false,
    };
  if (t.status === 'Claude needs you') return { why: 'Claude needs you', urgent: false };
  if (t.due) return { why: t.due, urgent: t.tone === 'late' || t.tone === 'today' };
  return { why: t.high ? 'High priority' : t.status, urgent: false };
}

export function projectMoves(
  lines: ProjectLine[],
  board: KanbanBoard | null,
  today: number,
): Moves {
  const seen = new Set<string>();
  const once = (t: BriefTask) => {
    const k = bare(t.id);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  const you: MoveTask[] = [];
  const team: MoveTask[] = [];
  for (const p of lines) {
    for (const t of p.needsYou.filter(once))
      you.push({ ...t, project: p.name, health: p.health, ...whyYours(t) });
    for (const t of p.followUp.filter(once))
      team.push({
        ...t,
        project: p.name,
        health: p.health,
        why: t.assignees[0] ? `${first(t.assignees[0])} · ${t.age ?? ''}`.replace(/ · $/, '') : (t.age ?? ''),
        urgent: !!t.stale,
      });
  }
  const names = new Map(lines.map((p) => [p.name, p]));
  const claude: MoveTask[] = (board?.columns ?? [])
    .flatMap((c) => c.cards)
    .filter((c) => c.status === CLAUDE_STATUS && !DONE.test(c.status))
    .flatMap((c) => {
      const p = c.projects.map((n) => names.get(n)).find(Boolean);
      if (!p) return [];
      const t = toTask(c, today);
      return once(t) ? [{ ...t, project: p.name, health: p.health, why: 'Claude is on it', urgent: false }] : [];
    });
  return {
    projects: lines.map((p) => ({ id: p.id, name: p.name, url: p.url, health: p.health })),
    you,
    team,
    claude,
  };
}
