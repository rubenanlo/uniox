import { describe, expect, it } from 'vitest';
import type { KanbanBoard, KanbanCard } from '@app/shared';
import {
  briefTasks,
  dueOf,
  isMe,
  nameList,
  pickAccount,
  pickContact,
} from '../src/lib/brief/tasks';
import { isDismissed, prune, readDismissed } from '../src/lib/brief/dismiss';

const DAY = 86_400_000;
const today = new Date('2026-12-16T00:00:00').getTime();
const now = today + 9 * 3_600_000;

let n = 0;
function card(p: Partial<KanbanCard>): KanbanCard {
  n++;
  return {
    id: `c${n}`,
    url: `https://notion.so/c${n}`,
    title: `Task ${n}`,
    status: 'In progress',
    priority: [],
    projects: ['SDSN15'],
    dueDate: null,
    requestedBy: null,
    taskId: n,
    createdTime: new Date(now - 10 * DAY).toISOString(),
    editedTime: new Date(now - DAY).toISOString(),
    source: null,
    assignees: ['Ruben Andino'],
    ...p,
  };
}
const board = (cards: KanbanCard[]): KanbanBoard => ({
  columns: [{ status: 'any', cards }],
  fetchedAt: now,
});

describe('dueOf', () => {
  it('names late, today, tomorrow and later', () => {
    expect(dueOf({ dueDate: '2026-12-14' }, today)).toEqual({ due: '2 days late', tone: 'late' });
    expect(dueOf({ dueDate: '2026-12-15' }, today)).toEqual({ due: '1 day late', tone: 'late' });
    expect(dueOf({ dueDate: '2026-12-16' }, today).tone).toBe('today');
    expect(dueOf({ dueDate: '2026-12-17' }, today)).toEqual({ due: 'Due tomorrow', tone: 'soon' });
    expect(dueOf({ dueDate: '2026-12-18' }, today)).toEqual({ due: 'Due Fri', tone: 'later' });
    expect(dueOf({ dueDate: null }, today)).toEqual({ due: '', tone: null });
  });
});

describe('isMe', () => {
  it('matches the whole name or the first name', () => {
    expect(isMe('Ruben Andino', 'Ruben Andino')).toBe(true);
    expect(isMe('Ruben', 'Ruben Andino')).toBe(true);
    expect(isMe('Ana Lopez', 'Ruben Andino')).toBe(false);
    expect(isMe('Ana', '')).toBe(false);
  });
});

describe('briefTasks', () => {
  const late = card({ dueDate: '2026-12-14', title: 'Late one' });
  const high = card({ priority: ['High'], title: 'High one' });
  const calm = card({ dueDate: '2026-12-30', title: 'Calm one' });
  const fresh = card({
    status: 'Requests',
    assignees: [],
    createdTime: new Date(now - 3_600_000).toISOString(),
    title: 'New request',
  });
  const anaStuck = card({
    assignees: ['Ana Lopez'],
    status: 'Review requested',
    editedTime: new Date(now - 4 * DAY).toISOString(),
  });
  const anaOk = card({ assignees: ['Ana Lopez'], dueDate: '2026-12-30' });
  const omar = card({ assignees: ['Omar'], projects: ['SDG Index'], dueDate: '2026-12-17' });
  const done = card({ assignees: ['Omar'], status: 'Done', dueDate: '2026-12-10' });
  const t = briefTasks(
    board([calm, high, late, fresh, anaStuck, anaOk, omar, done]),
    'Ruben Andino',
    now,
    now - DAY,
    today,
  );

  it('puts my late, due-soon and high-priority tasks in Urgent, late first', () => {
    expect(t.urgent.map((x) => x.title)).toEqual(['Late one', 'High one']);
  });

  it('lists tasks created since the last brief as new', () => {
    expect(t.fresh.map((x) => x.title)).toEqual(['New request']);
  });

  it('groups the team’s tasks by project, stuck ones first, done ones never', () => {
    expect(t.waiting.map((p) => p.project)).toEqual(['SDSN15', 'SDG Index']);
    const sdsn = t.waiting[0]!;
    expect(sdsn.people).toEqual(['Ana Lopez']);
    expect(sdsn.tasks[0]).toMatchObject({ id: anaStuck.id, stale: true, age: '4 days, no change' });
    expect(sdsn.tasks[1]).toMatchObject({ id: anaOk.id, stale: false });
    expect(t.waiting[1]!.tasks[0]).toMatchObject({ age: 'due tomorrow', stale: true });
    expect(t.waiting.flatMap((p) => p.tasks).some((x) => x.id === done.id)).toBe(false);
  });

  it('leaves tasks already handed to Claude out of Urgent', () => {
    const handed = card({ dueDate: '2026-12-14', status: 'Assign to Claude' });
    const u = briefTasks(board([handed]), 'Ruben Andino', now, now - DAY, today);
    expect(u.urgent).toEqual([]);
  });

  it('counts every task as mine when the board name is unknown', () => {
    const u = briefTasks(board([anaStuck, omar]), '', now, now - DAY, today);
    expect(u.waiting).toEqual([]);
    expect(u.urgent.map((x) => x.id)).toEqual([omar.id]);
  });
});

describe('who holds a task (Owner, then Responsible, then nobody)', () => {
  const ME = 'Ruben Andino';
  it('keeps a Responsible-only task out of Urgent and under the team, named by Responsible', () => {
    const ana = card({
      assignees: [],
      responsible: ['Ana'],
      dueDate: '2026-12-15',
      projects: ['Meetings'],
    });
    const nobody = card({ assignees: [], responsible: [], dueDate: '2026-12-15' });
    const both = card({ assignees: [ME], responsible: ['Ana'], dueDate: '2026-12-16' });
    const t = briefTasks(board([ana, nobody, both]), ME, now, now, today);
    expect(t.urgent.map((x) => x.id)).toEqual([nobody.id, both.id]);
    expect(t.urgent.find((x) => x.id === both.id)!.assignees).toEqual([ME]);
    expect(t.waiting).toHaveLength(1);
    expect(t.waiting[0]).toMatchObject({ project: 'Meetings', people: ['Ana'] });
    expect(t.waiting[0]!.tasks.map((x) => x.id)).toEqual([ana.id]);
  });

  it('shows the Responsible name on a new task', () => {
    const fresh = card({
      assignees: [],
      responsible: ['Tara Lee'],
      createdTime: new Date(now - 3_600_000).toISOString(),
    });
    const t = briefTasks(board([fresh]), ME, now, now - DAY, today);
    expect(t.fresh[0]!.assignees).toEqual(['Tara Lee']);
  });
});

describe('nameList', () => {
  it('joins first names', () => {
    expect(nameList(['Ana Lopez'])).toBe('Ana');
    expect(nameList(['Ana Lopez', 'Tara B'])).toBe('Ana and Tara');
    expect(nameList(['Ana', 'Tara', 'Omar'])).toBe('Ana, Tara and Omar');
  });
});

describe('dismissals', () => {
  const map = readDismissed({
    'thread:a': { mode: 'today', day: '2026-12-16' },
    'thread:b': { mode: 'today', day: '2026-12-15' },
    'task:c': { mode: 'forever', day: '2026-12-01' },
    junk: { mode: 'sometimes', day: 3 },
  });
  it('hides for today only on that day, and forever always', () => {
    expect(isDismissed(map, 'thread:a', '2026-12-16')).toBe(true);
    expect(isDismissed(map, 'thread:a', '2026-12-17')).toBe(false);
    expect(isDismissed(map, 'task:c', '2027-01-01')).toBe(true);
    expect(isDismissed(map, 'junk', '2026-12-16')).toBe(false);
  });
  it('prunes old "today" entries', () => {
    expect(Object.keys(prune(map, '2026-12-16')).sort()).toEqual(['task:c', 'thread:a']);
  });
});

describe('nudge recipients', () => {
  it('picks the contact by full name, then first name', () => {
    const hits = [
      { name: 'Anabel Ruiz', email: 'anabel@x.org' },
      { name: 'Ana Lopez', email: 'ana@unsdsn.org' },
    ];
    expect(pickContact('Ana Lopez', hits)?.email).toBe('ana@unsdsn.org');
    expect(pickContact('Ana', hits)?.email).toBe('ana@unsdsn.org');
    expect(pickContact('Omar', hits)).toBeNull();
  });
  it('sends from the account sharing the team’s domain', () => {
    const acc = (id: string, email: string) => ({ id, email });
    const accounts = [acc('g', 'me@gmail.com'), acc('w', 'me@unsdsn.org')];
    expect(pickAccount(accounts, [{ email: 'ana@unsdsn.org' }])).toBe('w');
    expect(pickAccount(accounts, [{ email: 'x@other.org' }])).toBe('g');
  });
});

describe('board statuses from Notion', () => {
  it('uses Notion’s list, new statuses included, and keeps Done and Dropped off the columns', async () => {
    const { boardColumns, boardStatuses } = await import('@app/shared');
    const b = {
      columns: [],
      fetchedAt: 0,
      statuses: ['Requests', 'Assign to Claude', 'In progress', 'Done', 'Dropped'],
    };
    expect(boardStatuses(b)).toContain('Assign to Claude');
    expect(boardColumns(b)).toEqual(['Requests', 'Assign to Claude', 'In progress']);
    expect(boardColumns(null)).toEqual([
      'Requests',
      'Not started',
      'In progress',
      'Review requested',
      'Approved',
    ]);
  });
});
