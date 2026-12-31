import { app, BrowserWindow } from 'electron';
import {
  getStatusMessage,
  resolveStatusLanguage,
  RTL_STATUS_LANGUAGES,
  type StatusKey,
} from './status-messages';
import { isBackgroundLaunch } from './window-options';

function buildPage(title: string, detail: string, dir: string): string {
  return `<!doctype html><html dir="${dir}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><style>
:root{--bg:#17110E;--surface:#231A15;--fg:#F5E9DA;--muted:#B5A396;--accent:#C98A4B}
html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font-family:system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-user-select:none;user-select:none;-webkit-app-region:drag}
body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center;box-sizing:border-box;border:1px solid rgba(245,233,218,.12)}
@keyframes fillRise{0%{transform:translateY(48px)}100%{transform:translateY(0)}}
@keyframes steamRise{0%{opacity:0;transform:translateY(4px)}45%{opacity:.75}100%{opacity:0;transform:translateY(-6px)}}
.fill{animation:fillRise 1.4s cubic-bezier(.22,1,.36,1) forwards}
.s1{opacity:0;animation:steamRise 2.1s ease-in-out 1.1s infinite}
.s2{opacity:0;animation:steamRise 2.1s ease-in-out 1.35s infinite}
.s3{opacity:0;animation:steamRise 2.1s ease-in-out 1.6s infinite}
@media (prefers-reduced-motion:reduce){.fill,.s1,.s2,.s3{animation:none;transform:none}.s1,.s2,.s3{opacity:.55}}
h1{font-size:20px;font-weight:600;margin:0;color:var(--fg);letter-spacing:-0.01em}
p{font-size:13px;line-height:1.45;color:var(--muted);margin:0;max-width:340px}
</style></head><body>
<svg width="78" height="78" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs><clipPath id="c"><path d="M31 46 H81 V76 C81 88.5 70 96 56 96 C42 96 31 88.5 31 76 Z"/></clipPath></defs>
  <g stroke="var(--fg)" stroke-width="2.4" stroke-linecap="round" fill="none">
    <path d="M44 37 C41 31,47 26,44 19" class="s1"/>
    <path d="M56 35 C53 28,59 22,56 14" class="s2"/>
    <path d="M68 37 C65 31,71 26,68 19" class="s3"/>
  </g>
  <g clip-path="url(#c)"><g class="fill"><path d="M16 53 Q 28 49,41 53 T 66 53 T 91 53 T 116 53 V 104 H 16 Z" fill="var(--accent)"/></g></g>
  <path d="M28 44 H84 V76 C84 90.5 71.5 99 56 99 C40.5 99 28 90.5 28 76 Z" stroke="var(--fg)" stroke-width="3" stroke-linejoin="round" fill="none"/>
  <path d="M84 52 H91 C96.5 52 100 56.5 100 63 C100 69.5 96.5 74 91 74 H84" stroke="var(--fg)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  <path d="M22 105 H90" stroke="var(--muted)" stroke-width="3" stroke-linecap="round"/>
</svg>
<h1 id="t">${escapeHtml(title)}</h1><p id="d">${escapeHtml(detail)}</p>
<script>window.__setStatus=function(t,d,dir){document.documentElement.dir=dir;document.getElementById('t').textContent=t;document.getElementById('d').textContent=d||''}</script></body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

let statusWindow: BrowserWindow | null = null;
let statusLanguage: string | null = null;
let opening: Promise<void> | null = null;
let statusUnavailable = false;

function isOpen(): boolean {
  try {
    return statusWindow !== null && !statusWindow.isDestroyed();
  } catch {
    return false;
  }
}

/** Unit tests, native E2E, and background launches run without a visible status window. */
function isSuppressed(): boolean {
  return (
    process.env.NODE_ENV === 'test' ||
    process.env.FLO_E2E_HIDDEN_WINDOW === '1' ||
    Boolean(process.env.FLO_E2E_DB_PATH) ||
    isBackgroundLaunch()
  );
}

export function hasStatusWindow(): boolean {
  return isOpen();
}

/** Sets the language of later messages from the saved store language (or any locale tag). */
export function setStatusLanguage(tag: string | null | undefined): void {
  if (tag) statusLanguage = resolveStatusLanguage(tag);
}

function currentLanguage(): string {
  if (!statusLanguage) {
    try {
      statusLanguage = resolveStatusLanguage(app.getLocale());
    } catch {
      statusLanguage = 'en';
    }
  }
  return statusLanguage;
}

/** Each message stays up at least this long so an operator can read it. */
const MIN_DWELL_MS = 450;
let messageAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits until the current message has been on screen for `minMs`. No-op without a window. */
export async function holdStatus(minMs: number): Promise<void> {
  if (opening) await opening.catch(() => {});
  if (!isOpen()) return;
  const remaining = messageAt + minMs - Date.now();
  if (remaining > 0) await sleep(remaining);
}

/** Closes the window once its last message has been readable for `minMs`. */
export async function closeStatusWhenSeen(minMs: number): Promise<void> {
  statusUnavailable = false;
  const target = statusWindow;
  await holdStatus(minMs);
  if (statusWindow === target) closeStatus();
}

/** Shows (or updates) the small progress window. Never throws. */
export async function showStatus(key: StatusKey, alwaysOnTop = false): Promise<void> {
  if (isSuppressed()) return;
  if (key === 'closing') {
    statusUnavailable = false;
  }
  if (statusUnavailable) return;
  try {
    const language = currentLanguage();
    const [title, detail] = getStatusMessage(key, language);
    const dir = RTL_STATUS_LANGUAGES.has(language) ? 'rtl' : 'ltr';
    if (!isOpen()) {
      if (!opening) {
        opening = openWindow(alwaysOnTop, buildPage(title, detail, dir)).finally(() => {
          opening = null;
        });
        await opening;
        if (isOpen()) messageAt = Date.now();
        return;
      }
      await opening;
    }
    if (!isOpen()) return;
    await holdStatus(MIN_DWELL_MS);
    statusWindow?.setAlwaysOnTop(alwaysOnTop);
    await statusWindow?.webContents.executeJavaScript(
      `window.__setStatus(${JSON.stringify(title)},${JSON.stringify(detail)},${JSON.stringify(dir)})`,
    );
    messageAt = Date.now();
  } catch (error) {
    console.warn('[StatusWindow] Could not update:', error);
    statusUnavailable = true;
    closeStatus();
  }
}

async function openWindow(alwaysOnTop: boolean, page: string): Promise<void> {
  const window = new BrowserWindow({
    width: 440,
    height: 260,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    center: true,
    show: false,
    alwaysOnTop,
    title: 'BrewDesk',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  statusWindow = window;
  window.on('closed', () => {
    if (statusWindow === window) statusWindow = null;
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('will-redirect', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), 2000);
  });
  const load = window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`).then(
    () => true,
    (error) => {
      console.warn('[StatusWindow] Could not load:', error);
      return false;
    },
  );
  const loaded = await Promise.race([load, timeout]);
  if (timer) clearTimeout(timer);
  if (!loaded) {
    statusUnavailable = true;
    if (statusWindow === window) closeStatus();
    else if (!window.isDestroyed()) window.destroy();
    return;
  }
  if (!window.isDestroyed()) window.show();
}

/** Lets the window paint before a synchronous, blocking step starts. */
export function waitForPaint(): Promise<void> {
  if (!isOpen()) return Promise.resolve();
  return sleep(150);
}

export function closeStatus(): void {
  const window = statusWindow;
  statusWindow = null;
  try {
    if (window && !window.isDestroyed()) window.destroy();
  } catch (error) {
    console.warn('[StatusWindow] Could not close:', error);
  }
}
