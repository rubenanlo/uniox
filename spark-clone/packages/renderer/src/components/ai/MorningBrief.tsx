import {
  Component,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Check } from 'lucide-react';
import type { CalendarEvent } from '@app/shared';
import { useBrief } from '../../state/brief';
import { useUi } from '../../state/store';
import { useCalendar } from '../../state/calendar';
import type { Brief, BriefItem, BriefRef } from '../../lib/brief/compose';
import { TERRAIN_H, TERRAIN_W, type DayShape, type Motif } from '../../lib/brief/shape';
import { CARD_SPRING, prefersReducedMotion } from './cardMotion';
import { api } from '../../lib/api';
import { DraftFold, PrepFold } from './BriefFold';
import { BriefAgendas } from '../agenda/BriefAgendas';
import { BriefLi, UndoToast } from './BriefDismiss';
import { TasksSection } from './BriefTasks';
import { ProjectsSection } from './BriefProjects';
import { isDismissed, refKey } from '../../lib/brief/dismiss';

/* ───────────── Motion ───────────── */

/**
 * The sheet comes up from the bottom edge like a card pulled out from below,
 * on the Home cards' spring, with one light sweep once it lands.
 */
function unfoldSheet(el: HTMLElement) {
  if (prefersReducedMotion()) return;
  el.animate(
    [
      { transform: 'translateY(100%)', opacity: 0.6 },
      { transform: 'none', opacity: 1 },
    ],
    { duration: 640, easing: CARD_SPRING, fill: 'backwards' },
  );
  el.querySelector<HTMLElement>('[data-mb-sheen]')?.animate(
    [
      { transform: 'translateX(-140%) skewX(-18deg)' },
      { transform: 'translateX(420%) skewX(-18deg)' },
    ],
    { duration: 1100, delay: 360, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'backwards' },
  );
}

/** Slides back down out of sight; resolves when it is gone. */
function foldSheet(el: HTMLElement): Promise<unknown> {
  if (prefersReducedMotion()) return Promise.resolve();
  return el.animate(
    [
      { transform: 'none', opacity: 1 },
      { transform: 'translateY(100%)', opacity: 0.6 },
    ],
    { duration: 340, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' },
  ).finished;
}

/**
 * The brief arrives: the headline rises, the day's line draws itself from
 * morning to evening, each meeting dot lands as the pen passes it, the motifs
 * fade in, then the acts and list items cascade.
 */
function revealBrief(root: HTMLElement) {
  if (prefersReducedMotion()) return;
  const rise = (el: Element, delay: number, dur = 460) =>
    el.animate(
      [
        { opacity: 0, transform: 'translateY(10px)', filter: 'blur(3px)' },
        { opacity: 1, transform: 'none', filter: 'blur(0)' },
      ],
      { duration: dur, delay, easing: CARD_SPRING, fill: 'backwards' },
    );
  root.querySelectorAll('[data-mb-head]').forEach((el, i) => rise(el, 60 + i * 70, 560));

  const DRAW = 1100;
  const t0 = 260;
  const line = root.querySelector<SVGPathElement>('[data-mb-line]');
  if (line) {
    const len = line.getTotalLength();
    line.style.strokeDasharray = `${len}`;
    line.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], {
      duration: DRAW,
      delay: t0,
      easing: 'cubic-bezier(.45,.05,.3,1)',
      fill: 'backwards',
    });
  }
  root.querySelectorAll<SVGCircleElement>('[data-mb-dot]').forEach((dot) => {
    const x = Number(dot.getAttribute('cx')) / TERRAIN_W;
    dot.animate(
      [
        { transform: 'scale(0)', opacity: 0 },
        { transform: 'scale(1)', opacity: 1 },
      ],
      { duration: 420, delay: t0 + x * DRAW * 0.92, easing: CARD_SPRING, fill: 'backwards' },
    );
  });
  root.querySelectorAll('[data-mb-motif]').forEach((m, i) =>
    m.animate(
      [
        { opacity: 0, transform: 'translateY(6px) rotate(-12deg)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 700, delay: t0 + 500 + i * 160, easing: CARD_SPRING, fill: 'backwards' },
    ),
  );
  root
    .querySelectorAll('[data-mb-part]')
    .forEach((el, i) => rise(el, t0 + DRAW - 200 + Math.min(i, 10) * 60));
}

/* ───────────── Actions ───────────── */

function openRef(ref: BriefRef) {
  useBrief.getState().close();
  const ui = useUi.getState();
  if (ref.type === 'thread') {
    ui.setAccountFilter(undefined);
    ui.setView('inbox');
    ui.selectThread(ref.threadId);
    return;
  }
  ui.setView('calendar');
  const cal = useCalendar.getState();
  cal.setCursor(ref.startMs);
  void api
    .query('calendar:events', { startMs: ref.startMs - 1, endMs: ref.endMs + 1 })
    .then((evs: CalendarEvent[]) => {
      const ev = evs.find((e) => e.id === ref.eventId);
      if (ev) useCalendar.getState().openDetails(ev);
    })
    .catch(() => {});
}

const ACTION_LABEL = {
  reply: 'Draft the reply',
  prep: 'Prep the meeting',
  nudge: 'Nudge them',
} as const;

/* ───────────── Drawing ───────────── */

const ACT_X = [140, 420, 700];

function MotifMark({ motif, x }: { motif: Motif; x: number }) {
  if (motif === 'sun' || motif === 'dawn') {
    const cy = motif === 'dawn' ? 96 : 46;
    return (
      <g className="mb-clay" fill="none" strokeWidth={2} strokeLinecap="round">
        <circle cx={x} cy={cy} r={14} />
        {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
          const r = (a * Math.PI) / 180;
          if (motif === 'dawn' && Math.sin(r) > 0.1) return null;
          return (
            <line
              key={a}
              x1={x + Math.cos(r) * 21}
              y1={cy + Math.sin(r) * 21}
              x2={x + Math.cos(r) * 28}
              y2={cy + Math.sin(r) * 28}
            />
          );
        })}
      </g>
    );
  }
  if (motif === 'moon')
    return (
      <path
        className="mb-ink"
        fill="none"
        strokeWidth={1.6}
        d={`M${x + 6} 30 a18 18 0 1 0 12 26 a14 14 0 1 1 -12 -26`}
      />
    );
  return (
    <path
      className="mb-ink"
      fill="none"
      strokeWidth={1.3}
      strokeLinecap="round"
      d={`M${x - 40} 48 q6 -6 12 0 q6 -6 12 0 M${x - 6} 38 q5 -5 10 0 q5 -5 10 0 M${x + 26} 56 q5 -5 10 0 q5 -5 10 0`}
    />
  );
}

function Terrain({ shape }: { shape: DayShape }) {
  return (
    <svg
      viewBox={`0 0 ${TERRAIN_W} ${TERRAIN_H}`}
      className="mt-3 block h-auto w-full"
      role="img"
      aria-label={`The day drawn as a line: a ${shape.kind} day`}
    >
      {shape.motifs.map((m, i) =>
        m ? (
          <g key={i} data-mb-motif className="mb-pivot">
            <MotifMark motif={m} x={ACT_X[i]!} />
          </g>
        ) : null,
      )}
      <path
        data-mb-line
        className="mb-ink"
        d={shape.path}
        fill="none"
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      {shape.dots.map((d, i) =>
        d.hollow ? (
          <circle
            key={i}
            data-mb-dot
            cx={d.x}
            cy={d.y}
            r={d.r}
            className="mb-hollow mb-pivot"
            strokeWidth={1.6}
          />
        ) : (
          <circle
            key={i}
            data-mb-dot
            cx={d.x}
            cy={d.y}
            r={d.r}
            className={`${d.grey ? 'mb-grey' : 'mb-dot'} mb-pivot`}
          />
        ),
      )}
    </svg>
  );
}

/* ───────────── Lists ───────────── */

function Sentence({ item }: { item: BriefItem }) {
  const at = item.source ? item.text.indexOf(item.source) : -1;
  if (at < 0) return <>{item.text}</>;
  return (
    <>
      {item.text.slice(0, at)}
      <button className="mb-src" onClick={() => openRef(item.ref)}>
        {item.source}
      </button>
      {item.text.slice(at + item.source.length)}
    </>
  );
}

/**
 * One item of a list. Its button unfolds a box under it (a draft, a nudge or
 * the meeting's prep) instead of leaving the brief; once a draft goes out the
 * item is marked done.
 */
function Item({ it, i, buttons }: { it: BriefItem; i: number; buttons?: boolean }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const closed = useCallback(() => setOpen(false), []);
  const action = buttons && it.action && it.action !== 'open' ? it.action : null;
  return (
    <BriefLi dkey={refKey(it.ref)} className={open ? 'mb-on' : done ? 'mb-done' : undefined}>
      <span className="mb-num">{done ? <Check size={13} /> : i + 1}</span>
      <div className="min-w-0">
        <button className="mb-title" onClick={() => openRef(it.ref)}>
          {it.title}
        </button>
        <p>
          <Sentence item={it} />
        </p>
        {open && action === 'prep' ? (
          <PrepFold item={it} onClosed={closed} />
        ) : open && action ? (
          <DraftFold
            item={it}
            kind={action === 'nudge' ? 'nudge' : 'reply'}
            onClosed={closed}
            onSent={setDone}
          />
        ) : done ? (
          <p className="mb-done-note">{done}</p>
        ) : (
          action && (
            <button className="mb-btn" onClick={() => setOpen(true)}>
              {ACTION_LABEL[action]}
            </button>
          )
        )}
      </div>
    </BriefLi>
  );
}

function Items({ items, buttons }: { items: BriefItem[]; buttons?: boolean }) {
  return (
    <ol className="mb-list">
      {items.map((it, i) => (
        <Item key={refKey(it.ref)} it={it} i={i} buttons={buttons} />
      ))}
    </ol>
  );
}

function BriefBody({ brief }: { brief: Brief }) {
  const t = brief.tasks;
  // Hidden items leave the lists, and the numbers count what is left.
  const dismissed = useBrief((s) => s.dismissed);
  const shown = (list: BriefItem[]) =>
    list.filter((it) => !isDismissed(dismissed, refKey(it.ref), brief.day));
  const needs = shown(brief.needs);
  const resolved = shown(brief.resolved);
  const empty =
    !needs.length &&
    !resolved.length &&
    !(t && (t.urgent.length || t.fresh.length || t.waiting.length)) &&
    !brief.projects?.length;
  const root = useRef<HTMLDivElement>(null);
  // Each new brief (first open or a refresh) plays the reveal once.
  useLayoutEffect(() => {
    if (root.current) revealBrief(root.current);
  }, [brief.madeAt]);
  return (
    <div ref={root}>
      <div className="mb-top">
        <p className="mb-date" data-mb-head>
          {brief.dateLine}
        </p>
        <h1 className="mb-head" data-mb-head>
          {brief.headline}
        </h1>
        <Terrain shape={brief.shape} />
        <div className="mb-acts">
          {brief.acts.map((a, i) => (
            <div key={i} data-mb-part>
              <b>{a.range}</b>
              {a.text}
            </div>
          ))}
        </div>
      </div>
      <div className="mb-bot">
        {empty && (
          <p className="mb-calm" data-mb-part>
            Nothing needs you this morning.
          </p>
        )}
        {needs.length > 0 && (
          <>
            <h2 data-mb-part>Needs attention</h2>
            <Items items={needs} buttons />
          </>
        )}
        {brief.projects?.length ? (
          <ProjectsSection projects={brief.projects} day={brief.day} />
        ) : null}
        {t && <TasksSection tasks={t} day={brief.day} noWaiting={!!brief.projects?.length} />}
        <BriefAgendas madeAt={brief.madeAt} />
        {resolved.length > 0 && (
          <>
            <h2 data-mb-part>Resolved</h2>
            <Items items={resolved} />
          </>
        )}
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div className="mb-top" aria-busy="true">
      <p className="mb-date">Reading your calendar and mail…</p>
      <div className="mb-skel" style={{ width: '78%', height: 30, marginTop: 10 }} />
      <div className="mb-skel" style={{ width: '52%', height: 30, marginTop: 10 }} />
      <div className="mb-skel" style={{ width: '100%', height: 2, marginTop: 70 }} />
      <div className="mb-acts" style={{ marginTop: 26 }}>
        {[0, 1, 2].map((i) => (
          <div key={i}>
            <div className="mb-skel" style={{ width: '50%', height: 11 }} />
            <div className="mb-skel" style={{ width: '90%', height: 11, marginTop: 8 }} />
          </div>
        ))}
      </div>
    </div>
  );
}

/* ───────────── Sheet ───────────── */

/**
 * If drawing the brief fails, say so inside the sheet and offer to make it
 * again, instead of the whole window going blank.
 */
class BriefGuard extends Component<
  { madeAt: number; children: ReactNode },
  { failedAt: number | null; message: string }
> {
  state = { failedAt: null as number | null, message: '' };
  static getDerivedStateFromError(e: unknown) {
    return { failedAt: -1, message: e instanceof Error ? e.message : String(e) };
  }
  componentDidCatch(e: unknown) {
    console.error('Morning brief failed to draw', e);
    this.setState({ failedAt: this.props.madeAt });
  }
  render() {
    const { failedAt, message } = this.state;
    // A new brief (Make it again) gets a fresh try.
    if (failedAt !== null && (failedAt === -1 || failedAt === this.props.madeAt))
      return (
        <div className="mb-top">
          <p className="mb-date">The brief couldn't be shown</p>
          <p className="mb-calm">{message}</p>
          <button className="mb-btn" onClick={() => void useBrief.getState().refresh()}>
            Make it again
          </button>
        </div>
      );
    return this.props.children;
  }
}

function editable(t: EventTarget | null): boolean {
  return (
    t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
  );
}

/** The morning brief: a frosted sheet over Home, scrolling without a scrollbar. */
export function MorningBrief() {
  const { brief, open, running, error, refresh } = useBrief();
  const sheet = useRef<HTMLDivElement>(null);
  const [folding, setFolding] = useState(false);
  const close = useCallback(() => {
    const el = sheet.current;
    if (!el || folding) return;
    setFolding(true);
    void foldSheet(el)
      .catch(() => {})
      .finally(() => {
        useBrief.getState().close();
        setFolding(false);
      });
  }, [folding]);
  useLayoutEffect(() => {
    if (open && sheet.current) unfoldSheet(sheet.current);
  }, [open]);
  // Leaving Home puts the brief away; ⌘J brings it back.
  useEffect(() => () => useBrief.getState().close(), []);

  useEffect(() => {
    if (!open) return;
    sheet.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // The composer (Edit ⌘E) and a draft box's own pickers and menus take their keys first.
      if (useUi.getState().composer || document.querySelector('[data-mb-modal],[data-mb-menu]'))
        return;
      if (e.key === 'Escape' && e.target instanceof Element && e.target.closest('[data-mb-fold]')) {
        // Esc in a draft box steps out of it; a second Esc closes the brief.
        e.preventDefault();
        e.stopPropagation();
        sheet.current?.focus();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'z' && e.metaKey && !e.shiftKey && useBrief.getState().undo) {
        if (editable(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        useBrief.getState().undo?.run();
        useBrief.getState().offerUndo(null);
      } else if (
        (e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
        !e.metaKey &&
        !editable(e.target)
      ) {
        // ↑↓ walk the items; ⌫ on one hides it for today.
        const all = [...(sheet.current?.querySelectorAll<HTMLElement>('[data-mb-item]') ?? [])];
        if (!all.length) return;
        e.preventDefault();
        const at = all.indexOf(document.activeElement as HTMLElement);
        const next =
          e.key === 'ArrowDown' ? all[Math.min(all.length - 1, at + 1)] : all[Math.max(0, at - 1)];
        next?.focus();
        next?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } else if (e.key === 'r' && e.metaKey && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        void refresh();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close, refresh]);

  if (!open) return null;
  const made = brief
    ? new Date(brief.madeAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : '';
  return (
    <aside
      ref={sheet}
      tabIndex={-1}
      aria-label="Morning brief"
      className="ai-glass mb-sheet absolute inset-x-4 top-4 bottom-0 z-30 mx-auto flex max-w-[900px] flex-col overflow-hidden rounded-t-[26px] rounded-b-none outline-none"
    >
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-t-[26px]">
        <div data-mb-sheen className="ai-sheen absolute inset-y-0 left-0 w-1/4 opacity-80" />
      </div>
      <div className="mb-tools">
        <span>
          {running ? 'Morning brief · making it…' : `Morning brief${made ? ` · made ${made}` : ''}`}
        </span>
        <span>
          <button onClick={() => void refresh()} disabled={running}>
            Refresh <kbd>⌘R</kbd>
          </button>
          <button onClick={close}>
            Close <kbd>esc</kbd>
          </button>
        </span>
      </div>
      <div className="no-scrollbar mb-scroll min-h-0 flex-1 overflow-y-auto">
        {error && !running ? (
          <div className="mb-top">
            <p className="mb-date">The brief couldn't be made</p>
            <p className="mb-calm">{error}</p>
          </div>
        ) : running && !brief ? (
          <Loading />
        ) : brief ? (
          <div className={running ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
            <BriefGuard madeAt={brief.madeAt}>
              <BriefBody brief={brief} />
            </BriefGuard>
          </div>
        ) : (
          <Loading />
        )}
      </div>
      <UndoToast />
    </aside>
  );
}
