/**
 * What the person has taken out of the brief: hidden for today, or for good.
 * Keyed by what the item points at (a thread, an event, a Notion task, a
 * waiting project), so a hidden item stays hidden when the brief is made
 * again. Pure; the store keeps the map in settings.
 */
import type { BriefRef } from './compose';

export type DismissMode = 'today' | 'forever';

export interface Dismissal {
  mode: DismissMode;
  /** Local day key it was hidden on ("today" ones are kept only for that day). */
  day: string;
}

export type Dismissed = Record<string, Dismissal>;

export function refKey(ref: BriefRef): string {
  return ref.type === 'thread' ? `thread:${ref.threadId}` : `event:${ref.eventId}`;
}
export const taskKey = (id: string) => `task:${id}`;
export const projectKey = (project: string) => `project:${project}`;

export function isDismissed(map: Dismissed, key: string, day: string): boolean {
  const d = map[key];
  return !!d && (d.mode === 'forever' || d.day === day);
}

/** Drop "today" entries from earlier days, so the setting never grows. */
export function prune(map: Dismissed, day: string): Dismissed {
  const out: Dismissed = {};
  for (const [k, v] of Object.entries(map))
    if (v && (v.mode === 'forever' || v.day === day)) out[k] = v;
  return out;
}

export function readDismissed(raw: unknown): Dismissed {
  if (!raw || typeof raw !== 'object') return {};
  const out: Dismissed = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const d = v as Partial<Dismissal> | null;
    if (d && (d.mode === 'today' || d.mode === 'forever') && typeof d.day === 'string')
      out[k] = { mode: d.mode, day: d.day };
  }
  return out;
}
