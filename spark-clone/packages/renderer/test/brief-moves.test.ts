import { describe, expect, it } from 'vitest';
import type { KanbanBoard, KanbanCard, ProjectDebrief } from '@app/shared';
import { projectLines } from '../src/lib/brief/projects';
import { projectMoves } from '../src/lib/brief/moves';

const DAY = 86_400_000;
const today = new Date('2026-12-16T00:00:00').getTime();
const now = today + 9 * 3_600_000;
const ME = 'Ruben Andino';

let n = 0;
function card(p: Partial<KanbanCard>): KanbanCard {
  n++;
  return {
    id: `0000000${n}-aaaa-bbbb-cccc-dddddddddddd`,
    url: `https://notion.so/c${n}`,
    title: `Task ${n}`,
    status: 'Not started',
    priority: [],
    projects: ['Website'],
    dueDate: null,
    requestedBy: null,
    taskId: n,
    createdTime: new Date(now - 10 * DAY).toISOString(),
    editedTime: new Date(now - DAY).toISOString(),
    source: null,
    assignees: [ME],
    ...p,
  };
}
const board = (cards: KanbanCard[]): KanbanBoard => ({ columns: [{ status: 'any', cards }], fetchedAt: now });
const project = (p: Partial<ProjectDebrief>): ProjectDebrief => ({
  id: 'p1',
  url: 'https://notion.so/p1',
  name: 'Website',
  status: 'In progress',
  deadline: null,
  updated: '2026-12-16 17:43 Europe/Paris',
  story: [],
  ...p,
});

describe('projectMoves (phone Projects, by whose move it is)', () => {
  it('sorts tasks into your move, the team and Claude, each once, with a reason', () => {
    const review = card({ status: 'Review requested', assignees: ['Ana Ruiz'] });
    const late = card({ dueDate: '2026-12-14' });
    const stuck = card({ assignees: ['Tara Lee'], editedTime: new Date(now - 6 * DAY).toISOString() });
    const claude = card({ status: 'Assign to Claude' });
    const elsewhere = card({ status: 'Assign to Claude', projects: ['Not listed'] });
    const b = board([review, late, stuck, claude, elsewhere]);
    const lines = projectLines([project({})], b, ME, now, today);
    const m = projectMoves(lines, b, today);

    expect(m.projects).toEqual([{ id: 'p1', name: 'Website', url: 'https://notion.so/p1', health: lines[0]!.health }]);
    expect(m.you.map((t) => t.id)).toEqual([review.id, late.id]);
    expect(m.you[0]).toMatchObject({ why: 'Ana asked for your review', urgent: false, project: 'Website' });
    expect(m.you[1]).toMatchObject({ why: '2 days late', urgent: true });
    expect(m.team.map((t) => t.id)).toEqual([stuck.id]);
    expect(m.team[0]!.why).toMatch(/^Tara · /);
    expect(m.team[0]!.urgent).toBe(true);
    // Only Claude's tasks in a listed project, and never twice.
    expect(m.claude.map((t) => t.id)).toEqual([claude.id]);
    const ids = [...m.you, ...m.team, ...m.claude].map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is empty without projects', () => {
    expect(projectMoves([], null, today)).toEqual({ projects: [], you: [], team: [], claude: [] });
  });
});
