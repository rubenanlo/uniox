import {
  Briefcase,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  Coffee,
  Fingerprint,
  Inbox,
  KanbanSquare,
  Languages,
  Newspaper,
  PenLine,
  Reply,
  ScrollText,
  Sunrise,
  Wand2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ACTIONS } from '../../actions/registry';
import type { AssistantAction } from '../../lib/assistantContext';

export interface OrbAction {
  label: string;
  icon: LucideIcon;
  /** An AI action (routed through the assistant) … */
  action?: AssistantAction;
  /** … or a plain handler (e.g. open the composer). */
  run?: () => void;
  /** Ask for a target language first ("Translate into…"). */
  pickLanguage?: boolean;
}

/** The morning brief opens from anywhere but the composer. */
const BRIEF: OrbAction = { label: 'Morning brief', icon: Sunrise, action: 'morning-brief' };
/** Opens the brief on its "Prep an agenda for…" search. */
const AGENDA: OrbAction = {
  label: 'Prep an agenda for…',
  icon: ClipboardList,
  action: 'agenda-prep',
};

/** Home: chat summaries plus the on-demand AI cards (each makes one card). */
const HOME_ACTIONS: OrbAction[] = [
  BRIEF,
  AGENDA,
  { label: 'Summarize new emails', icon: Inbox, action: 'summarize-emails' },
  { label: 'What needs a reply', icon: Reply, action: 'card-reply' },
  { label: 'What’s on my plate', icon: KanbanSquare, action: 'card-tasks' },
  { label: 'Prep my meetings for today', icon: CalendarClock, action: 'card-meetings' },
  { label: 'Make today’s news digest', icon: Newspaper, action: 'card-news' },
  { label: 'Show me the events for today', icon: CalendarDays, action: 'today-events' },
];

const MAIL_ACTIONS: OrbAction[] = [
  {
    label: 'Write an email',
    icon: PenLine,
    run: () => ACTIONS.find((a) => a.id === 'compose')?.perform(null),
  },
  BRIEF,
  AGENDA,
];

const COMPOSER_ACTIONS: OrbAction[] = [
  { label: 'Rewrite the email to make it flow', icon: Wand2, action: 'rewrite-composer' },
  { label: 'Rewrite in my style', icon: Fingerprint, action: 'style-composer' },
  { label: 'Turn this email formal', icon: Briefcase, action: 'formal-composer' },
  { label: 'Turn this email informal', icon: Coffee, action: 'informal-composer' },
  { label: 'Translate into…', icon: Languages, action: 'translate-composer', pickLanguage: true },
];

/** Offered while an email is open in the reading pane. */
const READING_ACTIONS: OrbAction[] = [
  { label: 'Translate into English', icon: Languages, action: 'translate-thread' },
  { label: 'Make a summary', icon: ScrollText, action: 'summarize-thread' },
  { label: 'Create a reply', icon: Reply, action: 'reply-thread' },
  BRIEF,
  AGENDA,
];

/**
 * The assistant's suggested actions for what's on screen: the open composer,
 * Home, an email in the reading pane, or the mail list. Shared by the corner
 * orb's hover menu and the ⌘J palette.
 */
export function orbActionsFor(
  view: string,
  composerOpen: boolean,
  selectedThreadId: string | null,
): OrbAction[] {
  if (composerOpen) return COMPOSER_ACTIONS;
  if (view === 'home') return HOME_ACTIONS;
  const reading = !!selectedThreadId && !selectedThreadId.startsWith('bundle:');
  return reading ? READING_ACTIONS : MAIL_ACTIONS;
}
