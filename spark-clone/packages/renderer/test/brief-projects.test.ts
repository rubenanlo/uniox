import { describe, expect, it } from 'vitest';
import type { KanbanBoard, KanbanCard, ProjectDebrief } from '@app/shared';
import { bare, projectLines } from '../src/lib/brief/projects';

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
    projects: ['Project Management'],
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
const board = (cards: KanbanCard[]): KanbanBoard => ({
  columns: [{ status: 'any', cards }],
  fetchedAt: now,
});
const project = (p: Partial<ProjectDebrief>): ProjectDebrief => ({
  id: 'p1',
  url: 'https://notion.so/p1',
  name: 'Project Management',
  status: 'In progress',
  deadline: null,
  updated: '2026-12-16 17:43 Europe/Paris',
  story: [],
  ...p,
});

describe('projectLines', () => {
  it('flags late work, splits what needs you from who to follow up, counts Claude', () => {
    const review = card({ status: 'Review requested', assignees: ['Ana Ruiz'] });
    const lateMine = card({ dueDate: '2026-11-13' });
    const lateTeam = card({ dueDate: '2026-11-26', assignees: ['Ana Ruiz'] });
    const claude = card({ status: 'Assign to Claude' });
    const quietTeam = card({ assignees: ['Tara Lee'] });
    const [line] = projectLines(
      [project({ story: [[{ text: 'Late: ' }, { text: lateMine.title, taskId: lateMine.id }]] })],
      board([review, lateMine, lateTeam, claude, quietTeam]),
      ME,
      now,
      today,
    );
    expect(line!.health).toBe('risk');
    expect(line!.needsYou.map((t) => t.id)).toEqual([review.id, lateMine.id]);
    expect(line!.followUp.map((t) => t.id)).toEqual([lateTeam.id]);
    expect(line!.claude).toBe(1);
    expect(line!.sentence).toBe('is at risk: 2 for you, 1 to follow up with Ana, Claude on 1.');
    expect(line!.tasks[bare(lateMine.id)]?.mine).toBe(true);
    expect(line!.tasks[bare(lateTeam.id)]?.mine).toBe(false);
  });

  it('says a near deadline, and a stale team task makes it need a nudge', () => {
    const stale = card({
      projects: ['Just in Clime'],
      assignees: ['Abigail Moe'],
      editedTime: new Date(now - 9 * DAY).toISOString(),
    });
    const lines = projectLines(
      [
        project({ id: 'a', name: 'Just in Clime', deadline: '2026-12-18' }),
        project({ id: 'b', name: 'Fable' }),
      ],
      board([stale]),
      ME,
      now,
      today,
    );
    expect(lines[0]!.name).toBe('Just in Clime');
    expect(lines[0]!.health).toBe('soon');
    expect(lines[0]!.sentence).toMatch(/^is due Fri: 1 to follow up with Abigail\.$/);
    expect(lines[1]!).toMatchObject({ name: 'Fable', health: 'ok', quiet: true });
    expect(lines[1]!.sentence).toBe('is on track.');
  });

  it('gives a linked task from another project its actions, and leaves closed ones as links', () => {
    const other = card({ projects: ['Elsewhere'] });
    const [line] = projectLines(
      [
        project({
          story: [
            [
              { text: other.title, taskId: other.id.replace(/-/g, '') },
              { text: ' and ' },
              { text: 'Old task', taskId: 'ffffffff-0000-0000-0000-000000000000' },
            ],
          ],
        }),
      ],
      board([other, card({ status: 'Done' })]),
      ME,
      now,
      today,
    );
    expect(Object.keys(line!.tasks)).toEqual([bare(other.id)]);
  });

  it('follows up with Responsible names, not Urgent; nothing set stays mine; Owner wins', () => {
    const ana = card({
      assignees: [],
      responsible: ['Ana'],
      editedTime: new Date(now - 5 * DAY).toISOString(),
    });
    const nobody = card({ assignees: [], dueDate: '2026-12-16' });
    const both = card({ assignees: [ME], responsible: ['Ana'], priority: ['High'] });
    const [line] = projectLines([project({})], board([ana, nobody, both]), ME, now, today);
    expect(line!.needsYou.map((t) => t.id)).toEqual([nobody.id, both.id]);
    expect(line!.followUp.map((t) => t.id)).toEqual([ana.id]);
    expect(line!.health).toBe('soon');
    expect(line!.sentence).toBe('needs a nudge: 2 for you, 1 to follow up with Ana.');
  });

  it('treats Claude needs you like Review requested', () => {
    const waiting = card({ status: 'Claude needs you', assignees: [], responsible: ['Ana'] });
    const [line] = projectLines([project({})], board([waiting]), ME, now, today);
    expect(line!.needsYou.map((t) => t.id)).toEqual([waiting.id]);
    expect(line!.followUp).toEqual([]);
  });

  it('carries the Waiting for you bullets and gives their tasks actions', () => {
    const t = card({});
    const [line] = projectLines(
      [project({ waitingForYou: [[{ text: t.title, taskId: t.id }]] })],
      board([t]),
      ME,
      now,
      today,
    );
    expect(line!.waitingForYou).toHaveLength(1);
    expect(line!.tasks[bare(t.id)]).toBeTruthy();
  });
});
