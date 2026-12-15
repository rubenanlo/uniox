import {
  CheckSquare,
  GripVertical,
  Lock,
  Mail,
  RotateCw,
  Sparkles,
  StickyNote,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { AgendaPoint, AgendaSource, TopicAsk } from '../../lib/agendas/agenda';
import {
  draftAgenda,
  newPointId,
  pointsFromThread,
  type AgendaMeeting,
} from '../../lib/agendas/draft';
import { useAgendas } from '../../state/agendas';
import { cn } from '../../lib/utils';

/** What the editor edits: the agenda before it is saved under its meeting. */
export interface AgendaValue {
  points: AgendaPoint[];
  asks: TopicAsk[];
  shared: boolean;
  madeAt: number;
  readUntil: number;
  /** What the draft read, for the line under the points. */
  read?: { mails: number; notes: number; tasks: number };
}

type Update = (fn: (v: AgendaValue | null) => AgendaValue | null) => void;

const SOURCE_ICON = { mail: Mail, note: StickyNote, task: CheckSquare } as const;

function readLine(r: AgendaValue['read']): string {
  if (!r) return '';
  const parts = [
    r.mails && `${r.mails} email${r.mails === 1 ? '' : 's'}`,
    r.notes && `${r.notes} note${r.notes === 1 ? '' : 's'}`,
    r.tasks && `${r.tasks} Notion task${r.tasks === 1 ? '' : 's'}`,
  ].filter(Boolean);
  return parts.length
    ? `From ${parts.join(', ')} in the last 30 days`
    : 'Nothing on this topic in the last 30 days';
}

const short = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Focus a point's text box once React has drawn it. */
function focusPoint(id: string, atEnd = true) {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLTextAreaElement>(`[data-agenda-point="${id}"]`);
    if (!el) return;
    el.focus();
    const n = atEnd ? el.value.length : 0;
    el.setSelectionRange(n, n);
  });
}

/**
 * A private meeting agenda: ✨ drafts it from the last month of mail on the
 * topic; every point can be edited, dragged, deleted or added; emails that
 * only loosely match come up as "Same topic?" and the answer is remembered.
 * Only the person sees it unless "Share with guests" is on.
 */
export function AgendaEditor({
  meeting,
  value,
  onChange,
  onOpenSource,
  canShare = true,
  autoDraft,
  className,
}: {
  /** Null until the meeting has a title and a time. */
  meeting: AgendaMeeting | null;
  value: AgendaValue | null;
  onChange: Update;
  onOpenSource?: (s: AgendaSource) => void;
  /** Off for someone else's invite: there's no description of yours to put it in. */
  canShare?: boolean;
  /** Start drafting on first show when there's no agenda yet (the brief's ✨ Draft agenda). */
  autoDraft?: boolean;
  className?: string;
}) {
  const [drafting, setDrafting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [adding, setAdding] = useState('');

  const draft = async () => {
    if (!meeting || drafting) return;
    setDrafting(true);
    setFailed(false);
    try {
      const d = await draftAgenda(meeting);
      onChange((v) => ({
        points: d.points,
        asks: d.asks,
        shared: v?.shared ?? false,
        madeAt: Date.now(),
        readUntil: d.readUntil,
        read: d.read,
      }));
    } catch {
      setFailed(true);
    } finally {
      setDrafting(false);
    }
  };

  // One automatic draft per mount, from the brief's button.
  const auto = useRef(autoDraft && !value);
  useEffect(() => {
    if (!auto.current) return;
    auto.current = false;
    void draft();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  const setPoints = (fn: (p: AgendaPoint[]) => AgendaPoint[]) =>
    onChange((v) => (v ? { ...v, points: fn(v.points) } : v));

  const answer = async (ask: TopicAsk, same: boolean) => {
    if (!meeting) return;
    void useAgendas.getState().remember(meeting.title, ask.subject, same);
    onChange((v) => (v ? { ...v, asks: v.asks.filter((a) => a.threadId !== ask.threadId) } : v));
    if (!same) return;
    setAsking(ask.threadId);
    try {
      const more = await pointsFromThread(meeting, value?.points ?? [], ask.threadId);
      if (more.length) setPoints((p) => [...p, ...more]);
    } catch {
      /* The answer is saved either way; the points are a bonus. */
    } finally {
      setAsking(null);
    }
  };

  const addPoint = () => {
    const text = adding.trim();
    if (!text) return;
    onChange((v) => ({
      ...(v ?? { asks: [], shared: false, madeAt: Date.now(), readUntil: Date.now() }),
      points: [...(v?.points ?? []), { id: newPointId(), text }],
    }));
    setAdding('');
  };

  const onPointKey = (e: KeyboardEvent<HTMLTextAreaElement>, p: AgendaPoint, i: number) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey) {
      e.preventDefault();
      const id = newPointId();
      setPoints((ps) => [...ps.slice(0, i + 1), { id, text: '' }, ...ps.slice(i + 1)]);
      focusPoint(id);
    } else if (e.key === 'Backspace' && !p.text) {
      e.preventDefault();
      const prev = value?.points[i - 1];
      setPoints((ps) => ps.filter((x) => x.id !== p.id));
      if (prev) focusPoint(prev.id);
    }
  };

  const moveOver = (overId: string) => {
    if (!dragId || dragId === overId) return;
    setPoints((ps) => {
      const from = ps.findIndex((x) => x.id === dragId);
      const to = ps.findIndex((x) => x.id === overId);
      if (from < 0 || to < 0) return ps;
      const next = [...ps];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      return next;
    });
  };

  if (!value && !drafting) {
    return (
      <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', className)}>
        <button
          onClick={() => void draft()}
          disabled={!meeting}
          title={meeting ? undefined : 'Give the meeting a title first'}
          className="agenda-draft-btn bg-accent/12 text-accent hover:bg-accent/20 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50"
        >
          <Sparkles size={13} />
          Draft agenda
        </button>
        <button
          onClick={() =>
            onChange(() => ({
              points: [],
              asks: [],
              shared: false,
              madeAt: Date.now(),
              readUntil: Date.now(),
            }))
          }
          className="text-ink-faint hover:text-ink text-[12px]"
        >
          or write your own
        </button>
        {failed && (
          <p className="w-full text-[11.5px] text-[#e0794a]">Couldn’t draft it. Try again?</p>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'agenda-box text-ink border-hairline bg-sunken/40 rounded-[12px] border px-3 pt-2.5 pb-2',
        className,
      )}
    >
      <div className="mb-1.5 flex items-center gap-2">
        <span className="text-ink-faint inline-flex items-center gap-1 text-[10.5px] font-bold tracking-wide uppercase">
          {value?.shared ? <Users size={10} /> : <Lock size={10} />}
          {value?.shared ? 'Shared with guests' : 'Only you'}
        </span>
        <span className="flex-1" />
        {meeting && (
          <button
            onClick={() => void draft()}
            disabled={drafting}
            title="Draft it again from the mail"
            className="text-ink-faint hover:text-ink inline-flex items-center gap-1 rounded px-1 text-[11.5px] disabled:opacity-50"
          >
            <RotateCw size={11} className={drafting ? 'animate-spin' : ''} />
            {drafting ? 'Reading mail…' : 'Redo'}
          </button>
        )}
        <button
          onClick={() => onChange(() => null)}
          aria-label="Remove the agenda"
          title="Remove the agenda"
          className="text-ink-faint hover:text-ink rounded p-0.5"
        >
          <X size={12} />
        </button>
      </div>

      {drafting && !value?.points.length ? (
        <ul className="agenda-skeleton space-y-2 py-1" aria-label="Drafting the agenda">
          {[78, 62, 70].map((w) => (
            <li key={w} className="bg-ink/8 h-3 animate-pulse rounded" style={{ width: `${w}%` }} />
          ))}
          <li className="text-ink-faint pt-0.5 text-[11.5px]">
            Reading the last month of mail on {meeting?.title ? `“${meeting.title}”` : 'the topic'}…
          </li>
        </ul>
      ) : (
        <ol className={cn('agenda-points', drafting && 'opacity-50')}>
          {value?.points.map((p, i) => {
            const Icon = p.source ? SOURCE_ICON[p.source.kind] : null;
            return (
              <li
                key={p.id}
                draggable={dragId === p.id}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', p.id);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  moveOver(p.id);
                }}
                onDragEnd={() => setDragId(null)}
                className={cn(
                  'group -mx-1 flex items-start gap-1 rounded-[8px] px-1 py-0.5',
                  dragId === p.id && 'bg-accent/10',
                  p.done && 'opacity-55',
                )}
              >
                <span
                  onMouseDown={() => setDragId(p.id)}
                  onMouseUp={() => setDragId(null)}
                  className="text-ink-faint mt-[3px] cursor-grab opacity-0 group-hover:opacity-100"
                  aria-hidden
                >
                  <GripVertical size={13} />
                </span>
                <span className="text-ink-faint mt-px w-4 shrink-0 text-right text-[12px] tabular-nums">
                  {i + 1}.
                </span>
                <span className="min-w-0 flex-1">
                  <textarea
                    data-agenda-point={p.id}
                    value={p.text}
                    rows={1}
                    onChange={(e) => {
                      const text = e.target.value;
                      setPoints((ps) => ps.map((x) => (x.id === p.id ? { ...x, text } : x)));
                    }}
                    onKeyDown={(e) => onPointKey(e, p, i)}
                    aria-label={`Agenda point ${i + 1}`}
                    className={cn(
                      'block w-full resize-none bg-transparent text-[13px] leading-snug outline-none [field-sizing:content]',
                      p.done && 'line-through',
                    )}
                  />
                  {p.source && Icon && (
                    <button
                      onClick={() => onOpenSource?.(p.source!)}
                      disabled={!onOpenSource || (!p.source.threadId && !p.source.url)}
                      className="text-ink-faint hover:text-accent mt-0.5 inline-flex max-w-full items-center gap-1 truncate text-[11px] disabled:hover:text-inherit"
                    >
                      <Icon size={10} className="shrink-0" />
                      <span className="truncate">{p.source.label}</span>
                    </button>
                  )}
                </span>
                <button
                  onClick={() => setPoints((ps) => ps.filter((x) => x.id !== p.id))}
                  aria-label={`Delete point ${i + 1}`}
                  className="text-ink-faint hover:text-ink mt-[3px] rounded p-0.5 opacity-0 group-hover:opacity-100 focus:opacity-100"
                >
                  <X size={11} />
                </button>
              </li>
            );
          })}
        </ol>
      )}

      <input
        value={adding}
        onChange={(e) => setAdding(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.metaKey) {
            e.preventDefault();
            addPoint();
          }
        }}
        onBlur={addPoint}
        placeholder="+ Add a point"
        aria-label="Add an agenda point"
        className="text-ink placeholder:text-accent mt-1 w-full bg-transparent py-1 pl-[22px] text-[12.5px] outline-none placeholder:font-semibold"
      />

      {value?.asks.map((a) => (
        <div
          key={a.threadId}
          className="agenda-ask border-accent/25 bg-accent/6 mt-2 rounded-[10px] border px-2.5 py-2"
        >
          <p className="text-[12px] leading-snug">
            <span className="font-semibold">Same topic?</span>{' '}
            <span className="text-ink-muted">
              “{a.subject}” from {a.who}, {short(a.at)}
            </span>
          </p>
          <p className="text-ink-faint mt-0.5 text-[11.5px] leading-snug">{a.why}</p>
          <div className="mt-1.5 flex items-center gap-1.5">
            <button
              onClick={() => void answer(a, true)}
              className="bg-accent rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold text-white"
            >
              Yes, use it
            </button>
            <button
              onClick={() => void answer(a, false)}
              className="border-hairline text-ink-muted hover:text-ink rounded-full border px-2.5 py-0.5 text-[11.5px]"
            >
              No
            </button>
            <span className="text-ink-faint ml-auto text-[10.5px]">I’ll remember</span>
          </div>
        </div>
      ))}
      {asking && <p className="text-ink-faint mt-1.5 text-[11.5px]">Reading that email…</p>}

      <div className="border-hairline mt-2 flex items-center gap-2 border-t pt-2">
        {canShare && (
          <button
            role="switch"
            aria-checked={!!value?.shared}
            onClick={() => onChange((v) => (v ? { ...v, shared: !v.shared } : v))}
            className="inline-flex items-center gap-2 text-[12px]"
          >
            <span
              className={cn(
                'relative h-[16px] w-[28px] rounded-full transition-colors',
                value?.shared ? 'bg-accent' : 'bg-ink/20',
              )}
            >
              <span
                className={cn(
                  'absolute top-[2px] h-[12px] w-[12px] rounded-full bg-white shadow transition-[left]',
                  value?.shared ? 'left-[14px]' : 'left-[2px]',
                )}
              />
            </span>
            Share with guests
          </button>
        )}
        <span className="text-ink-faint ml-auto truncate text-[11px]">
          {value?.shared && canShare ? 'Goes into the description' : readLine(value?.read)}
        </span>
      </div>
    </div>
  );
}
