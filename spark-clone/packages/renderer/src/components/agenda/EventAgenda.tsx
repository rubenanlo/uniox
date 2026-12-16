import type { CalendarEvent } from '@app/shared';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { agendaKey, agendaLines, type AgendaSource } from '../../lib/agendas/agenda';
import type { AgendaMeeting } from '../../lib/agendas/draft';
import { addAgendaToEvent } from '../../lib/brief/act';
import { useAgendas } from '../../state/agendas';
import { AgendaEditor, type AgendaValue } from './AgendaEditor';

/** Saves wait this long after the last keystroke; a shared agenda also updates the invite then. */
const SAVE_MS = 800;

export function meetingOf(e: CalendarEvent): AgendaMeeting {
  return {
    eventId: e.id,
    title: e.title || 'Meeting',
    startMs: e.startMs,
    endMs: e.endMs,
    guests: (e.attendees ?? []).map((a) => ({ email: a.email, name: a.name })),
    description: e.description,
  };
}

/**
 * The private agenda of a meeting already on the calendar, in its details.
 * Kept in Uniox; "Share with guests" writes it into the invite's description
 * (only on events you can edit) and turning it off takes it back out.
 */
export function EventAgenda({
  event,
  canShare,
  autoDraft,
  onOpenSource,
}: {
  event: CalendarEvent;
  canShare: boolean;
  /** Start drafting as soon as it shows, when there's no agenda yet. */
  autoDraft?: boolean;
  onOpenSource?: (s: AgendaSource) => void;
}) {
  const loaded = useAgendas((s) => s.loaded);
  const stored = useAgendas((s) => (s.loaded ? s.get(event) : null));
  const [local, setLocal] = useState<{ id: string; value: AgendaValue | null } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<(() => void) | null>(null);
  const sharedWas = useRef<boolean | null>(null);

  useEffect(() => {
    void useAgendas.getState().load();
  }, []);
  // A save still waiting when the panel closes or moves to another event goes out now.
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      pending.current?.();
      pending.current = null;
      sharedWas.current = null;
    },
    [event.id],
  );

  const value: AgendaValue | null = local && local.id === event.id ? local.value : stored;

  const persist = (v: AgendaValue | null) => {
    const store = useAgendas.getState();
    const key = stored?.eventId ?? agendaKey(event);
    if (!v) {
      void store.remove(key);
      if (stored?.shared)
        void addAgendaToEvent(
          { eventId: event.id, startMs: event.startMs, endMs: event.endMs },
          [],
        );
      return;
    }
    void store.save({
      eventId: key,
      title: event.title || 'Meeting',
      startMs: event.startMs,
      endMs: event.endMs,
      points: v.points,
      madeAt: v.madeAt,
      readUntil: v.readUntil,
      shared: v.shared,
      asks: v.asks,
    });
    const was = sharedWas.current ?? stored?.shared ?? false;
    sharedWas.current = v.shared;
    if (canShare && (v.shared || was)) {
      void addAgendaToEvent(
        { eventId: event.id, startMs: event.startMs, endMs: event.endMs },
        v.shared ? agendaLines(v.points) : [],
      ).then((err) => err && toast.error(err));
    }
  };

  if (!loaded) return null;
  return (
    <AgendaEditor
      meeting={meetingOf(event)}
      value={value}
      canShare={canShare}
      autoDraft={autoDraft}
      onOpenSource={onOpenSource}
      onChange={(fn) => {
        const next = fn(value);
        setLocal({ id: event.id, value: next });
        clearTimeout(timer.current);
        pending.current = () => persist(next);
        timer.current = setTimeout(() => {
          pending.current?.();
          pending.current = null;
        }, SAVE_MS);
      }}
    />
  );
}
