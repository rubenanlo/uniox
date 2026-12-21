import { dedupeMirroredEvents } from '@app/shared';
import type { AiKeyStatus, NamedBlock, ThreadAction, UnioxApi } from './api';
import {
  type Address,
  DEFAULT_SETTINGS,
  type FileHit,
  type MobileAttachment,
  type MobileAccount,
  type MobileEvent,
  type MobileMessage,
  type MobileThread,
  type MoveTask,
  type MorningBrief,
  type SharedSettings,
} from './types';

/** Sample data for demos, tests and running without a backend. */

const H = 3_600_000;
const D = 24 * H;

function todayAt(h: number, m = 0, dayOffset = 0): number {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.getTime() + dayOffset * D;
}

const ACCOUNTS: MobileAccount[] = [
  {
    id: 'a1',
    email: 'ruben@unsdsn.org',
    displayName: 'SDSN',
    color: '#2f63e7',
    status: 'ok',
    lastSyncAt: Date.now(),
  },
  {
    id: 'a2',
    email: 'ruben.personal@gmail.com',
    displayName: 'Personal',
    color: '#2db682',
    status: 'ok',
    lastSyncAt: Date.now(),
  },
];

const p = (name: string, email: string) => ({ name, email });
const ME = p('Ruben Andino', 'ruben@unsdsn.org');
const HELEN = p('Helen Mariani', 'helen@unsdsn.org');
const ISABELA = p('Isabela Carrozza', 'isabela@jic.org');
const GILL = p('Gillian Mortimer', 'gillian@jic.org');
const GUILLAUME = p('Guillaume Lafortune', 'guillaume@unsdsn.org');
const JEFFREY = p('Jeffrey Sachs', 'jeffrey@unsdsn.org');
const ALYSON = p('Alyson Marks', 'alyson@unsdsn.org');
const SHANNON = p('Shannon Leigh', 'shannon@unsdsn.org');
const ANA = p('Ana Torres', 'ana@unsdsn.org');
const ABIGAIL = p('Abigail Stone', 'abigail@jic.org');

function t(
  partial: Partial<MobileThread> & Pick<MobileThread, 'id' | 'subject' | 'lastFrom'>,
): MobileThread {
  return {
    accountId: 'a1',
    snippet: '',
    participants: partial.lastFrom ? [partial.lastFrom] : [],
    lastMessageAt: Date.now(),
    messageCount: 1,
    unreadCount: 0,
    hasAttachments: false,
    pinned: false,
    priority: false,
    category: 'personal',
    inInbox: true,
    snoozeUntil: null,
    ...partial,
  };
}

/** Files carried by demo threads, for file search. */
const MOCK_FILES: Record<string, MobileAttachment[]> = {
  t1: [
    {
      id: 'f0',
      filename: 'PR04782 approval.pdf',
      contentType: 'application/pdf',
      size: 212_000,
    },
  ],
  t2: [
    {
      id: 'f9',
      filename: 'SDG Index 2027 freeze dates.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 48_200,
    },
  ],
  t4: [
    {
      id: 'f1',
      filename: 'Country profiles 2026 – final.pdf',
      contentType: 'application/pdf',
      size: 4_404_019,
    },
    {
      id: 'f2',
      filename: 'Kenya dashboard.png',
      contentType: 'image/png',
      size: 880_640,
    },
    {
      id: 'f3',
      filename: 'Profiles data.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 1_153_434,
    },
  ],
};

/** Demo threads moved to Trash, for the Trash folder. */
const trashed = new Set<string>();

let threads: MobileThread[] = [
  t({
    id: 't1',
    subject: 'JIC | Domain',
    lastFrom: ISABELA,
    snippet: 'Hi Gill and Abigail, just to let you know that PR04782 is now approved…',
    lastMessageAt: Date.now() - 20 * 60_000,
    messageCount: 3,
    unreadCount: 1,
    priority: true,
    hasAttachments: true,
  }),
  t({
    id: 't2',
    subject: 'SDG Index 2027 · data freeze timeline',
    lastFrom: HELEN,
    snippet: 'Hi Ruben, sharing the revised freeze dates for the SDG Index 2027…',
    lastMessageAt: todayAt(9, 14, -9),
    messageCount: 4,
    unreadCount: 1,
    priority: true,
    pinned: true,
    hasAttachments: true,
  }),
  t({
    id: 't3',
    subject: 'Donation page copy, final round',
    lastFrom: SHANNON,
    snippet: 'Attached the last tweaks from comms. The hero line now reads…',
    lastMessageAt: todayAt(11, 2, -9),
    unreadCount: 1,
    priority: true,
  }),
  t({
    id: 't4',
    subject: 'SDG Index 2026: final country profiles',
    lastFrom: JEFFREY,
    snippet: 'Attached are the final profiles for sign-off before Monday.',
    lastMessageAt: todayAt(9, 41),
    hasAttachments: true,
    unreadCount: 1,
    priority: true,
  }),
  t({
    id: 't5',
    subject: "Fwd: We're halfway there! Will you help us meet our Giving Tuesday goal?",
    lastFrom: ALYSON,
    snippet: 'Forwarding in case you want to share it with the network.',
    lastMessageAt: todayAt(8, 12),
    accountId: 'a2',
    priority: true,
  }),
  t({
    id: 't6',
    subject: 'Invitation: SDG Transformation Center review',
    lastFrom: GUILLAUME,
    snippet: 'Thursday 26 Nov, 14:00 to 15:00 (CET). Join with Google Meet…',
    lastMessageAt: todayAt(16, 0, -1),
    category: 'invites',
  }),
  t({
    id: 't7',
    subject: 'Q4 web analytics summary',
    lastFrom: ANA,
    snippet: 'Sessions are up 18% since the redesign. The SDG dashboard…',
    lastMessageAt: todayAt(10, 30, -10),
    messageCount: 2,
  }),
  t({
    id: 't8',
    subject: 'TLDR AI: the week in agents',
    lastFrom: p('TLDR AI', 'dan@tldr.tech'),
    snippet: 'Agents that book your travel, a new open model…',
    lastMessageAt: todayAt(7, 0),
    category: 'newsletters',
    unreadCount: 1,
  }),
  t({
    id: 't9',
    subject: 'Frontend Weekly #412',
    lastFrom: p('Frontend Weekly', 'news@frontend.dev'),
    snippet: 'CSS anchor positioning lands everywhere…',
    lastMessageAt: todayAt(6, 30),
    category: 'newsletters',
    unreadCount: 1,
  }),
  t({
    id: 't10',
    subject: 'Your order has shipped',
    lastFrom: p('Saeco Store', 'noreply@saeco.com'),
    snippet: 'Your descaler is on its way.',
    lastMessageAt: todayAt(12, 0, -1),
    category: 'notifications',
    unreadCount: 1,
  }),
];

const messages: Record<string, MobileMessage[]> = {
  t1: [
    msg(
      'm1',
      't1',
      GILL,
      'I checked and your PR is not yet approved. Maybe you could reach out to Stephanie and see if there is anything else that she needs.',
      todayAt(10, 20),
    ),
    {
      ...msg('m2', 't1', ME, "Thanks, Gill! I'll reach out to Stephanie.", todayAt(10, 29), true),
      to: [GILL],
      cc: [ISABELA],
    },
    msg(
      'm3',
      't1',
      ISABELA,
      'Hi Gill and Abigail,\n\nJust to let you know that PR04782 is now approved. Kindly let us know the next steps, and Ruben, could you share two times on Monday or Tuesday for a quick call to hand over the DNS details?\n\nAll the best,\nIsabela',
      Date.now() - 20 * 60_000,
      false,
      true,
    ),
  ].map((m) =>
    m.id === 'm1'
      ? { ...m, cc: [ISABELA] }
      : m.id === 'm3'
        ? { ...m, to: [GILL], cc: [ME, ABIGAIL] }
        : m,
  ),
  t2: [
    msg(
      'm4',
      't2',
      HELEN,
      'Hi Ruben,\n\nSharing the revised freeze dates for the SDG Index 2027. We are pushing the data freeze to Thursday, December 4 so the regional teams have one more week on the new indicators.\n\nCould you confirm the country list by Tuesday? Kenya and Ghana are still pending their statistical office sign-off.\n\nBest,\nHelen\n\n---------- Forwarded message ---------\nFrom: Data Team <data@unsdsn.org>\nDate: Mon, Nov 23, 2026 at 8:02 AM\nSubject: Freeze schedule\nTo: Helen Martin <helen@unsdsn.org>\n\nHi Helen,\n\nBelow is the full schedule for the regional reviews, the indicator checks and the final freeze. Each region has a named reviewer and a backup.\n\nWeek 1: Africa and the Middle East\nWeek 2: Asia and the Pacific\nWeek 3: Europe and Central Asia\nWeek 4: Latin America and the Caribbean\n\nThanks,\nThe Data Team',
      todayAt(9, 14, -9),
      false,
      true,
    ),
  ],
  t6: [
    {
      ...msg(
        'm5',
        't6',
        GUILLAUME,
        'SDG Transformation Center review\nThursday 26 Nov 2026 · 14:00 – 15:00 (Central European Time)\nJoin with Google Meet: meet.google.com/stc-rvw-019',
        todayAt(16, 0, -1),
      ),
      invite: {
        eventId: 'e7',
        title: 'SDG Transformation Center review',
        startMs: todayAt(14, 0, 5),
        endMs: todayAt(15, 0, 5),
        meetingUrl: 'https://meet.google.com/stc-rvw-019',
        organizer: GUILLAUME,
        guests: [GUILLAUME, HELEN, ANA, p('Maria Lopez', 'maria@unsdsn.org')],
        myAnswer: null,
      },
    },
  ],
};

function msg(
  id: string,
  threadId: string,
  from: Address,
  text: string,
  date: number,
  fromMe = false,
  unread = false,
): MobileMessage {
  return {
    id,
    threadId,
    accountId: 'a1',
    from,
    to: [fromMe ? ISABELA : ME],
    cc: [],
    date,
    snippet: text.slice(0, 120),
    html: null,
    text,
    fromMe,
    unread,
    attachments: [],
  };
}

function ev(
  id: string,
  title: string,
  start: number,
  end: number,
  color: string,
  extra: Partial<MobileEvent> = {},
): MobileEvent {
  return {
    id,
    accountId: 'a1',
    calendarId: 'a1:primary',
    calendarName: 'ruben@unsdsn.org',
    title,
    startMs: start,
    endMs: end,
    allDay: false,
    color,
    attendees: [],
    myAnswer: 'accepted',
    free: false,
    ...extra,
  };
}

const created: MobileEvent[] = [];
const priorityList = new Set<string>(['helen@unsdsn.org']);
const answers: Record<string, MobileEvent['myAnswer']> = {};
const edits: Record<string, Partial<MobileEvent>> = {};
const deleted = new Set<string>();

function eventsAround(): MobileEvent[] {
  const out: MobileEvent[] = [...created];
  for (let d = -3; d <= 10; d++) {
    const day = new Date(Date.now() + d * D).getDay();
    if (day === 0 || day === 6) continue;
    out.push(
      ev(`sync${d}`, 'SDSN leadership sync', todayAt(9, 0, d), todayAt(10, 0, d), '#2f63e7', {
        meetingUrl: 'https://meet.google.com/abc-defg-hij',
        attendees: [JEFFREY, HELEN, GUILLAUME, ALYSON],
        organizer: JEFFREY,
        description: 'Weekly sync. Agenda: SDG Index freeze, retreat logistics, Q1 hiring.',
      }),
    );
    if (d % 2 === 0)
      out.push(
        ev(`lunch${d}`, 'Lunch with Guillaume', todayAt(12, 0, d), todayAt(13, 30, d), '#8a5cd6', {
          location: 'Café Bern',
        }),
      );
    if (d % 3 === 0)
      out.push(
        ev(`focus${d}`, 'Focus time', todayAt(16, 0, d), todayAt(17, 0, d), '#a3a3ab', {
          free: true,
        }),
      );
  }
  out.push(
    ev('e7', 'SDG Transformation Center review', todayAt(14, 0, 5), todayAt(15, 0, 5), '#2f63e7', {
      meetingUrl: 'https://meet.google.com/stc-rvw-019',
      myAnswer: null,
      organizer: GUILLAUME,
      attendees: [GUILLAUME, HELEN],
    }),
    // Two invites waiting today: one clashes with lunch, one falls in free time.
    ev('budget', 'SDSN budget review', todayAt(12, 30), todayAt(13, 30), '#8a5cd6', {
      meetingUrl: 'https://meet.google.com/bud-gets-001',
      myAnswer: null,
      organizer: HELEN,
      attendees: [HELEN, JEFFREY, ALYSON],
    }),
    ev('q1', 'Q1 planning', todayAt(17, 30), todayAt(18, 0), '#1f9a6b', {
      myAnswer: null,
      organizer: ALYSON,
      attendees: [ALYSON, GUILLAUME],
    }),
    {
      ...ev('retreat', 'Team retreat', todayAt(0, 0), todayAt(0, 0, 1), '#d97a1f'),
      allDay: true,
    },
  );
  out.push(ev('freeze', 'Data freeze', todayAt(14, 30, 2), todayAt(15, 30, 2), '#c7402d'));
  // A personal event and the "Busy" block it mirrors onto the work calendar.
  out.push(
    ev('dentist', 'Dentist', todayAt(17, 30, 1), todayAt(18, 15, 1), '#d97a1f', {
      accountId: 'a2',
      calendarId: 'a2:primary',
      calendarName: 'ruben@gmail.com',
    }),
    ev('dentist-mirror', 'Busy', todayAt(17, 30, 1), todayAt(18, 15, 1), '#2f63e7'),
  );
  return out
    .filter((e) => !deleted.has(e.id))
    .map((e) => ({ ...e, ...edits[e.id] }))
    .map((e) => (e.id in answers ? { ...e, myAnswer: answers[e.id]! } : e));
}


/* ───────────── Morning brief ───────────── */

const NOTION = 'https://www.notion.so/';
function task(
  id: string,
  title: string,
  project: string,
  extra: Partial<MoveTask> & Pick<MoveTask, 'why'>,
): MoveTask {
  return {
    id,
    url: NOTION + id.replace(/-/g, ''),
    title,
    status: 'In progress',
    project,
    due: '',
    tone: null,
    high: false,
    requestedBy: null,
    assignees: [],
    health: 'ok',
    urgent: false,
    ...extra,
  };
}
const taskStatus: Record<string, string> = {};

function mockMoves() {
  const you = [
    task('5b1e0c2a-0000-4000-8000-000000000001', 'Review the SDSN15 speaker list', 'SDSN15', {
      status: 'Review requested',
      requestedBy: 'Helen Kim',
      why: 'Helen asked for your review',
      health: 'risk',
    }),
    task('5b1e0c2a-0000-4000-8000-000000000002', 'Approve the donation page copy', 'Just in Clime', {
      due: 'Due today',
      tone: 'today',
      why: 'Due today',
      urgent: true,
      health: 'soon',
    }),
  ];
  const team = [
    task('5b1e0c2a-0000-4000-8000-000000000003', 'Venue contract signed', 'SDSN15', {
      assignees: ['Marc Dubois'],
      why: 'Marc · 4 days, no change',
      urgent: true,
      health: 'risk',
    }),
    task('5b1e0c2a-0000-4000-8000-000000000004', 'Country profiles QA', 'SDG Index', {
      assignees: ['Abigail Sachs'],
      why: 'Abigail · due Fri',
    }),
  ];
  const claude = [
    task('5b1e0c2a-0000-4000-8000-000000000005', 'Fix the map legend on mobile', 'SDG Index', {
      status: 'Assign to Claude',
      assignees: [],
      why: 'Claude is on it',
    }),
  ];
  const all = [...you, ...team, ...claude].map((t) => ({ ...t, status: taskStatus[t.id] ?? t.status }));
  const live = all.filter((t) => !/^(done|dropped|approved)$/i.test(t.status));
  return {
    projects: [
      { id: 'p15', name: 'SDSN15', url: NOTION + 'p15', health: 'risk' as const },
      { id: 'pjic', name: 'Just in Clime', url: NOTION + 'pjic', health: 'soon' as const },
      { id: 'pidx', name: 'SDG Index', url: NOTION + 'pidx', health: 'ok' as const },
    ],
    you: live.filter((t) => you.some((x) => x.id === t.id) && t.status !== 'Assign to Claude'),
    team: live.filter((t) => team.some((x) => x.id === t.id)),
    claude: live.filter((t) => t.status === 'Assign to Claude'),
  };
}

let madeBrief: MorningBrief | null = null;
function mockBrief(): MorningBrief {
  const range = (a: number, b: number) =>
    `${new Date(a).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} – ${new Date(b).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  return {
    day: new Date().toISOString().slice(0, 10),
    madeAt: Date.now(),
    dateLine: new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }),
    headline: 'Meetings bookend the day, Ruben, and the middle is yours.',
    acts: [],
    needs: [
      {
        title: 'Two times for the DNS handover',
        text: 'Isabela asked in email yesterday for two slots early next week to hand over the domain.',
        source: 'in email yesterday',
        ref: { type: 'thread', threadId: 't1', accountId: 'a1' },
        action: 'reply',
      },
      {
        title: 'Sign-off on the country profiles',
        text: 'Jeffrey needs your final call in the profiles thread before Monday 9:00.',
        source: 'in the profiles thread',
        ref: { type: 'thread', threadId: 't4', accountId: 'a1' },
        action: 'reply',
      },
      {
        title: 'Budget review agenda',
        text: 'The SDSN budget review is on your calendar at 12:30 with no agenda yet.',
        source: 'on your calendar',
        ref: { type: 'event', eventId: 'budget', startMs: todayAt(12, 30), endMs: todayAt(13, 30), title: 'SDSN budget review' },
        action: 'prep',
      },
    ],
    resolved: [
      {
        title: 'Freeze moved to Dec 4',
        text: 'Helen confirmed the new freeze date in the timeline thread this morning.',
        source: 'in the timeline thread',
        ref: { type: 'thread', threadId: 't2', accountId: 'a1' },
      },
    ],
    today: [
      { id: 'sync0', title: 'SDSN leadership sync', range: range(todayAt(9), todayAt(10)), startMs: todayAt(9) },
      { id: 'budget', title: 'SDSN budget review', range: range(todayAt(12, 30), todayAt(13, 30)), startMs: todayAt(12, 30) },
      { id: 'q1', title: 'Q1 planning', range: range(todayAt(17, 30), todayAt(18)), startMs: todayAt(17, 30) },
    ],
  };
}

let settings: SharedSettings = { ...DEFAULT_SETTINGS };
let aiKey: AiKeyStatus = { set: true, hint: 'demo' };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const delay = <T>(v: T, ms = 120) => new Promise<T>((r) => setTimeout(() => r(v), ms));

export const mockApi: UnioxApi = {
  kind: 'mock',
  session: () => delay({ email: ME.email }),
  signIn: () => delay(undefined),
  signOut: () => delay(undefined),
  connectAccount: () => delay(undefined),
  accounts: () => delay(ACCOUNTS),
  syncNow: () => delay(undefined, 500),
  drafts: () =>
    delay([
      {
        id: 'd1',
        accountId: 'a1',
        to: [ISABELA],
        subject: 'Re: JIC | Domain',
        snippet: 'Tuesday at 10 works for me. I will send the DNS details after',
        updatedAt: todayAt(8, 5),
        threadId: 't1',
      },
    ]),
  draft: (accountId, id) =>
    delay({
      id,
      accountId,
      to: [ISABELA],
      cc: [],
      subject: 'Re: JIC | Domain',
      text: 'Tuesday at 10 works for me. I will send the DNS details after the call.',
      html: null,
    }),
  folder: (name, { accountId, limit = 100 } = {}) =>
    delay(
      threads
        .filter((x) => !accountId || x.accountId === accountId)
        .filter((x) => {
          const binned = trashed.has(x.id);
          if (name === 'trash') return binned;
          if (name === 'spam') return false;
          if (binned) return false;
          if (name === 'pinned') return x.pinned;
          if (name === 'snoozed') return x.snoozeUntil !== null;
          if (name === 'sent')
            return (
              [x.lastFrom, ...x.participants].some((p) => p?.email === ME.email) ||
              !!messages[x.id]?.some((m) => m.fromMe)
            );
          return !x.inInbox && x.snoozeUntil === null;
        })
        .sort((a, b) =>
          name === 'snoozed'
            ? (a.snoozeUntil ?? 0) - (b.snoozeUntil ?? 0)
            : b.lastMessageAt - a.lastMessageAt,
        )
        .slice(0, limit),
    ),
  threads: ({ accountId, limit = 100 }) =>
    delay(
      threads
        .filter((x) => x.inInbox && (!accountId || x.accountId === accountId))
        .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
        .slice(0, limit),
    ),
  async thread(id) {
    const thread = threads.find((x) => x.id === id);
    if (!thread) throw new Error('Thread not found');
    const list = messages[id] ?? [
      {
        ...msg(`${id}-m`, id, thread.lastFrom ?? ME, thread.snippet, thread.lastMessageAt),
        // The sign-off email carries files, to show attachments in the demo.
        attachments: MOCK_FILES[id] ?? [],
      },
    ];
    return delay({ thread, messages: list });
  },
  prioritySenders: () => delay([...priorityList]),
  async setPrioritySender(email, on) {
    const k = email.toLowerCase();
    if (on) priorityList.add(k);
    else priorityList.delete(k);
    for (const t of threads) if (t.lastFrom?.email.toLowerCase() === k) t.priority = on;
    await delay(undefined, 300);
  },
  async act(threadId: string, action: ThreadAction) {
    threads = threads.map((x) => {
      if (x.id !== threadId) return x;
      switch (action.kind) {
        case 'archive':
        case 'trash':
          trashed.add(x.id);
          return { ...x, inInbox: false };
        case 'inbox':
          trashed.delete(x.id);
          return { ...x, inInbox: true, snoozeUntil: null };
        case 'read':
          return { ...x, unreadCount: action.read ? 0 : 1 };
        case 'pin':
          return { ...x, pinned: action.pinned };
        case 'snooze':
          return { ...x, inInbox: false, snoozeUntil: action.until };
      }
    });
    emit();
  },
  async actMany(threadIds: string[], action: ThreadAction) {
    for (const id of threadIds) await mockApi.act(id, action);
    return { failed: [] };
  },
  send: () => delay(undefined, 300),
  events: (from, to) =>
    delay(dedupeMirroredEvents(eventsAround().filter((e) => e.endMs > from && e.startMs < to))),
  rsvp: (eventId, _acct, answer) => {
    answers[eventId] = answer;
    return delay(undefined);
  },
  proposeTime: () => delay(undefined, 400),
  attachment: (_id, att) => delay(mockFile(att), 500),
  freeBusy(_acct, emails, from, to) {
    const mineNamed: NamedBlock[] = eventsAround()
      .filter((e) => !e.allDay && !e.free && e.endMs > from && e.startMs < to)
      .map((e) => ({ startMs: e.startMs, endMs: e.endMs, title: e.title }));
    const mine = mineNamed.map(({ startMs, endMs }) => ({ startMs, endMs }));
    const events: Record<string, NamedBlock[]> = { 'me@example.com': mineNamed };
    const busy: Record<string, { startMs: number; endMs: number }[] | null> = {
      'me@example.com': mine,
    };
    emails.forEach((e, i) => {
      const blocks: { startMs: number; endMs: number }[] = [];
      for (let d = new Date(from); d.getTime() < to; d.setDate(d.getDate() + 1)) {
        const at = (h: number) =>
          new Date(
            d.getFullYear(),
            d.getMonth(),
            d.getDate(),
            Math.floor(h),
            (h % 1) * 60,
          ).getTime();
        blocks.push(
          { startMs: at(10 + i), endMs: at(11.5 + i) },
          { startMs: at(15), endMs: at(16) },
        );
      }
      busy[e.toLowerCase()] = i > 1 ? null : blocks;
      // The first guest shares event details; the second only free/busy.
      if (i === 0)
        events[e.toLowerCase()] = blocks.map((b, k) => ({
          ...b,
          title: k % 2 ? 'Partner call' : 'Budget review',
        }));
    });
    return delay({ me: 'me@example.com', busy, events });
  },
  calendars: () =>
    delay([
      ...ACCOUNTS.map((a) => ({
        accountId: a.id,
        id: a.email,
        name: a.email,
        color: a.color,
        primary: true,
      })),
      { accountId: 'a2', id: 'family@group', name: 'Family', color: '#e8833a', primary: false },
    ]),
  async updateEvent(id, patch) {
    edits[id] = { ...edits[id], ...patch };
    emit();
    await delay(undefined, 300);
  },
  async deleteEvent(id) {
    deleted.add(id);
    emit();
    await delay(undefined, 300);
  },
  async createEvent(input) {
    created.push(
      ev(
        `new${created.length}`,
        input.title,
        input.startMs,
        input.endMs,
        '#2f63e7',
        input.addMeet ? { meetingUrl: 'https://meet.google.com/new-meet-now' } : {},
      ),
    );
    emit();
  },
  async search(q, limit = 200) {
    const has = (hay: string | undefined | null, needle: string) =>
      !needle.trim() || (hay ?? '').toLowerCase().includes(needle.trim().toLowerCase());
    const who = (a: Address | null | undefined, needle: string) =>
      !!a && (has(a.name, needle) || has(a.email, needle));
    const filesOf = (id: string) => MOCK_FILES[id] ?? [];
    const fileQ = q.kind === 'files' ? [q.fileName, q.text].filter(Boolean).join(' ') : q.fileName;
    const textQ = q.kind === 'files' ? '' : q.text;
    const mail = threads
      .filter((x) => !trashed.has(x.id))
      .filter(
        (x) =>
          (!textQ.trim() ||
            has(x.subject, textQ) ||
            has(x.snippet, textQ) ||
            who(x.lastFrom, textQ) ||
            filesOf(x.id).some((f) => has(f.filename, textQ))) &&
          (!q.from.trim() || who(x.lastFrom, q.from)) &&
          (!q.to.trim() || x.participants.some((a) => who(a, q.to)) || who(ME, q.to)) &&
          has(x.subject, q.subject) &&
          (!fileQ.trim() || filesOf(x.id).some((f) => has(f.filename, fileQ))) &&
          (!q.withFiles || x.hasAttachments || filesOf(x.id).length > 0) &&
          (q.kind !== 'invites' ||
            !!messages[x.id]?.some((m) => m.invite) ||
            x.subject.startsWith('Invitation')),
      )
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt);
    const invites =
      q.kind === 'emails' || q.kind === 'files' || q.to || q.subject || q.fileName || q.withFiles
        ? []
        : eventsAround()
            .filter((e) => has(e.title, q.text) && (!q.from.trim() || who(e.organizer, q.from)))
            .filter((e, i, all) => all.findIndex((o) => o.title === e.title) === i);
    const files: FileHit[] =
      q.kind === 'emails' || q.kind === 'invites'
        ? []
        : mail.flatMap((x) =>
            filesOf(x.id)
              .filter((f) => has(f.filename, fileQ || (q.kind === 'files' ? '' : textQ)))
              .map((attachment) => ({
                messageId: `${x.id}-m`,
                threadId: x.id,
                accountId: x.accountId,
                subject: x.subject,
                from: x.lastFrom,
                date: x.lastMessageAt,
                attachment,
              })),
          );
    return delay({
      threads: mail.slice(0, limit),
      events: q.kind === 'anything' || q.kind === 'invites' ? invites : [],
      files,
    });
  },
  firstRead: (threadId) =>
    delay(
      threadId === 't1'
        ? {
            summary:
              'Isabela says the domain PR is approved and asks for two times early next week for a quick DNS handover call.',
            replyIdeas: ['Share Monday times', 'Confirm next steps', 'Loop in Abigail'],
            freeSlots: [
              { startMs: todayAt(10, 0, 2), endMs: todayAt(10, 30, 2) },
              { startMs: todayAt(11, 30, 2), endMs: todayAt(12, 0, 2) },
              { startMs: todayAt(15, 0, 3), endMs: todayAt(15, 30, 3) },
            ],
          }
        : {
            summary:
              (
                {
                  t3: 'Shannon sent the last tweaks from comms and wants your OK to publish tomorrow.',
                  t4: 'Jeffrey needs your sign-off on the final country profiles before Monday.',
                } as Record<string, string>
              )[threadId] ??
              'Helen moved the freeze to Dec 4 and needs your OK on the revised country list by Tuesday.',
            replyIdeas: ['Confirm Dec 4', 'Ask about Kenya'],
          },
      400,
    ),
  rewrite: (body, instruction) => delay(`${body}\n\n(${instruction})`, 400),
  assistant: () =>
    delay(
      'Three things are waiting on you: confirm the country list for Helen (due Tuesday), send Isabela two times for the DNS call, and give Jeffrey a final call on the retreat agenda before Monday 9:00.',
      600,
    ),
  async brief(make) {
    if (make) madeBrief = mockBrief();
    const moves = mockMoves();
    return delay(
      {
        brief: madeBrief,
        notion: {
          state: 'ok' as const,
          tasks: { urgent: moves.you.filter((t) => t.urgent), fresh: [], waiting: [] },
          moves,
        },
      },
      make ? 1600 : 200,
    );
  },
  async setTaskStatus(id, status) {
    taskStatus[id] = status;
    return delay(undefined, 300);
  },
  nudgeDraft: (ids) =>
    delay(
      {
        accountId: 'a1',
        to: [{ name: 'Marc Dubois', email: 'marc@example.org' }],
        missing: [],
        subject: 'SDSN15: where things stand',
        body: `Hi Marc,\n\nQuick check-in on ${ids.length === 1 ? 'the venue contract' : 'a few SDSN15 tasks'}: where does it stand, and is anything blocking it?\n\nThanks,\nRuben`,
      },
      900,
    ),
  aiKey: () => delay(aiKey),
  async setAiKey(key) {
    aiKey = { set: true, hint: key.slice(-4) };
    return delay(aiKey, 500);
  },
  async clearAiKey() {
    aiKey = { set: false };
  },
  settings: () => delay(settings),
  async saveSettings(patch) {
    settings = { ...settings, ...patch };
    emit();
  },
  registerPush: () => delay(undefined),
  onChange(cb) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

/** A stand-in file for the demo viewer: a one-page PDF or a small picture. */
function mockFile(att: { filename: string; contentType: string }): Blob {
  if (att.contentType.startsWith('image/')) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="560"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd29d"/><stop offset=".5" stop-color="#f08a5d"/><stop offset="1" stop-color="#6a4c93"/></linearGradient></defs><rect width="800" height="560" fill="url(#g)"/><text x="40" y="520" font-family="sans-serif" font-size="36" fill="#fff">${att.filename}</text></svg>`;
    return new Blob([svg], { type: 'image/svg+xml' });
  }
  if (att.contentType === 'application/pdf') {
    const text = att.filename.replace(/[()\\]/g, '');
    const content = `BT /F1 24 Tf 60 740 Td (${text}) Tj ET`;
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    let pdf = '%PDF-1.4\n';
    const offs: number[] = [];
    objs.forEach((o, i) => {
      offs.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const x = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
    return new Blob([pdf], { type: 'application/pdf' });
  }
  return new Blob([`Demo file: ${att.filename}`], { type: att.contentType || 'text/plain' });
}
