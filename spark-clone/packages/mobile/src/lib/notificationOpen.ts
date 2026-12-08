/**
 * Opening the email a tapped notification is about.
 *
 * The service worker (public/sw.js) leaves a note in the `uniox-open` cache
 * before it brings the app forward, and also posts a message to an open window.
 * iOS can drop the message to a suspended app, or start the app on its start
 * page instead of the URL, so the app reads the note too: at start, and each
 * time it comes back to the front.
 */
const BOX = 'uniox-open';
const KEY = './__open';
/** A note older than this is from a tap we already missed; ignore it. */
const FRESH_MS = 5 * 60_000;

let lastOpenAt = 0;

/** True for a few seconds after a notification tap opened a screen. */
export function justOpenedFromNotification(): boolean {
  return Date.now() - lastOpenAt < 10_000;
}

/** Whether a notification tap is waiting to be opened (the note is still there). */
export async function notificationOpenPending(): Promise<boolean> {
  try {
    const box = await caches.open(BOX);
    const res = await box.match(KEY);
    if (!res) return false;
    const { at } = (await res.clone().json()) as { at?: number };
    return !!at && Date.now() - at < FRESH_MS;
  } catch {
    return false;
  }
}

function openUrl(url: string): void {
  lastOpenAt = Date.now();
  const hash = url.replace(/^[^#]*/, '');
  if (hash && location.hash !== hash) location.hash = hash;
}

async function takeNote(): Promise<void> {
  try {
    const box = await caches.open(BOX);
    const res = await box.match(KEY);
    if (!res) return;
    const { url, at } = (await res.json()) as { url?: string; at?: number };
    const fresh = !!url && !!at && Date.now() - at < FRESH_MS;
    // Claim the tap before the note goes, so the idle check never sees neither.
    if (fresh) lastOpenAt = Date.now();
    await box.delete(KEY);
    if (fresh) openUrl(url);
  } catch {
    /* no note */
  }
}

export function installNotificationOpen(): void {
  navigator.serviceWorker.addEventListener(
    'message',
    (e: MessageEvent<{ type?: string; url?: string }>) => {
      if (e.data?.type === 'open' && e.data.url) {
        openUrl(e.data.url);
        void takeNote();
      }
    },
  );
  void takeNote();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void takeNote();
  });
  window.addEventListener('focus', () => void takeNote());
  window.addEventListener('pageshow', () => void takeNote());
}
