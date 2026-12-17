import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { CLAUDE_STATUS, type DebriefPart } from '@app/shared';
import { useBrief } from '../../state/brief';
import { isDismissed, projectKey } from '../../lib/brief/dismiss';
import { bare, type ProjectLine } from '../../lib/brief/projects';
import type { BriefTask } from '../../lib/brief/tasks';
import { BriefLi } from './BriefDismiss';
import { unfold } from './BriefFold';
import { Initial, markDone, NudgeFold, useAssignToClaude } from './BriefTasks';

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const notionUrl = (id: string) => `https://www.notion.so/${bare(id)}`;
const first = (name: string) => name.split(/\s+/)[0] ?? name;

/** What can be done with one task, unfolded under the line that names it. */
function TaskActs({ t, project, onClose }: { t: BriefTask; project: string; onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);
  const { assigned, assign } = useAssignToClaude(t);
  const [nudging, setNudging] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (box.current) unfold(box.current);
  }, []);
  const owner = !t.mine && t.assignees[0];
  const claude = assigned || t.status === CLAUDE_STATUS;
  return (
    <div ref={box} className="mb-pl-acts" data-mb-fold>
      <div className="mb-pl-acts-t" data-fold-part>
        {t.title}
      </div>
      <div className="mb-chips" data-fold-part>
        {t.due && <span className={`mb-due mb-due-${t.tone}`}>{t.due}</span>}
        <span className="mb-st">{claude ? CLAUDE_STATUS : t.status}</span>
        {owner ? (
          <span className="mb-chip-src">with {owner}</span>
        ) : (
          <span className="mb-chip-src">yours</span>
        )}
      </div>
      {note && <p className="mb-done-note">{note}</p>}
      {nudging ? (
        <NudgeFold
          p={{ project, people: t.assignees, tasks: [t] }}
          onClosed={(sent) => {
            setNudging(false);
            if (sent) setNote(sent);
          }}
        />
      ) : (
        <div className="mb-row-btns" data-fold-part>
          {owner && (
            <button className="mb-btn" onClick={() => setNudging(true)}>
              Nudge {first(owner)}
            </button>
          )}
          {!claude && (
            <button className={owner ? 'mb-ghost' : 'mb-btn'} onClick={() => void assign()}>
              Assign to Claude
            </button>
          )}
          <button
            className="mb-ghost"
            onClick={() => void markDone(t).then(() => setNote('Marked done in Notion'))}
          >
            Mark done
          </button>
          {t.url && (
            <a className="mb-ghost" href={t.url} target="_blank" rel="noreferrer">
              Open in Notion
            </a>
          )}
          <span className="flex-1" />
          <button className="mb-pl-x" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

/** A linked task: a chip that opens its actions, or a plain link once it is off the board. */
function Chip({
  part,
  p,
  sel,
  pick,
}: {
  part: DebriefPart & { taskId: string };
  p: ProjectLine;
  sel: string | null;
  pick(id: string | null): void;
}) {
  const id = bare(part.taskId);
  if (!p.tasks[id]) {
    return (
      <a className="mb-tk mb-tk-off" href={notionUrl(id)} target="_blank" rel="noreferrer">
        {part.text}
      </a>
    );
  }
  return (
    <button
      className={`mb-tk${sel === id ? ' mb-tk-on' : ''}`}
      aria-expanded={sel === id}
      onClick={() => pick(sel === id ? null : id)}
    >
      {part.text}
    </button>
  );
}

function Lane({
  title,
  rows,
  p,
  sel,
  pick,
  aside,
}: {
  title: string;
  rows: BriefTask[];
  p: ProjectLine;
  sel: string | null;
  pick(id: string | null): void;
  aside(t: BriefTask): string;
}) {
  if (!rows.length) return null;
  return (
    <div className="mb-pl-lane">
      <div className="mb-tg">{title}</div>
      {rows.map((t) => {
        const id = bare(t.id);
        return (
          <div key={t.id}>
            <div className="mb-tr">
              <Initial name={t.mine ? '·' : (t.assignees[0] ?? '?')} />
              <span className="min-w-0">
                <button
                  className={`mb-tk${sel === id ? ' mb-tk-on' : ''}`}
                  onClick={() => pick(sel === id ? null : id)}
                >
                  {t.title}
                </button>
              </span>
              <span className={t.stale || t.tone === 'late' ? 'mb-stale' : 'mb-ok'}>
                {aside(t)}
              </span>
            </div>
            {sel === id && (
              <TaskActs t={p.tasks[id] ?? t} project={p.name} onClose={() => pick(null)} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Bullets the routine wrote: linked pages as chips, web links (PRs) as links, nested lines indented. */
function Story({
  lines,
  p,
  sel,
  pick,
  inLanes,
}: {
  lines: DebriefPart[][];
  p: ProjectLine;
  sel: string | null;
  pick(id: string | null): void;
  inLanes: Set<string>;
}) {
  return (
    <ul className="mb-pl-story">
      {lines.map((line, i) => {
        const open = line.find((x) => x.taskId && bare(x.taskId) === sel && !inLanes.has(sel));
        return (
          <li key={i} className={line[0]?.sub ? 'mb-pl-sub' : undefined}>
            {line.map((part, k) =>
              part.taskId ? (
                <Chip
                  key={k}
                  part={part as DebriefPart & { taskId: string }}
                  p={p}
                  sel={sel}
                  pick={pick}
                />
              ) : part.url ? (
                <a
                  key={k}
                  className="mb-tk mb-tk-off"
                  href={part.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {part.text}
                </a>
              ) : (
                <span key={k}>{part.text}</span>
              ),
            )}
            {open && sel && p.tasks[sel] && (
              <TaskActs t={p.tasks[sel]!} project={p.name} onClose={() => pick(null)} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The unfolded line: the routine's Daily brief, then what needs the person and the team. */
function ProjectBody({ p }: { p: ProjectLine }) {
  const box = useRef<HTMLDivElement>(null);
  const [sel, pick] = useState<string | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || reduced()) return;
    el.animate(
      [
        { height: '0px', opacity: 0 },
        { height: `${el.offsetHeight}px`, opacity: 1 },
      ],
      { duration: 420, easing: 'cubic-bezier(.2,.9,.3,1.1)' },
    );
  }, []);
  // A task picked in a lane opens there, not under the story line too.
  const inLanes = new Set([...(p.needsYou ?? []), ...(p.followUp ?? [])].map((t) => bare(t.id)));
  // …and one picked in the story opens there, not again under "Waiting for you".
  const inStory = new Set([
    ...inLanes,
    ...(p.story ?? []).flat().flatMap((x) => (x.taskId ? [bare(x.taskId)] : [])),
  ]);
  return (
    <div ref={box} className="mb-pl-body">
      <div className="mb-pl-from">
        From the project’s Daily brief{p.updated ? ` · updated ${p.updated}` : ''}
        <span className="flex-1" />
        <a href={p.url} target="_blank" rel="noreferrer">
          Open page ↗
        </a>
      </div>
      {p.story.length ? (
        <Story lines={p.story} p={p} sel={sel} pick={pick} inLanes={inLanes} />
      ) : (
        <p className="mb-pl-none">No Daily brief on the page yet.</p>
      )}
      {(p.waitingForYou?.length ?? 0) > 0 && (
        <div className="mb-pl-lane">
          <div className="mb-tg">
            Waiting for you <span>· from Claude status</span>
          </div>
          <Story lines={p.waitingForYou} p={p} sel={sel} pick={pick} inLanes={inStory} />
        </div>
      )}
      <Lane
        title="Needs you"
        rows={p.needsYou}
        p={p}
        sel={sel}
        pick={pick}
        aside={(t) => t.due || t.status}
      />
      <Lane
        title="Follow up with the team"
        rows={p.followUp}
        p={p}
        sel={sel}
        pick={pick}
        aside={(t) => t.age ?? ''}
      />
    </div>
  );
}

function ProjectRow({ p, open: start }: { p: ProjectLine; open: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <BriefLi as="div" dkey={projectKey(p.name)} className="mb-pl">
      <button className="mb-pl-line" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className={`mb-pl-dot mb-pl-${p.health}`} />
        <span className="mb-pl-text">
          <b>{p.name}</b> <span>{p.sentence}</span>
        </span>
        <ChevronDown size={14} className={`mb-pl-chev${open ? ' mb-pl-chev-on' : ''}`} />
      </button>
      {open && <ProjectBody p={p} />}
    </BriefLi>
  );
}

/** Design C: one line per active project, unfolding into its debrief. */
export function ProjectsSection({ projects, day }: { projects: ProjectLine[]; day: string }) {
  const dismissed = useBrief((s) => s.dismissed);
  const shown = projects.filter((p) => !isDismissed(dismissed, projectKey(p.name), day));
  if (!shown.length) return null;
  const busy = shown.filter((p) => !p.quiet);
  const quiet = shown.filter((p) => p.quiet);
  const follow = busy.reduce((n, p) => n + p.followUp.length, 0);
  return (
    <>
      <h2 data-mb-part>
        Projects{' '}
        <span className="mb-cnt">
          · {shown.length} active
          {follow ? ` · ${follow} to follow up` : ''}
        </span>
      </h2>
      <div className="mb-pls" data-mb-part>
        {busy.map((p, i) => (
          <ProjectRow key={p.id} p={p} open={i === 0 && p.health === 'risk'} />
        ))}
        {quiet.map((p) => (
          <ProjectRow key={p.id} p={p} open={false} />
        ))}
      </div>
    </>
  );
}
