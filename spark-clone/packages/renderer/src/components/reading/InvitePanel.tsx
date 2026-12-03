import { Link2, Sparkles, Video, X } from 'lucide-react';
import { useState } from 'react';
import type { Account, Calendar } from '@app/shared';
import { normalizeLink } from '../../lib/inviteDraft';
import { cn } from '../../lib/utils';

/** What the invite panel edits; Find a time keeps it so the footer can send it. */
export interface InviteForm {
  title: string;
  description: string;
  /** The AI is still writing the description (and maybe the title). */
  writing: boolean;
  /** The description comes from the AI (an email); off for a blank event. */
  ai: boolean;
  meet: boolean;
  links: string[];
  calendarId: string;
}

/** The Google calendars an invite can go out from: each Google account's main calendar. */
export function inviteCalendars(calendars: Calendar[], accounts: Account[]) {
  return calendars
    .filter((c) => c.id.startsWith('acct:') && c.accountId)
    .map((c) => ({ cal: c, account: accounts.find((a) => a.id === c.accountId) }))
    .filter((x) => x.account?.authType === 'oauth-google')
    .map((x) => ({ id: x.cal.id, label: x.account!.email }));
}

function dayLabel(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

function timeRange(a: number, b: number): string {
  const f = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${f.format(a)} – ${f.format(b)}`;
}

/**
 * The invite details beside the Find a time calendar: title, the picked time,
 * Google Meet, a description the AI writes from the email, and links. The
 * guests are the people ticked on the left.
 */
export function InvitePanel({
  form,
  setForm,
  slot,
  choices,
  onClose,
}: {
  form: InviteForm;
  setForm: (f: (prev: InviteForm) => InviteForm) => void;
  slot: { startMs: number; endMs: number } | null;
  choices: { id: string; label: string }[];
  onClose: () => void;
}) {
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState(false);
  const addLink = () => {
    const url = normalizeLink(link);
    if (!url) {
      setLinkError(!!link.trim());
      return;
    }
    setForm((f) => ({ ...f, links: f.links.includes(url) ? f.links : [...f.links, url] }));
    setLink('');
    setLinkError(false);
  };
  const field =
    'border-hairline bg-sunken/50 focus:border-accent/60 w-full rounded-[10px] border px-3 py-2 text-[13px] outline-none';
  const label = 'text-ink-muted mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold';
  const minutes = slot ? Math.round((slot.endMs - slot.startMs) / 60_000) : 0;

  return (
    <div className="border-hairline flex w-[360px] shrink-0 flex-col gap-3 overflow-y-auto border-l px-4 py-3.5 select-text">
      <div className="flex items-center">
        <span className="text-[13px] font-semibold">Invite details</span>
        <span className="flex-1" />
        <button
          onClick={onClose}
          aria-label="Close invite details"
          className="text-ink-faint hover:text-ink rounded-md p-1"
        >
          <X size={14} />
        </button>
      </div>

      <input
        value={form.title}
        onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
        aria-label="Title"
        placeholder="Title"
        autoFocus={!form.title}
        className={cn(field, 'text-[15px] font-semibold')}
      />

      <div>
        <p className={label}>Time</p>
        {slot ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
            <span className="border-accent/50 bg-accent/10 rounded-[9px] border px-2.5 py-1 whitespace-nowrap">
              {dayLabel(slot.startMs)}
            </span>
            <span className="border-accent/50 bg-accent/10 rounded-[9px] border px-2.5 py-1 whitespace-nowrap tabular-nums">
              {timeRange(slot.startMs, slot.endMs)}
            </span>
            <span className="text-ink-faint">{minutes} min</span>
          </div>
        ) : (
          <p className="text-ink-muted text-[12.5px]">Pick a time on the calendar.</p>
        )}
      </div>

      {choices.length > 1 && (
        <div>
          <p className={label}>Calendar</p>
          <select
            value={form.calendarId}
            onChange={(e) => setForm((f) => ({ ...f, calendarId: e.target.value }))}
            aria-label="Calendar"
            className={cn(field, 'py-1.5')}
          >
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {form.meet ? (
        <div className="border-hairline bg-sunken/50 flex items-center gap-2.5 rounded-[10px] border px-3 py-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-[#1a73e8]/15 text-[#4c8df6]">
            <Video size={15} />
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block text-[13px]">Google Meet</span>
            <span className="text-ink-faint block text-[11.5px]">
              A link is created when the invite is sent
            </span>
          </span>
          <button
            onClick={() => setForm((f) => ({ ...f, meet: false }))}
            aria-label="Remove Google Meet"
            className="text-ink-faint hover:text-ink rounded p-0.5"
          >
            <X size={13} />
          </button>
        </div>
      ) : (
        <button
          onClick={() => setForm((f) => ({ ...f, meet: true }))}
          className="text-accent self-start text-[12.5px] font-semibold"
        >
          + Add Google Meet
        </button>
      )}

      <div>
        <p className={label}>
          Description
          {form.ai && (
          <span className="bg-accent/15 text-accent inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[10.5px] font-bold">
            <Sparkles size={9} />
            {form.writing ? 'Writing…' : 'Written by AI'}
          </span>
          )}
        </p>
        <textarea
          value={form.description}
          onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          aria-label="Description"
          rows={5}
          disabled={form.writing}
          placeholder={form.writing ? 'Writing a description from the email…' : 'What the meeting is for'}
          className={cn(field, 'resize-none leading-relaxed disabled:opacity-60')}
        />
      </div>

      <div>
        <p className={label}>Links</p>
        {form.links.map((l) => (
          <div key={l} className="group mb-1 flex items-center gap-2 text-[12.5px]">
            <Link2 size={13} className="text-ink-faint shrink-0" />
            <span className="text-accent min-w-0 flex-1 truncate">{l}</span>
            <button
              onClick={() => setForm((f) => ({ ...f, links: f.links.filter((x) => x !== l) }))}
              aria-label={`Remove ${l}`}
              className="text-ink-faint hover:text-ink rounded p-0.5"
            >
              <X size={12} />
            </button>
          </div>
        ))}
        <input
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            setLinkError(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              addLink();
            }
          }}
          onBlur={() => link.trim() && addLink()}
          placeholder="+ Paste a link (doc, sheet, agenda…)"
          aria-label="Add link"
          className={cn(
            'w-full rounded-[10px] border border-dashed bg-transparent px-3 py-2 text-[12.5px] outline-none',
            linkError ? 'border-[#e0794a]' : 'border-hairline focus:border-accent/60',
          )}
        />
        {linkError && <p className="mt-1 text-[11.5px] text-[#e0794a]">That doesn’t look like a link.</p>}
      </div>
    </div>
  );
}
