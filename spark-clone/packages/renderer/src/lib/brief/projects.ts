/**
 * The brief's Projects section (design C): one line per active project.
 * The story is the Daily brief the project's Claude routine writes on its
 * Notion page; what needs the person and who to follow up with come from the
 * Sprint board, so they are current even between routine runs. Pure.
 */
import {
  CLAUDE_STATUS,
  type DebriefPart,
  type KanbanBoard,
  type ProjectDebrief,
} from '@app/shared';
import { DONE, dueOf, mineFor, nameList, teamTask, toTask, type BriefTask } from './tasks';

const DAY = 86_400_000;

export type Health = 'risk' | 'soon' | 'ok';

export interface ProjectLine {
  id: string;
  url: string;
  name: string;
  health: Health;
  /** After the name: "is at risk: 1 for you, 2 to follow up with Ana, Claude on 2." */
  sentence: string;
  /** "Updated 2026-12-16 17:43 Europe/Paris", as the routine wrote it. */
  updated: string | null;
  story: DebriefPart[][];
  /** Claude status's "Waiting for you" bullets, as the routine wrote them. */
  waitingForYou: DebriefPart[][];
  /** Linked tasks still open on the board, by id without dashes. */
  tasks: Record<string, BriefTask>;
  /** Review requested or Claude needs you, or theirs and late, due soon or High. */
  needsYou: BriefTask[];
  /** Held by someone else and stale. */
  followUp: BriefTask[];
  /** Tasks set to "Assign to Claude". */
  claude: number;
  /** Nothing for the person and nothing late: folded into "Quiet today". */
  quiet: boolean;
}

export const bare = (id: string) => id.replace(/-/g, '').toLowerCase();

const HEALTH_RANK: Record<Health, number> = { risk: 0, soon: 1, ok: 2 };
const SOON: (string | null)[] = ['late', 'today', 'soon'];
/** Statuses that mean someone (a reviewer's ask, or Claude) is waiting on the person. */
const WAITS_ON_YOU = new Set(['Review requested', 'Claude needs you']);

export function projectLines(
  projects: ProjectDebrief[],
  board: KanbanBoard | null,
  me: string,
  now: number,
  today: number,
): ProjectLine[] {
  const cards = (board?.columns ?? []).flatMap((c) => c.cards).filter((c) => !DONE.test(c.status));
  const mine = mineFor(me);
  const lines = projects.map((p): ProjectLine => {
    const own = cards.filter((c) => c.projects.includes(p.name));
    const tasks: Record<string, BriefTask> = {};
    const add = (c: (typeof cards)[number]) =>
      (tasks[bare(c.id)] = { ...toTask(c, today), mine: mine(c) });
    own.forEach(add);
    // A linked task on another project's board still gets its actions.
    for (const part of [...p.story, ...(p.waitingForYou ?? [])].flat()) {
      if (!part.taskId || tasks[bare(part.taskId)]) continue;
      const c = cards.find((x) => bare(x.id) === bare(part.taskId!));
      if (c) add(c);
    }

    const needsYou = own
      .filter((c) => c.status !== CLAUDE_STATUS && c.status !== 'Requests')
      .map((c) => ({ c, t: toTask(c, today) }))
      .filter(
        ({ c, t }) => WAITS_ON_YOU.has(c.status) || (mine(c) && (SOON.includes(t.tone) || t.high)),
      )
      .map(({ c, t }) => ({ ...t, mine: mine(c) }))
      .slice(0, 4);
    const followUp =
      me === ''
        ? []
        : own
            .filter(
              (c) =>
                !mine(c) &&
                c.status !== 'Requests' &&
                c.status !== CLAUDE_STATUS &&
                !needsYou.some((t) => t.id === c.id),
            )
            .map((c) => teamTask(c, now, today))
            .filter((t) => t.stale)
            .slice(0, 4);
    const claude = own.filter((c) => c.status === CLAUDE_STATUS).length;
    const late = own.some((c) => dueOf(c, today).tone === 'late');

    const deadline = p.deadline ? dueOf({ dueDate: p.deadline }, today) : null;
    const days = p.deadline
      ? Math.round((Date.parse(`${p.deadline.slice(0, 10)}T00:00:00`) - today) / DAY)
      : NaN;
    const health: Health =
      late || deadline?.tone === 'late'
        ? 'risk'
        : (days >= 0 && days <= 3) || followUp.length
          ? 'soon'
          : 'ok';

    const lead =
      health === 'risk'
        ? deadline?.tone === 'late'
          ? 'is past its deadline'
          : 'is at risk'
        : health === 'soon' && days >= 0 && days <= 3
          ? `is ${deadline!.due.replace(/^Due /, 'due ')}`
          : health === 'soon'
            ? 'needs a nudge'
            : 'is on track';
    const people = [...new Set(followUp.flatMap((t) => t.assignees.slice(0, 1)))];
    const bits = [
      needsYou.length ? `${needsYou.length} for you` : '',
      followUp.length
        ? `${followUp.length} to follow up${people.length ? ` with ${nameList(people)}` : ''}`
        : '',
      claude ? `Claude on ${claude}` : '',
    ].filter(Boolean);
    const sentence = `${lead}${bits.length ? `: ${bits.join(', ')}` : ''}.`;

    return {
      id: p.id,
      url: p.url,
      name: p.name,
      health,
      sentence,
      updated: p.updated,
      story: p.story,
      waitingForYou: p.waitingForYou ?? [],
      tasks,
      needsYou,
      followUp,
      claude,
      quiet: health === 'ok' && !needsYou.length && !followUp.length,
    };
  });
  return lines.sort(
    (a, b) =>
      HEALTH_RANK[a.health] - HEALTH_RANK[b.health] ||
      b.needsYou.length + b.followUp.length - (a.needsYou.length + a.followUp.length),
  );
}
