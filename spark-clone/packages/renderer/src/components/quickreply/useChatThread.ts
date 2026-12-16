import type { Address, MessageBodyPayload, MessageMeta, OutgoingDraft } from '@app/shared';
import type { Editor } from '@tiptap/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { parseAddresses } from '../../lib/addresses';
import { formatSlotForPeople, templateGroupReply, type GroupSlot, type Participant } from '../../lib/availability';
import {
  cardAttachments,
  inviteAnswerLine,
  prefixedSubject,
  quoteBlock,
  replyRecipients,
  textToHtml,
  formattedReplyText,
  type ReplyIdeas,
} from '../../lib/quickReply';
import {
  askAbout,
  draftFromIntent,
  inviteText,
  messageVisibleText,
  rewriteDraft,
  summarizeThread,
  threadContext,
  translateLatest,
} from '../../lib/quickReplyAi';
import { cleanSubject } from '../../lib/inviteDraft';
import { cachedReplyIdeas } from '../../lib/replyIdeasCache';
import { deferSend } from '../../lib/sendDraft';
import { normalizeSignatureHtml, signatureBlock, signatureText } from '../../lib/signature';
import { useAssistant } from '../../state/assistant';
import { detectAvailabilityAsk, othersOn, othersOnThread, suggestGroupSlots, type AvailabilityGrid } from '../../state/availability';
import { useDelta } from '../../state/queries';
import { addMeetingNote, findMeetingWith, removeMeetingNote, type ExistingMeeting } from '../../state/meetingNotes';
import { mentionedMeetingDays, parseIsoDays } from '../../lib/meetingDays';
import type { AiMenuPick } from './AiMenu';

/** Time cards offered in the chat. */
const SLOT_CARDS = 3;

export interface ChatNote {
  id: string;
  /** What was asked (shown as your bubble), for "Ask anything". */
  question?: string;
  text: string;
  busy?: boolean;
}

export interface ChatOutgoing {
  id: string;
  kind: 'reply' | 'forward';
  text: string;
  label: string;
  status: 'pending' | 'sent';
  cancel: () => boolean;
  sentAt: number;
}

/** Text squeezed down for matching a sent reply against the copy that syncs back. */
const squeeze = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export type ChatTimes =
  | {
      slots: GroupSlot[];
      people: Participant[];
      /** The days the email named, when the times are on them. */
      onDays?: number[];
      /** The days the email named, when nothing fit on them. */
      missedDays?: number[];
    }
  | 'loading'
  | 'none'
  | null;

/** A meeting with the sender already on the calendar, and the topic noted on it. */
export interface ChatMeeting {
  meeting: ExistingMeeting;
  topic: string;
  /** The note saved for Home's meeting prep (null once removed). */
  noted: boolean;
}

export interface LoadedThread {
  msgs: MessageMeta[];
  bodies: Record<string, MessageBodyPayload>;
}

/** The thread's messages (drafts left out unless asked for) and their bodies. */
export async function fetchThread(threadId: string, withDrafts = false): Promise<LoadedThread> {
  const msgs = (await api.query('thread:messages', { threadId })).filter((m) => withDrafts || !m.draft);
  const loaded = await Promise.all(
    msgs.filter((m) => !m.draft).map((m) => api.query('message:body', { messageId: m.id })),
  );
  return {
    msgs,
    bodies: Object.fromEntries(loaded.filter((b): b is MessageBodyPayload => !!b).map((b) => [b.messageId, b])),
  };
}

export const nameOf = (a: Address | null | undefined) => a?.name || a?.email || 'Unknown';
export const firstName = (a: Address | null | undefined) => (a?.name || a?.email || '').split(/[\s@]/)[0] || '';
/** "You, Maya, Laura and Antonio". */
export const listNames = (names: string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? '');

/**
 * Everything behind a thread shown as a chat: the messages and bodies, the
 * assistant's read with reply ideas, suggested times, notes from the AI menu,
 * the reply draft and what was sent (with Undo). Shared by the ⌥⌘N island's
 * reply widget and the reading pane's chat layout, so both behave the same.
 */
export function useChatThread(
  threadId: string,
  opts: {
    /** Account to reply from before the thread has loaded. */
    accountIdHint?: string;
    /** Mark unread messages read once loaded (the island; the reading pane has its own rules). */
    markRead?: boolean;
    /** Keep stored drafts in `messages` (the reading pane shows them inline). */
    withDrafts?: boolean;
    /**
     * Only the reply: no first read and no time cards (the morning brief's
     * draft box already knows what to say, and should not spend a call).
     */
    quiet?: boolean;
  } = {},
) {
  const { accountIdHint, markRead = false, withDrafts = false, quiet = false } = opts;
  const [messages, setMessages] = useState<MessageMeta[]>([]);
  const [bodies, setBodies] = useState<Record<string, MessageBodyPayload>>({});
  const [loaded, setLoaded] = useState(false);
  const [own, setOwn] = useState<Set<string>>(() => new Set());
  const [signatures, setSignatures] = useState<Record<string, string>>({});
  // Accounts and signatures have arrived: a Notification Center reply waits for both.
  const [ready, setReady] = useState({ own: false, sigs: false });
  const [ideas, setIdeas] = useState<ReplyIdeas | 'loading' | 'error' | 'skipped' | null>(null);
  const [times, setTimes] = useState<ChatTimes>(null);
  const [meeting, setMeeting] = useState<ChatMeeting | null>(null);
  const [picks, setPicks] = useState<GroupSlot[]>([]);
  /** What the "Pick on calendar" picker draws: the week, your meetings, everyone's free/busy. */
  const [calendar, setCalendar] = useState<{ grid: AvailabilityGrid; people: Participant[] } | null>(null);
  const [notes, setNotes] = useState<ChatNote[]>([]);
  const [outgoing, setOutgoing] = useState<ChatOutgoing[]>([]);
  const [forwarding, setForwarding] = useState(false);
  const [draft, setDraft] = useState('');
  const [writing, setWriting] = useState(false);
  const [replyAll, setReplyAll] = useState<boolean | null>(null);
  const configured = useAssistant((s) => s.configured);
  // The reply box is a rich editor (links, lists, bold…): fieldRef is its
  // editable element (for focus), editorRef the editor (for the HTML).
  const fieldRef = useRef<HTMLElement | null>(null);
  const editorRef = useRef<Editor | null>(null);

  const applyThread = useCallback(({ msgs, bodies: b }: LoadedThread) => {
    setMessages(msgs);
    setBodies(b);
    setLoaded(true);
  }, []);

  // Open: load the thread (marking it read if asked) and pick up accounts and
  // signatures for the reply.
  useEffect(() => {
    void fetchThread(threadId, withDrafts).then((t) => {
      applyThread(t);
      if (!markRead) return;
      const byAccount = new Map<string, string[]>();
      for (const m of t.msgs.filter((x) => !x.seen && !x.draft)) {
        byAccount.set(m.accountId, [...(byAccount.get(m.accountId) ?? []), m.id]);
      }
      for (const [accountId, messageIds] of byAccount) {
        void api.command('task:enqueue', { type: 'set-seen', accountId, messageIds, seen: true });
      }
    });
    void api.query('accounts:list', undefined).then((a) => {
      setOwn(new Set(a.map((x) => x.email.toLowerCase())));
      setReady((r) => ({ ...r, own: true }));
    });
    void api.query('signatures:list', undefined).then((sigs) => {
      setSignatures(Object.fromEntries(sigs.map((s) => [s.id, normalizeSignatureHtml(s.bodyHtml)])));
      setReady((r) => ({ ...r, sigs: true }));
    });
  }, [threadId, applyThread, markRead, withDrafts]);

  useDelta((e) => {
    if ((e.kind === 'message-body' && e.threadIds.includes(threadId)) || e.kind === 'threads-changed') {
      void fetchThread(threadId, withDrafts).then(applyThread);
    }
  });

  const mail = useMemo(() => messages.filter((m) => !m.draft), [messages]);
  const latest = mail[mail.length - 1];
  const latestBody = latest ? bodies[latest.id] : undefined;
  const accountId = latest?.accountId ?? accountIdHint ?? '';
  const context = useMemo(() => threadContext(mail, bodies, own), [mail, bodies, own]);
  const others = useMemo(() => (latest ? othersOn(latest, own) : []), [latest, own]);
  /**
   * Whose calendars meeting times are checked against: everyone on the
   * thread, not only the newest message ("everyone's availability").
   */
  const meetingPeople = useMemo(() => othersOnThread(mail, own), [mail, own]);
  const all = replyAll ?? others.length > 1;
  // People added to the reply's Cc from the reply box (⌘⇧C), on top of the thread's own.
  const [ccOpen, setCcOpen] = useState(false);
  const [ccText, setCcText] = useState('');
  const recipients = useMemo(() => {
    const base = latest ? replyRecipients(latest, own, all) : { to: [], cc: [] };
    const seen = new Set([...base.to, ...base.cc].map((a) => a.email.toLowerCase()));
    const extra = parseAddresses(ccText).filter((a) => {
      const key = a.email.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return extra.length ? { to: base.to, cc: [...base.cc, ...extra] } : base;
  }, [latest, own, all, ccText]);

  /** Times were asked for already (by the keyword check, the assistant or the rail). */
  const timesStarted = useRef(false);
  /** ⌘⇧A asked for the times to go into the reply once they arrive. */
  const sharePending = useRef(false);
  /** The last ask, so "Find another time" can look for slots after a meeting was found. */
  const lastAsk = useRef<{ durationMin: number; senderZone: string | null; days: number[] }>({
    durationMin: 30,
    senderZone: null,
    days: [],
  });
  const findSlots = useCallback(
    async (durationMin: number, senderZone: string | null, days: number[]) => {
      if (!latest) return;
      setTimes('loading');
      try {
        const hints = senderZone && latest.from ? { [latest.from.email.toLowerCase()]: senderZone } : {};
        const s = await suggestGroupSlots(meetingPeople, durationMin, hints, { days });
        setCalendar({ grid: s.grid, people: s.participants });
        if (sharePending.current) {
          sharePending.current = false;
          if (s.slots.length) setPicks(s.slots.slice(0, SLOT_CARDS));
          else toast('No time in the next two weeks suits everyone.');
        }
        setTimes(
          s.slots.length
            ? {
                slots: s.slots.slice(0, SLOT_CARDS),
                people: s.participants,
                onDays: s.onDays,
                missedDays: s.missedDays,
              }
            : 'none',
        );
      } catch {
        sharePending.current = false;
        setTimes('none');
      }
    },
    [latest, meetingPeople],
  );
  /**
   * The email wants to meet: first look for a meeting with the sender that's
   * already planned (then point to it and note the topic on it), else offer
   * times, on the days the email named when it named any.
   */
  const loadTimes = useCallback(
    async (
      durationMin: number,
      senderZone: string | null,
      ask: { days?: number[]; topic?: string | null; checkMeeting?: boolean } = {},
    ) => {
      if (!latest) return;
      timesStarted.current = true;
      const days = ask.days ?? [];
      lastAsk.current = { durationMin, senderZone, days };
      const people = meetingPeople.map((p) => p.email.toLowerCase());
      if (ask.checkMeeting !== false && people.length) {
        setTimes('loading');
        // A meeting already planned with anyone on the thread (the most of them first).
        const found = await findMeetingWith(people, days).catch(() => null);
        if (found) {
          // Note it under the sender when they're invited, else the first person who is.
          const invited = (p: Address) => !!found.with?.includes(p.email.toLowerCase());
          const sender = latest.from?.email.toLowerCase();
          const who =
            meetingPeople.find((p) => p.email.toLowerCase() === sender && invited(p)) ??
            meetingPeople.find(invited) ??
            meetingPeople[0]!;
          const topic = ask.topic?.trim() || latest.subject.replace(/^((re|fwd?|aw|rv)\s*:\s*)+/i, '').trim() || 'This email';
          setTimes(null);
          setMeeting({ meeting: found, topic, noted: true });
          void addMeetingNote({
            id: latest.id,
            threadId: latest.threadId,
            topic,
            who: who.name || who.email,
            email: who.email.toLowerCase(),
            subject: latest.subject,
            savedAt: Date.now(),
            eventId: found.eventId,
            title: found.title,
            startMs: found.startMs,
          });
          return;
        }
      }
      await findSlots(durationMin, senderZone, days);
    },
    [latest, findSlots, meetingPeople],
  );

  /** Days the email names, read from its text (when the assistant's read didn't say). */
  const daysInText = useCallback(
    () => (latest ? mentionedMeetingDays(messageVisibleText(latestBody, latest.snippet), latest.date) : []),
    [latest, latestBody],
  );

  /** The invite's starting title (the AI's topic, else the subject) and a writer for the rest. */
  const inviteTitle =
    (ideas && typeof ideas === 'object' && ideas.meetingTopic?.trim()) ||
    cleanSubject(latest?.subject ?? '') ||
    'Meeting';
  const writeInvite = useCallback(
    () => inviteText(context, inviteTitle),
    [context, inviteTitle],
  );

  // An email asking when you're free gets time cards straight away.
  const timesFor = useRef<string | null>(null);
  useEffect(() => {
    // Wait for the user's own addresses, so they aren't counted among the thread's people.
    if (quiet || !latest || !latestBody || !ready.own || timesFor.current === latest.id) return;
    timesFor.current = latest.id;
    void detectAvailabilityAsk(latest).then((ask) => {
      if (ask.asks && !timesStarted.current) {
        void loadTimes(ask.durationMinutes, ask.senderTimeZone, { days: parseIsoDays(ask.days), topic: ask.topic });
      }
    });
  }, [latest, latestBody, loadTimes, quiet, ready.own]);

  // An invite answer with no text ("Accepted: …") says it all in its bubble: no AI read.
  const answerOnly =
    !!latest &&
    !!latestBody &&
    !!inviteAnswerLine(latest.subject, '') &&
    !messageVisibleText(latestBody, latest.snippet).trim();

  // Your own reply is the newest message: nothing to read or answer.
  const latestMine = !!latest?.from && own.has(latest.from.email.toLowerCase());

  // The assistant's first read: a summary, reply ideas and a forward if one is asked for.
  const ideasFor = useRef<string | null>(null);
  useEffect(() => {
    if (
      quiet ||
      !latest ||
      !latestBody ||
      !configured ||
      !ready.own ||
      answerOnly ||
      latestMine ||
      ideasFor.current === latest.id
    )
      return;
    ideasFor.current = latest.id;
    const id = latest.id;
    setIdeas('loading');
    const read = () =>
      cachedReplyIdeas(id, context).then(
        (r) => {
          if (ideasFor.current !== id) return;
          setIdeas(r);
          // The assistant spotted a meeting ask the keyword check missed.
          if (r.meetingMinutes && !timesStarted.current) {
            // Reads cached before days were asked for: read them from the text.
            const days = r.meetingDays ? parseIsoDays(r.meetingDays) : daysInText();
            void loadTimes(r.meetingMinutes, null, { days, topic: r.meetingTopic });
          }
        },
        () => ideasFor.current === id && setIdeas('error'),
      );
    // An invite the invite card can answer needs no AI read: the card already
    // shows the details, clashes and answers, so skip it and save the tokens.
    api.query('invite:get', { messageId: id }).then(
      (invite) => {
        if (ideasFor.current !== id) return;
        if (invite && !invite.isOrganizer) setIdeas('skipped');
        else void read();
      },
      () => void read(),
    );
  }, [latest, latestBody, configured, context, loadTimes, daysInText, answerOnly, latestMine, quiet, ready.own]);

  const people = times && typeof times === 'object' ? times.people : [];
  const timeLines = picks.map((s) => `• ${formatSlotForPeople(s, people)}`);

  const togglePick = (slot: GroupSlot) =>
    setPicks((p) =>
      p.some((x) => x.startMs === slot.startMs)
        ? p.filter((x) => x.startMs !== slot.startMs)
        : [...p, slot].sort((a, b) => a.startMs - b.startMs),
    );

  /** The reply text as sent: what was typed, plus any picked times not already in it. */
  const replyText = (typedText = draft): string => {
    const typed = typedText.trim();
    if (!picks.length) return typed;
    if (!typed) return templateGroupReply(picks, people, people.length === 1 ? firstName(people[0]) : undefined);
    const missing = timeLines.filter((l) => !typed.includes(l.slice(2)));
    return missing.length ? `${typed}\n\n${missing.join('\n')}` : typed;
  };

  /** The reply as sent, in HTML: the box's formatting kept, picked times added after it. */
  const replyHtml = (typedText?: string): string => {
    const text = replyText(typedText);
    const ed = editorRef.current;
    const typed = draft.trim();
    if (typedText !== undefined || !ed || ed.isEmpty || !typed) return textToHtml(text);
    const extra = text.startsWith(typed) ? text.slice(typed.length).trim() : '';
    return ed.getHTML().replace(/(<p><\/p>)+$/, '') + (extra ? textToHtml(extra) : '');
  };

  const queue = (kind: ChatOutgoing['kind'], out: OutgoingDraft, text: string, label: string) => {
    const id = crypto.randomUUID();
    const { cancel } = deferSend(out, () =>
      setOutgoing((o) => o.map((x) => (x.id === id ? { ...x, status: 'sent', sentAt: Date.now() } : x))),
    );
    setOutgoing((o) => [...o, { id, kind, text, label, status: 'pending', cancel, sentAt: Date.now() }]);
  };

  // Once a sent reply syncs back into the thread it shows there as your own
  // message, so the "Sent to …" copy below folds away instead of doubling it.
  const landed = useMemo(() => {
    const ids = new Set<string>();
    const mine = mail.filter((m) => !!m.from && own.has(m.from.email.toLowerCase()));
    for (const o of outgoing) {
      if (o.kind !== 'reply' || o.status !== 'sent') continue;
      const key = squeeze(o.text).slice(0, 24);
      const back = mine.some((m) => {
        if (m.date < o.sentAt - 120_000) return false;
        const body = bodies[m.id];
        return !key || squeeze(`${m.snippet} ${body ? messageVisibleText(body, m.snippet) : ''}`).includes(key);
      });
      if (back) ids.add(o.id);
    }
    return ids;
  }, [outgoing, mail, own, bodies]);
  // Leave room for the fold animation (OutgoingList), then drop them.
  useEffect(() => {
    if (!landed.size) return;
    const timer = window.setTimeout(() => setOutgoing((list) => list.filter((x) => !landed.has(x.id))), 450);
    return () => window.clearTimeout(timer);
  }, [landed]);

  /** The reply as it would go out now (signature and quote included), or null with nothing to send. */
  const replyDraft = (typedText?: string): OutgoingDraft | null => {
    if (!latest) return null;
    if (!replyText(typedText) || !recipients.to.length) return null;
    const sig = signatures[accountId] ?? '';
    const body = replyHtml(typedText);
    return {
      accountId,
      to: recipients.to,
      cc: recipients.cc,
      bcc: [],
      subject: prefixedSubject('Re', latest.subject),
      html: `<div>${body}</div>${signatureBlock(sig)}${quoteBlock(latest, latestBody ?? { html: null, text: latest.snippet })}`,
      text: formattedReplyText(body) + (sig ? `\n\n-- \n${signatureText(sig)}` : ''),
      inReplyToMessageId: latest.id,
      attachments: [],
    };
  };

  const send = (typedText?: string) => {
    if (!latest) return;
    const text = replyText(typedText);
    if (!text) return fieldRef.current?.focus();
    if (!recipients.to.length) return void toast('Nobody to reply to on this email');
    const draftOut = replyDraft(typedText)!;
    queue('reply', draftOut, text, recipients.to.map((a) => firstName(a)).join(', '));
    if (typedText === undefined) {
      setDraft('');
      setPicks([]);
      setCcText('');
      setCcOpen(false);
    }
  };
  const undo = (o: ChatOutgoing) => {
    if (!o.cancel()) return;
    setOutgoing((list) => list.filter((x) => x.id !== o.id));
    if (o.kind === 'reply') {
      setDraft(o.text);
      fieldRef.current?.focus();
    } else setForwarding(true);
  };

  const writeFromIntent = async (intent: string) => {
    if (!configured) return void toast('Add your Claude API key in Settings to use the assistant.');
    setWriting(true);
    try {
      setDraft(await draftFromIntent(context, intent, timeLines));
      fieldRef.current?.focus();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The assistant couldn’t write that.');
    } finally {
      setWriting(false);
    }
  };

  const addNote = async (run: () => Promise<string>, question?: string) => {
    const id = crypto.randomUUID();
    setNotes((n) => [...n, { id, question, text: '', busy: true }]);
    try {
      const text = await run();
      setNotes((n) => n.map((x) => (x.id === id ? { ...x, text, busy: false } : x)));
    } catch (e) {
      const text = e instanceof Error ? e.message : 'The assistant couldn’t answer.';
      setNotes((n) => n.map((x) => (x.id === id ? { ...x, text, busy: false } : x)));
    }
  };

  /** A pick from the AI menu: rewrite the draft, summarize, write, or ask. */
  const runAiPick = async (pick: AiMenuPick) => {
    if (!configured) return void toast('Add your Claude API key in Settings to use the assistant.');
    if (pick.kind === 'summarize') return void addNote(() => summarizeThread(context));
    if (pick.kind === 'translate-thread') return void addNote(() => translateLatest(context));
    if (pick.kind === 'ask') return void addNote(() => askAbout(context, pick.question), pick.question);
    if (pick.kind === 'write') return void writeFromIntent('Whatever reply fits best');
    setWriting(true);
    try {
      const out = await rewriteDraft(pick.action, draft, accountId, pick.language);
      if (out) setDraft(out);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The assistant couldn’t rewrite the reply.');
    } finally {
      setWriting(false);
      fieldRef.current?.focus();
    }
  };

  const showTimes = () => {
    if (times && times !== 'none') return;
    setMeeting(null);
    void loadTimes(30, null, { days: daysInText(), checkMeeting: false });
  };

  /**
   * ⌘⇧A in the reply box, like the composer's: put the suggested times into
   * the reply (as picked times), finding them first when none are shown yet.
   */
  const shareTimes = () => {
    if (times && typeof times === 'object') {
      setPicks(times.slots);
      fieldRef.current?.focus();
      return;
    }
    sharePending.current = true;
    if (times === 'loading') return;
    setMeeting(null);
    void loadTimes(30, null, { days: daysInText(), checkMeeting: false });
  };

  /** Skip the planned meeting and offer new times after all (the note stays unless removed). */
  const findOtherTimes = () => {
    setMeeting(null);
    const a = lastAsk.current;
    void findSlots(a.durationMin, a.senderZone, a.days);
  };

  /** Take the topic off (or back onto) the planned meeting's prep notes. */
  const toggleMeetingNote = () => {
    if (!meeting || !latest) return;
    const noted = !meeting.noted;
    setMeeting({ ...meeting, noted });
    if (!noted) return void removeMeetingNote(latest.id);
    void addMeetingNote({
      id: latest.id,
      threadId: latest.threadId,
      topic: meeting.topic,
      who: latest.from?.name || latest.from?.email || '',
      email: (latest.from?.email ?? '').toLowerCase(),
      subject: latest.subject,
      savedAt: Date.now(),
      eventId: meeting.meeting.eventId,
      title: meeting.meeting.title,
      startMs: meeting.meeting.startMs,
    });
  };

  const ideasReady = ideas && typeof ideas === 'object' ? ideas : null;
  const files = latestBody ? cardAttachments(latestBody.attachments, latestBody.html) : [];
  const toLabel = recipients.to.concat(recipients.cc).map((a) => firstName(a));
  const aiPhase: 'off' | 'skipped' | 'loading' | 'error' | 'ready' = !configured
    ? 'off'
    : ideas === 'skipped' || answerOnly || latestMine
      ? 'skipped'
      : ideas === 'loading' || ideas === null
        ? 'loading'
        : ideas === 'error'
          ? 'error'
          : 'ready';

  return {
    threadId,
    context,
    messages,
    mail,
    bodies,
    loaded,
    own,
    ready,
    configured,
    ideas,
    ideasReady,
    aiPhase,
    times,
    meeting,
    findOtherTimes,
    shareTimes,
    toggleMeetingNote,
    people,
    picks,
    togglePick,
    setPicks,
    calendar,
    inviteTitle,
    writeInvite,
    notes,
    outgoing,
    landed,
    forwarding,
    setForwarding,
    draft,
    setDraft,
    writing,
    all,
    setReplyAll,
    latest,
    latestBody,
    accountId,
    others,
    recipients,
    ccOpen,
    setCcOpen,
    ccText,
    setCcText,
    files,
    toLabel,
    fieldRef,
    editorRef,
    replyText,
    replyHtml,
    replyDraft,
    send,
    queue,
    undo,
    writeFromIntent,
    runAiPick,
    showTimes,
  };
}

export type ChatThread = ReturnType<typeof useChatThread>;
