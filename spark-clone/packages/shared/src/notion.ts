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
  /** Names on the task's people properties (Owner, Assignee and the like). */
  assignees?: string[];
  /**
   * The Responsible multi-select: people who aren't Notion members, filled by
   * the meeting-notes routine. Holds the task only when no Owner is set.
   */
  responsible?: string[];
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

/** A run of a project's Daily brief: plain text, a linked Notion page, or a web link. */
export interface DebriefPart {
  text: string;
  /**
   * Notion page id the text links to (an @-mention): a Sprint-board task, or
   * an issue, idea or meeting page, which opens in Notion.
   */
  taskId?: string;
  /** A plain web link (a pull request, say). */
  url?: string;
  /** On a line's first part: the line is nested under the one before it. */
  sub?: true;
}

/**
 * An active project and the Daily brief its Claude routine writes at the top
 * of the project's Notion page: "## Claude status" and "## Daily brief", each
 * followed by a callout holding its bullets (from 18 Dec 2026), or with the
 * bullets as plain blocks up to a divider (the earlier layout).
 */
export interface ProjectDebrief {
  id: string;
  url: string;
  name: string;
  status: string;
  /** Project deadline, "YYYY-MM-DD" or a datetime. */
  deadline: string | null;
  /** The "Updated …" line the routine leaves at the end of Claude status, as written. */
  updated: string | null;
  /** One entry per bullet. Empty when the page has no Daily brief yet. */
  story: DebriefPart[][];
  /** Claude status's "Waiting for you" / "Claude needs you" bullets, when present. */
  waitingForYou?: DebriefPart[][];
}
