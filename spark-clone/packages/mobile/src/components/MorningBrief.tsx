import { CLAUDE_STATUS } from '@app/shared';
import { ChevronDown, X } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { draftAsk } from '../../../renderer/src/lib/brief/compose';
import type { BriefItem, BriefNotion, BriefTask, Health, MorningBrief as Brief, MoveTask } from '../data/types';
import { clock } from '../lib/format';
import { go } from '../lib/router';
import { useStore } from '../lib/store';
import './brief.css';

/**
 * Home › Brief me (design D1): the whole morning brief as a frosted sheet.
 * Folding sections: Needs attention, Today, Projects (D2b: sorted by whose
 * move it is), Tasks. The mail part is made on the server once a day (Refresh
 * makes it again); projects and tasks are read fresh from Notion each time.
 */

type Section = 'needs' | 'today' | 'projects' | 'tasks';

const HEALTH: Record<Health, string> = { risk: 'At risk', soon: 'Needs a nudge', ok: 'On track' };
/** How long Assign to Claude and Done wait for an Undo before writing to Notion. */
const SETTLE_MS = 5000;

const first = (name: string) => name.split(/\s+/)[0] ?? name;
const openUrl = (url: string) => window.open(url, '_blank', 'noopener');

type Change = { kind: 'claude' | 'done'; from: string };

function without(c: Record<string, Change>, id: string): Record<string, Change> {
  const next = { ...c };
  delete next[id];
  return next;
}

/**
 * Task status changes wait SETTLE_MS for an Undo before they reach Notion:
 * "Assign to Claude" starts a Notion automation the moment it lands, so an
 * Undo has to win before the write. Pending writes are sent at once when the
 * sheet closes or the app goes to the background.
 */
function useSettledStatus(onFail: (title: string) => void) {
  const { api } = useStore();
  const [changes, setChanges] = useState<Record<string, Change>>({});
  const timers = useRef(new Map<string, { at: ReturnType<typeof setTimeout>; run: () => void }>());

  const write = useCallback(
    (t: BriefTask, status: string) =>
      api.setTaskStatus(t.id, status).catch(() => {
        setChanges((c) => without(c, t.id));
        onFail(t.title);
      }),
    [api, onFail],
  );

  const change = (t: BriefTask, kind: Change['kind']) => {
    const status = kind === 'claude' ? CLAUDE_STATUS : 'Done';
    setChanges((c) => ({ ...c, [t.id]: { kind, from: t.status } }));
    const run = () => {
      timers.current.delete(t.id);
      void write(t, status);
    };
    timers.current.set(t.id, { at: setTimeout(run, SETTLE_MS), run });
  };

  const undo = (t: BriefTask) => {
    const pending = timers.current.get(t.id);
    if (pending) {
      clearTimeout(pending.at);
      timers.current.delete(t.id);
    } else {
      // Already written: put the old status back.
      const from = changes[t.id]?.from;
      if (from) void write(t, from);
    }
    setChanges((c) => without(c, t.id));
  };

  // Close or background: send what is still waiting, now.
  useEffect(() => {
    const flush = () => {
      for (const [, p] of timers.current) {
        clearTimeout(p.at);
        p.run();
      }
    };
    const hide = () => document.hidden && flush();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  return { changes, change, undo };
}

export function MorningBrief({ onClose }: { onClose: () => void }) {
  const { api, showToast } = useStore();
  const [brief, setBrief] = useState<Brief | null>(null);
  const [notion, setNotion] = useState<BriefNotion | null>(null);
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Section | null>('needs');
  const [leaving, setLeaving] = useState(false);
  const [nudging, setNudging] = useState<string | null>(null);
  const failed = useCallback(
    (title: string) => showToast({ text: `Couldn’t update “${title}” in Notion` }),
    [showToast],
  );
  const { changes, change, undo } = useSettledStatus(failed);

  const load = useCallback(
    (make: boolean) => {
      setError(null);
      if (make) setMaking(true);
      return api
        .brief(make)
        .then((r) => {
          setNotion(r.notion);
          if (r.brief || make) setBrief(r.brief);
          return r;
        })
        .catch((e: Error) => {
          setError(e.message);
          return null;
        })
        .finally(() => make && setMaking(false));
    },
    [api],
  );

  // Today's brief if there is one; otherwise write it now (Brief me asked for it).
  useEffect(() => {
    let live = true;
    // Deferred a tick so the sheet's first frame isn't held up by state changes.
    const t = setTimeout(
      () =>
        void load(false).then((r) => {
          if (live && r && !r.brief) void load(true);
        }),
      0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [load]);

  const close = useCallback(() => {
    if (leaving) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return onClose();
    setLeaving(true);
    setTimeout(onClose, 260);
  }, [leaving, onClose]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [close]);

  const leave = (to: string) => {
    onClose();
    go(to);
  };

  const nudge = (t: MoveTask) => {
    setNudging(t.id);
    api
      .nudgeDraft([t.id])
      .then((d) => {
        if (d.missing.length)
          showToast({ text: `No address found for ${d.missing.join(', ')}. Add it in To.` });
        const q = new URLSearchParams({
          account: d.accountId,
          to: JSON.stringify(d.to),
          subject: d.subject,
          body: d.body,
        });
        leave(`compose?${q}`);
      })
      .catch((e: Error) => showToast({ text: e.message }))
      .finally(() => setNudging(null));
  };

  const toggle = (s: Section) => setOpen((o) => (o === s ? null : s));
  const moves = notion?.state === 'ok' ? notion.moves : null;
  const tasks = notion?.state === 'ok' ? notion.tasks : null;
  const live = (l: MoveTask[]) => l.filter((t) => changes[t.id]?.kind !== 'done').length;
  // Tasks handed to Claude here move to "Claude is on" (with their Undo).
  const handed = (l: MoveTask[]) => l.filter((t) => changes[t.id]?.kind === 'claude');
  const you = moves ? moves.you.filter((t) => changes[t.id]?.kind !== 'claude') : [];
  const team = moves ? moves.team.filter((t) => changes[t.id]?.kind !== 'claude') : [];
  const claude = moves ? [...handed(moves.you), ...handed(moves.team), ...moves.claude] : [];

  const row = (t: BriefTask & Partial<MoveTask>, opts: { team?: boolean; tag?: boolean }) => {
    const c = changes[t.id];
    if (c?.kind === 'done')
      return (
        <div key={t.id} className="mb-task done">
          <span className="mb-gone">{t.title}</span>
          <button className="mb-undo" onClick={() => undo(t)}>
            Undo
          </button>
        </div>
      );
    const holder = t.assignees[0];
    return (
      <div key={t.id} className="mb-task">
        <span className="mb-ini" aria-hidden>
          {(holder ?? t.requestedBy ?? t.title).slice(0, 1).toUpperCase()}
        </span>
        <div className="mb-tx">
          <button className="mb-tt" onClick={() => openUrl(t.url)}>
            {t.title}
          </button>
          <div className="mb-why">
            <span className={t.urgent || t.tone === 'late' || t.tone === 'today' ? 'hot' : ''}>
              {t.why ?? (t.due || t.status)}
            </span>
            {opts.tag && t.project && (
              <>
                {' · '}
                <i className={`dot ${t.health ?? 'ok'}`} /> {t.project}
              </>
            )}
          </div>
          <div className="mb-acts">
            <button className="mb-btn claude" onClick={() => change(t, 'claude')}>
              <i className="orb" aria-hidden />
              Assign to Claude
            </button>
            {opts.team && holder && (
              <button
                className="mb-btn"
                disabled={nudging === t.id}
                onClick={() => nudge(t as MoveTask)}
              >
                {nudging === t.id ? 'Writing…' : `Nudge ${first(holder)}`}
              </button>
            )}
            <button className="mb-btn" onClick={() => change(t, 'done')}>
              Done
            </button>
          </div>
        </div>
      </div>
    );
  };

  const item = (it: BriefItem, i: number, resolved = false) => {
    const thread = it.ref.type === 'thread' ? it.ref.threadId : null;
    const event = it.ref.type === 'event' ? it.ref.eventId : null;
    const openIt = () =>
      leave(
        thread
          ? `thread/${encodeURIComponent(thread)}`
          : `calendar?event=${encodeURIComponent(event ?? '')}`,
      );
    let button: ReactNode = null;
    if (!resolved && thread && (it.action === 'reply' || it.action === 'nudge')) {
      const ask = draftAsk(it.action, it);
      button = (
        <button
          className="mb-btn pri"
          onClick={() =>
            leave(`compose?reply=${encodeURIComponent(thread)}&ask=${encodeURIComponent(ask)}`)
          }
        >
          {it.action === 'reply' ? 'Draft the reply' : 'Nudge them'}
        </button>
      );
    } else if (!resolved && event) {
      button = (
        <button className="mb-btn pri" onClick={openIt}>
          {it.action === 'prep' ? 'Prep the meeting' : 'Open the meeting'}
        </button>
      );
    }
    return (
      <div key={i} className={`mb-item ${resolved ? 'quiet' : ''}`}>
        <button className="mb-tt" onClick={openIt}>
          {it.title}
        </button>
        <p>{it.text}</p>
        {button && <div className="mb-acts">{button}</div>}
      </div>
    );
  };

  const sec = (key: Section, title: string, count: string, body: ReactNode) => (
    <section className="mb-sec">
      <button className="mb-sh" aria-expanded={open === key} onClick={() => toggle(key)}>
        <span className="mb-st">{title}</span>
        <span className="mb-sc">{count}</span>
        <ChevronDown size={18} className="mb-chev" aria-hidden />
      </button>
      {open === key && <div className="mb-body">{body}</div>}
    </section>
  );

  const group = (title: string, sub: string, list: MoveTask[], team: boolean) => (
    <div className="mb-grp">
      <div className="mb-gh">
        <b>{title}</b>
        <span>
          {live(list)} · {sub}
        </span>
      </div>
      {list.length ? (
        list.map((t) => row(t, { team, tag: true }))
      ) : (
        <div className="mb-empty">Nothing here.</div>
      )}
    </div>
  );

  // Until Notion is read, or when it can't be: one line for Projects and Tasks alike.
  const notionNote = !notion ? (
    <div className="mb-empty">Reading Notion…</div>
  ) : notion.state === 'none' ? (
    <div className="mb-empty">
      Projects and tasks come from Notion. Turn on Sync with phone in the Mac’s Settings › Accounts
      to bring them here.
    </div>
  ) : notion.state === 'error' ? (
    <div className="mb-empty">Couldn’t read Notion: {notion.error}</div>
  ) : null;

  const projects = (() => {
    if (notionNote) return notionNote;
    if (!moves) return <div className="mb-empty">No active projects.</div>;
    return (
      <>
        <div className="mb-chips">
          {moves.projects.map((p) => (
            <button key={p.id} className="mb-chip" onClick={() => openUrl(p.url)}>
              <i className={`dot ${p.health}`} />
              <b>{p.name}</b>
              <span>{HEALTH[p.health]}</span>
            </button>
          ))}
        </div>
        {group('Your move', 'do it or hand it to Claude', you, false)}
        {group('Waiting on the team', 'nudge if it’s stuck', team, true)}
        <div className="mb-grp">
          <div className="mb-gh">
            <b>Claude is on</b>
            <span>{claude.length}</span>
          </div>
          {claude.length ? (
            claude.map((t) => (
              <div key={t.id} className="mb-task cl">
                <i className="orb big" aria-hidden />
                <div className="mb-tx">
                  <button className="mb-tt" onClick={() => openUrl(t.url)}>
                    {t.title}
                  </button>
                  <div className="mb-why">
                    {changes[t.id] ? 'Claude starts on its next run' : t.project}
                  </div>
                </div>
                {changes[t.id] && (
                  <button className="mb-undo" onClick={() => undo(t)}>
                    Undo
                  </button>
                )}
              </div>
            ))
          ) : (
            <div className="mb-empty">Nothing yet. Hand a task over with Assign to Claude.</div>
          )}
        </div>
      </>
    );
  })();

  const taskList = (() => {
    if (!tasks) return notionNote;
    const groups: [string, BriefTask[]][] = [
      ['Urgent', tasks.urgent],
      ['New since the last brief', tasks.fresh],
      ...tasks.waiting.map((w) => [`Waiting on ${w.project}`, w.tasks] as [string, BriefTask[]]),
    ];
    const shown = groups.filter(([, l]) => l.length);
    if (!shown.length) return <div className="mb-empty">Nothing urgent or new.</div>;
    return shown.map(([title, l]) => (
      <div key={title} className="mb-grp">
        <div className="mb-gh">
          <b>{title}</b>
        </div>
        {l.map((t) =>
          changes[t.id]?.kind === 'claude' ? (
            <div key={t.id} className="mb-task done">
              <span>Handed to Claude: {t.title}</span>
              <button className="mb-undo" onClick={() => undo(t)}>
                Undo
              </button>
            </div>
          ) : t.status === CLAUDE_STATUS ? null : (
            row(t, { team: title.startsWith('Waiting') })
          ),
        )}
      </div>
    ));
  })();

  const needs = brief?.needs ?? [];

  return createPortal(
    <div className={`sheet-wrap mb-wrap ${leaving ? 'out' : ''}`}>
      <div className="scrim" onClick={close} />
      <div className="sheet mb-sheet glass" role="dialog" aria-label="Morning brief">
        <div className="grab" />
        <div className="mb-top">
          <span>
            Morning brief
            {brief ? ` · made ${clock(brief.madeAt)}` : ''}
          </span>
          <button className="mb-refresh" disabled={making} onClick={() => void load(true)}>
            {making ? 'Writing…' : 'Refresh'}
          </button>
          <button className="mb-x" aria-label="Close" onClick={close}>
            <X size={20} />
          </button>
        </div>
        <div className="mb-scroll">
          {brief ? (
            <p className="mb-head">{brief.headline}</p>
          ) : error ? (
            <div className="mb-err">
              {/no_ai_key|Anthropic key/i.test(error)
                ? 'Add your Anthropic key in Settings to make the brief.'
                : `Couldn’t make the brief: ${error}`}
              <button className="mb-btn" onClick={() => void load(true)}>
                Try again
              </button>
            </div>
          ) : (
            <div className="mb-wait" aria-label="Writing your brief">
              <i />
              <i />
              <i className="short" />
            </div>
          )}

          {brief &&
            sec(
              'needs',
              'Needs attention',
              needs.length ? `· ${needs.length}` : '· none',
              <>
                {needs.length ? (
                  needs.map((it, i) => item(it, i))
                ) : (
                  <div className="mb-empty">Nothing needs you today.</div>
                )}
                {brief.resolved.length > 0 && (
                  <>
                    <div className="mb-lbl">Closed recently</div>
                    {brief.resolved.map((it, i) => item(it, i, true))}
                  </>
                )}
              </>,
            )}
          {brief &&
            sec(
              'today',
              'Today',
              `· ${brief.today.length} ${brief.today.length === 1 ? 'meeting' : 'meetings'}`,
              <>
                {brief.acts.map((a) => (
                  <p key={a.range} className="mb-act">
                    <b>{a.range}</b> {a.text}
                  </p>
                ))}
                {brief.today.length ? (
                  brief.today.map((e) => (
                    <button
                      key={e.id}
                      className="mb-ev"
                      onClick={() => leave(`calendar?event=${encodeURIComponent(e.id)}`)}
                    >
                      <span className="mb-evt">{e.range}</span>
                      <i aria-hidden />
                      <span className="mb-evn">{e.title}</span>
                    </button>
                  ))
                ) : (
                  <div className="mb-empty">No meetings today.</div>
                )}
              </>,
            )}
          {sec(
            'projects',
            'Projects',
            moves
              ? `· ${moves.projects.length} active · ${live(you)} your move`
              : notion?.state === 'none'
                ? '· not connected'
                : '',
            projects,
          )}
          {sec(
            'tasks',
            'Tasks',
            tasks
              ? `· ${tasks.urgent.length} urgent · ${tasks.fresh.length} new`
              : '',
            taskList,
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
