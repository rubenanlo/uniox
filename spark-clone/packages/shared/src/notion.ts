/** Notion Sprint-board kanban (read-only mirror of the WebDev Hub board). */

export type KanbanSource = 'email' | 'fable' | 'unsdsn' | 'sdgtc';

export interface KanbanCard {
  /** Notion page id */
  id: string;
  /** notion.so page URL for "Open in Notion" */
  url: string;
  title: string;
  status: string;
  priority: string[];
  /** resolved Project page titles */
  projects: string[];
  dueDate: string | null;
  requestedBy: string | null;
  /** auto-increment "ID" property, the panel's eyebrow (e.g. #131) */
  taskId: number | null;
  /** ISO created time — drives the "new since last seen" badge */
  createdTime: string;
  /** ISO last-edited time: how long a task has sat without a change. */
  editedTime?: string;
  /** which request pipeline the task came from, if any */
  source: KanbanSource | null;
  /** Names on the task's people properties (Assignee and the like). */
  assignees?: string[];
}

export interface KanbanBoard {
  /** column order mirrors the Notion board; Done and Dropped are excluded upstream */
  columns: { status: string; cards: KanbanCard[] }[];
  fetchedAt: number;
  /**
   * Every status the Notion Status property offers, in Notion's order
   * (Done and Dropped included), so statuses added in Notion show up here.
   */
  statuses?: string[];
}

/** Board columns, left to right. Done/Dropped never render as columns. */
export const KANBAN_COLUMNS = [
  'Requests',
  'Not started',
  'In progress',
  'Review requested',
  'Approved',
] as const;

/** Every status a task can be moved to (Done/Dropped remove it from the board). */
export const KANBAN_STATUSES = [
  'Requests',
  'Not started',
  'In progress',
  'Review requested',
  'Approved',
  'Done',
  'Dropped',
] as const;

/** The status that hands a task to Claude (a quick button in the morning brief). */
export const CLAUDE_STATUS = 'Assign to Claude';

/** Statuses that take a task off the board. */
export const KANBAN_CLOSED = ['Done', 'Dropped'] as const;

/** Every status a task can be moved to: Notion's own list when the board has it. */
export function boardStatuses(board: KanbanBoard | null | undefined): string[] {
  return board?.statuses?.length ? board.statuses : [...KANBAN_STATUSES];
}

/** The board's columns, left to right: every status except Done and Dropped. */
export function boardColumns(board: KanbanBoard | null | undefined): string[] {
  return boardStatuses(board).filter((s) => !(KANBAN_CLOSED as readonly string[]).includes(s));
}

/**
 * How many cards count as "new" for the home link, sidebar dot, and badge:
 * in the Requests column or from a request pipeline, created after seenAt.
 */
export function kanbanNewCount(board: KanbanBoard | null, seenAt: number): number {
  if (!board) return 0;
  return board.columns
    .flatMap((c) => c.cards)
    .filter(
      (c) => (c.status === 'Requests' || c.source !== null) && Date.parse(c.createdTime) > seenAt,
    ).length;
}

/** Flattened, render-ready page content for the card side panel. */
export interface NotionBlock {
  type: 'heading' | 'paragraph' | 'bullet' | 'number' | 'todo' | 'quote' | 'code' | 'divider';
  text: string;
  checked?: boolean;
}

/** What starting the Claude routine for an assigned task came to. */
export type RoutineFireResult =
  | { outcome: 'started'; sessionId: string; sessionUrl: string }
  /** No routine URL or token in Settings: the task is assigned, nothing was sent. */
  | { outcome: 'not-configured' }
  /** The task is no longer "Assign to Claude" in Notion: nothing was sent. */
  | { outcome: 'skipped'; status: string | null }
  /** `retryAfter`: seconds, from a 429's Retry-After header. */
  | { outcome: 'failed'; error: string; retryAfter?: number };
