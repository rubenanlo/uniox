import { IDLE_HOME_OPTIONS } from '../lib/idleHome';
import {
  DEFAULT_ISLAND_STYLE,
  DEFAULT_NOTIFY_SOUND,
  DEFAULT_NOTIFY_STYLE,
  DEFAULT_SCHEDULING,
  ISLAND_STYLE_KEY,
  ISLAND_DISPLAY_KEY,
  ISLAND_GLASS_CLEAR_KEY,
  DEFAULT_ISLAND_GLASS_CLEAR,
  islandGlassClear,
  islandGlassFrost,
  DEFAULT_ISLAND_DISPLAY,
  type IslandDisplay,
  normalizeAvailability,
  NOTIFY_SOUNDS,
  type AvailabilityPrefs,
  type CloudSyncStatus,
  type IslandStyle,
  type NotifySound,
  type NotifyStyle,
  type SchedulingPresets,
  type Template,
} from '@app/shared';
import {
  CalendarClock,
  Check,
  ChevronDown,
  FileText,
  Info,
  KanbanSquare,
  PenLine,
  Plane,
  Plus,
  Sparkles,
  Star,
  SunMoon,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { sanitizeSignatureHtml } from '@app/email-render';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { api } from '../lib/api';
import { minutesLabel } from '../lib/availability';
import { fileToAvatarDataUrl } from '../lib/avatar';
import { DARK_PALETTE_INFO, LIGHT_PALETTE_INFO, type PaletteInfo } from '../lib/palettes';
import { useIsDark } from '../lib/useIsDark';
import {
  buildStyleProfile,
  forgetStyleProfile,
  loadStyleProfile,
  type StyleProfile,
} from '../lib/writingStyle';
import { ACCOUNT_SWATCHES, cn, defaultAccountColor, hueOf, initials } from '../lib/utils';
import { useAssistant } from '../state/assistant';
import { useKanban } from '../state/kanban';
import { newsSenderTerms } from '../lib/aiCards/text';
import { DEFAULT_BRIEF_SETTINGS, type BriefSettings } from '../lib/brief/compose';
import { BRIEF_SETTINGS_KEY, loadBriefSettings } from '../lib/brief/gather';
import { loadContactZones, saveContactZones, useZonePrompt } from '../state/contactZones';
import { normalizeSignatureHtml, signatureText } from '../lib/signature';
import { mutatePrioritySender } from '../state/priority';
import { useAccounts, useTemplates } from '../state/queries';
import { useUi, type ThemePref } from '../state/store';
import { AccountIcon } from './ui/AccountIcon';
import { ColorPicker } from './ui/ColorPicker';
import { SignatureEditor } from './SignatureEditor';
import { AutoReplyTab } from './AutoReplySettings';
import { useShallow } from 'zustand/react/shallow';

type Tab =
  | 'appearance'
  | 'accounts'
  | 'priority'
  | 'scheduling'
  | 'signatures'
  | 'autoreply'
  | 'templates'
  | 'integrations'
  | 'assistant';

const SECTIONS: { id: Tab; label: string; icon: typeof SunMoon; blurb: string }[] = [
  {
    id: 'appearance',
    label: 'Appearance',
    icon: SunMoon,
    blurb: 'How Uniox looks, and how it tells you about new mail.',
  },
  {
    id: 'accounts',
    label: 'Accounts',
    icon: UserRound,
    blurb: 'Give each account a label, a picture and an unread-dot color to tell them apart.',
  },
  {
    id: 'priority',
    label: 'Priority',
    icon: Star,
    blurb: 'Emails from these senders always appear at the top of your inbox.',
  },
  {
    id: 'scheduling',
    label: 'Scheduling',
    icon: CalendarClock,
    blurb: 'Presets for Snooze, Reminders and Send Later, and when suggested meeting times can fall.',
  },
  {
    id: 'signatures',
    label: 'Signatures',
    icon: PenLine,
    blurb: 'Added to the end of new emails from each account. Leave empty for none.',
  },
  {
    id: 'autoreply',
    label: 'Auto reply',
    icon: Plane,
    blurb: 'Out-of-office replies for each account while you are away.',
  },
  {
    id: 'templates',
    label: 'Templates',
    icon: FileText,
    blurb: 'Reusable emails you apply from the composer.',
  },
  {
    id: 'integrations',
    label: 'Integrations',
    icon: KanbanSquare,
    blurb: 'Connect the Notion Sprint board so Home can show your kanban and new requests.',
  },
  {
    id: 'assistant',
    label: 'Assistant',
    icon: Sparkles,
    blurb: 'Add a Claude API key to power the assistant orb — summaries, replies, and chat.',
  },
];

const AI_MODELS: { id: string; label: string }[] = [
  { id: 'claude-opus-4-8', label: 'Claude Opus 4.8 (most capable)' },
  { id: 'claude-sonnet-5', label: 'Claude Sonnet 5 (faster, cheaper)' },
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5 (fastest)' },
];

const inputCls =
  'rounded-lg border border-hairline bg-sunken px-2.5 py-1.5 text-[12.5px] focus:outline-none focus:ring-2 focus:ring-accent';

type NotifyMode = 'all' | 'smart' | 'off';

/** A titled, boxed group of rows: how Settings → Appearance is laid out. */
function Group({
  label,
  action,
  children,
}: {
  label: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-5 first:mt-1">
      <div className="flex min-h-[26px] items-center justify-between gap-2 px-1 pb-1.5">
        <h4 className="text-ink-muted text-[11px] font-semibold tracking-wide uppercase">{label}</h4>
        {action}
      </div>
      <div className="border-hairline bg-app rounded-xl border px-3">{children}</div>
    </section>
  );
}

/** A row of mutually exclusive choices drawn as one pill (macOS segmented control). */
function Segmented<Id extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: Id; label: string; hint?: string }[];
  value: Id;
  onChange: (id: Id) => void;
}) {
  return (
    <div className="bg-sunken flex items-center rounded-lg p-0.5" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          title={o.hint}
          onClick={() => onChange(o.id)}
          className={cn(
            'rounded-md px-2.5 py-1 text-[12px] whitespace-nowrap',
            value === o.id ? 'bg-surface text-ink font-semibold shadow-sm' : 'text-ink-muted hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** New-mail notification policy; the sync process reads this at ingest time. */
function NotificationsRow() {
  const [mode, setMode] = useState<NotifyMode>('all');
  useEffect(() => {
    void api.query('settings:get', { key: 'notifications' }).then((v) => {
      if (v === 'all' || v === 'smart' || v === 'off') setMode(v);
    });
  }, []);
  const pick = (m: NotifyMode) => {
    setMode(m);
    void api.command('settings:set', { key: 'notifications', value: m });
  };
  return (
    <Row label="Notify me about">
      <Segmented
        label="Notify me about"
        value={mode}
        onChange={pick}
        options={[
          { id: 'all', label: 'All mail', hint: 'Every new email notifies, like Mail or Gmail' },
          { id: 'smart', label: 'Important', hint: 'Personal mail and invites from known senders' },
          { id: 'off', label: 'Off', hint: 'No new-mail notifications' },
        ]}
      />
    </Row>
  );
}

/** Make Uniox the system's mail app, so clicked mailto: links open its composer. */
/** How long without activity before the app goes back to Home. */
function IdleHomeRow() {
  const minutes = useUi((s) => s.idleHomeMinutes);
  const setMinutes = useUi((s) => s.setIdleHomeMinutes);
  return (
    <Row label="Back to Home when idle">
      <Segmented
        label="Back to Home when idle"
        options={IDLE_HOME_OPTIONS.map((m) => ({
          id: String(m),
          label: m ? `${m} min` : 'Never',
          hint: m
            ? `After ${m} minutes with no typing, clicks or scrolling. Unsent replies keep you where you are.`
            : 'Stay where you left off.',
        }))}
        value={String(minutes)}
        onChange={(id) => setMinutes(Number(id))}
      />
    </Row>
  );
}

function DefaultMailAppRow() {
  const [isDefault, setIsDefault] = useState<boolean | null>(null);
  const check = () => void api.query('mailto:is-default', undefined).then(setIsDefault);
  useEffect(check, []);
  const makeDefault = () => {
    void api.command('mailto:make-default', undefined).then((res) => {
      if (!res.ok) toast(res.error ?? 'Could not make Uniox the default mail app');
      // macOS may ask for confirmation first; re-check once it has had a moment.
      setTimeout(check, 1500);
    });
  };
  return (
    <Row label="Default mail app">
      {isDefault ? (
        <span
          className="text-ink-muted inline-flex items-center gap-1.5 text-[12px]"
          title="Email links in your browser and other apps open a new message in Uniox."
        >
          <Check size={13} strokeWidth={2.4} />
          Uniox is the default
        </span>
      ) : (
        <button
          type="button"
          onClick={makeDefault}
          disabled={isDefault === null}
          title="Email links in your browser and other apps will open a new message in Uniox."
          className="bg-accent rounded-lg px-2.5 py-1 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          Make Uniox the default
        </button>
      )}
    </Row>
  );
}

/**
 * The notification island (⌥⌘N list, reply widget, toasts): its look, and for
 * Liquid glass how much of what's behind shows through.
 */
function IslandGroup() {
  const [style, setStyle] = useState<IslandStyle>(DEFAULT_ISLAND_STYLE);
  const [clear, setClear] = useState(DEFAULT_ISLAND_GLASS_CLEAR);
  useEffect(() => {
    void api.query('settings:get', { key: ISLAND_STYLE_KEY }).then((v) => {
      if (v === 'glass' || v === 'frosted') setStyle(v);
    });
    void api.query('settings:get', { key: ISLAND_GLASS_CLEAR_KEY }).then((v) => setClear(islandGlassClear(v)));
  }, []);
  const pick = (next: IslandStyle) => {
    setStyle(next);
    void api.command('settings:set', { key: ISLAND_STYLE_KEY, value: next });
  };
  const slide = (next: number) => {
    setClear(next);
    void api.command('settings:set', { key: ISLAND_GLASS_CLEAR_KEY, value: next });
  };
  const options: { id: IslandStyle; name: string; blurb: string; hint: string }[] = [
    {
      id: 'glass',
      name: 'Solid card',
      blurb: 'Opaque',
      hint: 'A solid tinted card that keeps text crisp on any background. Follows light and dark.',
    },
    {
      id: 'frosted',
      name: 'Liquid glass',
      blurb: 'See-through',
      hint: 'A clear panel that blurs whatever is behind it, like macOS Liquid Glass. Follows light and dark.',
    },
  ];
  return (
    <Group
      label="Notification island"
      action={
        <button
          type="button"
          onClick={() => void api.command('quick-reply:show', { mode: 'list' })}
          className="border-hairline bg-surface text-ink hover:bg-sunken rounded-lg border px-2.5 py-1 text-[12px]"
        >
          Preview <span className="text-ink-faint ml-1">⌥⌘N</span>
        </button>
      }
    >
      <div className="border-hairline border-b py-3 last:border-b-0">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Island style">
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={style === o.id}
              title={o.hint}
              onClick={() => pick(o.id)}
              className={cn(
                'flex flex-col gap-1.5 rounded-xl border p-1.5 text-left',
                style === o.id
                  ? 'bg-accent-soft border-[color-mix(in_srgb,var(--color-accent)_35%,transparent)]'
                  : 'hover:bg-sunken border-transparent',
              )}
            >
              <IslandStylePreview frosted={o.id === 'frosted'} clear={clear} />
              <span className="flex items-baseline gap-1.5 px-0.5 text-[12px]">
                <span className={style === o.id ? 'font-semibold' : 'text-ink-muted'}>{o.name}</span>
                <span className="text-ink-faint text-[11px]">{o.blurb}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      {style === 'frosted' && (
        <div className="border-hairline flex flex-col gap-2 border-b py-3 last:border-b-0">
          <label htmlFor="island-clear" className="text-[12.5px]">
            Transparency behind
          </label>
          <div className="flex items-center gap-3">
            <input
              id="island-clear"
              type="range"
              min={0}
              max={100}
              step={5}
              value={clear}
              onChange={(e) => slide(Number(e.target.value))}
              aria-valuetext={`${clear}% clear`}
              className="accent-accent min-w-0 flex-1"
            />
            <span className="w-9 text-right text-[12px] font-semibold tabular-nums">{clear}%</span>
          </div>
          <div className="text-ink-muted flex justify-between pr-12 text-[11px]">
            <span>Frosted</span>
            <span>Clear</span>
          </div>
        </div>
      )}
      <IslandDisplayRow />
    </Group>
  );
}

/** Which screen ⌥⌘N opens on, for setups with more than one display. */
function IslandDisplayRow() {
  const [display, setDisplay] = useState<IslandDisplay>(DEFAULT_ISLAND_DISPLAY);
  useEffect(() => {
    void api.query('settings:get', { key: ISLAND_DISPLAY_KEY }).then((v) => {
      if (v === 'pointer' || v === 'primary') setDisplay(v);
    });
  }, []);
  const pick = (next: IslandDisplay) => {
    setDisplay(next);
    void api.command('settings:set', { key: ISLAND_DISPLAY_KEY, value: next });
  };
  return (
    <Row label="Open ⌥⌘N on">
      <Segmented
        label="Open ⌥⌘N on"
        value={display}
        onChange={pick}
        options={[
          {
            id: 'pointer',
            label: 'Where the mouse is',
            hint: 'The notification list and quick reply open on whichever display the mouse is on.',
          },
          {
            id: 'primary',
            label: 'Primary display',
            hint: 'The notification list and quick reply always open on your main display (the one with the menu bar).',
          },
        ]}
      />
    </Row>
  );
}

/**
 * A tiny desktop with an island on it: opaque for Solid card, see-through and
 * blurred for Liquid glass, frosted over as Transparency behind goes down.
 */
function IslandStylePreview({ frosted, clear }: { frosted: boolean; clear: number }) {
  const frost = islandGlassFrost(clear);
  const layer = `color-mix(in srgb, var(--color-surface) ${frost}%, transparent)`;
  return (
    <span
      aria-hidden
      className="border-hairline relative block h-[70px] overflow-hidden rounded-lg border"
      style={{ background: 'linear-gradient(135deg,#5e6fd8,#9b7fe0 50%,#f0a8c8)' }}
    >
      <span className="absolute top-2 left-2 h-5 w-14 rounded bg-[#f6a35c]" />
      <span className="absolute top-9 left-12 h-6 w-10 rounded bg-[#4fbf7a]" />
      <span className="absolute top-3 right-3 h-4 w-12 rounded bg-white/90" />
      <span
        className="absolute inset-x-5 top-4 bottom-2.5 flex flex-col gap-1.5 rounded-[10px] p-2"
        style={
          frosted
            ? {
                background: `linear-gradient(${layer}, ${layer}), rgb(255 255 255 / 0.22)`,
                backdropFilter: 'blur(8px) saturate(1.6)',
                border: '1px solid rgb(255 255 255 / 0.6)',
              }
            : {
                background: 'var(--color-surface)',
                border: '1px solid rgb(255 255 255 / 0.6)',
                boxShadow: '0 6px 16px -6px rgb(0 0 0 / 0.35)',
              }
        }
      >
        <span className={cn('h-1 w-1/2 rounded-full', frosted && frost < 45 ? 'bg-white' : 'bg-ink/70')} />
        <span className={cn('h-1 w-full rounded-full', frosted && frost < 45 ? 'bg-white/60' : 'bg-ink/25')} />
        <span className={cn('h-1 w-3/4 rounded-full', frosted && frost < 45 ? 'bg-white/60' : 'bg-ink/25')} />
      </span>
    </span>
  );
}

/** Who draws notifications: Uniox's own cards (default) or the macOS banner. */
function NotificationStyleRow() {
  const [style, setStyle] = useState<NotifyStyle>(DEFAULT_NOTIFY_STYLE);
  useEffect(() => {
    void api.query('settings:get', { key: 'notificationStyle' }).then((v) => {
      if (v === 'uniox' || v === 'system') setStyle(v);
    });
  }, []);
  const pick = (next: NotifyStyle) => {
    setStyle(next);
    void api.command('settings:set', { key: 'notificationStyle', value: next });
  };
  return (
    <Row label="Banner">
      <div className="flex items-center gap-3">
        {style === 'uniox' && (
          <button
            type="button"
            onClick={() => void api.command('notify:preview', undefined)}
            className="text-accent text-[12px] hover:underline"
          >
            Show a preview
          </button>
        )}
        <Segmented
          label="Banner"
          value={style}
          onChange={pick}
          options={[
            {
              id: 'uniox',
              label: 'Uniox',
              hint: 'Uniox cards with a preview and quick actions. They show even when macOS Focus is on.',
            },
            {
              id: 'system',
              label: 'macOS',
              hint: 'The standard macOS banner, managed in System Settings → Notifications.',
            },
          ]}
        />
      </div>
    </Row>
  );
}

/** The new-mail chime. Choosing a sound plays it, so choosing is auditioning. */
function NotificationSoundRow() {
  const [sound, setSound] = useState<NotifySound>(DEFAULT_NOTIFY_SOUND);
  useEffect(() => {
    void api.query('settings:get', { key: 'notificationSound' }).then((v) => {
      if (v === 'None' || (NOTIFY_SOUNDS as readonly string[]).includes(v as string)) {
        setSound(v as NotifySound);
      }
    });
  }, []);
  const pick = (s: NotifySound) => {
    setSound(s);
    void api.command('settings:set', { key: 'notificationSound', value: s });
    if (s !== 'None') void api.command('notify-sound:preview', { sound: s });
  };
  return (
    <Row label="Sound">
      <span className="relative inline-flex">
        <select
          value={sound}
          onChange={(e) => pick(e.target.value as NotifySound)}
          aria-label="New-mail sound"
          title="Plays with the notification banner. Choosing a sound plays it."
          className="border-hairline bg-surface text-ink focus:ring-accent appearance-none rounded-lg border py-1 pr-7 pl-2.5 text-[12px] focus:ring-2 focus:outline-none"
        >
          {(['None', ...NOTIFY_SOUNDS] as NotifySound[]).map((s) => (
            <option key={s} value={s}>
              {s === 'None' ? 'Silent' : s}
            </option>
          ))}
        </select>
        <ChevronDown
          size={12}
          aria-hidden
          className="text-ink-muted pointer-events-none absolute top-1/2 right-2 -translate-y-1/2"
        />
      </span>
    </Row>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="border-hairline flex items-center justify-between gap-4 border-b py-2.5 text-[12.5px] last:border-b-0">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** A stacked field for controls that need room (e.g. a wrapping swatch row). */
function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="border-hairline flex flex-col gap-2.5 border-b py-3 last:border-b-0">
      <div>
        <p className="text-[12.5px] font-medium">{label}</p>
        {hint && <p className="text-ink-muted mt-0.5 text-[12px]">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

/** Claude API key + model for the assistant orb. The key is stored encrypted. */
function AssistantTab() {
  const [configured, setConfigured] = useState(false);
  const [model, setModel] = useState('claude-opus-4-8');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.query('ai:status', undefined).then((s) => {
      setConfigured(s.configured);
      setModel(s.model);
    });
  }, []);

  const saveKey = () => {
    const trimmed = key.trim();
    if (!trimmed) return;
    setBusy(true);
    void api
      .command('ai:config', { key: trimmed })
      .then((res) => {
        if (res.ok) {
          setConfigured(true);
          setKey('');
          useAssistant.getState().refreshStatus();
          toast('Claude API key saved');
        } else toast(res.error ?? 'Could not save the key');
      })
      .finally(() => setBusy(false));
  };

  const saveModel = (next: string) => {
    setModel(next);
    void api.command('ai:config', { model: next }).then(() => {
      useAssistant.getState().refreshStatus();
    });
  };

  return (
    <div className="space-y-1">
      <Field
        label="Claude API key"
        hint={
          configured
            ? 'A key is saved (encrypted on this device). Paste a new one to replace it.'
            : 'Create a key at console.anthropic.com, then paste it here. Stored encrypted, never leaves your machine except to call Claude.'
        }
      >
        <div className="flex gap-2">
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && saveKey()}
            placeholder={configured ? 'sk-ant-… (replace)' : 'sk-ant-…'}
            aria-label="Claude API key"
            className={cn(inputCls, 'flex-1')}
          />
          <button
            onClick={saveKey}
            disabled={busy || !key.trim()}
            className="bg-accent rounded-lg px-3 text-[12.5px] font-semibold text-white disabled:opacity-40"
          >
            {configured ? 'Replace' : 'Save'}
          </button>
        </div>
      </Field>

      <Row label="Model">
        <select value={model} onChange={(e) => saveModel(e.target.value)} className={inputCls}>
          {AI_MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </Row>

      <WritingStyleField configured={configured} />
      <AiCardsFields />
    </div>
  );
}

/**
 * Inputs for the on-demand Home cards: whose Notion tasks "What's on my plate"
 * lists, and which newsletter senders the news digest reads.
 */
function AiCardsFields() {
  const board = useKanban((s) => s.board);
  const notion = useKanban((s) => s.configured);
  const [assignee, setAssignee] = useState('');
  const [senders, setSenders] = useState('');

  useEffect(() => {
    void api.query('settings:get', { key: 'aiNotionAssignee' }).then((v) => setAssignee((v as string) || ''));
    void api.query('settings:get', { key: 'aiNewsSenders' }).then((v) =>
      setSenders(newsSenderTerms(v).join(', ')),
    );
    useKanban.getState().refresh();
  }, []);

  const people = [
    ...new Set((board?.columns ?? []).flatMap((c) => c.cards.flatMap((card) => card.assignees ?? []))),
  ].sort();

  const saveSenders = () => {
    const list = senders
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    void api.command('settings:set', { key: 'aiNewsSenders', value: list });
    toast('Newsletter senders saved');
  };

  return (
    <>
      {notion && (
        <Field
          label="“What’s on my plate” tasks"
          hint="Which Notion tasks the card picks from. Everyone uses the whole Sprint board."
        >
          <select
            value={assignee}
            onChange={(e) => {
              setAssignee(e.target.value);
              void api.command('settings:set', { key: 'aiNotionAssignee', value: e.target.value });
            }}
            aria-label="Notion tasks assigned to"
            className={inputCls}
          >
            <option value="">Everyone</option>
            {assignee && !people.includes(assignee) && <option value={assignee}>{assignee}</option>}
            {people.map((p) => (
              <option key={p} value={p}>
                Assigned to {p}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field
        label="News digest senders"
        hint="Newsletters the digest reads, comma separated: part of the sender’s address or name."
      >
        <div className="flex gap-2">
          <input
            value={senders}
            onChange={(e) => setSenders(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && saveSenders()}
            aria-label="News digest senders"
            className={cn(inputCls, 'flex-1')}
          />
          <button
            onClick={saveSenders}
            className="bg-accent rounded-lg px-3 text-[12.5px] font-semibold text-white"
          >
            Save
          </button>
        </div>
      </Field>
      <BriefFields />
    </>
  );
}

/** What the morning brief (⌘J → Morning brief) is written for. */
function BriefFields() {
  const [s, setS] = useState<BriefSettings>(DEFAULT_BRIEF_SETTINGS);
  useEffect(() => {
    void loadBriefSettings().then(setS);
  }, []);
  const save = (patch: Partial<BriefSettings>) => {
    const next = { ...s, ...patch };
    setS(next);
    void api.command('settings:set', { key: BRIEF_SETTINGS_KEY, value: next });
  };
  const zones = (() => {
    try {
      return Intl.supportedValuesOf('timeZone');
    } catch {
      return [s.timeZone];
    }
  })();
  return (
    <>
      <Field label="Morning brief language" hint="The language the brief is written in.">
        <input
          value={s.language}
          onChange={(e) => setS({ ...s, language: e.target.value })}
          onBlur={(e) => save({ language: e.target.value.trim() || 'English' })}
          aria-label="Morning brief language"
          className={inputCls}
        />
      </Field>
      <Field label="Your role" hint="Helps the brief judge what matters, e.g. Engineering.">
        <input
          value={s.role}
          onChange={(e) => setS({ ...s, role: e.target.value })}
          onBlur={(e) => save({ role: e.target.value.trim() })}
          aria-label="Your role"
          className={inputCls}
        />
      </Field>
      <Field label="Home time zone" hint="Where your day starts and ends for the brief.">
        <select
          value={s.timeZone}
          onChange={(e) => save({ timeZone: e.target.value })}
          aria-label="Home time zone"
          className={inputCls}
        >
          {!zones.includes(s.timeZone) && <option value={s.timeZone}>{s.timeZone}</option>}
          {zones.map((z) => (
            <option key={z} value={z}>
              {z.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}

/**
 * The per-account style profile behind the composer's "Rewrite in my style".
 * It is learned automatically on first use; this shows what was learned and
 * lets the user re-learn or forget it.
 */
function WritingStyleField({ configured }: { configured: boolean }) {
  const { accounts } = useAccounts();
  const [profiles, setProfiles] = useState<Record<string, StyleProfile | null>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all(accounts.map(async (a) => [a.id, await loadStyleProfile(a.id)] as const)).then(
      (rows) => setProfiles(Object.fromEntries(rows)),
    );
  }, [accounts]);

  const learn = (accountId: string) => {
    setBusy(accountId);
    void buildStyleProfile(accountId, useAssistant.getState().complete)
      .then((p) => {
        setProfiles((prev) => ({ ...prev, [accountId]: p }));
        toast(`Learned your style from ${p.sampleCount} sent emails`);
      })
      .catch((e) => toast(e instanceof Error ? e.message : 'Could not learn your style'))
      .finally(() => setBusy(null));
  };

  const forget = (accountId: string) => {
    void forgetStyleProfile(accountId).then(() =>
      setProfiles((prev) => ({ ...prev, [accountId]: null })),
    );
  };

  return (
    <Field
      label="Writing style"
      hint="“Rewrite in my style” learns how you write from each account's recent sent mail. It is learned on first use and refreshed every two weeks. Learning sends those emails to Claude with your key; the profile is saved on this device."
    >
      {accounts.map((a) => {
        const p = profiles[a.id];
        return (
          <div key={a.id} className="border-hairline rounded-xl border px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-[12.5px] font-medium">{a.email}</p>
                <p className="text-ink-faint text-[11.5px]">
                  {p
                    ? `Learned from ${p.sampleCount} sent emails · ${new Date(p.builtAt).toLocaleDateString()}`
                    : 'Not learned yet'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {p && (
                  <button
                    onClick={() => forget(a.id)}
                    className="text-ink-muted hover:text-danger text-[12px]"
                  >
                    Forget
                  </button>
                )}
                <button
                  onClick={() => learn(a.id)}
                  disabled={!configured || busy !== null}
                  className="text-accent text-[12px] font-semibold hover:underline disabled:opacity-40"
                >
                  {busy === a.id ? 'Learning…' : p ? 'Relearn' : 'Learn now'}
                </button>
              </div>
            </div>
            {p && (
              <details className="mt-1.5">
                <summary className="text-ink-muted hover:text-ink cursor-pointer text-[11.5px]">
                  What Uniox learned
                </summary>
                <p className="text-ink-muted mt-1.5 text-[12px] whitespace-pre-wrap">{p.guide}</p>
              </details>
            )}
          </div>
        );
      })}
    </Field>
  );
}

/** The display name Home greets you with. */
function NameRow() {
  const userName = useUi((s) => s.userName);
  const setUserName = useUi((s) => s.setUserName);
  const [draft, setDraft] = useState(userName ?? '');
  // Async-loaded name arriving after mount refreshes the field (render-time
  // derived-state adjustment, not an effect).
  const [seen, setSeen] = useState(userName);
  if (seen !== userName) {
    setSeen(userName);
    setDraft(userName ?? '');
  }
  const commit = () => {
    const name = draft.trim();
    setUserName(name || null);
    void api.command('settings:set', { key: 'userName', value: name });
  };
  return (
    <Row label="Your name">
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        placeholder="How should we greet you?"
        aria-label="Your name"
        className={inputCls}
      />
    </Row>
  );
}

/** A row of color-theme cards; each card is a tiny window drawn in its palette. */
function PalettePicker<Id extends string>({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: PaletteInfo<Id>[];
  value: Id;
  onSelect: (id: Id) => void;
}) {
  return (
    <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label={label}>
      {options.map((p) => (
        <button
          key={p.id}
          role="radio"
          aria-checked={value === p.id}
          onClick={() => onSelect(p.id)}
          title={p.blurb}
          className={cn(
            'flex flex-col gap-1.5 rounded-xl p-1.5 text-left',
            value === p.id ? 'bg-accent-soft' : 'hover:bg-sunken',
          )}
        >
          <span
            className="border-hairline flex h-12 overflow-hidden rounded-lg border"
            style={{ background: p.app }}
            aria-hidden
          >
            <span className="flex w-1/3 flex-col gap-1 p-1.5">
              <span className="h-1 w-full rounded-full" style={{ background: p.accent }} />
              <span className="h-1 w-3/4 rounded-full opacity-40" style={{ background: p.ink }} />
              <span className="h-1 w-2/3 rounded-full opacity-40" style={{ background: p.ink }} />
            </span>
            <span
              className="m-1 ml-0 flex flex-1 flex-col gap-1 rounded-md p-1.5"
              style={{ background: p.surface }}
            >
              <span className="h-1 w-3/4 rounded-full opacity-70" style={{ background: p.ink }} />
              <span className="h-1 w-full rounded-full opacity-30" style={{ background: p.ink }} />
              <span
                className="mt-auto h-1.5 w-5 self-end rounded-full"
                style={{ background: p.accent }}
              />
            </span>
          </span>
          <span
            className={cn(
              'px-0.5 text-[12px]',
              value === p.id ? 'font-semibold' : 'text-ink-muted',
            )}
          >
            {p.name}
          </span>
        </button>
      ))}
    </div>
  );
}

function AppearanceTab() {
  const { theme, setTheme } = useUi(useShallow((s) => ({ theme: s.theme, setTheme: s.setTheme })));
  const { darkPalette, lightPalette, setDarkPalette, setLightPalette } = useUi(
    useShallow((s) => ({
      darkPalette: s.darkPalette,
      lightPalette: s.lightPalette,
      setDarkPalette: s.setDarkPalette,
      setLightPalette: s.setLightPalette,
    })),
  );
  const accentColor = useUi((s) => s.accentColor);
  const setAccentColor = useUi((s) => s.setAccentColor);
  const dark = useIsDark();
  // Reset in the accent picker goes back to the current theme's own accent.
  const themeAccent = dark
    ? DARK_PALETTE_INFO.find((p) => p.id === darkPalette)?.accent
    : LIGHT_PALETTE_INFO.find((p) => p.id === lightPalette)?.accent;
  return (
    <div className="pb-2">
      <Group label="Theme">
        <Row label="Mode">
          <Segmented<ThemePref>
            label="Mode"
            value={theme}
            onChange={setTheme}
            options={[
              { id: 'system', label: 'System' },
              { id: 'light', label: 'Light' },
              { id: 'dark', label: 'Dark' },
            ]}
          />
        </Row>
        <Field label="Light colors">
          <PalettePicker
            label="Light colors"
            options={LIGHT_PALETTE_INFO}
            value={lightPalette}
            onSelect={setLightPalette}
          />
        </Field>
        <Field label="Dark colors">
          <PalettePicker
            label="Dark colors"
            options={DARK_PALETTE_INFO}
            value={darkPalette}
            onSelect={setDarkPalette}
          />
        </Field>
        <Field label="Accent" hint="Tints buttons, links and selected rows. Overrides the theme's accent.">
          <ColorPicker
            ariaLabel="Accent color"
            value={accentColor}
            defaultColor={themeAccent ?? '#2f63e7'}
            onSelect={(hex) => setAccentColor(hex)}
            onReset={() => setAccentColor(null)}
          />
        </Field>
      </Group>
      <IslandGroup />
      <Group label="New mail">
        <NotificationsRow />
        <NotificationStyleRow />
        <NotificationSoundRow />
      </Group>
      <Group label="General">
        <NameRow />
        <IdleHomeRow />
        <DefaultMailAppRow />
      </Group>
    </div>
  );
}

function AccountsTab() {
  const { accounts } = useAccounts();
  const accountAvatars = useUi((s) => s.accountAvatars);
  const setAccountAvatar = useUi((s) => s.setAccountAvatar);
  const accountColors = useUi((s) => s.accountColors);
  const setAccountColor = useUi((s) => s.setAccountColor);
  const accountLabels = useUi((s) => s.accountLabels);
  const setAccountLabel = useUi((s) => s.setAccountLabel);
  const [error, setError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  // Full disconnect: revokes the Google grant, forgets credentials, and deletes
  // the account's locally cached mail/calendar. Mail on the server is untouched.
  const remove = (accountId: string) => {
    setConfirmRemove(null);
    setRemoving(accountId);
    void api
      .command('account:remove', { accountId })
      .then((res) => {
        if (!res.ok) toast(res.error ?? 'Could not disconnect the account');
        else toast('Account disconnected');
      })
      .finally(() => setRemoving(null));
  };

  // Re-consent with Google (grants the calendar scope; upgrades app-password
  // accounts to OAuth). The browser opens for the consent screen.
  const reconnect = (accountId: string) => {
    setReconnecting(accountId);
    void api
      .command('account:reconnect-google', { accountId })
      .then((res) => {
        if (!res.ok) toast(res.error ?? 'Google reconnect failed');
        else if (res.warning) toast(res.warning);
        else
          toast(
            `Google connected — ${res.calendars} ${res.calendars === 1 ? 'calendar' : 'calendars'} visible`,
          );
      })
      .finally(() => setReconnecting(null));
  };

  const pick = (accountId: string, file: File | undefined) => {
    if (!file) return;
    fileToAvatarDataUrl(file).then(
      (dataUrl) => {
        setError(null);
        setAccountAvatar(accountId, dataUrl);
      },
      () => setError('Could not read that image — try a PNG or JPEG.'),
    );
  };

  // Closes settings and opens the add-account onboarding overlay.
  const addAccount = () => {
    useUi.getState().setSettingsOpen(false);
    useUi.getState().setAddingAccount(true);
  };

  return (
    <div>
      <button
        onClick={addAccount}
        className="text-accent hover:bg-accent-soft mb-1 flex items-center gap-1.5 rounded-lg py-2 text-[12.5px] font-semibold"
      >
        <Plus size={14} />
        Add another account
      </button>
      {accounts.map((a, i) => {
        const color = accountColors[a.id] ?? defaultAccountColor(i);
        return (
          <div
            key={a.id}
            className="border-hairline flex flex-col gap-3 border-b py-3.5 last:border-b-0"
          >
            <div className="flex items-center gap-3">
              <AccountIcon
                label={a.displayName || a.email}
                index={i}
                avatar={accountAvatars[a.id]}
                color={color}
                className="h-8 w-8 shrink-0 text-[12px]"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-semibold">{a.displayName}</p>
                <p className="text-ink-muted truncate text-[12px]">{a.email}</p>
              </div>
              <label className="text-accent cursor-pointer text-[12px] font-semibold hover:underline">
                Choose image…
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    pick(a.id, e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              {accountAvatars[a.id] && (
                <button
                  onClick={() => setAccountAvatar(a.id, null)}
                  className="text-ink-muted hover:text-danger text-[12px] font-semibold"
                >
                  Remove
                </button>
              )}
            </div>
            <div className="flex items-center justify-between gap-3 pl-11">
              <label htmlFor={`account-label-${a.id}`} className="text-ink-muted shrink-0 text-[12px]">
                Label
              </label>
              <AccountLabelField
                key={accountLabels[a.id] ?? ''}
                id={`account-label-${a.id}`}
                value={accountLabels[a.id] ?? ''}
                placeholder={i === 0 ? 'e.g. Work' : 'e.g. Personal'}
                onCommit={(v) => setAccountLabel(a.id, v)}
              />
            </div>
            <div className="flex justify-between gap-3 pl-11">
              <span className="text-ink-muted flex shrink-0 items-center gap-1.5 text-[12px]">
                <span className="h-2 w-2 rounded-full" style={{ background: color }} aria-hidden />
                Unread dot
              </span>
              <ColorPicker
                ariaLabel={`Unread dot color for ${a.displayName || a.email}`}
                value={accountColors[a.id] ?? null}
                defaultColor={defaultAccountColor(i)}
                swatches={ACCOUNT_SWATCHES}
                onSelect={(hex) => setAccountColor(a.id, hex)}
                onReset={() => setAccountColor(a.id, null)}
              />
            </div>
            {a.imap.host === 'imap.gmail.com' && (
              <div className="flex items-center justify-between gap-3 pl-11">
                <span className="text-ink-muted text-[12px]">
                  {a.authType === 'oauth-google'
                    ? 'Google connected via OAuth'
                    : 'Using an app password — connect Google for calendar access'}
                </span>
                <button
                  disabled={reconnecting === a.id}
                  onClick={() => reconnect(a.id)}
                  className="text-accent shrink-0 text-[12px] font-semibold hover:underline disabled:opacity-50"
                >
                  {reconnecting === a.id
                    ? 'Waiting for Google…'
                    : a.authType === 'oauth-google'
                      ? 'Reconnect Google'
                      : 'Connect Google'}
                </button>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 pl-11">
              <span className="text-ink-muted text-[12px]">
                {confirmRemove === a.id
                  ? 'This deletes the locally cached mail and calendar. Server mail is untouched.'
                  : 'Disconnect this account from the app.'}
              </span>
              <button
                disabled={removing === a.id}
                onClick={() => (confirmRemove === a.id ? remove(a.id) : setConfirmRemove(a.id))}
                onBlur={() => setConfirmRemove((id) => (id === a.id ? null : id))}
                className="text-danger shrink-0 text-[12px] font-semibold hover:underline disabled:opacity-50"
              >
                {removing === a.id
                  ? 'Disconnecting…'
                  : confirmRemove === a.id
                    ? 'Click again to confirm'
                    : 'Disconnect'}
              </button>
            </div>
          </div>
        );
      })}
      {error && <p className="text-danger mt-2 text-[12px]">{error}</p>}
      <PhoneSync />
    </div>
  );
}

/**
 * "Sync with phone": hands the Google accounts to Uniox cloud so the phone app
 * shows them without signing in again, and keeps theme, color themes and the
 * reading layout the same on both. Off by default.
 */
function PhoneSync() {
  const [status, setStatus] = useState<CloudSyncStatus>({ enabled: false });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api.query('cloud:status', undefined).then(setStatus);
  }, []);
  const set = (enabled: boolean) => {
    if (busy || enabled === status.enabled) return;
    setBusy(true);
    void api
      .command('cloud:set', { enabled })
      .then((next) => {
        setStatus(next);
        if (next.error) toast(next.error);
        else toast(enabled ? 'Syncing with your phone' : 'Phone sync is off');
      })
      .finally(() => setBusy(false));
  };
  const failed = (status.accounts ?? []).filter((a) => !a.ok);
  return (
    <section className="border-hairline mt-4 border-t pt-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[12.5px] font-semibold">Sync with phone</p>
          <p className="text-ink-muted mt-0.5 text-[12px] leading-snug">
            Your Google accounts appear in the Uniox phone app without signing in again, and theme, color themes
            and reading layout stay the same on both.
          </p>
        </div>
        <Segmented
          label="Sync with phone"
          value={status.enabled ? 'on' : 'off'}
          onChange={(v) => set(v === 'on')}
          options={[
            { id: 'off', label: 'Off', hint: 'Removes the accounts this Mac shared from Uniox cloud' },
            { id: 'on', label: busy ? 'Working…' : 'On' },
          ]}
        />
      </div>
      <p className="text-ink-muted mt-2 text-[11.5px] leading-snug">
        Turning this on sends each account's Google permission once, encrypted in transit, to your Uniox cloud,
        where only the server can read it. Turning it off removes them again.
      </p>
      {status.enabled && status.email && (
        <p className="text-ink-muted mt-1.5 text-[12px]">Linked as {status.email}</p>
      )}
      {failed.map((a, i) => (
        <p key={i} className="text-danger mt-1.5 text-[12px]">
          {a.email ?? 'One account'} could not be shared: {a.error ?? 'unknown error'}
        </p>
      ))}
      {status.error && <p className="text-danger mt-1.5 text-[12px]">{status.error}</p>}
    </section>
  );
}

function PriorityTab() {
  const priorityEmails = useUi((s) => s.priorityEmails);
  const [draft, setDraft] = useState('');

  const add = () => {
    const emails = draft
      .split(/[,;\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.includes('@'));
    if (!emails.length) return;
    // Durable + synced: each add lands in the sync DB and (on Gmail) the
    // Uniox/Priority label, so other clients pick it up too.
    for (const email of emails) void mutatePrioritySender(email, true);
    setDraft('');
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          placeholder="name@example.com"
          aria-label="Priority email address"
          className={cn(inputCls, 'flex-1')}
        />
        <button
          onClick={add}
          disabled={!draft.includes('@')}
          className="bg-accent flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-40"
        >
          <Plus size={13} /> Add sender
        </button>
      </div>

      {priorityEmails.length === 0 ? (
        <div className="text-ink-muted flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
          <span className="bg-sunken flex h-10 w-10 items-center justify-center rounded-full">
            <Star size={17} className="text-ink-faint" />
          </span>
          <p className="text-[12.5px] font-semibold">No priority senders yet</p>
          <p className="text-ink-faint max-w-64 text-[12px]">
            Add an address above — its emails get their own Priority group above everything else.
          </p>
        </div>
      ) : (
        <div className="mt-3">
          <p className="text-ink-faint mb-1 px-1 font-mono text-[10px] font-semibold tracking-[0.14em] uppercase">
            Priority senders · {priorityEmails.length}
          </p>
          {priorityEmails.map((email) => (
            <div
              key={email}
              className="hover:bg-sunken group flex items-center gap-2.5 rounded-lg px-2 py-1.5"
            >
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
                style={{ background: `hsl(${hueOf(email)} 55% 45%)` }}
                aria-hidden
              >
                {initials(email)}
              </span>
              <span className="min-w-0 flex-1 truncate text-[12.5px]">{email}</span>
              <button
                onClick={() => void mutatePrioritySender(email, false)}
                className="text-ink-muted hover:text-danger p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                title={`Remove ${email} from priority senders`}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Where-do-I-get-the-OAuth-client walkthrough, opened from the info icon. */
function NotionSetupHelp({ onClose }: { onClose: () => void }) {
  // Capture-phase so this Escape closes only the modal, not the whole
  // settings sheet (whose useEscapeClose listens in the bubble phase).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const steps: React.ReactNode[] = [
    <>
      Go to <strong>notion.so/my-integrations</strong> (logged in as your SDSN workspace user).
    </>,
    <>
      Click <strong>+ New integration</strong>, name it (e.g. “Uniox”), pick the SDSN workspace,
      and save.
    </>,
    <>
      In the integration's settings, switch its type from <strong>Internal</strong> to{' '}
      <strong>Public</strong>. Notion asks for a company name, website, and privacy-policy URL —
      any real page you control works.
    </>,
    <>
      Under <strong>Redirect URIs</strong>, add exactly{' '}
      <code className="bg-sunken rounded px-1">http://localhost:21847/callback</code>.
    </>,
    <>
      Open the <strong>Secrets / OAuth credentials</strong> section and copy the{' '}
      <strong>OAuth client ID</strong> and <strong>OAuth client secret</strong> into the fields
      here, then press <strong>Connect to Notion</strong> and tick the WebDev Hub / Sprint board
      pages in the browser.
    </>,
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label="Notion setup instructions"
        className="border-hairline bg-surface w-[440px] max-w-[92vw] rounded-2xl border p-5 shadow-2xl"
      >
        <div className="flex items-center gap-2">
          <h3 className="text-ink flex-1 text-[13.5px] font-bold">Connecting the Sprint board</h3>
          <button onClick={onClose} aria-label="Close instructions" className="text-ink-muted hover:text-ink">
            <X size={15} />
          </button>
        </div>
        <ol className="text-ink-muted mt-3 list-decimal space-y-2 pl-5 text-[12px] leading-relaxed">
          {steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
        <p className="text-ink-faint mt-3 text-[11.5px] leading-relaxed">
          If you don't see “OAuth client ID” in Notion, the integration is still Internal — the
          Public switch in step 3 is what reveals it. Internal integrations only have a single{' '}
          <code className="bg-sunken rounded px-1">ntn_…</code> token, which the manual setup below
          accepts instead.
        </p>
      </div>
    </div>
  );
}

/**
 * Notion Sprint board. Preferred path: browser OAuth — one click once the
 * OAuth client is saved; Notion's grant screen is where pages get shared.
 * Fallback: paste an internal-integration token (manual page sharing).
 */
function IntegrationsTab() {
  const [status, setStatus] = useState({ configured: false, hasClient: false });
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  useEffect(() => {
    void api.query('notion:status', undefined).then(setStatus);
  }, []);

  const connect = () => {
    setBusy(true);
    void api
      .command('notion:connect', {
        clientId: clientId || undefined,
        clientSecret: clientSecret || undefined,
      })
      .then((res) => {
        setBusy(false);
        if (res.ok) {
          setStatus({ configured: true, hasClient: true });
          setClientId('');
          setClientSecret('');
          setLastError(null);
          toast(`Notion connected${res.workspace ? ` — ${res.workspace}` : ''}`);
        } else {
          setLastError(res.error ?? 'Notion connection failed');
        }
      });
  };

  const saveToken = () => {
    setBusy(true);
    void api.command('notion:set-token', { token }).then((res) => {
      setBusy(false);
      if (res.ok) {
        setStatus((s) => ({ ...s, configured: true }));
        setToken('');
        toast('Notion connected — the Sprint board is now on Home');
      } else {
        toast(`Notion rejected the token: ${res.error ?? 'unknown error'}`);
      }
    });
  };

  return (
    <div>
      <Row label="Notion Sprint board">
        <span className="flex items-center gap-2">
          <span className={cn('text-[12px] font-semibold', status.configured ? 'text-emerald-500' : 'text-ink-faint')}>
            {status.configured ? 'Connected' : 'Not connected'}
          </span>
          <button
            onClick={() => setShowHelp(true)}
            title="How to set this up"
            aria-label="Notion setup instructions"
            className="text-ink-muted hover:text-accent"
          >
            <Info size={14} />
          </button>
        </span>
      </Row>
      {showHelp && <NotionSetupHelp onClose={() => setShowHelp(false)} />}

      {!status.hasClient && (
        <>
          <Row label="OAuth client ID">
            <input value={clientId} onChange={(e) => setClientId(e.target.value)}
              placeholder="from notion.so/my-integrations" aria-label="Notion OAuth client ID" className={inputCls} />
          </Row>
          <Row label="OAuth client secret">
            <input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)}
              placeholder="secret_…" aria-label="Notion OAuth client secret" className={inputCls} />
          </Row>
        </>
      )}
      <Row label={status.configured ? 'Reauthorize' : 'Authorize'}>
        <button
          onClick={connect}
          disabled={busy || (!status.hasClient && (!clientId.trim() || !clientSecret.trim()))}
          className="bg-accent rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          {busy ? 'Waiting for Notion…' : 'Connect to Notion'}
        </button>
      </Row>
      {lastError && (
        <p className="text-danger mt-3 text-[11.5px] leading-relaxed" role="alert">
          {lastError}
        </p>
      )}
      <p className="text-ink-faint mt-3 text-[11.5px] leading-relaxed">
        Opens Notion in your browser to grant access — tick the WebDev Hub / Sprint board pages
        there; no manual sharing needed. One-time setup at notion.so/my-integrations: make the
        integration Public and register the redirect URI{' '}
        <code className="bg-sunken rounded px-1">http://localhost:21847/callback</code>. Everything
        is stored encrypted in the OS keychain.
      </p>

      <button onClick={() => setShowManual((v) => !v)} className="text-ink-faint hover:text-ink mt-4 text-[11.5px] underline">
        {showManual ? 'Hide manual setup' : 'Or paste an internal-integration token…'}
      </button>
      {showManual && (
        <div className="mt-2">
          <Row label="Integration token">
            <div className="flex items-center gap-2">
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)}
                placeholder="ntn_… or secret_…" aria-label="Notion integration token" className={inputCls} />
              <button
                onClick={saveToken}
                disabled={busy || !token.trim()}
                className="bg-accent rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                {busy ? 'Checking…' : 'Save'}
              </button>
            </div>
          </Row>
          <p className="text-ink-faint mt-2 text-[11.5px] leading-relaxed">
            For internal integrations: share the Sprint board with the integration in Notion
            (••• → Connections) before saving the token.
          </p>
        </div>
      )}
      <ClaudeRoutineSettings />
    </div>
  );
}

/**
 * The Claude Code routine started when a task is set to "Assign to Claude".
 * The token is a per-routine token from claude.ai/code/routines, stored
 * encrypted in the main process; the renderer only learns whether it is set.
 */
function ClaudeRoutineSettings() {
  const [stored, setStored] = useState<{ url: string | null; tokenSet: boolean }>({
    url: null,
    tokenSet: false,
  });
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void api.query('claude-routine:status', undefined).then((s) => {
      setStored(s);
      setUrl(s.url ?? '');
    });
  }, []);

  const urlChanged = url.trim() !== (stored.url ?? '');
  const save = () => {
    setBusy(true);
    void api
      .command('claude-routine:config', {
        url: urlChanged ? url.trim() : undefined,
        token: token.trim() ? token.trim() : undefined,
      })
      .then((res) => {
        setBusy(false);
        if (!res.ok) return setError(res.error ?? 'Could not save the routine');
        setError(null);
        setToken('');
        setStored((s) => ({ url: url.trim() || s.url, tokenSet: s.tokenSet || !!token.trim() }));
        toast('Claude routine saved');
      });
  };
  const clear = () => {
    void api.command('claude-routine:config', { clear: true }).then(() => {
      setStored({ url: null, tokenSet: false });
      setUrl('');
      setToken('');
      setError(null);
    });
  };

  const ready = !!stored.url && stored.tokenSet;
  return (
    <div className="border-hairline mt-6 border-t pt-4">
      <Row label="Claude routine">
        <span className={cn('text-[12px] font-semibold', ready ? 'text-emerald-500' : 'text-ink-faint')}>
          {ready ? 'Set' : 'Not set'}
        </span>
      </Row>
      <Row label="Claude routine URL">
        <input value={url} onChange={(e) => setUrl(e.target.value)}
          placeholder="https://api.anthropic.com/v1/claude_code/routines/…/fire"
          aria-label="Claude routine URL" className={inputCls} />
      </Row>
      <Row label="Claude routine token">
        <input type="password" value={token} onChange={(e) => setToken(e.target.value)}
          placeholder={stored.tokenSet ? 'Set · paste a new one to replace it' : 'sk-ant-oat01-…'}
          aria-label="Claude routine token" className={inputCls} />
      </Row>
      {/* not a Row: a <label> around two buttons would press the first on any click */}
      <div className="flex items-center justify-end gap-2 py-2.5">
        {(stored.url || stored.tokenSet) && (
          <button onClick={clear} className="text-ink-faint hover:text-ink text-[12px] underline">
            Remove
          </button>
        )}
        <button
          onClick={save}
          disabled={busy || (!urlChanged && !token.trim())}
          className="bg-accent rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          Save
        </button>
      </div>
      {error && (
        <p className="text-danger mt-3 text-[11.5px] leading-relaxed" role="alert">
          {error}
        </p>
      )}
      <p className="text-ink-faint mt-3 text-[11.5px] leading-relaxed">
        When a task is set to “Assign to Claude” here (brief or Sprint board), Uniox starts this
        routine once the Undo is gone. From the routine’s API trigger at claude.ai/code/routines:
        the URL and its token (sk-ant-oat01-…, shown once), not your Claude API key. Stored
        encrypted in the OS keychain.
      </p>
    </div>
  );
}

function SchedulingTab() {
  const [p, setP] = useState<SchedulingPresets>(DEFAULT_SCHEDULING);
  useEffect(() => {
    void api.query('settings:get', { key: 'scheduling' }).then((stored) => {
      if (stored) setP({ ...DEFAULT_SCHEDULING, ...(stored as Partial<SchedulingPresets>) });
    });
  }, []);
  const save = (next: SchedulingPresets) => {
    setP(next);
    void api.command('settings:set', { key: 'scheduling', value: next });
  };
  return (
    <div>
      <Row label="“Later today” waits">
        <select
          className={inputCls}
          value={p.laterTodayHours}
          onChange={(e) => save({ ...p, laterTodayHours: Number(e.target.value) })}
        >
          {[1, 2, 3, 4, 6].map((h) => (
            <option key={h} value={h}>
              {h} hour{h > 1 ? 's' : ''}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Morning starts at">
        <select
          className={inputCls}
          value={p.morningHour}
          onChange={(e) => save({ ...p, morningHour: Number(e.target.value) })}
        >
          {[6, 7, 8, 9, 10].map((h) => (
            <option key={h} value={h}>
              {h}:00
            </option>
          ))}
        </select>
      </Row>
      <Row label="Evening starts at">
        <select
          className={inputCls}
          value={p.eveningHour}
          onChange={(e) => save({ ...p, eveningHour: Number(e.target.value) })}
        >
          {[17, 18, 19, 20].map((h) => (
            <option key={h} value={h}>
              {h}:00
            </option>
          ))}
        </select>
      </Row>
      <Row label="Weekend begins">
        <select
          className={inputCls}
          value={p.weekendDay}
          onChange={(e) => save({ ...p, weekendDay: Number(e.target.value) as 6 | 0 })}
        >
          <option value={6}>Saturday</option>
          <option value={0}>Sunday</option>
        </select>
      </Row>
      <Row label="Notify when snoozed email returns">
        <input
          type="checkbox"
          checked={p.notify}
          onChange={(e) => save({ ...p, notify: e.target.checked })}
        />
      </Row>
      <AvailabilityWindow />
      <PeopleZones />
    </div>
  );
}

/** Half-hour steps from 6:00 to 22:00, as minutes after midnight. */
const HALF_HOURS = Array.from({ length: 33 }, (_, i) => 6 * 60 + i * 30);
/** Monday-first week (Date#getDay values). */
const WEEK = [
  [1, 'Mon'],
  [2, 'Tue'],
  [3, 'Wed'],
  [4, 'Thu'],
  [5, 'Fri'],
  [6, 'Sat'],
  [0, 'Sun'],
] as const;

/** The days and hours availability suggestions may offer (see AvailabilitySuggestions). */
function AvailabilityWindow() {
  const [a, setA] = useState<AvailabilityPrefs>(() => normalizeAvailability(null));
  useEffect(() => {
    void api.query('settings:get', { key: 'availability' }).then((v) => setA(normalizeAvailability(v)));
  }, []);
  const save = (next: AvailabilityPrefs) => {
    setA(next);
    void api.command('settings:set', { key: 'availability', value: next });
  };
  const toggleDay = (d: number) => {
    const days = a.weekdays.includes(d) ? a.weekdays.filter((x) => x !== d) : [...a.weekdays, d];
    if (!days.length) return void toast('Keep at least one day for suggested times.');
    save({ ...a, weekdays: days.sort((x, y) => x - y) });
  };
  return (
    <>
      <p className="text-ink-muted mt-5 mb-1 text-[11px] font-semibold tracking-wide uppercase">
        Suggested meeting times
      </p>
      <Row label="Earliest start">
        <select
          className={inputCls}
          value={a.startMinutes}
          onChange={(e) => save({ ...a, startMinutes: Number(e.target.value) })}
        >
          {HALF_HOURS.filter((m) => m < a.endMinutes).map((m) => (
            <option key={m} value={m}>
              {minutesLabel(m)}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Latest end">
        <select
          className={inputCls}
          value={a.endMinutes}
          onChange={(e) => save({ ...a, endMinutes: Number(e.target.value) })}
        >
          {HALF_HOURS.filter((m) => m > a.startMinutes).map((m) => (
            <option key={m} value={m}>
              {minutesLabel(m)}
            </option>
          ))}
        </select>
      </Row>
      <Field label="Days" hint="Times are offered on the next of each chosen day.">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days for suggested times">
          {WEEK.map(([d, name]) => (
            <button
              key={d}
              type="button"
              aria-pressed={a.weekdays.includes(d)}
              onClick={() => toggleDay(d)}
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-[12px] font-medium',
                a.weekdays.includes(d)
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-hairline text-ink-muted hover:text-ink',
              )}
            >
              {name}
            </button>
          ))}
        </div>
      </Field>
    </>
  );
}

/** Time zones the user set for people whose calendar doesn't show one. */
function PeopleZones() {
  const version = useZonePrompt((s) => s.version);
  const [zones, setZones] = useState<[string, string][]>([]);
  useEffect(() => {
    void loadContactZones().then((z) => setZones(Object.entries(z).sort()));
  }, [version]);
  if (!zones.length) return null;
  return (
    <Field
      label="People’s time zones"
      hint="Set when you first offered them times. Used when their calendar doesn’t show a zone."
    >
      <ul className="space-y-1">
        {zones.map(([email, tz]) => (
          <li key={email} className="flex items-center gap-2 text-[12px]">
            <span className="flex-1 truncate">{email}</span>
            <span className="text-ink-muted">{tz.replace(/_/g, ' ')}</span>
            <button
              type="button"
              onClick={() => void saveContactZones({ [email]: null })}
              className="text-ink-faint hover:text-ink text-[11.5px] font-semibold"
            >
              Forget
            </button>
          </li>
        ))}
      </ul>
    </Field>
  );
}

function SignaturesTab() {
  const { accounts } = useAccounts();
  const [loaded, setLoaded] = useState<Record<string, string> | null>(null);
  const [bodies, setBodies] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  useEffect(() => {
    void api.query('signatures:list', undefined).then((sigs) => {
      const map: Record<string, string> = {};
      for (const s of sigs) map[s.id] = normalizeSignatureHtml(s.bodyHtml);
      setLoaded(map);
      setBodies(map);
    });
  }, []);
  const save = (accountId: string, name: string) => {
    const html = sanitizeSignatureHtml(bodies[accountId] ?? '');
    // An emptied box leaves "<br>" or empty divs behind: store that as no signature.
    const empty = !signatureText(html) && !/<img\b/i.test(html);
    void api
      .command('signatures:save', { id: accountId, name, bodyHtml: empty ? '' : html })
      .then(() => {
        setDirty((prev) => ({ ...prev, [accountId]: false }));
        toast('Signature saved');
      });
  };
  if (!loaded) return null;
  return (
    <div>
      <p className="text-ink-muted mb-4 text-[12px]">
        Copy your signature from another mail app, a document or a website and paste it below.
        Images, links, fonts and colors come along.
      </p>
      {accounts.map((a) => (
        <div key={a.id} className="mb-5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[12.5px] font-semibold">{a.email}</span>
            <button
              onClick={() => save(a.id, a.email)}
              className={cn(
                'text-[12px] font-semibold hover:underline',
                dirty[a.id] ? 'text-accent' : 'text-ink-faint',
              )}
            >
              Save
            </button>
          </div>
          <SignatureEditor
            initialHtml={loaded[a.id] ?? ''}
            placeholder={`Paste your signature for ${a.displayName || a.email}`}
            onChange={(html) => {
              setBodies((prev) => ({ ...prev, [a.id]: html }));
              setDirty((prev) => ({ ...prev, [a.id]: true }));
            }}
          />
        </div>
      ))}
    </div>
  );
}

function TemplatesTab() {
  const { templates, refresh } = useTemplates();
  const [editing, setEditing] = useState<Template | null>(null);

  const blank = (): Template => ({
    id: crypto.randomUUID(),
    name: '',
    subject: '',
    bodyHtml: '',
    to: [],
    cc: [],
    bcc: [],
  });

  if (editing) {
    return (
      <div className="flex flex-col gap-2">
        <input
          autoFocus
          value={editing.name}
          onChange={(e) => setEditing({ ...editing, name: e.target.value })}
          placeholder="Template name"
          className={cn(inputCls, 'font-semibold')}
        />
        <input
          value={editing.subject}
          onChange={(e) => setEditing({ ...editing, subject: e.target.value })}
          placeholder="Subject"
          className={inputCls}
        />
        <textarea
          value={editing.bodyHtml}
          onChange={(e) => setEditing({ ...editing, bodyHtml: e.target.value })}
          placeholder="<p>Hi {name},</p><p>…</p>  — {name} fills from the To field; other {placeholders} are asked for at send"
          rows={8}
          className={cn(inputCls, 'resize-y font-mono text-[11.5px]')}
        />
        <div className="flex gap-2">
          <button
            disabled={!editing.name}
            onClick={() => {
              void api.command('templates:save', editing).then(() => {
                refresh();
                setEditing(null);
              });
            }}
            className="bg-accent rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-40"
          >
            Save template
          </button>
          <button
            onClick={() => setEditing(null)}
            className="text-ink-muted text-[12px] hover:underline"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {templates.length === 0 ? (
        <div className="text-ink-muted flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
          <span className="bg-sunken flex h-10 w-10 items-center justify-center rounded-full">
            <FileText size={17} className="text-ink-faint" />
          </span>
          <p className="text-[12.5px] font-semibold">No templates yet</p>
          <p className="text-ink-faint max-w-64 text-[12px]">
            Write an email once, apply it from the composer whenever you need it.
          </p>
        </div>
      ) : (
        <div>
          {templates.map((t) => (
            <div
              key={t.id}
              className="hover:bg-sunken group flex items-center gap-2 rounded-lg px-2 py-1.5"
            >
              <button onClick={() => setEditing(t)} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-[12.5px] font-semibold">{t.name}</span>
                <span className="text-ink-faint block truncate text-[11px]">
                  {t.subject || 'no subject'}
                </span>
              </button>
              <button
                onClick={() => void api.command('templates:delete', { id: t.id }).then(refresh)}
                className="text-ink-muted hover:text-danger p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                title="Delete template (cannot be undone)"
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
          <p className="text-ink-faint mt-2 px-2 text-[11px]">
            <code className="font-mono">{'{name}'}</code> auto-fills from the first recipient.
          </p>
        </div>
      )}
      <button
        onClick={() => setEditing(blank())}
        className="text-accent mt-3 flex items-center gap-1.5 self-start text-[12.5px] font-semibold hover:underline"
      >
        <Plus size={13} /> New template
      </button>
    </div>
  );
}

/** Focus a section in the rail; with no id, the current one. */
function focusRail(id?: Tab) {
  const sel = id ? `[data-settings-section="${id}"]` : '[data-settings-section][aria-current]';
  (document.querySelector(sel) as HTMLElement | null)?.focus();
}

function contentFocusables(): HTMLElement[] {
  const root = document.querySelector('[data-settings-content]');
  if (!root) return [];
  return [
    ...root.querySelectorAll<HTMLElement>(
      'button, a[href], input, select, textarea, [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((el) => !el.matches(':disabled') && el.offsetParent !== null);
}

/** Controls whose own behavior needs the arrow keys. */
function ownsArrows(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName !== 'INPUT') return false;
  const type = (el as HTMLInputElement).type;
  return !['checkbox', 'button', 'submit', 'reset', 'color', 'file'].includes(type);
}

export function SettingsSheet() {
  const { settingsOpen, setSettingsOpen } = useUi(
    useShallow((s) => ({ settingsOpen: s.settingsOpen, setSettingsOpen: s.setSettingsOpen })),
  );
  const [tab, setTab] = useState<Tab>('appearance');
  useEscapeClose(settingsOpen, () => setSettingsOpen(false));

  // On open, put focus on the current section so arrows work right away.
  useEffect(() => {
    if (settingsOpen) focusRail();
  }, [settingsOpen]);

  // Arrows pressed while focus has fallen out of the dialog (e.g. after a
  // click on blank space) land back on the section rail.
  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.key.startsWith('Arrow')) return;
      if ((e.target as HTMLElement | null)?.closest?.('[data-settings-dialog]')) return;
      e.preventDefault();
      focusRail();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen]);

  if (!settingsOpen) return null;

  const section = SECTIONS.find((s) => s.id === tab)!;

  // ↑/↓ walk the section rail, matching the app's mailbox sidebar;
  // → / ↩ step into the section's content.
  const onRailKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      contentFocusables()[0]?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    e.stopPropagation();
    const idx = SECTIONS.findIndex((s) => s.id === tab);
    const next =
      SECTIONS[Math.min(SECTIONS.length - 1, Math.max(0, idx + (e.key === 'ArrowDown' ? 1 : -1)))]!;
    setTab(next.id);
    focusRail(next.id);
  };

  // Inside a section, ↑/↓ step between controls and ← returns to the rail.
  // Fields that use arrows themselves (text, selects, sliders) keep them.
  const onContentKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft') return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || ownsArrows(e.target as HTMLElement)) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'ArrowLeft') {
      focusRail(tab);
      return;
    }
    const items = contentFocusables();
    const idx = items.indexOf(document.activeElement as HTMLElement);
    const next = items[idx + (e.key === 'ArrowDown' ? 1 : -1)];
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  };

  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center bg-black/30"
      onMouseDown={() => setSettingsOpen(false)}
    >
      <div
        role="dialog"
        aria-label="Settings"
        data-settings-dialog
        onMouseDown={(e) => e.stopPropagation()}
        className="border-hairline bg-surface flex h-[440px] max-h-[85vh] w-[640px] max-w-[92vw] overflow-hidden rounded-2xl border shadow-2xl"
      >
        {/* section rail — same vocabulary as the app's mailbox sidebar */}
        <nav
          aria-label="Settings sections"
          onKeyDown={onRailKeyDown}
          className="border-hairline bg-app w-40 shrink-0 border-r p-2"
        >
          <h2 className="px-2.5 pt-1 pb-2 text-[13px] font-bold">Settings</h2>
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              data-settings-section={id}
              onClick={() => setTab(id)}
              aria-current={tab === id || undefined}
              className={cn(
                'mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px]',
                tab === id
                  ? 'bg-accent-soft text-accent font-semibold'
                  : 'text-ink-muted hover:bg-sunken hover:text-ink focus-visible:bg-sunken focus-visible:text-ink',
              )}
            >
              <Icon size={15} strokeWidth={2.2} className="shrink-0" />
              {label}
            </button>
          ))}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="border-hairline flex items-start gap-3 border-b px-5 pt-4 pb-3">
            <div className="min-w-0 flex-1">
              <h3 className="text-[14px] leading-tight font-bold">{section.label}</h3>
              <p className="text-ink-muted mt-0.5 text-[12px]">{section.blurb}</p>
            </div>
            <button
              onClick={() => setSettingsOpen(false)}
              aria-label="Close settings"
              className="text-ink-muted hover:bg-sunken hover:text-ink -mr-1 rounded-md p-1.5"
            >
              <X size={15} />
            </button>
          </header>
          <div
            data-settings-content
            onKeyDown={onContentKeyDown}
            className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
          >
            {tab === 'appearance' && <AppearanceTab />}
            {tab === 'accounts' && <AccountsTab />}
            {tab === 'priority' && <PriorityTab />}
            {tab === 'scheduling' && <SchedulingTab />}
            {tab === 'signatures' && <SignaturesTab />}
            {tab === 'autoreply' && <AutoReplyTab />}
            {tab === 'templates' && <TemplatesTab />}
            {tab === 'integrations' && <IntegrationsTab />}
            {tab === 'assistant' && <AssistantTab />}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A short name for an account (e.g. "Work"), saved when the field loses focus or on ↩. */
function AccountLabelField({
  id,
  value,
  placeholder,
  onCommit,
}: {
  id: string;
  value: string;
  placeholder: string;
  onCommit: (value: string) => void;
}) {
  // The parent keys this field by the saved value, so a change from elsewhere resets the draft.
  const [draft, setDraft] = useState(value);
  const commit = () => {
    if (draft.trim() !== value) onCommit(draft);
  };
  return (
    <input
      id={id}
      value={draft}
      maxLength={40}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(value);
          e.stopPropagation();
        }
      }}
      className="border-hairline bg-surface focus:border-accent w-[200px] rounded-md border px-2 py-1 text-[12.5px] outline-none"
    />
  );
}
