import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  Notification,
  powerMonitor,
  protocol,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from 'electron';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { basename, join, normalize, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_NOTIFY_SOUND,
  DEFAULT_ISLAND_STYLE,
  DEFAULT_NOTIFY_STYLE,
  DEFAULT_SCHEDULING,
  GMAIL_ENDPOINTS,
  ISLAND_STYLE_KEY,
  ISLAND_GLASS_CLEAR_KEY,
  islandGlassFrost,
  ISLAND_DISPLAY_KEY,
  DEFAULT_ISLAND_DISPLAY,
  NOTIFY_SOUNDS,
  parseMailto,
  type Account,
  type AccountConfig,
  type AiMessage,
  type ComposerState,
  type ComposerWindowState,
  type DeltaEvent,
  type GlassRect,
  type IslandStyle,
  type IslandDisplay,
  type MailtoDraft,
  type NotifyContext,
  type NotifyPayload,
  type NotifySound,
  type NotifyStyle,
  type OutgoingDraft,
  type QuickReplyMode,
  type QuickReplyView,
  type SchedulingPresets,
  type Task,
} from '@app/shared';
import { clipboardFiles } from './clipboard-files';
import { AiService } from './ai';
import { CredentialStore } from './credentials';
import { DeltaCoalescer } from './delta-coalescer';
import { authorizeGoogle, defaultGoogleClient, revokeGoogleToken } from './google-auth';
import { CloudSync } from './cloud-sync';

// Ships with the build when .env provides MAIN_VITE_GOOGLE_CLIENT_ID/_SECRET;
// null keeps the paste-your-own-client onboarding.
const builtInGoogleClient = defaultGoogleClient({
  MAIN_VITE_GOOGLE_CLIENT_ID: import.meta.env.MAIN_VITE_GOOGLE_CLIENT_ID,
  MAIN_VITE_GOOGLE_CLIENT_SECRET: import.meta.env.MAIN_VITE_GOOGLE_CLIENT_SECRET,
});
import {
  fetchBoard,
  fetchPageBlocks,
  fetchPageStatus,
  setPageStatus,
  validateToken,
} from './notion';
import { fireTaskRoutine, validRoutineToken, validRoutineUrl } from './claude-routine';
import { authorizeNotion } from './notion-auth';
import { printHtml } from './print';
import { SyncBridge } from './sync-bridge';
import { NotifyOverlay } from './notify/overlay';
import type { CardAction } from './notify/card';
import { nativeEntry } from './notify/native';
import { QuickReplyWindow } from './quick-reply/window';
import { markUnioxWanted } from './mac-activation';
import { startActivationTrace, trace, traceWindow } from './debug-activation';

/** Opens the quick-reply notification list from any app. */
const QUICK_REPLY_SHORTCUT = 'Alt+CommandOrControl+N';

// Only an unpackaged build may load a dev-server URL: a packaged app must never
// trust ELECTRON_RENDERER_URL from the environment (it would grant a remote page
// the preload API and pass validSender).
const isDev = !app.isPackaged && !!process.env['ELECTRON_RENDERER_URL'];

// safeStorage derives its OS-keychain encryption key from the app name, so a
// rebrand (the package.json `name` / productName) silently orphans every
// previously-encrypted credential — the app can no longer decrypt its own
// credentials.json and all accounts fail to connect ("no sync engine"). Pin a
// stable internal identity, decoupled from branding, so the keychain key never
// moves. Must run before app ready and before any safeStorage use. It also
// keeps the dev profile path stable (…/Application Support/spark-clone).
app.setName('spark-clone');

// e2e harness isolation
if (process.env['SPARKCLONE_USER_DATA']) {
  app.setPath('userData', process.env['SPARKCLONE_USER_DATA']);
} else if (app.isPackaged) {
  // Packaged app must not reuse the dev profile (…/Application Support/spark-clone).
  app.setPath('userData', join(app.getPath('appData'), 'com.sparkclone.mail'));
}

// One instance per profile: a second one would fork its own sync process on the
// same mail.db / credentials.json (SQLITE_BUSY, duplicate sends, lost writes).
const isPrimaryInstance = app.requestSingleInstanceLock();
if (!isPrimaryInstance) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    // Windows/Linux hand a clicked mailto: link to a fresh process; it lands here.
    const mailto = argv.find((a) => /^mailto:/i.test(a));
    if (mailto) return openMailto(mailto);
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

// macOS delivers mailto: links (browser, Finder, other apps) as open-url —
// including the one that cold-launched the app, which fires before ready, so
// the listener must be registered at module load.
app.on('open-url', (event, url) => {
  event.preventDefault();
  openMailto(url);
});

/** A mailto: link that arrived before the renderer was listening for it. */
let pendingMailto: MailtoDraft | null = null;
/** True once the loaded renderer has asked for pendingMailto (it now hears deltas). */
let rendererListening = false;
let cloudSync: CloudSync | null = null;

/** Open a composer for a mailto: link, launching/focusing the window as needed. */
function openMailto(url: string): void {
  const draft = parseMailto(url);
  if (!draft) return;
  if (mainWindow && rendererListening) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('delta', { kind: 'compose', draft });
    return;
  }
  // Cold start, or the window was closed (macOS keeps running in the dock):
  // park it; the renderer collects it with `mailto:pending` once it mounts.
  pendingMailto = draft;
  if (app.isReady() && !mainWindow) createWindow();
}

/** Electron's default-protocol-client calls need the script path when unpackaged. */
function protocolClientArgs(): [string?, string[]?] {
  return app.isPackaged || !process.argv[1] ? [] : [process.execPath, [resolve(process.argv[1])]];
}

ipcMain.on('app-meta', (event) => {
  event.returnValue = { isPackaged: app.isPackaged };
});

// app:// must be registered before app ready.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, stream: true } },
]);

let mainWindow: BrowserWindow | null = null;
let bridge: SyncBridge | null = null;
let credentials: CredentialStore | null = null;
let ai: AiService | null = null;
let attachmentsRoot = '';

/** Join `rel` under `root`, or null if it escapes it (incl. sibling dirs like `attachments-old`). */
function containedPath(root: string, rel: string): string | null {
  const base = normalize(root);
  const full = normalize(join(base, rel));
  return full.startsWith(base.endsWith(sep) ? base : base + sep) ? full : null;
}

/** Attachment paths from the renderer are relative; keep them under the root. */
function resolveAttachmentPath(localPath: string): string | null {
  if (!attachmentsRoot || typeof localPath !== 'string') return null;
  const full = containedPath(attachmentsRoot, localPath);
  return full && existsSync(full) ? full : null;
}

/** Strip path parts and characters Windows/macOS refuse in a filename. */
function safeSaveName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return basename(String(name ?? '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'attachment';
}

/** File types that "open" by executing; never hand these to the OS opener from a preview click. */
const EXECUTABLE_EXT =
  /\.(exe|bat|cmd|com|scr|msi|msp|ps1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|lnk|reg|jar|desktop|sh|run|appimage|app|command)$/i;

const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function openExternalGated(rawUrl: string): void {
  try {
    const url = new URL(rawUrl);
    // A mailto: link inside an email composes here rather than bouncing out to
    // whichever app the OS has as its mail handler.
    if (url.protocol === 'mailto:') return openMailto(rawUrl);
    if (EXTERNAL_PROTOCOLS.has(url.protocol)) void shell.openExternal(url.toString());
  } catch {
    /* invalid URL: drop */
  }
}

/** Reject IPC from anything that is not our own renderer frame. */
function validSender(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? '';
  if (isDev) return url.startsWith(process.env['ELECTRON_RENDERER_URL']!);
  return url.startsWith('app://') || url.startsWith('file://');
}

/**
 * Like the default menu, but without Edit ▸ Undo/Redo: their ⌘Z / ⇧⌘Z
 * accelerators are consumed at the menu level and never reach the renderer,
 * which needs them for triage undo (and the composer's own editor history).
 * Text fields keep native undo — Chromium handles ⌘Z itself once the key
 * event is delivered to the page.
 */
function buildMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' } as const] : []),
    { role: 'fileMenu' },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          // The focused window: a popped-out composer needs ⌘Z in its editor.
          click: () =>
            (BrowserWindow.getFocusedWindow() ?? mainWindow)?.webContents.send('triage:undo'),
        },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
      ],
    },
    {
      // The stock viewMenu binds ⌘R to a page reload, which would wipe UI
      // state; ⌘R refreshes mail and calendar instead (⇧⌘R still reloads).
      label: 'View',
      submenu: [
        {
          label: 'Refresh Mail && Calendar',
          accelerator: 'CmdOrCtrl+R',
          click: () => mainWindow?.webContents.send('app:refresh'),
        },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** App icon: build/icon.png in dev, bundled icon in packaged builds. */
function resolveIconPath(): string | undefined {
  const candidates = [
    join(app.getAppPath(), 'build/icon.png'),
    join(process.resourcesPath, 'icon.png'),
  ];
  return candidates.find((p) => existsSync(p));
}

function applyAppIcon(): void {
  const path = resolveIconPath();
  if (!path) return;
  const image = nativeImage.createFromPath(path);
  if (image.isEmpty()) return;
  if (process.platform === 'darwin') app.dock?.setIcon(image);
}

const RENDERER_PREFS = {
  preload: join(__dirname, '../preload/index.js'),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  spellcheck: true,
} as const;

/** Links leave the app through openExternalGated; the window itself never navigates. */
function guardNavigation(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalGated(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const current = win.isDestroyed() ? '' : win.webContents.getURL();
    if (url !== current) {
      event.preventDefault();
      openExternalGated(url);
    }
  });
}

/** Load the renderer; `hash` picks a standalone surface (e.g. `composer`). */
function loadRenderer(win: BrowserWindow, hash?: string): void {
  if (isDev) {
    const url = process.env['ELECTRON_RENDERER_URL']!;
    void win.loadURL(hash ? `${url}#${hash}` : url);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined);
  }
}

/** Popped-out composer windows and the draft each opens with, by webContents id. */
const composerWindows = new Map<number, ComposerWindowState>();

/**
 * A composer in its own window, so the inbox stays free to browse while a
 * reply is half-written. It loads the same renderer (`#composer`), which asks
 * for its draft with `composer:window-state`. Opens a little off-center over the
 * window it came from, so the inbox still shows beside it.
 */
function openComposerWindow(popped: ComposerWindowState, from: BrowserWindow | null): void {
  const icon = resolveIconPath();
  const width = 760;
  const height = 720;
  const anchor = from && !from.isDestroyed() ? from.getBounds() : null;
  const win = new BrowserWindow({
    width,
    height,
    minWidth: 480,
    minHeight: 360,
    ...(anchor
      ? {
          x: Math.round(anchor.x + (anchor.width - width) / 2 + 40),
          y: Math.round(anchor.y + Math.max(0, (anchor.height - height) / 2) + 24),
        }
      : {}),
    title: composerTitle(popped),
    ...(icon ? { icon } : {}),
    show: false,
    // Matches --color-surface, so nothing flashes before the page paints.
    backgroundColor: windowLooksDark(popped.theme) ? '#1e1e21' : '#ffffff',
    titleBarStyle: process.platform === 'darwin' ? 'hidden' : 'default',
    // centered in the composer header (py-2.5 + 20px row)
    trafficLightPosition: { x: 16, y: 13 },
    webPreferences: RENDERER_PREFS,
  });
  const id = win.webContents.id;
  composerWindows.set(id, popped);
  win.on('closed', () => composerWindows.delete(id));
  win.once('ready-to-show', () => win.show());
  guardNavigation(win);
  loadRenderer(win, 'composer');
}

function composerTitle({ state }: ComposerWindowState): string {
  const subject = state.restore?.subject.trim() || state.subject?.trim();
  const kind =
    state.mode === 'new'
      ? 'New email'
      : state.mode === 'forward'
        ? 'Forward'
        : state.mode === 'edit-draft'
          ? 'Edit draft'
          : 'Reply';
  return subject ? `${kind} — ${subject}` : kind;
}

function windowLooksDark(theme: ComposerWindowState['theme']): boolean {
  return theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors);
}

/**
 * Run a popped-out composer's send in the main window, which shows the Undo
 * Send toast; with no main window listening, send straight away.
 */
function sendFromComposerWindow(draft: OutgoingDraft): Promise<unknown> | void {
  if (mainWindow && rendererListening) {
    mainWindow.webContents.send('delta', { kind: 'send-draft', draft });
    return;
  }
  return bridge!.enqueueTask({ type: 'send-draft', draft });
}

function createWindow(): void {
  const icon = resolveIconPath();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 720,
    minHeight: 480,
    title: 'Uniox',
    ...(icon ? { icon } : {}),
    titleBarStyle: process.platform === 'darwin' ? 'hidden' : 'default',
    // center the traffic lights in the 44px title bar (TopBar h-11)
    trafficLightPosition: { x: 16, y: 16 },
    show: false,
    webPreferences: RENDERER_PREFS,
  });
  traceWindow(mainWindow, 'main');
  // Open filling the screen's usable area (macOS "Fill"), not native full
  // screen, which would move the app to its own Space. Maximizing before the
  // first show avoids a visible jump from the default size.
  const win = mainWindow;
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });

  guardNavigation(mainWindow);
  loadRenderer(mainWindow);
  // A reload (or the first load) remounts the renderer; until it asks for
  // `mailto:pending` again, links must be parked rather than sent. Only a
  // main-frame document navigation counts: did-start-loading also fires for
  // every email body's srcdoc iframe, which would park links forever.
  mainWindow.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) rendererListening = false;
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    rendererListening = false;
    // Elsewhere the app quits with its last window; a parked overlay mustn't keep it alive.
    if (process.platform !== 'darwin') {
      overlay?.destroy();
      quickReply?.destroy();
    }
  });
}

/** The user's chosen new-mail sound (Settings → Notifications). Cached so a
 *  burst of notifications doesn't do a settings round-trip each; invalidated
 *  when the setting is written. */
let notifySoundCache: NotifySound | null = null;
async function notifySound(): Promise<NotifySound> {
  if (notifySoundCache) return notifySoundCache;
  try {
    const v = (await bridge?.query('settings:get', { key: 'notificationSound' })) as string | null;
    if (v === 'None' || (NOTIFY_SOUNDS as readonly string[]).includes(v ?? '')) {
      notifySoundCache = v as NotifySound;
      return notifySoundCache;
    }
  } catch {
    /* fall through to default */
  }
  return DEFAULT_NOTIFY_SOUND;
}

/**
 * macOS refuses UNUserNotificationCenter registration for unsigned builds
 * (UNErrorDomain 1) — the dev Electron binary and unsigned local packages
 * never even appear in System Settings → Notifications. Fall back to an
 * osascript banner so new-mail alerts still show; it can't click-through
 * to the thread, but the sync → notify path stays testable in development.
 */
function osascriptNotify(title: string, body: string, sound: NotifySound): void {
  if (process.platform !== 'darwin') return;
  const esc = (s: string) => s.replace(/[\\"]/g, '\\$&').replace(/\r?\n/g, ' ');
  // Unlike the native path, `display notification` is silent unless a sound
  // name is given explicitly.
  const chime = sound === 'None' ? '' : ` sound name "${sound}"`;
  execFile('osascript', [
    '-e',
    `display notification "${esc(body)}" with title "${esc(title)}"${chime}`,
  ]);
}

/** Hold shown notifications so they aren't garbage-collected before a click lands. */
const liveNotifications = new Set<Notification>();

/** Settings → Notifications → Style. Cached like the sound; invalidated on write. */
let notifyStyleCache: NotifyStyle | null = null;
async function notifyStyle(): Promise<NotifyStyle> {
  if (notifyStyleCache) return notifyStyleCache;
  try {
    const v = (await bridge?.query('settings:get', { key: 'notificationStyle' })) as string | null;
    if (v === 'uniox' || v === 'system') return (notifyStyleCache = v);
  } catch {
    /* fall through to default */
  }
  return DEFAULT_NOTIFY_STYLE;
}

/** Uniox's own notification cards; the window is created on first use. */
let overlay: NotifyOverlay | null = null;
function notifyOverlay(): NotifyOverlay {
  overlay ??= new NotifyOverlay({
    preload: join(__dirname, '../preload/notify.js'),
    onAction: (payload, action) => void onNotifyAction(payload, action),
    busy: () => !!quickReply?.isOpen,
  });
  overlay.setIsland(islandStyle);
  overlay.setFrost(islandFrost);
  return overlay;
}

let quickReply: QuickReplyWindow | null = null;
/** Settings key for the emails kept in the ⌥⌘N list (K), so they survive a restart. */
const QUICK_REPLY_KEPT_KEY = 'quickReplyKept';
function quickReplyWin(): QuickReplyWindow {
  quickReply ??= new QuickReplyWindow({
    webPreferences: RENDERER_PREFS,
    load: loadRenderer,
    guard: guardNavigation,
    saveKept: (items) => void bridge?.query('settings:set', { key: QUICK_REPLY_KEPT_KEY, value: items }).catch(() => {}),
  });
  quickReply.setIsland(islandStyle, appDark);
  quickReply.setDisplay(islandDisplay);
  quickReply.setGlassClear(islandFrost === 0);
  return quickReply;
}

/** Settings → Appearance → Island style, and the app's light/dark (from the main window) for the blur. */
let islandStyle: IslandStyle = DEFAULT_ISLAND_STYLE;
/** Settings → Appearance → Island display: the pointer's screen or the primary one. */
let islandDisplay: IslandDisplay = DEFAULT_ISLAND_DISPLAY;
function setIslandDisplay(value: unknown): void {
  islandDisplay = value === 'primary' ? 'primary' : 'pointer';
  quickReply?.setDisplay(islandDisplay);
}
let appDark = nativeTheme.shouldUseDarkColors;
function setIslandStyle(value: unknown): void {
  islandStyle = value === 'frosted' ? 'frosted' : 'glass';
  applyIsland();
}
/** Settings → Appearance → Transparency behind, as a frost share for the toasts (the ⌥⌘N page reads it itself). */
let islandFrost = 0;
function setIslandClear(value: unknown): void {
  islandFrost = islandGlassFrost(value);
  overlay?.setFrost(islandFrost);
  quickReply?.setGlassClear(islandFrost === 0);
}
function applyIsland(): void {
  quickReply?.setIsland(islandStyle, appDark);
  overlay?.setIsland(islandStyle);
  overlay?.setFrost(islandFrost);
}

/** A page's report of its glass panels: a short list of finite numbers, nothing else. */
function glassRects(args: unknown): GlassRect[] {
  const rects = (args as { rects?: unknown } | null)?.rects;
  if (!Array.isArray(rects)) return [];
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  return rects
    .slice(0, 8)
    .map((r) => ({ x: num(r?.x), y: num(r?.y), width: num(r?.width), height: num(r?.height), radius: num(r?.radius) }))
    .filter((r) => Object.values(r).every((v) => !Number.isNaN(v)));
}

function focusMain(): void {
  trace('focusMain');
  markUnioxWanted();
  if (!mainWindow) createWindow();
  mainWindow?.show();
  mainWindow?.focus();
}

/** Play a macOS system sound; the native banner does this itself, our cards don't. */
function playSound(sound: NotifySound): void {
  if (sound === 'None' || process.platform !== 'darwin') return;
  if (!(NOTIFY_SOUNDS as readonly string[]).includes(sound)) return;
  execFile('afplay', [`/System/Library/Sounds/${sound}.aiff`]);
}

const SNOOZE_MEETING_MS = 5 * 60_000;

async function onNotifyAction(p: NotifyPayload | null, action: CardAction): Promise<void> {
  const send = (e: DeltaEvent) => mainWindow?.webContents.send('delta', e);
  switch (action) {
    case 'inbox':
      focusMain();
      send({ kind: 'open-inbox' });
      return;
    case 'open':
    case 'reply':
      // A new email opens in the quick-reply widget over whatever app is in front.
      if (p?.threadId && p.category !== 'event') {
        quickReplyWin().open('reply', p);
        return;
      }
      focusMain();
      if (p?.threadId) {
        send({ kind: 'open-thread', threadId: p.threadId, accountId: p.accountId, reply: action === 'reply' });
      } else if (p?.category === 'event') send({ kind: 'open-calendar' });
      return;
    case 'join':
      if (p?.meetingUrl) openExternalGated(p.meetingUrl);
      return;
    case 'snooze':
      if (p) setTimeout(() => void notifyOverlay().show(p), SNOOZE_MEETING_MS);
      return;
  }
  if (!p?.accountId || !p.threadId || !bridge) return;
  if (action === 'archive') {
    await bridge.enqueueTask({ type: 'move-thread', accountId: p.accountId, threadId: p.threadId, toRole: 'archive' });
  } else if (action === 'read' && p.messageId) {
    await bridge.enqueueTask({ type: 'set-seen', accountId: p.accountId, messageIds: [p.messageId], seen: true });
  } else if (action === 'later') {
    const stored = (await bridge.query('settings:get', { key: 'scheduling' }).catch(() => null)) as
      | Partial<SchedulingPresets>
      | null;
    const hours = stored?.laterTodayHours ?? DEFAULT_SCHEDULING.laterTodayHours;
    await bridge.enqueueTask({
      type: 'snooze-thread',
      accountId: p.accountId,
      threadId: p.threadId,
      wakeAt: Date.now() + hours * 3_600_000,
      alert: true,
    });
  }
}

/** Entries kept alive for clicks from Notification Center; the oldest beyond this are let go. */
const LIVE_NOTIFICATIONS_MAX = 100;

/**
 * The macOS notification for a Uniox notification, so it is listed in
 * Notification Center: sender, subject and preview, an inline Reply (sent from
 * the quick-reply widget, with its Undo), Mark read and Done; Join and Snooze
 * for meetings. Clicking it opens quick reply, like the toast.
 *
 * Only style "macOS" uses it (banner with sound, listed in Notification
 * Center). Style "Uniox" never posts to macOS; see broadcastDelta.
 */
function showNativeNotification(event: NotifyPayload, sound: NotifySound): void {
  if (!Notification.isSupported()) return;
  const entry = nativeEntry(event);
  const n = new Notification({
    title: entry.title,
    ...(entry.subtitle ? { subtitle: entry.subtitle } : {}),
    body: entry.body,
    silent: sound === 'None',
    ...(sound !== 'None' ? { sound } : {}),
    actions: entry.actions.map((a) => ({ type: 'button' as const, text: a.text })),
    hasReply: entry.hasReply,
    ...(entry.replyPlaceholder ? { replyPlaceholder: entry.replyPlaceholder } : {}),
  });
  const release = () => liveNotifications.delete(n);
  liveNotifications.add(n);
  if (liveNotifications.size > LIVE_NOTIFICATIONS_MAX) {
    liveNotifications.delete(liveNotifications.values().next().value!);
  }
  n.on('close', release);
  n.on('click', () => {
    release();
    void onNotifyAction(event, 'open');
  });
  // Electron passes the index directly on older versions and a details object on newer ones.
  n.on('action', (_e, detail: unknown) => {
    release();
    const index = typeof detail === 'number' ? detail : (detail as { actionIndex?: number } | null)?.actionIndex;
    const action = index != null ? entry.actions[index]?.action : undefined;
    if (action) void onNotifyAction(event, action);
  });
  n.on('reply', (_e, detail: unknown) => {
    release();
    const text = typeof detail === 'string' ? detail : (detail as { reply?: string } | null)?.reply;
    if (event.threadId && text?.trim()) quickReplyWin().open('reply', event, { send: text.trim() });
  });
  n.on('failed', () => {
    release();
    osascriptNotify(event.title, event.body, sound);
  });
  n.show();
}

const deltaCoalescer = new DeltaCoalescer((e) => {
  mainWindow?.webContents.send('delta', e);
  quickReply?.forward(e);
});

function broadcastDelta(event: DeltaEvent): void {
  deltaCoalescer.push(event);
  if (event.kind !== 'notify') return;
  // Every notification is kept for the ⌥⌘N list, even the ones that stay quiet below.
  quickReplyWin().record(event);
  // Mail notifications stay quiet while the app is focused (you're looking at
  // the inbox); meeting alerts always show — being in the app is exactly when
  // you need the 10-minute nudge.
  trace('notify:received', { category: event.category, focusedSkip: !!BrowserWindow.getFocusedWindow() });
  if (event.category !== 'event' && BrowserWindow.getFocusedWindow()) return;
  void (async () => {
    const [sound, style] = await Promise.all([notifySound(), notifyStyle()]);
    if (style === 'system') return showNativeNotification(event, sound);
    // Uniox style shows only the island toast. No macOS copy: macOS can't draw
    // our cards in Notification Center, and a "silent" Notification still gets
    // a banner, so posting one doubled every alert. The ⌥⌘N list is the history.
    playSound(sound);
    try {
      await notifyOverlay().show(event);
    } catch (err) {
      console.error('[main] notification overlay failed', err);
    }
  })();
}

function registerAppProtocol(attachmentsDir: string): void {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    if (url.hostname !== 'attachments') return new Response('not found', { status: 404 });
    let rel: string;
    try {
      rel = decodeURIComponent(url.pathname).replace(/^\//, '');
    } catch {
      return new Response('bad path', { status: 400 });
    }
    const full = containedPath(attachmentsDir, rel);
    if (!full) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(full).toString());
  });
}

const SIGNATURE_IMAGE_MAX = 2 * 1024 * 1024;

/** A remote signature image as a data: URL (http(s) only, images only, ≤ 2 MB). */
async function fetchSignatureImage(url: string): Promise<{ ok: boolean; dataUri?: string; error?: string }> {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return { ok: false, error: 'bad url' };
  try {
    const res = await net.fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!/^image\/(png|jpe?g|gif|webp|bmp|svg\+xml)$/.test(type)) return { ok: false, error: 'not an image' };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > SIGNATURE_IMAGE_MAX) return { ok: false, error: 'image too large' };
    return { ok: true, dataUri: `data:${type};base64,${buf.toString('base64')}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function registerIpc(): void {
  ipcMain.handle('query', (event, channel: string, args: unknown) => {
    if (!validSender(event)) throw new Error('invalid sender');
    if (typeof channel !== 'string' || channel.includes('account:')) throw new Error('bad channel');
    // notion:* lives in the main process (network + credential store), not sync.
    if (channel === 'notion:status') {
      return {
        configured: !!credentials!.getNotionToken(),
        hasClient: !!credentials!.getNotionClient(),
      };
    }
    if (channel === 'notion:board') {
      const token = credentials!.getNotionToken();
      return token ? fetchBoard(token) : null;
    }
    if (channel === 'notion:page') {
      const token = credentials!.getNotionToken();
      const { pageId } = args as { pageId: string };
      return token && /^[0-9a-f-]{32,36}$/i.test(pageId) ? fetchPageBlocks(token, pageId) : [];
    }
    if (channel === 'claude-routine:status') {
      return {
        url: credentials!.getRoutineUrl(),
        tokenSet: !!credentials!.getRoutineToken(),
      };
    }
    if (channel === 'ai:status') {
      return ai!.status();
    }
    if (channel === 'mailto:pending') {
      rendererListening = true;
      const draft = pendingMailto;
      pendingMailto = null;
      return draft;
    }
    if (channel === 'quick-reply:state') {
      return quickReplyWin().state();
    }
    if (channel === 'clipboard:files') {
      return clipboardFiles();
    }
    if (channel === 'composer:window-state') {
      return composerWindows.get(event.sender.id) ?? null;
    }
    if (channel === 'cloud:status') {
      return cloudSync?.getStatus() ?? { enabled: false };
    }
    if (channel === 'mailto:is-default') {
      return app.isDefaultProtocolClient('mailto', ...protocolClientArgs());
    }
    return bridge!.query(channel, args);
  });

  ipcMain.handle('command', async (event, channel: string, args: unknown) => {
    if (!validSender(event)) throw new Error('invalid sender');
    const settingKey = channel === 'settings:set' ? (args as { key?: string } | null)?.key : undefined;
    if (settingKey === 'notificationSound') notifySoundCache = null;
    if (settingKey === 'notificationStyle') notifyStyleCache = null;
    if (settingKey === 'ui-prefs') cloudSync?.prefsChanged();
    if (settingKey === ISLAND_STYLE_KEY) setIslandStyle((args as { value?: unknown }).value);
    if (settingKey === ISLAND_DISPLAY_KEY) setIslandDisplay((args as { value?: unknown }).value);
    if (settingKey === ISLAND_GLASS_CLEAR_KEY) setIslandClear((args as { value?: unknown }).value);
    switch (channel) {
      case 'cloud:set': {
        if (!cloudSync) return { enabled: false, error: 'Not ready yet, try again in a moment.' };
        return (args as { enabled: boolean }).enabled ? cloudSync.enable() : cloudSync.disable();
      }
      case 'mailto:make-default': {
        // macOS: needs the CFBundleURLTypes entry electron-builder writes
        // (`protocols` in electron-builder.yml); Launch Services may then ask
        // the user to confirm the change.
        const ok = app.setAsDefaultProtocolClient('mailto', ...protocolClientArgs());
        return ok
          ? { ok: true }
          : { ok: false, error: 'The system did not accept Uniox as the mail app' };
      }
      case 'composer:pop-out': {
        openComposerWindow(args as ComposerWindowState, BrowserWindow.fromWebContents(event.sender));
        return { ok: true };
      }
      case 'composer:send': {
        await sendFromComposerWindow((args as { draft: OutgoingDraft }).draft);
        return { ok: true };
      }
      case 'composer:notice': {
        const { message } = args as { message: string };
        if (mainWindow && rendererListening) {
          mainWindow.webContents.send('delta', { kind: 'toast', message });
        }
        return { ok: true };
      }
      case 'quick-reply:show': {
        const { mode, currentId, item } = args as { mode: QuickReplyMode; currentId?: string | null; item?: NotifyPayload };
        quickReplyWin().open(mode, item ?? currentId ?? null);
        return { ok: true };
      }
      case 'quick-reply:keep': {
        const a = args as { id: string; keep: boolean } | { item: NotifyPayload; keep: boolean };
        const id = quickReplyWin().keep('id' in a ? { id: a.id } : { item: a.item }, !!a.keep);
        return { ok: !!id, id };
      }
      case 'quick-reply:close':
        quickReply?.close({ returnFocus: (args as { returnFocus?: boolean } | undefined)?.returnFocus !== false });
        return { ok: true };
      case 'quick-reply:view':
        quickReply?.setView((args as { view: QuickReplyView }).view === 'unread' ? 'unread' : 'inbox');
        return { ok: true };
      case 'quick-reply:glass':
        if (quickReply?.owns(event.sender)) quickReply.glass(glassRects(args));
        return { ok: true };
      case 'quick-reply:dismiss':
        quickReply?.dismiss((args as { id: string }).id);
        return { ok: true };
      case 'quick-reply:open-in-app': {
        const { threadId, accountId, composer } = args as {
          threadId: string;
          accountId?: string;
          composer?: ComposerState;
        };
        quickReply?.close();
        focusMain();
        mainWindow?.webContents.send(
          'delta',
          (composer
            ? { kind: 'open-composer', threadId, state: composer }
            : { kind: 'open-thread', threadId, accountId }) satisfies DeltaEvent,
        );
        return { ok: true };
      }
      case 'ai:config':
        return ai!.config(args as { key?: string; model?: string });
      case 'ai:chat': {
        const params = args as { id: string; messages: AiMessage[]; system?: string };
        // Tokens stream back out-of-band on the `ai:chunk` push channel. If the
        // window goes away mid-turn, abort instead of streaming (and billing)
        // into the void.
        event.sender.once('destroyed', () => ai?.stop(params.id));
        return ai!.chat(params, (chunk) => {
          if (!event.sender.isDestroyed()) event.sender.send('ai:chunk', chunk);
        });
      }
      case 'ai:stop':
        return ai!.stop((args as { id: string }).id);
      case 'task:enqueue':
        return bridge!.enqueueTask(args as Task);
      case 'account:test':
        return bridge!.query('account:test', args);
      case 'account:add': {
        const { config, password } = args as { config: AccountConfig; password: string };
        const result = (await bridge!.query('account:add', { config, password })) as
          | { ok: true; accountId: string }
          | { ok: false; error: string };
        if (result.ok) credentials!.set(result.accountId, password);
        return result;
      }
      case 'account:google-status': {
        // Built-in wins over a saved client, so report builtIn whenever it exists.
        const saved = !!credentials!.getGoogleClient();
        return { hasClient: saved || !!builtInGoogleClient, builtIn: !!builtInGoogleClient };
      }
      case 'account:reconnect-google': {
        // Re-consent for an existing account: refreshes the granted scopes
        // (mail + calendar) and, for app-password Gmail accounts, upgrades the
        // auth scheme to OAuth without touching any synced data.
        const { accountId } = args as { accountId: string };
        const accounts = (await bridge!.query('accounts:list', undefined)) as Account[];
        const account = accounts.find((a) => a.id === accountId);
        if (!account) return { ok: false, error: 'Account not found.' };
        const record = credentials!.getRecord(accountId);
        const client =
          record?.type === 'oauth-google'
            ? { clientId: record.clientId, clientSecret: record.clientSecret }
            : (builtInGoogleClient ?? credentials!.getGoogleClient());
        if (!client) {
          return { ok: false, error: 'No Google OAuth client available — add one in onboarding first.' };
        }
        try {
          const tokens = await authorizeGoogle(client);
          if (tokens.email.toLowerCase() !== account.email.toLowerCase()) {
            return {
              ok: false,
              error: `You signed in as ${tokens.email} — sign in as ${account.email} instead.`,
            };
          }
          credentials!.setRecord(accountId, {
            type: 'oauth-google',
            clientId: client.clientId,
            clientSecret: client.clientSecret,
            refreshToken: tokens.refreshToken,
          });
          bridge!.primeToken(accountId, tokens.accessToken, tokens.expiresAt);
          if (account.authType !== 'oauth-google') {
            await bridge!.query('account:set-auth-type', { accountId, authType: 'oauth-google' });
          }
          // Scope verification: a calendarList that answers proves the grant took.
          const check = await fetch(
            'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250&fields=items(id)',
            { headers: { Authorization: `Bearer ${tokens.accessToken}` } },
          );
          if (!check.ok) {
            return {
              ok: true,
              calendars: 0,
              warning: `Reconnected, but the calendar check failed (HTTP ${check.status}) — is the Google Calendar API enabled for this OAuth client's project?`,
            };
          }
          const list = (await check.json()) as { items?: unknown[] };
          return { ok: true, calendars: list.items?.length ?? 0 };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      }
      case 'account:remove': {
        // Full disconnect: revoke the Google grant (best-effort), forget the
        // stored credential, then have the sync process stop the loop and drop
        // the account plus its cached mail/calendar.
        const { accountId } = args as { accountId: string };
        const record = credentials!.getRecord(accountId);
        if (record?.type === 'oauth-google') {
          await revokeGoogleToken(record.refreshToken);
        }
        credentials!.deleteRecord(accountId);
        bridge!.forgetToken(accountId);
        const result = (await bridge!.query('account:remove', { accountId })) as {
          ok: boolean;
          error?: string;
        };
        cloudSync?.accountsChanged();
        return result;
      }
      case 'account:add-google': {
        const supplied = args as { clientId?: string; clientSecret?: string };
        const pasted =
          supplied.clientId && supplied.clientSecret
            ? { clientId: supplied.clientId.trim(), clientSecret: supplied.clientSecret.trim() }
            : null;
        // Built-in (.env) client is the default; a saved global client is only
        // a fallback for builds shipped without one. This keeps a stale legacy
        // client (from the old paste-your-own onboarding) from shadowing it.
        const client = pasted ?? builtInGoogleClient ?? credentials!.getGoogleClient();
        if (!client) return { ok: false, error: 'Paste your Google OAuth client ID and secret first.' };
        try {
          const tokens = await authorizeGoogle(client);
          const config: AccountConfig = {
            email: tokens.email,
            displayName: tokens.email.split('@')[0],
            imap: { ...GMAIL_ENDPOINTS.imap },
            smtp: { ...GMAIL_ENDPOINTS.smtp },
            authType: 'oauth-google',
          };
          const result = (await bridge!.query('account:add', {
            config,
            password: tokens.accessToken,
          })) as { ok: true; accountId: string } | { ok: false; error: string };
          if (!result.ok) return result;
          credentials!.setRecord(result.accountId, {
            type: 'oauth-google',
            clientId: client.clientId,
            clientSecret: client.clientSecret,
            refreshToken: tokens.refreshToken,
          });
          // Persist only user-pasted clients: the saved slot means "custom
          // override" — freezing the built-in client into it would shadow a
          // future build's updated client.
          if (pasted) credentials!.setGoogleClient(client.clientId, client.clientSecret);
          bridge!.primeToken(result.accountId, tokens.accessToken, tokens.expiresAt);
          cloudSync?.accountsChanged();
          return { ok: true, accountId: result.accountId, email: tokens.email };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      }
      case 'notify:context': {
        const { theme } = args as NotifyContext;
        // macOS draws vibrancy (the Frosted island's blur) in the app's
        // appearance, which follows the system unless told otherwise: with
        // Uniox light on a dark Mac, the light material came out dark grey.
        if (theme === 'light' || theme === 'dark' || theme === 'system') nativeTheme.themeSource = theme;
        appDark = !!(args as NotifyContext).dark;
        applyIsland();
        notifyOverlay().setContext(args as NotifyContext);
        return { ok: true };
      }
      case 'notify:preview':
        await notifyOverlay().show({
          title: 'Uniox',
          body: 'This is how new mail will look',
          mailCategory: 'personal',
          snippet: 'Hover a notification to see quick actions: reply, archive, mark read or snooze.',
        });
        return { ok: true };
      case 'notify-sound:preview': {
        const { sound } = args as { sound: string };
        if (process.platform === 'darwin' && (NOTIFY_SOUNDS as readonly string[]).includes(sound)) {
          execFile('afplay', [`/System/Library/Sounds/${sound}.aiff`]);
        }
        return { ok: true };
      }
      case 'notion:set-status': {
        const { pageId, status } = args as { pageId: string; status: string };
        const token = credentials!.getNotionToken();
        if (!token) return { ok: false, error: 'Notion is not connected' };
        // Any status Notion offers (new ones included); Notion itself rejects unknown names.
        if (
          !/^[0-9a-f-]{32,36}$/i.test(pageId) ||
          typeof status !== 'string' ||
          !status.trim() ||
          status.length > 100
        ) {
          return { ok: false, error: 'invalid task or status' };
        }
        try {
          await setPageStatus(token, pageId, status);
          return { ok: true };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      }
      case 'claude-routine:config': {
        const { url, token, clear } = (args ?? {}) as {
          url?: string;
          token?: string;
          clear?: boolean;
        };
        if (clear) {
          credentials!.clearRoutine();
          return { ok: true };
        }
        if (url !== undefined && !validRoutineUrl(url)) {
          return {
            ok: false,
            error:
              'Paste the routine URL from claude.ai/code/routines (https://api.anthropic.com/v1/claude_code/routines/…/fire).',
          };
        }
        if (token !== undefined && !validRoutineToken(token)) {
          return { ok: false, error: 'The routine token starts with sk-ant-oat01-.' };
        }
        if (url !== undefined) credentials!.setRoutineUrl(url.trim());
        if (token !== undefined) credentials!.setRoutineToken(token.trim());
        return { ok: true };
      }
      case 'claude-routine:fire': {
        const { pageId } = args as { pageId: string };
        if (typeof pageId !== 'string' || !/^[0-9a-f-]{32,36}$/i.test(pageId)) {
          return { outcome: 'failed', error: 'invalid task' };
        }
        const notionToken = credentials!.getNotionToken();
        return fireTaskRoutine(
          {
            url: credentials!.getRoutineUrl(),
            token: credentials!.getRoutineToken(),
            readTask: (id) =>
              notionToken
                ? fetchPageStatus(notionToken, id)
                : Promise.reject(new Error('Notion is not connected')),
            fetch: (input, init) => net.fetch(input as string, init),
          },
          pageId,
        );
      }
      case 'notion:connect': {
        const supplied = args as { clientId?: string; clientSecret?: string };
        const client =
          supplied.clientId && supplied.clientSecret
            ? { clientId: supplied.clientId.trim(), clientSecret: supplied.clientSecret.trim() }
            : credentials!.getNotionClient();
        if (!client) {
          return { ok: false, error: 'Paste your Notion OAuth client ID and secret first.' };
        }
        try {
          const grant = await authorizeNotion(client);
          // The grant screen decides page access; make sure the Sprint board made it in.
          const check = await validateToken(grant.accessToken);
          if (!check.ok) {
            console.error('[notion] board validation failed:', check.error);
            return {
              ok: false,
              error: `Authorized, but the app can't read the Sprint board (${check.error ?? 'unknown'}) — reconnect and tick the WebDev Hub / Sprint board pages in the grant screen.`,
            };
          }
          credentials!.setNotionToken(grant.accessToken);
          credentials!.setNotionClient(client.clientId, client.clientSecret);
          return { ok: true, workspace: grant.workspaceName ?? undefined };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      }
      case 'notion:set-token': {
        const { token } = args as { token: string };
        const trimmed = token.trim();
        if (!trimmed) return { ok: false, error: 'Paste an integration token first.' };
        const check = await validateToken(trimmed);
        if (check.ok) credentials!.setNotionToken(trimmed);
        return check;
      }
      case 'signature:fetch-image':
        return fetchSignatureImage((args as { url: string }).url);
      case 'print:thread': {
        const { html, title } = args as { html: string; title: string };
        return printHtml(html, title);
      }
      case 'attachment:preview': {
        const { localPath } = args as { localPath: string };
        const full = resolveAttachmentPath(localPath);
        if (!full) return { ok: false };
        let win = BrowserWindow.fromWebContents(event.sender);
        // Quick Look would open under the overlay (it floats above everything),
        // so the overlay steps aside and the main window hosts the preview.
        if (quickReply?.owns(event.sender)) {
          quickReply.close();
          focusMain();
          win = mainWindow;
        }
        if (process.platform === 'darwin' && win) win.previewFile(full);
        // Off macOS there is no Quick Look: openPath would *run* a mailed .exe/.bat/.js.
        else if (EXECUTABLE_EXT.test(full)) shell.showItemInFolder(full);
        else await shell.openPath(full);
        return { ok: true };
      }
      case 'attachment:save': {
        const { localPath, filename } = args as { localPath: string; filename: string };
        const full = resolveAttachmentPath(localPath);
        const win = BrowserWindow.fromWebContents(event.sender);
        if (!full || !win) return { ok: false };
        const res = await dialog.showSaveDialog(win, {
          defaultPath: join(app.getPath('downloads'), safeSaveName(filename)),
        });
        if (res.canceled || !res.filePath) return { ok: false };
        await copyFile(full, res.filePath);
        return { ok: true, path: res.filePath };
      }
      case 'attachment:save-all': {
        const { files } = args as { files: { localPath: string; filename: string }[] };
        const win = BrowserWindow.fromWebContents(event.sender);
        if (!win || !files.length) return { ok: false };
        const res = await dialog.showOpenDialog(win, {
          defaultPath: app.getPath('downloads'),
          properties: ['openDirectory', 'createDirectory'],
        });
        const dir = res.filePaths[0];
        if (res.canceled || !dir) return { ok: false };
        let saved = 0;
        let failed = 0;
        for (const f of files) {
          const full = resolveAttachmentPath(f.localPath);
          if (!full) continue;
          // "report.pdf" → "report (1).pdf" until the name is free in the folder.
          const name = safeSaveName(f.filename);
          const dot = name.lastIndexOf('.');
          const stem = dot > 0 ? name.slice(0, dot) : name;
          const ext = dot > 0 ? name.slice(dot) : '';
          let dest = join(dir, name);
          for (let n = 1; existsSync(dest); n++) dest = join(dir, `${stem} (${n})${ext}`);
          try {
            await copyFile(full, dest);
            saved++;
          } catch {
            failed++; // keep going: one bad file shouldn't drop the rest
          }
        }
        return { ok: saved > 0, path: dir, saved, failed };
      }
      case 'settings:set':
      case 'sync:now':
      case 'templates:save':
      case 'templates:delete':
      case 'signatures:save':
      case 'autoreply:save':
      case 'calendar:event:save':
      case 'calendar:event:patch':
      case 'calendar:setVisible':
      case 'calendar:event:delete':
      case 'invite:respond':
      case 'invite:propose':
      case 'calendar:subscribe':
      case 'calendar:unsubscribe':
      case 'calendar:search:keep':
        return bridge!.query(channel, args);
      default:
        throw new Error(`unknown command: ${channel}`);
    }
  });
}

void app.whenReady().then(() => {
  if (!isPrimaryInstance) return;
  startActivationTrace(() =>
    void notifyOverlay().show({
      title: 'Activation test',
      body: 'A sample notification (UNIOX_DEBUG_ACTIVATION)',
      mailCategory: 'personal',
      snippet: 'Fired by SIGUSR2 to check whether showing a card activates Uniox.',
    }),
  );
  const userData = app.getPath('userData');
  const attachmentsDir = join(userData, 'attachments');
  attachmentsRoot = attachmentsDir;

  credentials = new CredentialStore(userData);
  ai = new AiService(credentials);
  registerAppProtocol(attachmentsDir);

  bridge = new SyncBridge({
    dbPath: join(userData, 'mail.db'),
    attachmentsDir,
    credentials,
    onDelta: broadcastDelta,
  });
  bridge.start();
  // "Sync with phone": off unless switched on in Settings → Accounts.
  cloudSync = new CloudSync({
    env: {
      MAIN_VITE_UNIOX_CLOUD_URL: import.meta.env.MAIN_VITE_UNIOX_CLOUD_URL,
      MAIN_VITE_UNIOX_CLOUD_KEY: import.meta.env.MAIN_VITE_UNIOX_CLOUD_KEY,
    },
    accounts: async () => (await bridge!.query('accounts:list', undefined)) as Account[],
    credential: (accountId) => credentials!.getRecord(accountId),
    getSetting: (key) => bridge!.query('settings:get', { key }),
    setSetting: async (key, value) => {
      await bridge!.query('settings:set', { key, value });
    },
    applyPrefs: (prefs) => {
      if (!mainWindow || mainWindow.isDestroyed() || !rendererListening) return false;
      mainWindow.webContents.send('delta', { kind: 'cloud-prefs', prefs });
      return true;
    },
  });
  void cloudSync.start().catch(() => {});
  // Emails kept in the ⌥⌘N list come back after a restart.
  void bridge
    .query('settings:get', { key: QUICK_REPLY_KEPT_KEY })
    .then((saved) => quickReplyWin().restoreKept(saved))
    .catch(() => {});
  void bridge
    .query('settings:get', { key: ISLAND_STYLE_KEY })
    .then(setIslandStyle)
    .catch(() => {});
  void bridge
    .query('settings:get', { key: ISLAND_DISPLAY_KEY })
    .then(setIslandDisplay)
    .catch(() => {});
  void bridge
    .query('settings:get', { key: ISLAND_GLASS_CLEAR_KEY })
    .then(setIslandClear)
    .catch(() => {});

  // Sleep/wake: the sync utility process isn't subject to renderer
  // background throttling, so tell it to park its timers while suspended.
  powerMonitor.on('suspend', () => bridge?.power('suspend'));
  powerMonitor.on('resume', () => bridge?.power('resume'));

  registerIpc();
  buildMenu();
  applyAppIcon();
  createWindow();
  // Windows/Linux cold start: the link is on our own command line.
  const launchMailto = process.argv.find((a) => /^mailto:/i.test(a));
  if (launchMailto) openMailto(launchMailto);

  if (!globalShortcut.register(QUICK_REPLY_SHORTCUT, () => quickReplyWin().toggleList())) {
    console.warn(`[main] ${QUICK_REPLY_SHORTCUT} is taken by another app; the notification list has no shortcut`);
  }

  app.on('activate', () => {
    // A popped-out composer may be the only window left; the dock still
    // brings the inbox back.
    if (!mainWindow) createWindow();
  });
});

app.on('window-all-closed', () => {
  // Spark parks in the tray/dock; for the MVP the sync process keeps running
  // on macOS (dock) and quits elsewhere.
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  bridge?.stop();
  overlay?.destroy();
  quickReply?.destroy();
});

app.on('will-quit', () => globalShortcut.unregisterAll());

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});
