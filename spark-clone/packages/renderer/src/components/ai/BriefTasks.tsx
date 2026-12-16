import { useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CLAUDE_STATUS } from '@app/shared';
import { api } from '../../lib/api';
import { startClaudeRoutine } from '../../lib/claudeRoutine';
import { textToHtml } from '../../lib/quickReply';
import { useBrief } from '../../state/brief';
import { useUi } from '../../state/store';
import { useAssistant } from '../../state/assistant';
import { isDismissed, projectKey, taskKey } from '../../lib/brief/dismiss';
import {
  nameList,
  type BriefTask,
  type BriefTasks,
  type WaitingProject,
} from '../../lib/brief/tasks';
import { writeNudge, type Nudge } from '../../lib/brief/nudge';
import { BriefLi } from './BriefDismiss';
import { foldUp, unfold } from './BriefFold';

/* ───────────── Notion writes ───────────── */

async function setStatus(task: BriefTask, status: string): Promise<boolean> {
  const r = await api
    .command('notion:set-status', { pageId: task.id, status })
    .catch(() => ({ ok: false, error: 'Notion could not be reached.' }));
  if (!r.ok) toast.error(r.error || 'Notion did not take the change.');
  return r.ok;
}

const without = (t: BriefTasks, id: string): BriefTasks => ({
  urgent: t.urgent.filter((x) => x.id !== id),
  fresh: t.fresh.filter((x) => x.id !== id),
  waiting: t.waiting
    .map((p) => ({ ...p, tasks: p.tasks.filter((x) => x.id !== id) }))
    .filter((p) => p.tasks.length),
});

/** Done in Notion, out of the brief; Undo puts it back as it was. */
async function markDone(task: BriefTask) {
  if (!(await setStatus(task, 'Done'))) return;
  const s = useBrief.getState();
  const before = s.brief?.tasks;
  s.setTasks((t) => without(t, task.id));
  s.offerUndo({
    label: 'Marked done in Notion',
    run: () => {
      void setStatus(task, task.status).then((ok) => {
        if (ok && before) useBrief.getState().setTasks(() => before);
      });
    },
  });
}

/* ───────────── Rows ───────────── */

/** "alyson@unsdsn.org" → "Alyson". */
const person = (email: string) => {
  const n = email.split('@')[0]!.split(/[._-]/)[0]!;
  return n.charAt(0).toUpperCase() + n.slice(1);
};

function Chips({ t, src }: { t: BriefTask; src?: string }) {
  return (
    <div className="mb-chips">
      {t.due && <span className={`mb-due mb-due-${t.tone}`}>{t.due}</span>}
      <span className="mb-pj">{t.project}</span>
      <span className="mb-st">{t.status}</span>
      {src && <span className="mb-chip-src">{src}</span>}
    </div>
  );
}

function TaskTitle({ t }: { t: BriefTask }) {
  return t.url ? (
    <a className="mb-title" href={t.url} target="_blank" rel="noreferrer">
      {t.title}
    </a>
  ) : (
    <span className="mb-title">{t.title}</span>
  );
}

/**
 * One click hands the task to Claude: its Notion status becomes "Assign to
 * Claude", and once the Undo is gone unused the Claude routine starts on it.
 */
function useAssignToClaude(t: BriefTask) {
  const [assigned, setAssigned] = useState(t.status === CLAUDE_STATUS);
  const [session, setSession] = useState<string | null>(null);
  const assign = async () => {
    if (!(await setStatus(t, CLAUDE_STATUS))) return;
    setAssigned(true);
    useBrief.getState().offerUndo({
      label: 'Assigned to Claude',
      run: () => void setStatus(t, t.status).then((ok) => ok && setAssigned(false)),
      onSettled: () => void startClaudeRoutine(t.id, setSession),
    });
  };
  return { assigned, assign, session };
}

/** "Assigned to Claude", with a link to the run once the routine started. */
function AssignedNote({ session }: { session: string | null }) {
  return (
    <p className="mb-done-note">
      Assigned to Claude
      {session && (
        <>
          {' · '}
          <a href={session} target="_blank" rel="noreferrer">
            Open session
          </a>
        </>
      )}
    </p>
  );
}

function UrgentRow({ t, i }: { t: BriefTask; i: number }) {
  const src = t.requestedBy
    ? `asked by ${person(t.requestedBy)}`
    : t.high && t.tone !== 'late'
      ? 'High priority'
      : undefined;
  const { assigned, assign, session } = useAssignToClaude(t);
  return (
    <BriefLi
      dkey={taskKey(t.id)}
      className={assigned ? 'mb-done' : undefined}
      extra={{ label: 'Mark done in Notion', run: () => markDone(t) }}
    >
      <span className="mb-num">{i + 1}</span>
      <div className="min-w-0">
        <TaskTitle t={t} />
        <Chips t={assigned ? { ...t, status: CLAUDE_STATUS } : t} src={src} />
        {assigned && <AssignedNote session={session} />}
        <div className="mb-row-btns">
          {!assigned && (
            <button className="mb-ghost" onClick={() => void assign()}>
              Assign to Claude
            </button>
          )}
          {t.url && (
            <a className="mb-ghost" href={t.url} target="_blank" rel="noreferrer">
              Open in Notion
            </a>
          )}
          <button className="mb-ghost" onClick={() => void markDone(t)}>
            Mark done
          </button>
        </div>
      </div>
    </BriefLi>
  );
}

function FreshRow({ t, i }: { t: BriefTask; i: number }) {
  const [taken, setTaken] = useState(false);
  const { assigned, assign, session } = useAssignToClaude(t);
  const take = async () => {
    if (!(await setStatus(t, 'Not started'))) return;
    setTaken(true);
  };
  const who = t.assignees.length
    ? `with ${nameList(t.assignees)}`
    : t.requestedBy
      ? `from ${person(t.requestedBy)}`
      : undefined;
  const status = assigned ? CLAUDE_STATUS : taken ? 'Not started' : t.status;
  return (
    <BriefLi
      dkey={taskKey(t.id)}
      className={taken || assigned ? 'mb-done' : undefined}
      extra={{ label: 'Mark done in Notion', run: () => markDone(t) }}
    >
      <span className="mb-num">{i + 1}</span>
      <div className="min-w-0">
        <TaskTitle t={t} />
        <Chips t={{ ...t, status }} src={who} />
        {assigned ? (
          <AssignedNote session={session} />
        ) : taken ? (
          <p className="mb-done-note">Taken: moved to Not started</p>
        ) : (
          <div className="mb-row-btns">
            {t.status === 'Requests' && (
              <button className="mb-btn" onClick={() => void take()}>
                Take it
              </button>
            )}
            <button className="mb-ghost" onClick={() => void assign()}>
              Assign to Claude
            </button>
          </div>
        )}
      </div>
    </BriefLi>
  );
}

function Initial({ name }: { name: string }) {
  return (
    <span className="mb-who" title={name}>
      {name.trim()[0]?.toUpperCase() ?? '?'}
    </span>
  );
}

/* ───────────── Nudge ───────────── */

function NudgeFold({ p, onClosed }: { p: WaitingProject; onClosed: (sent?: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [nudge, setNudge] = useState<Nudge | null>(null);
  const configured = useAssistant((s) => s.configured);
  const [error, setError] = useState<string | null>(
    configured ? null : 'Add your Claude API key in Settings to draft emails.',
  );
  const started = useRef(false);

  useLayoutEffect(() => {
    if (box.current) unfold(box.current);
  }, []);
  useLayoutEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!configured) return;
    void writeNudge(p, useUi.getState().userName ?? '')
      .then(setNudge)
      .catch((e) =>
        setError(e instanceof Error ? e.message : 'The assistant couldn’t write that.'),
      );
  }, [p, configured]);

  const shut = (sent?: string) => {
    const el = box.current;
    void (el ? foldUp(el) : Promise.resolve()).finally(() => onClosed(sent));
  };
  const send = () => {
    if (!nudge || !nudge.to.length || !nudge.body.trim()) return;
    void api
      .command('composer:send', {
        draft: {
          accountId: nudge.accountId,
          to: nudge.to,
          cc: [],
          bcc: [],
          subject: nudge.subject,
          html: textToHtml(nudge.body),
          text: nudge.body,
          attachments: [],
        },
      })
      .then((r) => {
        if (!r.ok) throw new Error();
        shut(`Sent to ${nameList(nudge.to.map((a) => a.name || a.email))}`);
      })
      .catch(() => toast.error('The email could not be sent.'));
  };
  const edit = () => {
    if (!nudge) return;
    useUi.getState().openComposer({
      mode: 'new',
      accountId: nudge.accountId,
      to: nudge.to,
      subject: nudge.subject,
      initialBody: nudge.body,
    });
    shut();
  };

  return (
    <div ref={box} className="mb-fold" data-mb-fold>
      <div className="mb-fold-lbl" data-fold-part>
        <i />
        {nudge ? 'Nudge, ready to send' : error ? 'Nudge' : 'Writing the nudge…'}
      </div>
      {nudge && (
        <div className="mb-fold-meta" data-fold-part>
          <span>To {nudge.to.map((a) => a.name || a.email).join(', ') || 'nobody yet'}</span>
          {nudge.missing.length > 0 && (
            <span className="mb-fold-dim">· no address for {nameList(nudge.missing)}</span>
          )}
          <input
            className="mb-fold-cc"
            value={nudge.subject}
            aria-label="Subject"
            onChange={(e) => setNudge({ ...nudge, subject: e.target.value })}
          />
        </div>
      )}
      <div className="mb-fold-body" data-fold-part>
        {error ? (
          <p className="mb-fold-dim">{error}</p>
        ) : nudge ? (
          <textarea
            className="mb-nudge-text"
            value={nudge.body}
            aria-label="Nudge"
            rows={Math.min(12, nudge.body.split('\n').length + 1)}
            onChange={(e) => setNudge({ ...nudge, body: e.target.value })}
            onKeyDown={(e) => {
              if (!e.metaKey || (e.key !== 'Enter' && e.key !== 'e')) return;
              e.preventDefault();
              if (e.key === 'Enter') send();
              else edit();
            }}
          />
        ) : (
          <div className="mb-skel" style={{ width: '80%', height: 12, margin: '6px 0' }} />
        )}
      </div>
      <div className="mb-fold-bar" data-fold-part>
        <button className="mb-btn" disabled={!nudge?.to.length} onClick={send}>
          Send <kbd>⌘↩</kbd>
        </button>
        <button className="mb-ghost" disabled={!nudge} onClick={edit}>
          Edit <kbd>⌘E</kbd>
        </button>
        <button className="mb-ghost" onClick={() => shut()}>
          Discard
        </button>
      </div>
    </div>
  );
}

function Project({ p }: { p: WaitingProject }) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const n = p.tasks.length;
  return (
    <BriefLi as="div" dkey={projectKey(p.project)} className="mb-proj">
      <h4>
        {p.project}{' '}
        <small>
          {n} task{n > 1 ? 's' : ''} with {nameList(p.people)}
        </small>
        <span className="flex-1" />
        {!open && !sent && (
          <button className="mb-mini" onClick={() => setOpen(true)}>
            Nudge
          </button>
        )}
      </h4>
      {p.tasks.map((t) => (
        <div key={t.id} className="mb-tr">
          <Initial name={t.assignees[0] ?? '?'} />
          <span className="min-w-0">
            {t.url ? (
              <a href={t.url} target="_blank" rel="noreferrer">
                {t.title}
              </a>
            ) : (
              t.title
            )}{' '}
            <span className="mb-st">{t.status}</span>
          </span>
          <span className={t.stale ? 'mb-stale' : 'mb-ok'}>{t.age}</span>
        </div>
      ))}
      {sent && <p className="mb-done-note">{sent}</p>}
      {open && (
        <NudgeFold
          p={p}
          onClosed={(s) => {
            setOpen(false);
            if (s) setSent(s);
          }}
        />
      )}
    </BriefLi>
  );
}

/* ───────────── Section ───────────── */

/** Design A: one Tasks section after Needs attention, from the Sprint board. */
export function TasksSection({ tasks, day }: { tasks: BriefTasks; day: string }) {
  const dismissed = useBrief((s) => s.dismissed);
  const keep = (t: BriefTask) => !isDismissed(dismissed, taskKey(t.id), day);
  const urgent = tasks.urgent.filter(keep);
  const fresh = tasks.fresh.filter(keep);
  const waiting = tasks.waiting.filter((p) => !isDismissed(dismissed, projectKey(p.project), day));
  if (!urgent.length && !fresh.length && !waiting.length) return null;
  const waitingCount = waiting.reduce((s, p) => s + p.tasks.length, 0);
  return (
    <>
      <h2 data-mb-part>
        Tasks <span className="mb-cnt">· from your Sprint board</span>
      </h2>
      {urgent.length > 0 && (
        <>
          <div className="mb-tg" data-mb-part>
            Urgent <span>· yours, late or due soon</span>
          </div>
          <ol className="mb-list">
            {urgent.map((t, i) => (
              <UrgentRow key={t.id} t={t} i={i} />
            ))}
          </ol>
        </>
      )}
      {fresh.length > 0 && (
        <>
          <div className="mb-tg" data-mb-part>
            New since the last brief{' '}
            <span>
              · {fresh.length} task{fresh.length > 1 ? 's' : ''}
            </span>
          </div>
          <ol className="mb-list">
            {fresh.map((t, i) => (
              <FreshRow key={t.id} t={t} i={i} />
            ))}
          </ol>
        </>
      )}
      {waiting.length > 0 && (
        <>
          <div className="mb-tg" data-mb-part>
            Waiting on the team{' '}
            <span>
              · {waitingCount} task{waitingCount > 1 ? 's' : ''} in {waiting.length} project
              {waiting.length > 1 ? 's' : ''}
            </span>
          </div>
          <div className="mb-projs">
            {waiting.map((p) => (
              <Project key={p.project} p={p} />
            ))}
          </div>
        </>
      )}
    </>
  );
}
