import { useEffect, useRef } from 'react';
import type { CalendarEvent } from '@app/shared';
import { useBrief } from '../../state/brief';
import { useUi } from '../../state/store';
import { useCalendar } from '../../state/calendar';
import { useAssistant } from '../../state/assistant';
import { runAssistantAction } from '../../lib/assistantContext';
import type { Brief, BriefItem, BriefRef } from '../../lib/brief/compose';
import { TERRAIN_H, TERRAIN_W, type DayShape, type Motif } from '../../lib/brief/shape';
import { clock } from '../../lib/aiCards/util';
import { api } from '../../lib/api';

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

function draftReply(ref: BriefRef) {
  if (ref.type !== 'thread') return;
  openRef(ref);
  // The reader loads the thread first; the reply drafts from what it shows.
  window.setTimeout(() => void runAssistantAction('reply-thread'), 350);
}

function prep(ref: BriefRef) {
  if (ref.type !== 'event') return;
  useBrief.getState().close();
  const a = useAssistant.getState();
  a.setOpen(true);
  const who = ref.attendees?.map((p) => p.name || p.email).join(', ');
  a.send(
    `Prep me for "${ref.title}" at ${clock(ref.startMs)}.`,
    `The meeting: ${ref.title}, ${clock(ref.startMs)}–${clock(ref.endMs)}` +
      (who ? `, with ${who}` : '') +
      (ref.description ? `.\nDescription:\n${ref.description}` : '.') +
      '\n\nGive a short brief: an agenda I could open with, what is still open, and what to bring.',
  );
}

const ACTION_LABEL = { reply: 'Draft the reply', prep: 'Prep with me' } as const;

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
      {shape.motifs.map((m, i) => (m ? <MotifMark key={i} motif={m} x={ACT_X[i]!} /> : null))}
      <path className="mb-ink" d={shape.path} fill="none" strokeWidth={1.6} strokeLinecap="round" />
      {shape.dots.map((d, i) =>
        d.hollow ? (
          <circle key={i} cx={d.x} cy={d.y} r={d.r} className="mb-hollow" strokeWidth={1.6} />
        ) : (
          <circle key={i} cx={d.x} cy={d.y} r={d.r} className={d.grey ? 'mb-grey' : 'mb-dot'} />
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

function Items({ items, buttons }: { items: BriefItem[]; buttons?: boolean }) {
  return (
    <ol className="mb-list">
      {items.map((it, i) => (
        <li key={i}>
          <span className="mb-num">{i + 1}</span>
          <div>
            <button className="mb-title" onClick={() => openRef(it.ref)}>
              {it.title}
            </button>
            <p>
              <Sentence item={it} />
            </p>
            {buttons && it.action && it.action !== 'open' && (
              <button
                className="mb-btn"
                onClick={() => (it.action === 'reply' ? draftReply(it.ref) : prep(it.ref))}
              >
                {ACTION_LABEL[it.action]}
              </button>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function BriefBody({ brief }: { brief: Brief }) {
  const empty = !brief.needs.length && !brief.resolved.length;
  return (
    <>
      <div className="mb-top">
        <p className="mb-date">{brief.dateLine}</p>
        <h1 className="mb-head">{brief.headline}</h1>
        <Terrain shape={brief.shape} />
        <div className="mb-acts">
          {brief.acts.map((a, i) => (
            <div key={i}>
              <b>{a.range}</b>
              {a.text}
            </div>
          ))}
        </div>
      </div>
      <div className="mb-bot">
        {empty ? (
          <p className="mb-calm">Nothing needs you this morning.</p>
        ) : (
          <>
            {brief.needs.length > 0 && (
              <>
                <h2>Needs attention</h2>
                <Items items={brief.needs} buttons />
              </>
            )}
            {brief.resolved.length > 0 && (
              <>
                <h2>Resolved</h2>
                <Items items={brief.resolved} />
              </>
            )}
          </>
        )}
      </div>
    </>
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

/** The morning brief: a frosted sheet over Home, scrolling without a scrollbar. */
export function MorningBrief() {
  const { brief, open, running, error, refresh, close } = useBrief();
  const sheet = useRef<HTMLDivElement>(null);
  // Leaving Home puts the brief away; ⌘J brings it back.
  useEffect(() => () => useBrief.getState().close(), []);

  useEffect(() => {
    if (!open) return;
    sheet.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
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
      className="ai-glass qr-enter mb-sheet absolute inset-x-4 top-4 bottom-4 z-30 mx-auto flex max-w-[900px] flex-col overflow-hidden rounded-[26px] outline-none"
    >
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
            <BriefBody brief={brief} />
          </div>
        ) : (
          <Loading />
        )}
      </div>
    </aside>
  );
}
