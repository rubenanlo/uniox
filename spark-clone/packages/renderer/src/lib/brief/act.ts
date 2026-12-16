/**
 * What the morning brief's buttons do, behind the draft and prep boxes that
 * unfold under an item: write a reply or a nudge in the person's own style,
 * and prep a meeting (about / open / bring, an agenda, the links) that can be
 * added to the invite. Nothing here sends anything: the box's Send does.
 */
import type { CalendarEvent } from '@app/shared';
import { api } from '../api';
import { gatherMeeting, loadBoard } from '../aiCards/generators';
import type { MeetingPrep } from '../aiCards/types';
import { askJson, myAddresses } from '../aiCards/util';
import { ensureStyleProfile, styleSystem } from '../writingStyle';
import { useAssistant } from '../../state/assistant';
import { useKanban } from '../../state/kanban';
import { loadMeetingNotes, notesForEvent } from '../../state/meetingNotes';
import { draftAsk, withAgenda, type BriefItem, type DraftKind } from './compose';

export type { DraftKind };

/** The draft, written in the person's own style when a profile can be built. */
export async function writeDraft(
  kind: DraftKind,
  item: Pick<BriefItem, 'title' | 'text'>,
  context: string,
  accountId: string,
): Promise<string> {
  const a = useAssistant.getState();
  const rules =
    "Match the thread's language. Greet by first name (or everyone if several people are on it). " +
    'Keep it short. Return only the body: no subject, no signature, no preamble, no em dashes.';
  let style = '';
  try {
    style = styleSystem(await ensureStyleProfile(accountId, a.complete));
  } catch {
    // No sent mail to learn from yet: the thread's own tone will do.
  }
  const out = await a.complete(
    `${draftAsk(kind, item)}\n\n${rules}`,
    `${style ? `${style}\n\n` : ''}The thread:\n\n${context}`,
  );
  return out.replace(/\s*—\s*/g, ', ').trim();
}

/* ───────────── Prep ───────────── */

export interface EventPrep {
  prep: MeetingPrep;
  agenda: string[];
  madeAt: number;
}

async function findEvent(ref: { eventId: string; startMs: number; endMs: number }) {
  const evs = await api.query('calendar:events', { startMs: ref.startMs - 1, endMs: ref.endMs + 1 });
  return evs.find((e: CalendarEvent) => e.id === ref.eventId) ?? null;
}

/** One meeting's prep: the Home prep panel's gathering, plus an agenda to open with. */
export async function makeEventPrep(ref: {
  eventId: string;
  startMs: number;
  endMs: number;
}): Promise<EventPrep> {
  const e = await findEvent(ref);
  if (!e) throw new Error('That meeting is no longer on your calendar.');
  const now = Date.now();
  const [mine, saved, board] = await Promise.all([
    myAddresses(),
    loadMeetingNotes(),
    useKanban.getState().configured ? loadBoard().catch(() => null) : Promise.resolve(null),
  ]);
  const tasks = board ? board.columns.flatMap((c) => c.cards) : [];
  const pack = await gatherMeeting(
    e,
    mine,
    tasks,
    now,
    notesForEvent(saved, { eventId: e.id, title: e.title, startMs: e.startMs }),
  );
  const out = await askJson<{ about?: string; open?: string; bring?: string; agenda?: unknown }>(
    'Prepare me for this meeting. Write:\n' +
      '- about: what it is about, from the invite and the related email (at most 25 words)\n' +
      '- open: what is still open or unanswered that touches me (at most 25 words)\n' +
      '- bring: what I should bring, check or decide beforehand (at most 25 words)\n' +
      '- agenda: 2 to 4 short agenda points I could open the meeting with, most important first\n' +
      'When "To discuss" topics are listed, cover them. If there is not enough context, say so ' +
      'briefly instead of guessing. No em dashes.\n' +
      'Return {"about":"","open":"","bring":"","agenda":[""]}\n\n' +
      pack.context,
    'You brief a busy person before their meetings. Ground every line in the context given; ' +
      'never invent facts, names or dates.',
  );
  const agenda = Array.isArray(out.agenda)
    ? out.agenda.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()).slice(0, 4)
    : [];
  return {
    prep: { ...pack.prep, about: out.about ?? '', open: out.open ?? '', bring: out.bring ?? '' },
    agenda,
    madeAt: now,
  };
}

/** Put the agenda on the event itself (an empty list takes it back out). Returns an error to show, or null. */
export async function addAgendaToEvent(
  ref: { eventId: string; startMs: number; endMs: number },
  agenda: string[],
): Promise<string | null> {
  const e = await findEvent(ref);
  if (!e) return 'That meeting is no longer on your calendar.';
  const res = await api.command('calendar:event:patch', {
    id: e.id,
    startMs: e.startMs,
    endMs: e.endMs,
    allDay: e.allDay,
    description: withAgenda(e.description, agenda),
  });
  return res.ok ? null : (res.error ?? 'The invite could not be updated.');
}
