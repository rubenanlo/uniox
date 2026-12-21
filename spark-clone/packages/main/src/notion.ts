import type {
  DebriefPart,
  KanbanBoard,
  KanbanCard,
  KanbanSource,
  NotionBlock,
  ProjectDebrief,
} from '@app/shared';

/**
 * The Sprint board is a multi-source database (Tasks + Sprints), which the
 * legacy /databases endpoints can't address — use the 2025 data-source API
 * and talk to the Tasks data source directly.
 */
const TASKS_DATA_SOURCE = '256c2d31-3cb0-45d1-a17a-7dd477f911db';
/** WebDev Hub › Projects: one page per project, its Daily brief on top. */
const PROJECTS_DATA_SOURCE = '37f17819-7327-444b-a4d8-bcbad733f291';
/** Projects the brief debriefs. */
const ACTIVE_PROJECT = ['In progress', 'Onboarding'];
const API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2025-09-03';

/** Board order, left to right; Done and Dropped are excluded at the query. */
const COLUMN_ORDER = ['Requests', 'Not started', 'In progress', 'Review requested', 'Approved'];

const PRIORITY_RANK: Record<string, number> = { High: 0, Medium: 1, Low: 2 };

/** Request-pipeline relations on a task, in badge precedence order. */
const SOURCE_PROPS: { prop: string; source: KanbanSource }[] = [
  { prop: 'Email request', source: 'email' },
  { prop: 'FABLE Consortium Website', source: 'fable' },
  { prop: 'UNSDSN Site | Requests', source: 'unsdsn' },
  { prop: 'SDG TC | Requests | Blog Posts', source: 'sdgtc' },
  { prop: 'SDG TC | Requests | New article', source: 'sdgtc' },
  { prop: 'SDG TC | Requests | Previous events', source: 'sdgtc' },
  { prop: 'SDG TC | Requests | Publication', source: 'sdgtc' },
  { prop: 'SDG TC | Requests | Report Card', source: 'sdgtc' },
];

// Notion API payloads are loosely typed on purpose; every access is guarded.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

async function notionFetch(token: string, path: string, init?: RequestInit): Promise<Json> {
  const res = await fetch(`${API}${path}`, {
    signal: AbortSignal.timeout(20_000),
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  });
  const body = (await res.json()) as Json;
  if (!res.ok) throw new Error(body?.message || `Notion API ${res.status}`);
  return body;
}

/** Cheap validation for the settings flow: can this token see the board? */
export async function validateToken(token: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await notionFetch(token, `/data_sources/${TASKS_DATA_SOURCE}`);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

const richText = (arr: unknown): string =>
  Array.isArray(arr) ? arr.map((t: Json) => t?.plain_text ?? '').join('') : '';

// Project titles change rarely; cache them for the process lifetime.
const projectTitleCache = new Map<string, string>();

async function projectTitle(token: string, pageId: string): Promise<string> {
  const cached = projectTitleCache.get(pageId);
  if (cached) return cached;
  try {
    const page = await notionFetch(token, `/pages/${pageId}`);
    const props = (page['properties'] ?? {}) as Json;
    const titleProp = Object.values(props).find((p: Json) => p?.type === 'title') as
      Json | undefined;
    const title = richText(titleProp?.['title']) || 'Untitled';
    projectTitleCache.set(pageId, title);
    return title;
  } catch {
    return 'Untitled';
  }
}

function cardSource(props: Json): KanbanSource | null {
  for (const { prop, source } of SOURCE_PROPS) {
    const rel = props[prop]?.relation;
    if (Array.isArray(rel) && rel.length > 0) return source;
  }
  return null;
}

// The board rarely changes second-to-second; a short cache absorbs the
// renderer's poll + open-view refetches without hammering the API. Keyed by
// token: the phone's server runs this code for more than one person.
const boardCache = new Map<string, { board: KanbanBoard; at: number }>();
const BOARD_CACHE_MS = 60_000;

/** Names on every people-type property whose name says who does the task. */
function assigneesOf(props: Json): string[] {
  const names = new Set<string>();
  for (const [key, prop] of Object.entries(props)) {
    if ((prop as Json)?.type !== 'people' || !/assign|owner|responsible/i.test(key)) continue;
    for (const person of ((prop as Json)['people'] as Json[]) ?? []) {
      const name = (person?.['name'] as string) || (person?.['person']?.email as string);
      if (name) names.add(name);
    }
  }
  return [...names];
}

/** Every option of the Tasks Status property, in Notion's order. */
async function statusOptions(token: string): Promise<string[]> {
  const ds: Json = await notionFetch(token, `/data_sources/${TASKS_DATA_SOURCE}`);
  const options = (ds['properties']?.['Status']?.status?.options as Json[]) ?? [];
  return options.map((o) => o['name'] as string).filter(Boolean);
}

export async function fetchBoard(token: string): Promise<KanbanBoard> {
  const hit = boardCache.get(token);
  if (hit && Date.now() - hit.at < BOARD_CACHE_MS) return hit.board;

  const pages: Json[] = [];
  let cursor: string | undefined;
  do {
    const body: Json = await notionFetch(token, `/data_sources/${TASKS_DATA_SOURCE}/query`, {
      method: 'POST',
      body: JSON.stringify({
        filter: {
          and: [
            { property: 'Status', status: { does_not_equal: 'Done' } },
            { property: 'Status', status: { does_not_equal: 'Dropped' } },
          ],
        },
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      }),
    });
    pages.push(...((body['results'] as Json[]) ?? []));
    cursor = body['has_more'] ? (body['next_cursor'] as string) : undefined;
  } while (cursor);

  const statuses = await statusOptions(token).catch(() => [] as string[]);

  const cards: KanbanCard[] = [];
  for (const page of pages) {
    const props = (page['properties'] ?? {}) as Json;
    const projectIds: string[] = ((props['Projects']?.relation as Json[]) ?? []).map(
      (r) => r['id'] as string,
    );
    cards.push({
      id: page['id'] as string,
      url: (page['url'] as string) ?? '',
      title: richText(props['Name']?.title) || 'Untitled',
      status: (props['Status']?.status?.name as string) ?? 'Not started',
      priority: ((props['Priority']?.multi_select as Json[]) ?? []).map((o) => o['name'] as string),
      projects: await Promise.all(projectIds.map((id) => projectTitle(token, id))),
      dueDate: (props['Due Date']?.date?.start as string) ?? null,
      requestedBy: (props['Requested by']?.email as string) ?? null,
      taskId: (props['ID']?.unique_id?.number as number) ?? null,
      createdTime: (page['created_time'] as string) ?? '',
      editedTime: (page['last_edited_time'] as string) ?? undefined,
      source: cardSource(props),
      assignees: assigneesOf(props),
      responsible: ((props['Responsible']?.multi_select as Json[]) ?? [])
        .map((o) => o['name'] as string)
        .filter(Boolean),
    });
  }

  // Notion's own status order (so a status added there gets a column), else the known one.
  const order = statuses.length
    ? statuses.filter((st) => st !== 'Done' && st !== 'Dropped')
    : COLUMN_ORDER;
  const columns = order.map((status) => ({
    status,
    cards: cards
      .filter((c) => c.status === status)
      .sort(
        (a, b) =>
          (PRIORITY_RANK[a.priority[0] ?? ''] ?? 3) - (PRIORITY_RANK[b.priority[0] ?? ''] ?? 3),
      ),
  }));
  // Statuses added later in Notion still show up, appended after the known ones.
  for (const c of cards) {
    if (!order.includes(c.status)) {
      const col = columns.find((x) => x.status === c.status);
      if (col) col.cards.push(c);
      else columns.push({ status: c.status, cards: [c] });
    }
  }

  const board: KanbanBoard = {
    columns,
    fetchedAt: Date.now(),
    ...(statuses.length ? { statuses } : {}),
  };
  boardCache.set(token, { board, at: Date.now() });
  return board;
}

/** Write a task's Status back to Notion; the board cache is invalidated. */
export async function setPageStatus(token: string, pageId: string, status: string): Promise<void> {
  await notionFetch(token, `/pages/${pageId}`, {
    method: 'PATCH',
    body: JSON.stringify({ properties: { Status: { status: { name: status } } } }),
  });
  boardCache.delete(token);
}

function blockOf(b: Json): NotionBlock | null {
  const type = b['type'] as string;
  const data = (b[type] ?? {}) as Json;
  const text = richText(data['rich_text']);
  switch (type) {
    case 'heading_1':
    case 'heading_2':
    case 'heading_3':
      return { type: 'heading', text };
    case 'paragraph':
      return text ? { type: 'paragraph', text } : null;
    case 'bulleted_list_item':
      return { type: 'bullet', text };
    case 'numbered_list_item':
      return { type: 'number', text };
    case 'to_do':
      return { type: 'todo', text, checked: !!data['checked'] };
    case 'quote':
    case 'callout':
      return { type: 'quote', text };
    case 'code':
      return { type: 'code', text };
    case 'divider':
      return { type: 'divider', text: '' };
    default:
      return null;
  }
}

export async function fetchPageBlocks(token: string, pageId: string): Promise<NotionBlock[]> {
  const blocks: NotionBlock[] = [];
  let cursor: string | undefined;
  do {
    const qs = cursor ? `?page_size=100&start_cursor=${cursor}` : '?page_size=100';
    const body = await notionFetch(token, `/blocks/${pageId}/children${qs}`);
    for (const raw of (body['results'] as Json[]) ?? []) {
      const b = blockOf(raw);
      if (b) blocks.push(b);
    }
    cursor = body['has_more'] ? (body['next_cursor'] as string) : undefined;
  } while (cursor);
  return blocks;
}

/* ───────────── Project debriefs ───────────── */

/**
 * Rich text as runs: @-mentions of pages (tasks, issues, ideas, meetings)
 * keep their page id, links (pull requests and the like) keep their URL, and
 * plain runs between them are merged.
 */
export function richParts(arr: unknown): DebriefPart[] {
  if (!Array.isArray(arr)) return [];
  const out: DebriefPart[] = [];
  for (const t of arr as Json[]) {
    const text = (t?.['plain_text'] as string) ?? '';
    if (!text) continue;
    const pageId =
      t?.['type'] === 'mention' && t['mention']?.type === 'page'
        ? (t['mention']?.page?.id as string | undefined)
        : undefined;
    const href =
      (t?.['text']?.link?.url as string | undefined) ?? (t?.['href'] as string | undefined);
    const url = !pageId && href && /^https?:\/\//i.test(href) ? href : undefined;
    const last = out[out.length - 1];
    if (pageId) out.push({ text: text.replace(/\s+$/, ''), taskId: pageId });
    else if (url) out.push({ text, url });
    else if (last && !last.taskId && !last.url) last.text += text;
    else out.push({ text });
  }
  return out;
}

const LINE_TYPES = new Set(['bulleted_list_item', 'numbered_list_item', 'paragraph', 'to_do']);
const UPDATED_RE = /^\s*Updated\s+(.+)$/i;

/** A block's rich text, whatever its type. */
const blockText = (b: Json): unknown => ((b[b['type'] as string] ?? {}) as Json)['rich_text'];

/** Block ids to their children, fetched separately (callouts, nested bullets). */
export type Children = Map<string, Json[]>;

/** The callout right after the heading whose text matches `re`, among the page's top blocks. */
export function calloutAfter(blocks: Json[], re: RegExp): Json | null {
  const i = blocks.findIndex(
    (b) => /^heading_/.test(b['type'] as string) && re.test(richText(blockText(b))),
  );
  const next = i >= 0 ? blocks[i + 1] : undefined;
  return next?.['type'] === 'callout' ? next : null;
}

const STATUS_RE = /claude status/i;
const BRIEF_RE = /daily brief/i;

/** The line blocks inside a callout, each followed by its own children as nested lines. */
function calloutLines(callout: Json, kids: Children): DebriefPart[][] {
  const lines: DebriefPart[][] = [];
  for (const b of kids.get(callout['id'] as string) ?? []) {
    if (!LINE_TYPES.has(b['type'] as string)) continue;
    const parts = richParts(blockText(b));
    if (parts.some((p) => p.text.trim())) lines.push(parts);
    for (const c of kids.get(b['id'] as string) ?? []) {
      if (!LINE_TYPES.has(c['type'] as string)) continue;
      const sub = richParts(blockText(c));
      if (!sub.some((p) => p.text.trim())) continue;
      sub[0] = { ...sub[0]!, sub: true };
      lines.push(sub);
    }
  }
  return lines;
}

/** The "Updated …" line at the end of the Claude status callout. */
function calloutUpdated(callout: Json, kids: Children): string | null {
  const list = kids.get(callout['id'] as string) ?? [];
  for (let i = list.length - 1; i >= 0; i--) {
    const m = UPDATED_RE.exec(richText(blockText(list[i]!)));
    if (m) return m[1]!.trim();
  }
  return null;
}

/**
 * The bullets under Claude status's "Waiting for you" or "Claude needs you"
 * label, up to the next bold label. Only these; the rest of the status stays
 * on the page.
 */
function waitingFor(callout: Json, kids: Children): DebriefPart[][] {
  const out: DebriefPart[][] = [];
  let on = false;
  for (const b of kids.get(callout['id'] as string) ?? []) {
    const type = b['type'] as string;
    const rich = blockText(b);
    if (type === 'paragraph' || /^heading_/.test(type)) {
      const label = richText(rich).trim();
      if (label) on = /^(waiting for you|claude needs you)\b/i.test(label);
      continue;
    }
    if (!on || !LINE_TYPES.has(type)) continue;
    const parts = richParts(rich);
    if (parts.some((p) => p.text.trim())) out.push(parts);
  }
  return out;
}

/**
 * The page's Daily brief and its "Updated …" line, from its top-level blocks
 * and, where the routine puts them in callouts (from 18 Dec 2026), the
 * callouts' children. Without a callout, the earlier layout is read: bullets
 * after the Daily brief heading up to the next heading or divider (the project
 * template below the divider is not the debrief).
 */
export function debriefOf(
  blocks: Json[],
  kids: Children = new Map(),
): Pick<ProjectDebrief, 'story' | 'updated' | 'waitingForYou'> {
  const status = calloutAfter(blocks, STATUS_RE);
  const brief = calloutAfter(blocks, BRIEF_RE);
  const old = legacyDebrief(blocks);
  const waiting = status ? waitingFor(status, kids) : [];
  return {
    story: brief ? calloutLines(brief, kids) : old.story,
    updated: (status && calloutUpdated(status, kids)) || old.updated,
    ...(waiting.length ? { waitingForYou: waiting } : {}),
  };
}

function legacyDebrief(blocks: Json[]): Pick<ProjectDebrief, 'story' | 'updated'> {
  const story: DebriefPart[][] = [];
  let updated: string | null = null;
  let inBrief = false;
  for (const b of blocks) {
    const type = b['type'] as string;
    if (type === 'divider') {
      if (inBrief || story.length) break;
      continue;
    }
    if (/^heading_/.test(type)) {
      if (inBrief) break;
      inBrief = BRIEF_RE.test(richText(blockText(b)));
      continue;
    }
    if (type === 'paragraph' && !updated) {
      const m = UPDATED_RE.exec(richText(blockText(b)));
      if (m) updated = m[1]!.trim();
    }
    if (inBrief && LINE_TYPES.has(type) && type !== 'to_do') {
      const parts = richParts(blockText(b));
      if (parts.some((p) => p.text.trim())) story.push(parts);
    }
  }
  return { story, updated };
}

/** Every child of a block, across pages of results. */
async function childrenOf(token: string, id: string): Promise<Json[]> {
  const out: Json[] = [];
  let cursor: string | undefined;
  do {
    const qs = cursor ? `?page_size=100&start_cursor=${cursor}` : '?page_size=100';
    const body = await notionFetch(token, `/blocks/${id}/children${qs}`);
    out.push(...((body['results'] as Json[]) ?? []));
    cursor = body['has_more'] ? (body['next_cursor'] as string) : undefined;
  } while (cursor);
  return out;
}

/**
 * One page's debrief: its top blocks, then both callouts' children at once,
 * then the nested bullets of the Daily brief at once. A failed child fetch
 * leaves that part empty rather than losing the page.
 */
async function pageDebrief(token: string, id: string) {
  const top = await notionFetch(token, `/blocks/${id}/children?page_size=100`)
    .then((b) => (b['results'] as Json[]) ?? [])
    .catch(() => [] as Json[]);
  const kids: Children = new Map();
  const fetchInto = (ids: string[]) =>
    Promise.all(
      ids.map(async (k) => kids.set(k, await childrenOf(token, k).catch(() => [] as Json[]))),
    );
  const status = calloutAfter(top, STATUS_RE);
  const brief = calloutAfter(top, BRIEF_RE);
  await fetchInto([status, brief].flatMap((c) => (c ? [c['id'] as string] : [])));
  if (brief) {
    const nested = (kids.get(brief['id'] as string) ?? []).filter((b) => b['has_children']);
    await fetchInto(nested.map((b) => b['id'] as string));
  }
  return debriefOf(top, kids);
}

const projectsCache = new Map<string, { list: ProjectDebrief[]; at: number }>();
const PROJECTS_CACHE_MS = 5 * 60_000;

/** Active projects with their Daily brief, read from each project page in parallel. */
export async function fetchProjectDebriefs(token: string): Promise<ProjectDebrief[]> {
  const hit = projectsCache.get(token);
  if (hit && Date.now() - hit.at < PROJECTS_CACHE_MS) return hit.list;
  const body = await notionFetch(token, `/data_sources/${PROJECTS_DATA_SOURCE}/query`, {
    method: 'POST',
    body: JSON.stringify({
      filter: { or: ACTIVE_PROJECT.map((s) => ({ property: 'Status', status: { equals: s } })) },
      page_size: 50,
    }),
  });
  const pages = (body['results'] as Json[]) ?? [];
  const list = await Promise.all(
    pages.map(async (page): Promise<ProjectDebrief> => {
      const props = (page['properties'] ?? {}) as Json;
      const id = page['id'] as string;
      const titleProp = Object.values(props).find((p: Json) => p?.type === 'title') as
        Json | undefined;
      return {
        id,
        url: (page['url'] as string) || `https://www.notion.so/${id.replace(/-/g, '')}`,
        name: richText(titleProp?.['title']) || 'Untitled',
        status: (props['Status']?.status?.name as string) ?? '',
        deadline: (props['Deadline']?.date?.start as string | undefined) ?? null,
        ...(await pageDebrief(token, id)),
      };
    }),
  );
  projectsCache.set(token, { list, at: Date.now() });
  return list;
}
