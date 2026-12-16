import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { OutgoingAttachment } from '@app/shared';
import { EditorContent, Extension, useEditor } from '@tiptap/react';
import { toast } from 'sonner';
import { Check, ChevronDown, Paperclip, Sparkles } from 'lucide-react';
import { api } from '../../lib/api';
import { textToHtml } from '../../lib/quickReply';
import { readAttachment } from '../../lib/pasteFiles';
import { fmtWake } from '../../lib/schedule';
import { clock } from '../../lib/aiCards/util';
import type { BriefItem, BriefRef } from '../../lib/brief/compose';
import {
  addAgendaToEvent,
  makeEventPrep,
  writeDraft,
  type DraftKind,
  type EventPrep,
} from '../../lib/brief/act';
import { useBrief } from '../../state/brief';
import { useUi } from '../../state/store';
import { useAiCards } from '../../state/aiCards';
import { useAssistant } from '../../state/assistant';
import { mailEditorExtensions } from '../composer/mailEditor';
import { AiMenu, type AiMenuPick } from '../quickreply/AiMenu';
import { firstName, listNames, useChatThread, type ChatThread } from '../quickreply/useChatThread';
import { SchedulePicker } from '../SchedulePicker';
import { CARD_SPRING, prefersReducedMotion } from './cardMotion';

/* ───────────── Motion ───────────── */

const SHUT_H = 34;

/** Clip the box only while it changes size, so the AI menu can float out of it otherwise. */
function clipWhile(box: HTMLElement, a: Animation): Animation {
  box.style.overflow = 'hidden';
  void a.finished.catch(() => {}).finally(() => (box.style.overflow = ''));
  return a;
}

/**
 * The box unfolds from where the button was: it grows on the Home cards'
 * spring while a clip opens left to right, then its parts cascade in.
 */
export function unfold(box: HTMLElement) {
  if (prefersReducedMotion()) return;
  const h = box.offsetHeight;
  clipWhile(
    box,
    box.animate(
      [
        { height: `${SHUT_H}px`, opacity: 0.4, clipPath: 'inset(0 60% 0 0 round 12px)' },
        { height: `${h}px`, opacity: 1, clipPath: 'inset(0 0 0 0 round 12px)' },
      ],
      { duration: 560, easing: CARD_SPRING },
    ),
  );
  box.querySelectorAll('[data-fold-part]').forEach((p, k) =>
    p.animate(
      [
        { opacity: 0, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 380, delay: 180 + k * 50, easing: CARD_SPRING, fill: 'backwards' },
    ),
  );
}

/** Folds the box shut; resolves when it is gone. */
export function foldUp(box: HTMLElement): Promise<unknown> {
  if (prefersReducedMotion()) return Promise.resolve();
  box.style.overflow = 'hidden';
  return box.animate(
    [
      { height: `${box.offsetHeight}px`, opacity: 1 },
      { height: '0px', opacity: 0, marginTop: '0px' },
    ],
    { duration: 300, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' },
  ).finished;
}

/** The box changed size (the draft arrived, a note came in): glide to the new height. */
function useGlide(box: React.RefObject<HTMLElement | null>, key: unknown) {
  const last = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const h = el.offsetHeight;
    const from = last.current;
    last.current = h;
    if (from === null || from === h || prefersReducedMotion()) return;
    clipWhile(
      el,
      el.animate([{ height: `${from}px` }, { height: `${h}px` }], {
        duration: 420,
        easing: CARD_SPRING,
      }),
    );
  }, [box, key]);
}

/** The draft writes itself in, paragraph by paragraph; then the caret lands at the end. */
function writeIn(root: HTMLElement, done: () => void) {
  const paras = [...root.querySelectorAll(':scope > *')];
  if (prefersReducedMotion() || !paras.length) return done();
  paras.forEach((p, k) =>
    p.animate(
      [
        { opacity: 0, filter: 'blur(4px)', transform: 'translateY(4px)' },
        { opacity: 1, filter: 'blur(0)', transform: 'none' },
      ],
      {
        duration: 420,
        delay: 80 + k * 220,
        easing: 'cubic-bezier(.2,.8,.2,1)',
        fill: 'backwards',
      },
    ),
  );
  window.setTimeout(done, 80 + paras.length * 220);
}

/* ───────────── The box ───────────── */

/**
 * The glass box under an item. Mounting it plays the unfold; `closing` plays
 * the fold, then `onClosed` puts the item's button back.
 */
export function FoldBox({
  label,
  meta,
  children,
  bar,
  closing,
  onClosed,
  glideKey,
}: {
  label: React.ReactNode;
  meta?: React.ReactNode;
  children: React.ReactNode;
  bar: React.ReactNode;
  closing: boolean;
  onClosed: () => void;
  glideKey: unknown;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current) unfold(box.current);
  }, []);
  useEffect(() => {
    if (!closing || !box.current) return;
    void foldUp(box.current)
      .catch(() => {})
      .finally(onClosed);
  }, [closing, onClosed]);
  useGlide(box, glideKey);
  return (
    <div ref={box} data-mb-fold className="mb-fold">
      <div className="mb-fold-lbl" data-fold-part>
        <i />
        {label}
      </div>
      {meta && (
        <div className="mb-fold-meta" data-fold-part>
          {meta}
        </div>
      )}
      {children}
      <div className="mb-fold-bar" data-fold-part>
        {bar}
      </div>
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="mb-fold-body" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="mb-skel"
          style={{ width: i === rows - 1 ? '46%' : `${92 - i * 9}%`, height: 11, marginTop: i ? 9 : 2 }}
        />
      ))}
    </div>
  );
}

/* ───────────── Draft (reply / nudge) ───────────── */

function Recipients({ chat, nudge }: { chat: ChatThread; nudge: boolean }) {
  const { to, cc } = chat.recipients;
  if (!to.length) return <>No one to reply to</>;
  const names = (list: typeof to) => listNames(list.map((a) => firstName(a)));
  return (
    <>
      To {names(to)}
      {cc.length > 0 && <> · Cc {names(cc)}</>}
      <button className="mb-fold-key" onClick={() => chat.setCcOpen(!chat.ccOpen)} title="Add people to Cc">
        ⇧⌘C
      </button>
      {!nudge && chat.others.length > 1 && (
        <button className="mb-fold-link" onClick={() => chat.setReplyAll(!chat.all)}>
          {chat.all ? 'Reply to sender only' : 'Reply all'}
        </button>
      )}
    </>
  );
}

export function DraftFold({
  item,
  kind,
  onClosed,
  onSent,
}: {
  item: BriefItem;
  kind: DraftKind;
  onClosed: () => void;
  onSent: (label: string) => void;
}) {
  const ref = item.ref as Extract<BriefRef, { type: 'thread' }>;
  const chat = useChatThread(ref.threadId, { accountIdHint: ref.accountId, quiet: true });
  const { draft, setDraft } = chat;
  const [closingAsked, setClosing] = useState(false);
  const [drafting, setDrafting] = useState(true);
  const [draftError, setFailed] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [later, setLater] = useState(false);
  const configured = useAssistant((s) => s.configured);
  const writing = configured && drafting;
  const failed = configured ? draftError : 'Add your Claude API key in Settings to draft replies.';
  const fileInput = useRef<HTMLInputElement>(null);
  const keys = useRef({ send: () => {}, edit: () => {}, ai: () => {} });

  const synced = useRef(draft);
  const placeholder = `Write to ${firstName(chat.recipients.to[0]) || 'them'}…`;
  const editor = useEditor({
    extensions: [
      ...mailEditorExtensions(({ editor: ed }) => ed.view.dom.getAttribute('data-reply-placeholder') ?? ''),
      Extension.create({
        name: 'briefDraftKeys',
        priority: 1000,
        addKeyboardShortcuts: () => ({
          'Mod-Enter': () => (keys.current.send(), true),
          'Mod-e': () => (keys.current.edit(), true),
          'Mod-.': () => (keys.current.ai(), true),
          'Mod-Shift-c': () => (chat.setCcOpen(true), true),
        }),
      }),
    ],
    content: '',
    editorProps: { attributes: { 'aria-label': 'Draft', class: 'outline-none select-text' } },
    onUpdate: ({ editor: ed }) => {
      const text = ed.isEmpty ? '' : ed.getText({ blockSeparator: '\n\n' });
      synced.current = text;
      setDraft(text);
    },
  });
  const { editorRef, fieldRef } = chat;
  useEffect(() => {
    editorRef.current = editor;
    fieldRef.current = editor?.view.dom ?? null;
    return () => {
      if (editorRef.current === editor) editorRef.current = null;
    };
  }, [editor, editorRef, fieldRef]);

  useEffect(() => {
    if (!editor) return;
    editor.view.dom.setAttribute('data-reply-placeholder', placeholder);
    editor.view.dispatch(editor.state.tr.setMeta('placeholder', placeholder));
  }, [editor, placeholder]);

  // Text set from outside (the first draft, an AI rewrite, Undo) replaces the box.
  const firstFill = useRef(true);
  useEffect(() => {
    if (!editor || draft === synced.current) return;
    synced.current = draft;
    editor.commands.setContent(textToHtml(draft), { emitUpdate: false });
    if (!draft) return;
    if (firstFill.current) {
      firstFill.current = false;
      writeIn(editor.view.dom, () => editor.commands.focus('end'));
    } else editor.commands.focus('end');
  }, [draft, editor]);
  useEffect(() => {
    editor?.setEditable(!writing && !chat.writing);
  }, [editor, writing, chat.writing]);

  // Write the draft once the thread (and who "me" is) has loaded.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !configured || !chat.loaded || !chat.ready.own) return;
    started.current = true;
    void writeDraft(kind, item, chat.context, chat.accountId)
      .then((text) => setDraft(text))
      .catch((e) => setFailed(e instanceof Error ? e.message : 'The assistant couldn’t write that.'))
      .finally(() => setDrafting(false));
  }, [chat.loaded, chat.ready.own, chat.context, chat.accountId, configured, kind, item, setDraft]);

  const close = useCallback(() => setClosing(true), []);

  const sending = chat.outgoing[chat.outgoing.length - 1];
  const send = () => {
    if (writing || !chat.draft.trim()) return void editor?.commands.focus('end');
    chat.send();
  };
  // Once it has gone (the Undo window passed), the item is done and the box folds.
  const sent = sending?.status === 'sent';
  const closing = closingAsked || sent;
  useEffect(() => {
    if (sent) onSent(`Sent to ${sending?.label}`);
  }, [sent, sending?.label, onSent]);

  const sendLater = (when: number) => {
    const out = chat.replyDraft();
    if (!out) return;
    void api.command('task:enqueue', { type: 'schedule-send', draft: out, sendAt: when });
    toast(`Scheduled, sends ${fmtWake(when)}. Find it in the Outbox.`);
    onSent(`Sends ${fmtWake(when)}`);
    setClosing(true);
  };

  /** The full composer (formatting, files, templates…) takes the draft over. */
  const edit = (attachments?: OutgoingAttachment[]) => {
    const latest = chat.latest;
    if (!latest) return;
    const text = chat.replyText();
    useUi.getState().openComposer({
      mode: chat.all ? 'reply-all' : 'reply',
      accountId: chat.accountId,
      replyTo: latest,
      subject: latest.subject,
      ...(text ? { initialBody: text, initialBodyHtml: chat.replyHtml() } : {}),
      ...(attachments?.length ? { initialAttachments: attachments } : {}),
    });
    setClosing(true);
  };

  const attach = (files: FileList | null) => {
    if (!files?.length) return;
    void Promise.allSettled(Array.from(files).map(readAttachment)).then((results) => {
      const ok = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      if (ok.length < results.length) toast.error('Some files couldn’t be attached');
      if (ok.length) edit(ok);
    });
  };

  const pickAi = (pick: AiMenuPick) => {
    setMenu(false);
    void chat.runAiPick(pick);
  };

  useEffect(() => {
    keys.current = { send, edit: () => edit(), ai: () => setMenu((m) => !m) };
  });

  const note = chat.notes[chat.notes.length - 1];
  const pending = sending?.status === 'pending';
  const who = firstName(chat.recipients.to[0]) || 'them';

  return (
    <FoldBox
      label={
        <>
          {kind === 'nudge' ? 'Nudge' : `Draft to ${who}`}
          {chat.configured && <span className="mb-fold-dim">· in your style</span>}
        </>
      }
      meta={
        <>
          <Recipients chat={chat} nudge={kind === 'nudge'} />
          {chat.ccOpen && (
            <input
              autoFocus
              className="mb-fold-cc"
              placeholder="Cc: name@example.com, …"
              value={chat.ccText}
              onChange={(e) => chat.setCcText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Escape') {
                  e.preventDefault();
                  editor?.commands.focus('end');
                }
              }}
            />
          )}
        </>
      }
      bar={
        pending ? (
          <span className="mb-fold-sending">
            <span className="mb-fold-count">
              <span className="qr-countdown" />
            </span>
            Sending to {sending.label}…
            <button className="mb-fold-link" onClick={() => chat.undo(sending)}>
              Undo
            </button>
          </span>
        ) : (
          <>
            <span className="mb-split">
              <button className="mb-btn" onClick={send} disabled={writing} title="Send  ⌘↩">
                Send
              </button>
              <button
                className="mb-btn"
                onClick={() => setLater(true)}
                disabled={writing || !chat.draft.trim()}
                title="Send later"
              >
                Later <ChevronDown size={12} />
              </button>
            </span>
            <button className="mb-ghost" onClick={() => edit()} disabled={writing}>
              Edit <kbd>⌘E</kbd>
            </button>
            <button className="mb-ghost" onClick={close}>
              Discard
            </button>
            <span className="flex-1" />
            <button className="mb-fold-ico" onClick={() => fileInput.current?.click()} disabled={writing}>
              <Paperclip size={12} /> Attach
            </button>
            <span className="relative" data-mb-menu={menu || undefined}>
              {menu && (
                <AiMenu
                  hasDraft={!!chat.draft.trim()}
                  onPick={pickAi}
                  onClose={() => setMenu(false)}
                  className="ai-glass chat-menu right-0 bottom-[calc(100%+8px)]"
                />
              )}
              <button
                data-ai-toggle
                className="mb-fold-ico"
                onClick={() => setMenu((m) => !m)}
                disabled={writing}
              >
                <Sparkles size={12} /> AI <kbd>⌘.</kbd>
              </button>
            </span>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                attach(e.target.files);
                e.target.value = '';
              }}
            />
            {later && (
              <div data-mb-modal>
                <SchedulePicker
                  title="Send later"
                  icon="send"
                  onClose={() => setLater(false)}
                  onPick={(when) => {
                    setLater(false);
                    if (when !== null) sendLater(when);
                  }}
                />
              </div>
            )}
          </>
        )
      }
      closing={closing}
      onClosed={onClosed}
      glideKey={`${writing}|${failed}|${note?.text ?? ''}|${note?.busy}|${chat.ccOpen}|${pending}`}
    >
      {writing && <Skeleton rows={4} />}
      {failed && <p className="mb-fold-body mb-fold-dim">{failed}</p>}
      {pending && <p className="mb-fold-body mb-fold-dim whitespace-pre-wrap">{sending.text}</p>}
      <div className={writing || pending ? 'hidden' : 'reply-editor mb-fold-body mb-fold-text'}>
        <EditorContent editor={editor} />
      </div>
      {chat.writing && <p className="mb-fold-body mb-fold-dim">Rewriting…</p>}
      {note && (
        <div className="mb-fold-note">
          {note.question && <b>{note.question}</b>}
          {note.busy ? 'Thinking…' : note.text}
        </div>
      )}
    </FoldBox>
  );
}

/* ───────────── Prep ───────────── */

/** Preps made this session, so folding and unfolding again doesn't ask twice. */
const PREPS = new Map<string, Promise<EventPrep>>();

function openThread(threadId: string) {
  useBrief.getState().close();
  const ui = useUi.getState();
  ui.setAccountFilter(undefined);
  ui.setView('inbox');
  ui.selectThread(threadId);
}

export function PrepFold({ item, onClosed }: { item: BriefItem; onClosed: () => void }) {
  const ref = item.ref as Extract<BriefRef, { type: 'event' }>;
  const [prep, setPrep] = useState<EventPrep | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [added, setAdded] = useState<'idle' | 'adding' | 'added'>('idle');

  useEffect(() => {
    let live = true;
    let job = PREPS.get(ref.eventId);
    if (!job) {
      job = makeEventPrep(ref);
      PREPS.set(ref.eventId, job);
      job.catch(() => PREPS.delete(ref.eventId));
    }
    job.then(
      (p) => live && setPrep(p),
      (e) => live && setFailed(e instanceof Error ? e.message : 'The prep couldn’t be made.'),
    );
    return () => {
      live = false;
    };
  }, [ref]);

  const addAgenda = async () => {
    if (!prep?.agenda.length || added !== 'idle') return;
    setAdded('adding');
    const err = await addAgendaToEvent(ref, prep.agenda);
    if (!err) return setAdded('added');
    setAdded('idle');
    const text = prep.agenda.map((a, i) => `${i + 1}. ${a}`).join('\n');
    void navigator.clipboard?.writeText(`Agenda\n${text}`).catch(() => {});
    toast.error(`${err} The agenda is copied, so you can paste it in.`);
  };

  const openFull = () => {
    if (!prep) return;
    useBrief.getState().close();
    useAiCards.getState().setPanel({
      kind: 'meetings',
      eventId: ref.eventId,
      prep: { data: prep.prep, madeAt: prep.madeAt },
    });
  };

  const p = prep?.prep;
  const people = p?.people.map((x) => x.name.split(/\s+/)[0]!) ?? [];
  const rows: [string, string][] = p
    ? (
        [
          ['About', p.about],
          ['Open', p.open],
          ['Bring', p.bring],
        ] as [string, string][]
      ).filter(([, v]) => !!v)
    : [];
  const links = p ? [...p.resources.slice(0, 3), ...p.threads.slice(0, 2)] : [];

  return (
    <FoldBox
      label={
        <>
          Prep · {clock(ref.startMs)}
          {people.length > 0 && <span className="mb-fold-dim">with {listNames(people.slice(0, 4))}</span>}
        </>
      }
      bar={
        <>
          {ref.editable !== false && (
            <button
              className="mb-btn"
              onClick={() => void addAgenda()}
              disabled={!prep?.agenda.length || added !== 'idle'}
            >
              {added === 'added' ? (
                <>
                  <Check size={12} /> Added to the invite
                </>
              ) : added === 'adding' ? (
                'Adding…'
              ) : (
                'Add agenda to the invite'
              )}
            </button>
          )}
          <button className="mb-ghost" onClick={openFull} disabled={!prep}>
            Open full prep
          </button>
          <span className="flex-1" />
          <button className="mb-ghost" onClick={() => setClosing(true)}>
            Close
          </button>
        </>
      }
      closing={closing}
      onClosed={onClosed}
      glideKey={`${!!prep}|${failed}`}
    >
      {!prep && !failed && <Skeleton rows={4} />}
      {failed && <p className="mb-fold-body mb-fold-dim">{failed}</p>}
      {prep && (
        <div className="mb-fold-body">
          <div className="mb-fold-rows">
            {rows.map(([k, v]) => (
              <div key={k} data-fold-part>
                <span>{k}</span>
                {v}
              </div>
            ))}
            {prep.agenda.length > 0 && (
              <div data-fold-part>
                <span>Agenda</span>
                <ol>
                  {prep.agenda.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ol>
              </div>
            )}
          </div>
          {links.length > 0 && (
            <div className="mb-fold-chips" data-fold-part>
              {links.map((l) =>
                'url' in l ? (
                  <button key={l.url + l.title} onClick={() => l.url && window.open(l.url, '_blank', 'noopener')}>
                    {l.title}
                  </button>
                ) : (
                  <button key={l.id} onClick={() => openThread(l.id)}>
                    {l.subject} · email
                  </button>
                ),
              )}
            </div>
          )}
        </div>
      )}
    </FoldBox>
  );
}
