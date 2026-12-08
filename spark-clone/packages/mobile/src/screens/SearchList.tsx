import { ChevronLeft, X } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { ThreadRow } from '../components/ThreadRow';
import { Empty, Spinner, TabBar } from '../components/ui';
import type { MobileThread, SearchQuery } from '../data/types';
import { go, useRoute } from '../lib/router';
import { count, fromParams, highlightWords, isBlank, openSearch, toParams } from '../lib/search';
import { useStore } from '../lib/store';

/**
 * Where Enter in the search modal lands: the Inbox as one flat list of every
 * matching email, newest first, with no sections. The sentence on top says
 * what is filtered; tap a word to change it in the modal, × drops a filter,
 * and ‹ Inbox goes back to the full Inbox.
 */
export function SearchList() {
  const route = useRoute();
  const q = useMemo(() => fromParams(route.query), [route.query]);
  const { api, accounts, threads: inbox } = useStore();
  const [list, setList] = useState<MobileThread[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // The Inbox keys this screen by its query, so each search starts empty.
    let live = true;
    api
      .search(q, 200)
      .then((r) => live && setList(r.threads))
      .catch(() => live && (setFailed(true), setList([])));
    return () => {
      live = false;
    };
  }, [api, q]);

  const color = (id: string) =>
    accounts.length > 1 ? accounts.find((a) => a.id === id)?.color : undefined;
  const nameOf = (v: string) => {
    const k = v.toLowerCase();
    for (const t of inbox)
      for (const a of [t.lastFrom, ...t.participants])
        if (a?.email.toLowerCase() === k && a.name) return a.name.split(' ')[0] ?? v;
    return v;
  };
  const change = (patch: Partial<SearchQuery>) => {
    const next = { ...q, ...patch };
    go(isBlank(next) ? 'inbox' : `inbox?${toParams(next)}`, true);
  };
  const w = (text: string) => (
    <button className="ib-w" onClick={() => openSearch(q)}>
      {text}
    </button>
  );

  const parts: ReactNode[] = [];
  if (q.text)
    parts.push(
      <>
        {' '}
        {q.kind === 'files' ? 'with a file named' : 'about'} {w(q.text)}
      </>,
    );
  if (q.from) parts.push(<> from {w(nameOf(q.from))}</>);
  if (q.to) parts.push(<> to {w(nameOf(q.to))}</>);
  if (q.withFiles && q.kind !== 'files') parts.push(<> with {w('files')}</>);
  if (q.fileName) parts.push(<> where the file name is {w(`“${q.fileName}”`)}</>);
  if (q.subject) parts.push(<> whose subject has {w(`“${q.subject}”`)}</>);
  if (q.kind === 'invites') parts.push(<> with an {w('invite')}</>);

  const chips: [string, Partial<SearchQuery>][] = [];
  if (q.text) chips.push([q.text, { text: '' }]);
  if (q.from) chips.push([`From ${nameOf(q.from)}`, { from: '' }]);
  if (q.to) chips.push([`To ${nameOf(q.to)}`, { to: '' }]);
  if (q.withFiles) chips.push(['Has files', { withFiles: false }]);
  if (q.fileName) chips.push([`File “${q.fileName}”`, { fileName: '' }]);
  if (q.subject) chips.push([`Subject “${q.subject}”`, { subject: '' }]);
  if (q.kind !== 'anything')
    chips.push([
      q.kind === 'invites' ? 'Invites' : q.kind === 'files' ? 'Files' : 'Emails',
      { kind: 'anything' },
    ]);

  return (
    <>
      <div className="screen">
        <div className="navbar">
          <button className="navbtn accent" onClick={() => go('inbox', true)}>
            <ChevronLeft size={24} />
            <span style={{ fontSize: 17 }}>Inbox</span>
          </button>
        </div>
        <div className="ib-head">
          <p className="ib-sent">
            <b>{list ? count(list.length, 'email') : 'Looking for emails'}</b>
            {parts.map((p, i) => (
              <span key={i}>{p}</span>
            ))}
            {list ? '.' : '…'}
          </p>
        </div>
        <div className="chips sl-chips">
          {chips.map(([label, patch]) => (
            <span key={label} className="chip sm sl-chip">
              <button onClick={() => openSearch(q)}>{label}</button>
              <button aria-label={`Remove ${label}`} onClick={() => change(patch)}>
                <X size={13} strokeWidth={2.6} />
              </button>
            </span>
          ))}
          <button className="chip sm sl-add" onClick={() => openSearch(q)}>
            + Narrow
          </button>
        </div>
        <div style={{ marginTop: 4 }}>
          {!list && (
            <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}>
              <Spinner />
            </div>
          )}
          {list?.map((t) => (
            <ThreadRow
              key={t.id}
              thread={t}
              query={highlightWords(q)}
              accountColor={color(t.accountId)}
            />
          ))}
          {list && !list.length && (
            <Empty
              title={failed ? 'Search did not work' : 'No emails match'}
              sub={
                failed ? 'Check your connection and try again.' : 'Drop a filter or change a word.'
              }
            />
          )}
        </div>
      </div>
      <TabBar on="inbox" />
    </>
  );
}
