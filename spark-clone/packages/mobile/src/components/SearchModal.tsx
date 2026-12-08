import { Calendar, FileText, X } from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Address, SearchQuery, SearchResults } from '../data/types';
import { avatarColor, firstName, initials, listTime, shortDate, timeRange } from '../lib/format';
import { go } from '../lib/router';
import { count, hasMailOnlyFilters, isBlank, KINDS, toParams, useSearchModal } from '../lib/search';
import { useStore } from '../lib/store';
import { Highlight, Spinner } from './ui';
import './search.css';

type Part = 'from' | 'to' | 'subject' | 'fileName';
const LABEL: Record<Part, string> = {
  from: 'From',
  to: 'To',
  subject: 'Subject has',
  fileName: 'File name is',
};

/**
 * Search as a living sentence, over any screen: "Find emails from Alyson with
 * files about budget". Tap "anything" to switch between anything, emails,
 * invites and files; tap any other word to change or drop it; the dashed
 * chips add the parts that are missing. A short preview shows the first
 * hits. Enter opens the Inbox filtered to every matching email.
 */
export function SearchModal() {
  const { open, initial, hide } = useSearchModal();
  return (
    <>
      {/* Focused synchronously by openSearch() so iOS raises the keyboard. */}
      <input id="sm-proxy" className="sm-proxy" aria-hidden tabIndex={-1} />
      {open && <SearchCard initial={initial} onClose={hide} />}
    </>
  );
}

/** How far the on-screen keyboard covers the bottom of the layout viewport. */
function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const upd = () => setInset(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    upd();
    vv.addEventListener('resize', upd);
    vv.addEventListener('scroll', upd);
    return () => {
      vv.removeEventListener('resize', upd);
      vv.removeEventListener('scroll', upd);
    };
  }, []);
  return inset;
}

function SearchCard({ initial, onClose }: { initial: SearchQuery; onClose: () => void }) {
  const api = useStore((s) => s.api);
  const threads = useStore((s) => s.threads);
  const [q, setQ] = useState<SearchQuery>(initial);
  const [editing, setEditing] = useState<Part | null>(null);
  const [found, setRes] = useState<SearchResults | null>(null);
  const [busy, setBusy] = useState(false);
  const main = useRef<HTMLInputElement>(null);
  const edit = useRef<HTMLInputElement>(null);
  const inset = useKeyboardInset();
  const blank = isBlank(q);
  const res = blank ? null : found;

  // People you write with, most frequent first, for From and To.
  const people = useMemo(() => {
    const seen = new Map<string, { a: Address; n: number }>();
    for (const t of threads)
      for (const a of [t.lastFrom, ...t.participants]) {
        if (!a?.email) continue;
        const k = a.email.toLowerCase();
        const e = seen.get(k);
        if (e) e.n += 1;
        else seen.set(k, { a, n: 1 });
      }
    return [...seen.values()].sort((x, y) => y.n - x.n).map((e) => e.a);
  }, [threads]);
  const nameOf = (v: string) => {
    const p = people.find((a) => a.email.toLowerCase() === v.toLowerCase());
    return p?.name?.split(' ')[0] || v;
  };

  useEffect(() => {
    (editing ? edit : main).current?.focus({ preventScroll: true });
  }, [editing]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editing) setEditing(null);
      else onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [editing, onClose]);

  // Live preview, a beat after typing stops.
  useEffect(() => {
    if (blank) return;
    let live = true;
    const t = setTimeout(() => {
      setBusy(true);
      api
        .search(q, 30)
        .then((r) => live && setRes(r))
        .catch(() => live && setRes({ threads: [], events: [], files: [] }))
        .finally(() => live && setBusy(false));
    }, 320);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [api, q, blank]);

  const set = (patch: Partial<SearchQuery>) => setQ((x) => ({ ...x, ...patch }));
  const leave = (path: string) => {
    onClose();
    go(path);
  };
  const submit = (e?: FormEvent | ReactKeyEvent) => {
    e?.preventDefault();
    if (blank) return;
    leave(`inbox?${toParams(q)}`);
  };
  // Enter searches from either field (iOS's blue search key sends Enter).
  const onEnter = (e: ReactKeyEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit(e);
  };
  const stopEditing = () => {
    if (editing && !q[editing].trim()) set({ [editing]: '' });
    setEditing(null);
  };
  const cycleKind = () => {
    const kind = KINDS[(KINDS.indexOf(q.kind) + 1) % KINDS.length];
    // Invites have no files, recipients or subject lines to narrow by.
    set(
      kind === 'invites' ? { kind, to: '', subject: '', fileName: '', withFiles: false } : { kind },
    );
  };

  const isFiles = q.kind === 'files';
  const isInvites = q.kind === 'invites';
  const shown = (p: Part) => !!q[p].trim() || editing === p;
  const word = (p: Part, text: string) => (
    <button
      type="button"
      className="sm-w"
      aria-pressed={editing === p}
      onClick={() => (editing === p ? stopEditing() : setEditing(p))}
    >
      {text || '…'}
    </button>
  );
  const adds: [string, () => void][] = [];
  if (!shown('from')) adds.push(['from someone', () => setEditing('from')]);
  if (!isInvites && !shown('to')) adds.push(['to someone', () => setEditing('to')]);
  if (!isInvites && !isFiles && !q.withFiles)
    adds.push(['with files', () => set({ withFiles: true })]);
  if (!isInvites && !isFiles && !shown('fileName'))
    adds.push(['file name is', () => setEditing('fileName')]);
  if (!isInvites && !shown('subject')) adds.push(['subject has', () => setEditing('subject')]);

  const suggestions =
    editing === 'from' || editing === 'to'
      ? people
          .filter((a) => {
            const v = q[editing].trim().toLowerCase();
            return !v || a.name?.toLowerCase().includes(v) || a.email.toLowerCase().includes(v);
          })
          .slice(0, 6)
      : [];

  const words = [q.text, q.subject, q.fileName].join(' ');
  const mail = res?.threads ?? [];
  const events =
    isInvites || (!hasMailOnlyFilters(q) && q.kind === 'anything') ? (res?.events ?? []) : [];
  const files = res?.files ?? [];
  const verb = (parts: [number, string][]) => {
    const shownParts = parts.filter(([n], i) => n > 0 || i === 0);
    const one = shownParts.length === 1 && shownParts[0]![0] === 1;
    return `${listJoin(shownParts.map(([n, w]) => count(n, w)))} ${one ? 'matches' : 'match'}.`;
  };
  const summary = !res
    ? ''
    : isInvites
      ? verb([[events.length, 'invite']])
      : isFiles
        ? verb([[files.length, 'file']])
        : q.kind === 'emails'
          ? verb([[mail.length, 'email']])
          : verb([
              [mail.length, 'email'],
              [events.length, 'invite'],
              [files.length, 'file'],
            ]);

  return (
    <div className="sm-wrap" role="dialog" aria-label="Search">
      <div className="sm-scrim" onClick={onClose} />
      <form
        className="sm-card glass"
        style={{
          bottom: `calc(${inset ? inset + 10 : 22}px + ${inset ? '0px' : 'var(--safe-bottom)'})`,
        }}
        onSubmit={submit}
      >
        <div className="sm-top">
          <button type="button" className="sm-x" aria-label="Close search" onClick={onClose}>
            <X size={16} strokeWidth={2.4} />
          </button>
        </div>
        <p className="sm-sent">
          Find{' '}
          <button
            type="button"
            className="sm-w"
            onClick={cycleKind}
            aria-label={`Looking for ${q.kind}, tap to change`}
          >
            {q.kind}
          </button>
          {shown('from') && <> from {word('from', nameOf(q.from))}</>}
          {shown('to') && <> to {word('to', nameOf(q.to))}</>}
          {q.withFiles && !isFiles && (
            <>
              {' '}
              with{' '}
              <button type="button" className="sm-w" onClick={() => set({ withFiles: false })}>
                files
              </button>
            </>
          )}
          {shown('fileName') && (
            <> where the file name is {word('fileName', q.fileName && `“${q.fileName}”`)}</>
          )}
          {shown('subject') && (
            <> whose subject has {word('subject', q.subject && `“${q.subject}”`)}</>
          )}{' '}
          {isFiles ? 'named' : 'about'}{' '}
          <input
            ref={main}
            className="sm-in"
            type="search"
            enterKeyHint="search"
            autoCapitalize="off"
            autoCorrect="off"
            value={q.text}
            placeholder="…"
            onFocus={() => editing && stopEditing()}
            onChange={(e) => set({ text: e.target.value })}
            onKeyDown={onEnter}
            style={{ width: `${Math.max(2, q.text.length + 1)}ch` }}
            aria-label={isFiles ? 'File name' : 'Words to find'}
          />
        </p>

        {editing ? (
          <div className="sm-edit">
            <span>{LABEL[editing]}</span>
            <input
              ref={edit}
              type="search"
              enterKeyHint="search"
              autoCapitalize="off"
              autoCorrect="off"
              value={q[editing]}
              placeholder={
                editing === 'from' || editing === 'to'
                  ? 'Name or email'
                  : editing === 'fileName'
                    ? 'budget.xlsx'
                    : 'Words'
              }
              onChange={(e) => set({ [editing]: e.target.value })}
              onKeyDown={onEnter}
            />
            <button
              type="button"
              aria-label="Remove"
              onClick={() => {
                set({ [editing]: '' });
                setEditing(null);
              }}
            >
              <X size={14} strokeWidth={2.4} />
            </button>
          </div>
        ) : (
          adds.length > 0 && (
            <div className="sm-adds">
              {adds.map(([l, f]) => (
                <button key={l} type="button" className="sm-add" onClick={f}>
                  {l}
                </button>
              ))}
            </div>
          )
        )}
        {suggestions.length > 0 && (
          <div className="sm-people">
            {suggestions.map((a) => (
              <button
                key={a.email}
                type="button"
                onClick={() => {
                  if (editing) set({ [editing]: a.email });
                  setEditing(null);
                }}
              >
                <b>{a.name || a.email}</b>
                {a.name && <span>{a.email}</span>}
              </button>
            ))}
          </div>
        )}

        {!editing && res && (
          <div className="sm-res">
            <div className="sm-sum">
              {summary}
              {busy && <Spinner />}
            </div>
            {!isInvites &&
              !isFiles &&
              mail.slice(0, 3).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className="sm-hit"
                  onClick={() => leave(`thread/${t.id}`)}
                >
                  <span className="sm-av" style={{ background: avatarColor(t.lastFrom) }}>
                    {initials(t.lastFrom)}
                  </span>
                  <span className="m">
                    <b>{t.lastFrom?.name || t.lastFrom?.email || 'Unknown'}</b>
                    <span>
                      <Highlight text={t.subject || '(no subject)'} query={words} />
                    </span>
                  </span>
                  <time>{listTime(t.lastMessageAt)}</time>
                </button>
              ))}
            {events.slice(0, isInvites ? 4 : 2).map((e) => (
              <button
                key={e.id}
                type="button"
                className="sm-hit"
                onClick={() => leave(`calendar?view=list&event=${encodeURIComponent(e.id)}`)}
              >
                <span className="sm-tile sm-cal">
                  <Calendar size={16} />
                </span>
                <span className="m">
                  <b>
                    <Highlight text={e.title} query={words} />
                  </b>
                  <span>
                    {shortDate(e.startMs)} · {e.allDay ? 'all day' : timeRange(e.startMs, e.endMs)}
                    {e.organizer ? ` · from ${firstName(e.organizer)}` : ''}
                  </span>
                </span>
                {e.myAnswer == null && e.attendees.length > 0 && <em>Answer</em>}
              </button>
            ))}
            {files.slice(0, isFiles ? 4 : 2).map((f) => (
              <button
                key={`${f.messageId}-${f.attachment.id}`}
                type="button"
                className="sm-hit"
                onClick={() => leave(`thread/${f.threadId}`)}
              >
                <span className="sm-tile sm-file">
                  <FileText size={16} />
                </span>
                <span className="m">
                  <b>
                    <Highlight text={f.attachment.filename} query={words} />
                  </b>
                  <span>
                    {firstName(f.from)} · {listTime(f.date)}
                  </span>
                </span>
              </button>
            ))}
            {(isInvites ? true : mail.length > 0 || files.length > 0) && (
              <button type="submit" className="sm-go">
                <kbd>search</kbd> shows{' '}
                {isInvites
                  ? 'the emails with these invites'
                  : mail.length === 1
                    ? 'the email'
                    : `all ${mail.length} emails`}{' '}
                in the Inbox
              </button>
            )}
          </div>
        )}
      </form>
    </div>
  );
}

function listJoin(xs: string[]): string {
  if (xs.length < 2) return xs.join('');
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}
