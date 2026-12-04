import type { ThreadSummary } from '@app/shared';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { KeymapProvider } from './actions/KeymapProvider';
import { CommandCenter } from './components/CommandCenter';
import { AppToaster } from './components/AppToaster';
import { Composer } from './components/composer/Composer';
import { GatekeeperCard } from './components/GatekeeperCard';
import { CalendarView } from './components/calendar/CalendarView';
import { HomeView } from './components/HomeView';
import { HomeSun } from './components/DaySun';
import { MultiSelectBar } from './components/list/MultiSelectBar';
import { ThreadList } from './components/list/ThreadList';
import { Onboarding } from './components/Onboarding';
import { Intro } from './components/intro/Intro';
import { AssistantModal } from './components/orb/AssistantModal';
import { AssistantPalette } from './components/orb/AssistantPalette';
import { OrbCorner } from './components/orb/OrbCorner';
import { OutboxView } from './components/OutboxView';
import { EmptyReadingPane, ThreadView } from './components/reading/ThreadView';
import { SchedulePicker } from './components/SchedulePicker';
import { SettingsSheet } from './components/SettingsSheet';
import { ShortcutsSheet } from './components/ShortcutsSheet';
import { GoToDateDialog } from './components/calendar/GoToDateDialog';
import { TimeZonePrompt } from './components/reading/TimeZonePrompt';
import { useTimesCalendarOpen } from './components/reading/TimesCalendar';
import { useZonePrompt } from './state/contactZones';
import { RAIL_W, Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { api } from './lib/api';
import { composeFromMailto } from './lib/mailto';
import { useNotifyContext } from './lib/notifyContext';
import { fmtWake } from './lib/schedule';
import { sendWithUndo } from './lib/sendDraft';
import { useAccentColor, useTheme } from './lib/theme';
import { assistantOwnsEscape, wireAssistant } from './state/assistant';
import { wireCalendar } from './state/calendar';
import { wireKanban } from './state/kanban';
import { useAiCards } from './state/aiCards';
import { usePersistedUiPrefs } from './state/persist';
import { useAccounts, useDelta, useSelectedThread, useThreads } from './state/queries';
import { useUi } from './state/store';
import { useIdleHome } from './lib/idleHome';
import { useShallow } from 'zustand/react/shallow';

/**
 * Home's "new since you were last here" line: read the last-active time saved
 * by the previous session as this session's baseline, then keep re-saving so the
 * next launch knows when we left. Reading before the first write keeps the
 * baseline pinned to the prior session even across a crash.
 */
/** Load the persisted display name into the store; Settings/Home update both. */
function useUserName() {
  useEffect(() => {
    void api.query('settings:get', { key: 'userName' }).then((v) => {
      if (typeof v === 'string' && v.trim()) useUi.getState().setUserName(v.trim());
    });
  }, []);
}

/** Resolve whether the first-run intro splash has already played. */
function useIntroSeen() {
  useEffect(() => {
    void api.query('settings:get', { key: 'intro:seen' }).then((v) => {
      useUi.getState().setIntroSeen(v === true);
    });
  }, []);
}

function useHomeBaseline() {
  useEffect(() => {
    let cancelled = false;
    void api.query('settings:get', { key: 'home:lastActive' }).then((v) => {
      if (!cancelled && typeof v === 'number') useUi.getState().setHomeBaseline(v);
    });
    const write = () =>
      void api.command('settings:set', { key: 'home:lastActive', value: Date.now() });
    const id = window.setInterval(write, 30_000);
    window.addEventListener('beforeunload', write);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      window.removeEventListener('beforeunload', write);
    };
  }, []);
}

function ListPane({ threads }: { threads: ThreadSummary[] }) {
  const view = useUi((s) => s.view);
  return (
    <div className="flex h-full flex-col">
      {view === 'inbox' && <GatekeeperCard />}
      <MultiSelectBar />
      <div className="min-h-0 flex-1">
        <ThreadList threads={threads} />
      </div>
    </div>
  );
}

/** Window width the docked glass rail covers (Sidebar's RAIL_W); 0 where it auto-hides. */
function railWidth(view: string): number {
  if (view === 'home' || view === 'calendar') return 0;
  // Content is always offset by the icon rail only: the expanded rail overlays
  // the list instead of pushing it, so its layout holds still.
  return RAIL_W.collapsed;
}

function MailView() {
  const { view, accountFilter, searchQuery, split, selectedThreadId, selectThread } = useUi(
    useShallow((s) => ({
      view: s.view,
      accountFilter: s.accountFilter,
      searchQuery: s.searchQuery,
      split: s.split,
      selectedThreadId: s.selectedThreadId,
      selectThread: s.selectThread,
    })),
  );
  const { threads } = useThreads({ view, accountId: accountFilter, search: searchQuery });
  const inList = useMemo(
    () => threads.find((t) => t.id === selectedThreadId) ?? null,
    [threads, selectedThreadId],
  );
  // Gatekeeper cards open mail from senders the list is still screening out.
  const selected = useSelectedThread(selectedThreadId, inList);
  const multiPicking = useUi((s) => s.multiSelected.length > 1);

  // Esc steps back: reading a thread in single pane returns to the list, an
  // active search returns to the unfiltered list, a category drill-in (e.g.
  // Newsletters) returns to the inbox, and from the
  // list itself it returns to the Home briefing. Capture phase so we
  // read state *before* any open overlay's own Esc handler closes it — if one
  // is up, we bail and let it own the key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      )
        return;
      const s = useUi.getState();
      if (s.composer || s.commandOpen || s.settingsOpen || s.shortcutsOpen || s.picker) return;
      if (assistantOwnsEscape()) return; // the assistant's own Esc closes it first
      // Small popovers (e.g. the Priority picker) mark themselves and close on their own Esc.
      if (document.querySelector('[data-owns-escape]')) return;
      // The time zone dialog and the times calendar close on their own Esc.
      if (useZonePrompt.getState().questions || useTimesCalendarOpen.getState()) return;
      e.preventDefault();
      e.stopPropagation();
      if (s.multiSelected.length > 1) {
        s.clearMultiSelect(); // drop the multi-pick, keep the cursor row
        return;
      }
      if (s.selectedThreadId && !s.split) {
        s.selectThread(null); // back out of the open thread to the list
        return;
      }
      if (s.searchQuery) {
        s.setSearchQuery(''); // close the committed search, back to the list as it was
        return;
      }
      if (s.threadFilter) {
        s.setThreadFilter(null); // back out of the filtered list (Home's Needs reply) to the inbox
        return;
      }
      if (s.categoryFocus) {
        s.setCategoryFocus(null); // back out of the category drill-in to the inbox
        return;
      }
      s.setView('home');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  if (view === 'outbox') {
    return (
      <div className="h-full min-w-0 flex-1">
        <OutboxView />
      </div>
    );
  }

  if (!split) {
    // A multi-pick stays on the list so the picked rows remain visible.
    return selected && !multiPicking ? (
      <div className="flex h-full min-w-0 flex-1 flex-col">
        <button
          onClick={() => selectThread(null)}
          className="text-ink-muted hover:text-ink flex items-center gap-1.5 px-4 py-2 text-[12px]"
        >
          <ArrowLeft size={13} /> Back to list
        </button>
        <div className="min-h-0 flex-1">
          <ThreadView key={selected.id} thread={selected} />
        </div>
      </div>
    ) : (
      <div className="h-full min-w-0 flex-1">
        <ListPane threads={threads} />
      </div>
    );
  }

  return (
    <div className="flex h-full min-w-0 flex-1">
      <div className="border-hairline h-full w-[360px] shrink-0 border-r">
        <ListPane threads={threads} />
      </div>
      <div className="h-full min-w-0 flex-1">
        {selected ? <ThreadView key={selected.id} thread={selected} /> : <EmptyReadingPane />}
      </div>
    </div>
  );
}

function ThreadSchedulePicker() {
  const { picker, closePicker } = useUi(
    useShallow((s) => ({ picker: s.picker, closePicker: s.closePicker })),
  );
  if (!picker) return null;
  const { kind, thread } = picker;
  return (
    <SchedulePicker
      title={
        kind === 'snooze' ? `Snooze “${thread.subject || 'this email'}”` : 'Remind me about this'
      }
      icon={kind === 'snooze' ? 'snooze' : 'remind'}
      someday={kind === 'snooze'}
      notifyToggle={kind === 'snooze'}
      onClose={closePicker}
      onPick={(when, notify) => {
        closePicker();
        if (kind === 'snooze') {
          void api.command('task:enqueue', {
            type: 'snooze-thread',
            accountId: thread.accountId,
            threadId: thread.id,
            wakeAt: when,
            alert: notify,
          });
          toast(when === null ? 'Snoozed until someday' : `Snoozed — back ${fmtWake(when)}`);
        } else if (when !== null) {
          void api.command('task:enqueue', {
            type: 'set-reminder',
            accountId: thread.accountId,
            threadId: thread.id,
            remindAt: when,
          });
          toast(`Reminder set for ${fmtWake(when)}`);
        }
      }}
    />
  );
}

export default function App() {
  usePersistedUiPrefs();
  useTheme();
  useAccentColor();
  useHomeBaseline();
  useUserName();
  useIntroSeen();
  useIdleHome();
  // Notion Sprint-board polling lives app-level so the sidebar dot works
  // from any view.
  useEffect(() => wireKanban(), []);
  useEffect(() => {
    void useAiCards.getState().load();
  }, []);
  // Assistant stream channel + initial status probe, app-level.
  useEffect(() => wireAssistant(), []);
  // Calendar change-delta subscription + initial load, app-level.
  useEffect(() => wireCalendar(), []);
  // Account colours + theme for Uniox's own notification cards (drawn in main).
  useNotifyContext();
  // Clicking a notification lands on that email (or the calendar
  // for meeting alerts).
  useDelta((e) => {
    if (e.kind === 'open-thread') {
      const ui = useUi.getState();
      ui.setView('inbox');
      ui.selectThread(e.threadId);
      const accountId = e.accountId;
      if (e.reply && accountId) {
        void api.query('thread:messages', { threadId: e.threadId }).then((messages) => {
          const last = messages[messages.length - 1];
          if (last) {
            useUi.getState().openComposer({ mode: 'reply', accountId, replyTo: last, subject: last.subject });
          }
        });
      }
    } else if (e.kind === 'open-composer') {
      // The quick-reply widget handed its draft over to the full composer.
      const ui = useUi.getState();
      ui.setView('inbox');
      ui.selectThread(e.threadId);
      ui.openComposer(e.state);
    } else if (e.kind === 'open-inbox') {
      useUi.getState().setView('inbox');
    } else if (e.kind === 'open-calendar') {
      useUi.getState().setView('calendar');
    } else if (e.kind === 'compose') {
      composeFromMailto(e.draft);
    } else if (e.kind === 'send-draft') {
      // Sent from a popped-out composer: the countdown runs here, where the
      // inbox is, since that window has already closed.
      sendWithUndo(e.draft);
    } else if (e.kind === 'toast') {
      toast(e.message);
    }
  });
  // A mailto: link that launched the app (or reopened its window) was parked
  // in main until now; collecting it also tells main we're listening.
  useEffect(() => {
    void api.query('mailto:pending', undefined).then((draft) => {
      if (draft) composeFromMailto(draft);
    });
  }, []);
  const { accounts, loaded, refresh } = useAccounts();
  const { composer, view } = useUi(useShallow((s) => ({ composer: s.composer, view: s.view })));
  const searching = useUi((s) => !!s.searchQuery.trim());
  const addingAccount = useUi((s) => s.addingAccount);
  const setAddingAccount = useUi((s) => s.setAddingAccount);
  const introSeen = useUi((s) => s.introSeen);

  if (!loaded || introSeen === null) {
    return (
      <div className="text-ink-faint flex h-full items-center justify-center text-[13px]">
        Starting…
      </div>
    );
  }

  // First launch: play the intro once, then fall through to onboarding/app.
  if (introSeen === false) {
    return (
      <Intro
        onDone={() => {
          useUi.getState().setIntroSeen(true);
          void api.command('settings:set', { key: 'intro:seen', value: true });
        }}
      />
    );
  }

  if (accounts.length === 0 || addingAccount) {
    return (
      <Onboarding
        onAdded={() => {
          setAddingAccount(false);
          refresh();
        }}
        canDismiss={accounts.length > 0}
        onDismiss={() => setAddingAccount(false)}
      />
    );
  }

  return (
    <KeymapProvider>
      {/* The backdrop runs edge to edge: bars, list, and reading pane are
          transparent. On Home the day sun rises behind everything. */}
      {/* The mail rail is a glass pane flush with the window's left, top and
          bottom edges, over everything else; --rail-w is how much of the
          window it covers, so the bar and the views start after it. Home and
          Calendar tuck it away (it slides in over them), so they get 0. */}
      <div
        className="app-backdrop relative flex h-full flex-col"
        style={{ '--rail-w': `${railWidth(view)}px` } as React.CSSProperties}
      >
        {view === 'home' && !searching && <HomeSun />}
        <Sidebar onAddAccount={() => setAddingAccount(true)} />
        {view !== 'calendar' && <TopBar />}
        <div className="relative flex min-h-0 flex-1">
          <main
            style={{ paddingLeft: 'var(--rail-w, 0px)' }}
            className="flex h-full min-w-0 flex-1 flex-col transition-[padding] duration-[220ms] ease-[cubic-bezier(0.2,0,0,1)]"
          >
            {/* A search always needs somewhere to land: Home and Calendar
                render no thread list, so typing a query there used to run the
                search and show nothing. Clearing it (Esc) returns here. */}
            {searching ? (
              <MailView />
            ) : view === 'home' ? (
              <HomeView />
            ) : view === 'calendar' ? (
              <CalendarView onAddAccount={() => setAddingAccount(true)} />
            ) : (
              <MailView />
            )}
          </main>
        </div>
        {/* decorative corner orb; the composer (z-40) slides over it */}
        <OrbCorner />
        <AssistantModal />

        {/* A docked composer lives in the chat reading pane (ChatThreadView). */}
        {composer && !composer.docked && (
          <Composer
            key={`${composer.mode}-${composer.replyTo?.id ?? composer.draftMessage?.id ?? 'new'}`}
            state={composer}
          />
        )}
        <CommandCenter />
        <ShortcutsSheet />
        <GoToDateDialog />
        <AssistantPalette />
        <SettingsSheet />
        <ThreadSchedulePicker />
        <TimeZonePrompt />
        <AppToaster />
      </div>
    </KeymapProvider>
  );
}
