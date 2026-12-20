import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CrashBoundary, reportCrash } from './components/CrashScreen';
import { installNotificationOpen } from './lib/notificationOpen';
import { installScrollToTop } from './lib/scrollTop';
import './styles.css';

installScrollToTop();

// Errors outside rendering (event handlers, timers, promises) reach the server log too.
window.addEventListener('error', (e) => reportCrash(e.message, (e.error as Error | undefined)?.stack));
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason as Error | undefined;
  reportCrash(`unhandled: ${r?.message ?? String(e.reason)}`, r?.stack);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CrashBoundary>
      <App />
    </CrashBoundary>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
  installNotificationOpen();
}
