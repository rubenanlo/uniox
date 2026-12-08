import { create } from 'zustand';
import { EMPTY_SEARCH, type SearchKind, type SearchQuery } from '../data/types';

/**
 * The search modal is not a page: it opens over whatever screen you are on.
 * `openSearch()` shows it (optionally prefilled, e.g. when you tap a chip on
 * the results list); pressing Enter in it leads to the filtered Inbox.
 */
interface SearchModal {
  open: boolean;
  initial: SearchQuery;
  show(q?: Partial<SearchQuery>): void;
  hide(): void;
}
export const useSearchModal = create<SearchModal>((set) => ({
  open: false,
  initial: EMPTY_SEARCH,
  show: (q) => set({ open: true, initial: { ...EMPTY_SEARCH, ...q } }),
  hide: () => set({ open: false }),
}));
export function openSearch(q?: Partial<SearchQuery>): void {
  // iOS only raises the keyboard for a focus that happens inside the tap, so
  // focus a stand-in field now; the modal's own field takes it over.
  document.getElementById('sm-proxy')?.focus({ preventScroll: true });
  useSearchModal.getState().show(q);
}

export const KINDS: SearchKind[] = ['anything', 'emails', 'invites', 'files'];

/** True when the query asks for nothing yet. */
export function isBlank(q: SearchQuery): boolean {
  return (
    !q.text.trim() &&
    !q.from.trim() &&
    !q.to.trim() &&
    !q.subject.trim() &&
    !q.fileName.trim() &&
    !q.withFiles
  );
}

/** Filters that only make sense for emails (and their files), not for invites. */
export function hasMailOnlyFilters(q: SearchQuery): boolean {
  return !!(q.to.trim() || q.subject.trim() || q.fileName.trim() || q.withFiles);
}

/** The query as Inbox route params: `inbox?search=1&q=…&from=…`. */
export function toParams(q: SearchQuery): string {
  const p = new URLSearchParams({ search: '1' });
  if (q.kind !== 'anything') p.set('kind', q.kind);
  if (q.text.trim()) p.set('q', q.text.trim());
  if (q.from.trim()) p.set('from', q.from.trim());
  if (q.to.trim()) p.set('to', q.to.trim());
  if (q.subject.trim()) p.set('subject', q.subject.trim());
  if (q.fileName.trim()) p.set('file', q.fileName.trim());
  if (q.withFiles) p.set('files', '1');
  return p.toString();
}

export function fromParams(p: URLSearchParams): SearchQuery {
  const kind = p.get('kind') as SearchKind | null;
  return {
    kind: kind && KINDS.includes(kind) ? kind : 'anything',
    text: p.get('q') ?? '',
    from: p.get('from') ?? '',
    to: p.get('to') ?? '',
    subject: p.get('subject') ?? '',
    fileName: p.get('file') ?? '',
    withFiles: p.get('files') === '1',
  };
}

/** Words a search highlights in the result rows. */
export function highlightWords(q: SearchQuery): string {
  return [q.text, q.subject, q.fileName].filter((s) => s.trim()).join(' ');
}

/** "12 emails", "1 invite", "no files". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n === 0 ? 'no' : n} ${n === 1 ? one : many}`;
}
