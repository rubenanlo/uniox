import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installNotificationOpen } from './lib/notificationOpen';
import { installScrollToTop } from './lib/scrollTop';
import './styles.css';

installScrollToTop();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
  installNotificationOpen();
}
