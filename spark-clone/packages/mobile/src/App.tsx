import { useEffect } from 'react';
import { SearchModal } from './components/SearchModal';
import { Spinner, Toast } from './components/ui';
import { useEdgeBack } from './lib/gestures';
import { useIdleHome } from './lib/idleHome';
import { go, useRoute } from './lib/router';
import { openSearch } from './lib/search';
import { useStore } from './lib/store';
import { useTheme } from './lib/theme';
import { Assistant } from './screens/Assistant';
import { CalendarScreen } from './screens/Calendar';
import { Composer } from './screens/Composer';
import { Home } from './screens/Home';
import { Inbox } from './screens/Inbox';
import { Notifications } from './screens/Notifications';
import { Settings } from './screens/Settings';
import { ThreadScreen } from './screens/Thread';
import { Welcome } from './screens/Welcome';

/** Screens the left-edge swipe leaves alone: Home is the root, the composer has its own drag. */
const NO_EDGE_BACK = new Set(['', 'home', 'welcome', 'auth', 'compose']);

/** Where back lands when the app opened straight onto this screen. */
function backFallback(at: string): string {
  if (at.startsWith('thread/')) return 'inbox';
  if (at.startsWith('settings/')) return 'settings';
  return 'home';
}

export function App() {
  const { ready, me, settings, online, queued, boot } = useStore();
  const route = useRoute();
  useTheme(settings);
  useIdleHome(ready && !!me);
  useEdgeBack((at) => NO_EDGE_BACK.has(at), backFallback);
  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    if (!ready) return;
    const at = route.path[0];
    if (!me && at !== 'welcome') go('welcome', true);
    if (me && (!at || at === 'welcome' || at === 'auth')) go('home', true);
    // Search is a modal now; an old #/search link opens it over Home.
    if (me && at === 'search') {
      const text = route.query.get('q') ?? '';
      go('home', true);
      openSearch({ text });
    }
  }, [ready, me, route.path, route.query]);

  if (!ready) {
    return (
      <div className="app" style={{ display: 'grid', placeItems: 'center' }}>
        <Spinner />
      </div>
    );
  }

  const [at, id] = route.path;
  let screen;
  if (!me) screen = <Welcome />;
  else
    switch (at) {
      case 'inbox':
        screen = <Inbox />;
        break;
      case 'thread':
        screen = id ? <ThreadScreen key={id} id={id} /> : <Inbox />;
        break;
      case 'compose':
        screen = (
          <>
            <Inbox />
            <Composer />
          </>
        );
        break;
      case 'assistant':
        screen = <Assistant />;
        break;
      case 'calendar':
        screen = <CalendarScreen />;
        break;
      case 'settings':
        screen = <Settings />;
        break;
      case 'notifications':
        screen = <Notifications />;
        break;
      default:
        screen = <Home />;
    }

  return (
    <div className="app">
      {screen}
      {!online && (
        <div className="offline-pill">Offline{queued ? ` · ${queued} waiting to send` : ''}</div>
      )}
      {me && <SearchModal />}
      <Toast />
    </div>
  );
}
