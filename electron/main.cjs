const { ACCOUNT_CATALOG, serviceFor, isExtraAccount } = require('./messaging-accounts.cjs');
const { app, BrowserWindow, WebContentsView, ipcMain, dialog, shell, screen, Notification, powerMonitor } = require('electron');
const path = require('node:path');
const fsSync = require('node:fs');
const { spawn } = require('node:child_process');
const { setMessagingAudioMuted, applyMessagingAudioPreferences } = require('./audio-mode.cjs');
const { createTimerService } = require('./timer-service.cjs');
const { startActivityMonitor } = require('./activity-monitor.cjs');
const { whatsappDraftUrl } = require('./whatsapp-draft.cjs');
const personalWhatsApp = 'wa-personal';
const desktopLauncher = path.resolve(__dirname, '../MSGHub.exe');
let stopActivityMonitor = () => {};
let pauseReviewWindow = null;
let timerQuitting = false;

app.setName('MSG Hub');
app.setPath('userData', path.join(app.getPath('appData'), 'MSG Hub'));
app.setAppUserModelId('agency.neyen.msghub');
const launchLink = process.env.MSGHUB_WHATSAPP_DRAFT_URL;
delete process.env.MSGHUB_WHATSAPP_DRAFT_URL;
const initialDraftUrl = whatsappDraftUrl(launchLink);
const ownsProfile = app.requestSingleInstanceLock(initialDraftUrl ? { whatsAppLink: launchLink } : {});
if (!ownsProfile) app.quit();
let draftSequence = initialDraftUrl ? 1 : 0;
let pendingDraft = initialDraftUrl ? { id: draftSequence, url: initialDraftUrl } : null;
app.on('second-instance', (_event, _args, _cwd, data) => {
  const url = whatsappDraftUrl(data?.whatsAppLink);
  if (url) {
    pendingDraft = { id: ++draftSequence, url };
    win?.webContents.send('whatsapp-draft', pendingDraft.id);
  }
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
});
let desktopUi = null;

let win;
let timerService = null;
let remoteViews = new Map();
let currentViews = [];
let splitterXView = null;
let splitterX2View = null;
let splitterYView = null;
let microRefreshView = null;
let microRefreshAttached = false;
let currentMicroRefreshViewId = null;
let splitterXAttached = false;
let splitterX2Attached = false;
let splitterYAttached = false;
let splitterDraggingAxis = null;
let currentLayoutIds = [];
let currentSplitIds = null;
let currentSplitRatio = 50;
let currentSplitRatio2 = 66.67;
let currentAiLayoutIds = null;
let currentAiRatios = { x: 50, y: 50 };
let currentAiTargets = {};
const loadedViewTargets = new Map();
let contentTop = 112;
let currentTheme = 'dark';
let mutedMessagingServices = new Set();
const notificationPermissionSessions = new WeakSet();
app.on('before-quit', () => { desktopUi?.close(); timerQuitting = true; stopActivityMonitor(); timerService?.shutdown(); });

const privateConfig = require('./private-config.cjs').loadPrivateConfig(app.getPath('userData'));
const gmailAccounts = privateConfig.emails || {};
const gmailUrl = id => `https://mail.google.com/mail/u/0/?authuser=${encodeURIComponent(gmailAccounts[id] || '')}`;
// Existing on-disk profiles contain the accounts verified by the user.
// Resolve logical tab IDs to those profiles without moving or clearing cookies.
const gmailSessionProfiles = Object.freeze({
  'gmail-laacade': 'gmail-neyen',
  'gmail-neyen': 'gmail-laacade',
  'gmail-hincharc': 'gmail-quan',
  'gmail-quan': 'gmail-hincharc',
  'gmail-deva': 'gmail-deva',
  'gmail-alterframe': 'gmail-alterframe'
});
const sites = {
  ...Object.fromEntries(ACCOUNT_CATALOG.map(account => [account.id, account.service === 'whatsapp' ? 'https://web.whatsapp.com/' : 'https://web.telegram.org/k/'])),
  'wa-personal': 'https://web.whatsapp.com/',
  'wa-work': 'https://web.whatsapp.com/',
  telegram: 'https://web.telegram.org/k/',
  'telegram-2': 'https://web.telegram.org/k/',
  'telegram-3': 'https://web.telegram.org/k/',
  'telegram-4': 'https://web.telegram.org/k/',
  'gmail-neyen': gmailUrl('gmail-neyen'),
  'gmail-laacade': gmailUrl('gmail-laacade'),
  'gmail-quan': gmailUrl('gmail-quan'),
  'gmail-hincharc': gmailUrl('gmail-hincharc'),
  'gmail-deva': gmailUrl('gmail-deva'),
  'gmail-alterframe': gmailUrl('gmail-alterframe'),
  'gpt-personal': 'https://chatgpt.com/',
  'gpt-alterframe': 'https://chatgpt.com/',
  'ia-nico': (privateConfig.urls?.['ia-nico'] || 'https://chatgpt.com/'),
  microinfluencers: (privateConfig.urls?.['microinfluencers'] || 'https://example.com/'),
  facebook: (privateConfig.urls?.['facebook'] || 'https://www.facebook.com/'),
  linkedin: (privateConfig.urls?.['linkedin'] || 'https://www.linkedin.com/'),
  ...Object.fromEntries(Object.entries(gmailAccounts).map(([id, email]) => [
    id.replace('gmail-', 'calendar-'),
    `https://calendar.google.com/calendar/u/0/r/week?authuser=${encodeURIComponent(email)}`
  ]))
};
const labels = {
  ...Object.fromEntries(ACCOUNT_CATALOG.map(account => [account.id, account.name])),
  'wa-personal': 'WhatsApp Personal', 'wa-work': 'WhatsApp Laburo', telegram: 'Telegram 1',
  'telegram-2': 'Telegram 2', 'telegram-3': 'Telegram 3', 'telegram-4': 'Telegram 4',
  'gmail-neyen': 'Gmail — Cuenta guardada', 'gmail-laacade': 'Gmail — Cuenta guardada',
  'gmail-quan': 'Gmail — Cuenta guardada', 'gmail-hincharc': 'Gmail — Cuenta guardada',
  'gmail-deva': 'Gmail — Cuenta guardada', 'gmail-alterframe': 'Gmail — Cuenta guardada',
  'gpt-personal': 'GPT personal',
  'gpt-alterframe': privateConfig.labels?.['gpt-alterframe'] || 'GPT secundario', 'ia-nico': privateConfig.labels?.['ia-nico'] || 'Portal IA'
};

function applyRemoteTheme(webContents, theme) {
  if (!webContents || webContents.isDestroyed()) return;
  const debuggerApi = webContents.debugger;
  try {
    if (!debuggerApi.isAttached()) debuggerApi.attach('1.3');
  } catch {}
  if (!debuggerApi.isAttached()) return;
  debuggerApi.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: theme }]
  }).catch(() => {});
  debuggerApi.sendCommand('Emulation.setAutoDarkModeOverride', {
    enabled: theme === 'dark'
  }).catch(() => {});
}

function configureNotificationPermissions(session, serviceId) {
  if (!session || notificationPermissionSessions.has(session)) return;
  notificationPermissionSessions.add(session);
  session.setPermissionCheckHandler((_webContents, permission) => {
    if (permission === 'notifications') return !mutedMessagingServices.has(serviceId);
    return true;
  });
  session.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'notifications') return callback(!mutedMessagingServices.has(serviceId));
    callback(true);
  });
}

function installWhatsAppSidebarResize(webContents, serviceId) {
  const { installSidebar } = require('./whatsapp-sidebar.cjs');
  webContents.executeJavaScript(`(${installSidebar.toString()})(${JSON.stringify(serviceId)})`, true).catch(() => {});
}

function installResizableSidebar(webContents, serviceId) {
  if (!webContents || webContents.isDestroyed()) return;
  const script = `(${function (service) {
    if (window.__workhubResizeReady) return;
    window.__workhubResizeReady = true;
    const key = 'workhub-sidebar-width-' + service + (service === 'gmail-hincharc' ? '-v4' : '');
    let sidebar = null;
    let mainPane = null;
    let grip = null;
    let queued = false;
    let dragging = false;

    function findColumns() {
      if (service === 'wa-personal' || service === 'wa-work' || /^wa-extra-[78]$/.test(service)) {
        const side = document.querySelector('#side');
        const main = document.querySelector('#main');
        return side && main ? {side, main} : null;
      }
      if (service === 'gmail-hincharc') {
        const main = document.querySelector('[role="main"]') || document.querySelector('.aeJ');
        if (!main) return null;
        const mainRect = main.getBoundingClientRect();
        const navTerms = ['recibidos','bandeja de entrada','inbox','destacados','starred','pospuestos','snoozed','importantes','important','enviados','sent','borradores','drafts','etiquetas','labels'];
        const candidates = [...document.querySelectorAll('.aeN, [role="navigation"], nav, aside')]
          .map(el => ({el, rect: el.getBoundingClientRect(), text: (el.innerText || '').toLowerCase()}))
          .map(x => ({...x, score: navTerms.filter(term => x.text.includes(term)).length, rail: /\b(chat|meet)\b/.test(x.text)}))
          .filter(x => x.rect.width >= 150 && x.rect.width <= Math.min(620, innerWidth * .82) && x.rect.height > innerHeight * .35 && x.rect.left < mainRect.left && x.rect.right <= mainRect.left + 60 && x.score >= 2 && !x.rail)
          .sort((a,b) => Math.abs(a.rect.right-mainRect.left)-Math.abs(b.rect.right-mainRect.left) || b.score-a.score || a.rect.width-b.rect.width);
        const side = candidates[0]?.el || null;
        return side ? {side, main} : null;
      }
      if (service.startsWith('gmail-')) {
        const candidates = [...document.querySelectorAll('.aeN, [role="navigation"], nav, aside')]
          .map(el => ({el, rect: el.getBoundingClientRect()}))
          .map(x => ({...x, text: (x.el.innerText || '').toLowerCase()}))
          .filter(x => x.rect.width >= 160 && x.rect.width <= Math.min(520, innerWidth * .72) && x.rect.height > innerHeight * .35 && x.rect.left < innerWidth * .48 && /(recibidos|bandeja de entrada|inbox)/.test(x.text))
          .sort((a,b) => (a.el.matches('.aeN') ? -1 : 0) - (b.el.matches('.aeN') ? -1 : 0) || a.rect.width - b.rect.width || a.rect.left - b.rect.left);
        const side = candidates[0]?.el || null;
        const main = document.querySelector('[role="main"]') || document.querySelector('.aeJ');
        return side && main ? {side, main} : null;
      }
      return null;
    }

    function connectColumns(side, main) {
      let sideBranch = side;
      let mainBranch = main;
      while (sideBranch && mainBranch && sideBranch.parentElement !== mainBranch.parentElement) {
        if (sideBranch.parentElement && sideBranch.parentElement.contains(mainBranch)) sideBranch = sideBranch.parentElement;
        else if (mainBranch.parentElement && mainBranch.parentElement.contains(sideBranch)) mainBranch = mainBranch.parentElement;
        else if (sideBranch.parentElement && mainBranch.parentElement) {
          sideBranch = sideBranch.parentElement;
          mainBranch = mainBranch.parentElement;
        } else return;
      }
      const parent = sideBranch?.parentElement;
      if (!parent || sideBranch === mainBranch) return;
      const rect = parent.getBoundingClientRect();
      if (rect.width < innerWidth * .5 || rect.height < innerHeight * .35) return;
      parent.style.setProperty('display', 'flex', 'important');
      parent.style.setProperty('width', '100%', 'important');
      parent.style.setProperty('min-width', '0', 'important');
      sideBranch.style.setProperty('flex', '0 0 auto', 'important');
      mainBranch.style.setProperty('flex', '1 1 auto', 'important');
      mainBranch.style.setProperty('min-width', '0', 'important');
    }

    function clampWidth(value) {
      const min = service.startsWith('gmail-') ? 120 : 220;
      const max = Math.max(min, Math.min(620, innerWidth * .72));
      return Math.round(Math.max(min, Math.min(max, value)));
    }

    function applyWidth(value) {
      if (!sidebar || !sidebar.isConnected) return;
      const width = clampWidth(value);
      sidebar.style.setProperty('width', width + 'px', 'important');
      sidebar.style.setProperty('min-width', width + 'px', 'important');
      sidebar.style.setProperty('max-width', width + 'px', 'important');
      sidebar.style.setProperty('flex', '0 0 ' + width + 'px', 'important');
      localStorage.setItem(key, String(width));
      updateGrip();
    }

    function updateGrip() {
      if (!sidebar || !sidebar.isConnected || !grip || !grip.isConnected) return;
      const rect = sidebar.getBoundingClientRect();
      grip.style.left = (rect.right - 4) + 'px';
      grip.style.top = Math.max(0, rect.top) + 'px';
      grip.style.height = Math.max(80, Math.min(innerHeight - Math.max(0, rect.top), rect.height)) + 'px';
    }

    function startDrag(event) {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      dragging = true;
      document.body.style.setProperty('cursor', 'col-resize', 'important');
      document.body.style.setProperty('user-select', 'none', 'important');
      grip.setPointerCapture(event.pointerId);
    }
    function moveDrag(event) {
      if (!dragging || !sidebar) return;
      applyWidth(event.clientX - sidebar.getBoundingClientRect().left);
    }
    function endDrag() {
      if (!dragging) return;
      dragging = false;
      document.body.style.removeProperty('cursor');
      document.body.style.removeProperty('user-select');
    }

    function ensureGrip() {
      const columns = findColumns();
      if (!columns || !document.body) return;
      const found = columns.side;
      if (!grip || !grip.isConnected) {
        grip = document.createElement('div');
        grip.id = 'workhub-sidebar-resizer';
        grip.title = 'Arrastrá para cambiar el ancho del panel';
        grip.style.cssText = 'position:fixed;z-index:2147483647;width:10px;cursor:col-resize;background:transparent;border-left:2px solid rgba(151,126,255,.38);touch-action:none;';
        grip.addEventListener('pointerenter', () => { grip.style.background = 'rgba(151,126,255,.12)'; });
        grip.addEventListener('pointerleave', () => { if (!dragging) grip.style.background = 'transparent'; });
        grip.addEventListener('pointerdown', startDrag);
        grip.addEventListener('pointermove', moveDrag);
        grip.addEventListener('pointerup', endDrag);
        grip.addEventListener('pointercancel', endDrag);
        document.body.appendChild(grip);
      }
      const saved = Number(localStorage.getItem(key));
      const changedSidebar = sidebar !== found;
      sidebar = found;
      mainPane = columns.main;
      connectColumns(sidebar, mainPane);
      if (changedSidebar || !sidebar.dataset.workhubResizeApplied) {
        sidebar.dataset.workhubResizeApplied = '1';
        if (saved > 0) applyWidth(saved);
      }
      updateGrip();
    }

    function queueEnsure() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; ensureGrip(); });
    }

    document.addEventListener('pointermove', moveDrag, true);
    document.addEventListener('pointerup', endDrag, true);
    window.addEventListener('resize', queueEnsure);
    window.addEventListener('scroll', updateGrip, true);
    new MutationObserver(queueEnsure).observe(document.documentElement, {childList:true,subtree:true});
    queueEnsure();
    setTimeout(queueEnsure, 500);
    setTimeout(queueEnsure, 1800);
  }.toString()})(${JSON.stringify(serviceId)});`;
  webContents.executeJavaScript(script, true).catch(() => {});
}

function validatedAiTarget(viewId, serviceId) {
  const candidate = currentAiTargets?.[viewId] ?? currentAiTargets?.[serviceId];
  if (serviceId === 'microinfluencers') {
    if (typeof candidate === 'string' && candidate.trim()) {
      try {
        const parsed = new URL(candidate.trim());
        if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))) return parsed.href;
      } catch {}
    }
    return 'data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;height:100vh;display:grid;place-items:center;background:#f4f5f7;color:#344054;font:15px system-ui}main{max-width:280px;padding:24px;text-align:center}strong{font-size:18px}p{line-height:1.5;color:#667085}</style><main><strong>Vista móvil 390 × 844</strong><p>Pegá arriba el enlace de vista previa de Microinfluencers y tocá recargar.</p></main>');
  }
  if (typeof candidate !== 'string' || !candidate) return sites[serviceId];
  try {
    const parsed = new URL(candidate);
    const allowed = ['gpt-personal','gpt-alterframe'].includes(serviceId) ? parsed.hostname === 'chatgpt.com' : serviceId === 'ia-nico' ? parsed.hostname === 'portal-colegas.vercel.app' : false;
    return parsed.protocol === 'https:' && allowed ? parsed.href : sites[serviceId];
  } catch { return sites[serviceId]; }
}
// Reusing an extra slot must never reopen the previous account's session.
const profileFile = path.join(app.getPath('userData'), 'messaging-profiles.json');
const generations = fsSync.existsSync(profileFile) ? JSON.parse(fsSync.readFileSync(profileFile, 'utf8')) : {};
function messagingProfile(id) {
  if (!isExtraAccount(id) || !generations[id]) return null;
  if (!/^[a-f0-9-]{36}$/.test(generations[id])) throw Error('Identificador de sesión inválido.');
  return id + '-' + generations[id];
}
ipcMain.handle('remove-message-tab', async (event, id) => {
  if (!win || event.sender !== win.webContents || event.senderFrame !== event.sender.mainFrame || !isExtraAccount(id)) throw Error('Pestaña inválida.');
  const generation = require('node:crypto').randomUUID();
  await require('./desktop-update.cjs').atomicJsonAsync(profileFile, { ...generations, [id]: generation });
  generations[id] = generation;
  for (const [key, view] of remoteViews) {
    if (key.split('::').at(-1) !== id) continue;
    if (currentViews.includes(view)) win.contentView.removeChildView(view);
    currentViews = currentViews.filter(other => other !== view);
    remoteViews.delete(key);
    if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false });
  }
});
function makeView(viewId) {
  // Split and IA panel IDs carry their own WebContents key before `::`,
  // while the final segment names the underlying service.
  const id = viewId.includes('::') ? viewId.split('::').at(-1) : viewId;
  if (!sites[id]) return null;
  let view = remoteViews.get(viewId);
  const targetUrl = validatedAiTarget(viewId, id);
  if (!view || view.webContents.isDestroyed()) {
    // Keep a stable, isolated profile for each service. AI panels use a unique
    // WebContents id but share the profile of the selected AI service.
    const accountId = id.startsWith('calendar-') ? id.replace('calendar-', 'gmail-') : id;
    const sessionProfile = messagingProfile(accountId) || gmailSessionProfiles[accountId] || accountId;
    const partition = `persist:workhub-${sessionProfile}`;
    view = new WebContentsView({
      webPreferences: { partition, contextIsolation: true, sandbox: true, nodeIntegration: false }
    });
    configureNotificationPermissions(view.webContents.session, id);
    if (serviceFor(id)) require('./media-context-menu.cjs').registerMediaContextMenu(view.webContents);
    setMessagingAudioMuted(view.webContents, viewId, mutedMessagingServices.has(id));
    // Some services reject Electron's default UA. Report the exact Chromium
    // version bundled with this Electron build for messaging and AI sites.
    if (serviceFor(id) === 'whatsapp' || ['gpt-personal', 'gpt-alterframe', 'ia-nico', 'facebook', 'linkedin'].includes(id)) {
      const chromeVersion = process.versions.chrome || '120.0.0.0';
      view.webContents.setUserAgent(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`);
    }
    view.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://') || url.startsWith('http://')) shell.openExternal(url);
      return { action: 'deny' };
    });
    view.webContents.on('will-navigate', (event, url) => {
      if (!/^https?:/.test(url)) event.preventDefault();
    });
    view.webContents.on('did-fail-load', (_event, code, desc, url, isMainFrame) => {
      if (isMainFrame && code !== -3) win?.webContents.send('view-error', { id, code, desc, url });
    });
    view.webContents.on('did-finish-load', () => {
      applyRemoteTheme(view.webContents, currentTheme);
      if (id === 'microinfluencers') {
        try {
          if (!view.webContents.debugger.isAttached()) view.webContents.debugger.attach('1.3');
          view.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true, screenOrientation: { type: 'portraitPrimary', angle: 0 } }).catch(() => {});
        } catch {}
      }
      if (serviceFor(id) === 'whatsapp') installWhatsAppSidebarResize(view.webContents, id);
      // Gmail already has its own hamburger menu to collapse/expand navigation.
      // Do not inject Workhub's draggable width grip into Gmail: its position
      // differs across accounts and can overlap the message list.
      else if (['gpt-personal', 'gpt-alterframe', 'ia-nico'].includes(id) || serviceFor(id) === 'telegram') installResizableSidebar(view.webContents, sessionProfile);
    });
    view.webContents.on('did-navigate', (_event, url) => {
      if (viewId.startsWith('ai-chat-')) win?.webContents.send('ai-view-navigation', { viewId, url });
    });
    view.webContents.on('did-navigate-in-page', (_event, url) => {
      if (viewId.startsWith('ai-chat-')) win?.webContents.send('ai-view-navigation', { viewId, url });
    });
    loadedViewTargets.set(viewId, targetUrl);
    view.webContents.loadURL(targetUrl).catch(error => {
      if (error.code !== 'ERR_ABORTED') win?.webContents.send('view-error', { id, code: error.code || 'LOAD_FAILED', desc: error.message });
    });
    remoteViews.set(viewId, view);
  } else if (loadedViewTargets.get(viewId) !== targetUrl && !view.webContents.isDestroyed()) {
    loadedViewTargets.set(viewId, targetUrl);
    view.webContents.loadURL(targetUrl).catch(error => {
      if (error.code !== 'ERR_ABORTED') win?.webContents.send('view-error', { id, code: error.code || 'LOAD_FAILED', desc: error.message });
    });
  }
  return view;
}
function globalSplitCellRects(ids, bounds) {
  const usableH = Math.max(220, bounds.height - contentTop - 25);
  const gap = 5;
  const count = Math.min(4, ids.length);
  const topH = Math.floor((usableH - gap) * currentAiRatios.y / 100);
  const firstW = Math.floor((bounds.width - gap) * currentSplitRatio / 100);
  const secondW = bounds.width - firstW - gap;
  const availableW3 = bounds.width - 2 * gap;
  const firstW3 = Math.floor(availableW3 * currentSplitRatio / 100);
  const secondW3 = Math.floor(availableW3 * (currentSplitRatio2 - currentSplitRatio) / 100);
  return ids.map((id, index) => {
    if (!id || !sites[id.includes('::') ? id.split('::').at(-1) : id]) return null;
    let rect;
    if (count === 1) rect = { x: 0, y: contentTop, width: bounds.width, height: usableH };
    else if (count === 2) rect = { x: index === 0 ? 0 : firstW + gap, y: contentTop, width: index === 0 ? firstW : secondW, height: usableH };
    else if (count === 3) rect = { x: index === 0 ? 0 : index === 1 ? firstW3 + gap : firstW3 + secondW3 + 2 * gap, y: contentTop, width: index === 0 ? firstW3 : index === 1 ? secondW3 : availableW3 - firstW3 - secondW3, height: usableH };
    else {
      const col = index % 2;
      const row = Math.floor(index / 2);
      rect = { x: col === 0 ? 0 : firstW + gap, y: row === 0 ? contentTop : contentTop + topH + gap, width: col === 0 ? firstW : secondW, height: row === 0 ? topH : usableH - topH - gap };
    }
    return rect;
  });
}
function globalSplitRects(ids, bounds) {
  return globalSplitCellRects(ids, bounds).map((rect, index) => {
    const id = ids[index];
    return rect && (id?.includes('::') ? id.split('::').at(-1) : id) === 'microinfluencers' ? fitMobilePreview(rect) : rect;
  });
}
function fitMobilePreview(rect) {
  const aspect = 390 / 844;
  let width = Math.max(1, rect.width), height = Math.max(1, rect.height);
  if (width / height > aspect) width = Math.floor(height * aspect);
  else height = Math.floor(width / aspect);
  return { x: rect.x + Math.floor((rect.width - width) / 2), y: rect.y + Math.floor((rect.height - height) / 2), width, height };
}
function aiSplitEntries(ids) {
  const serviceId = id => id.includes('::') ? id.split('::').at(-1) : id;
  return [...new Set(ids)].filter(id => sites[serviceId(id)]).slice(0, 4);
}
function aiSplitRects(ids, bounds) {
  const unique = aiSplitEntries(ids);
  const usableH = Math.max(220, bounds.height - contentTop - 25);
  const gap = 5;
  const x = currentAiRatios.x / 100;
  const y = currentAiRatios.y / 100;
  const widths = unique.length === 2 ? [Math.floor((bounds.width-gap)*x), bounds.width-gap-Math.floor((bounds.width-gap)*x)] : unique.length === 3 ? [Math.floor((bounds.width-2*gap)*x),0,0] : [Math.floor((bounds.width-gap)*x),0,0,0];
  if (unique.length === 3) { widths[1] = widths[2] = Math.floor((bounds.width-2*gap-widths[0])/2); widths[2] = bounds.width-2*gap-widths[0]-widths[1]; }
  if (unique.length === 4) widths[1] = bounds.width-gap-widths[0];
  return unique.map((id,index) => {
    if (unique.length === 1) return { x:0,y:contentTop,width:bounds.width,height:usableH };
    if (unique.length < 4) return { x:index===0?0:widths.slice(0,index).reduce((a,b)=>a+b,0)+gap*index,y:contentTop,width:widths[index],height:usableH };
    const row=Math.floor(index/2),col=index%2,topH=Math.floor((usableH-gap)*y);
    return { x:col===0?0:widths[0]+gap,y:row===0?contentTop:contentTop+topH+gap,width:widths[col],height:row===0?topH:usableH-topH-gap };
  });
}
function splitterDocument() {
  const html = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}.grip{position:absolute;inset:0;display:grid;place-items:center;background:transparent;touch-action:none;user-select:none}.grip.x,.grip.x2{cursor:col-resize}.grip.y{cursor:row-resize}.line{border-radius:999px;background:rgba(182,190,205,.42);box-shadow:0 0 0 1px rgba(10,15,23,.18);transition:background .12s,box-shadow .12s}.x .line,.x2 .line{width:2px;height:38px}.y .line{height:2px;width:38px}.grip:hover .line,.grip.dragging .line{background:#b5a2ff;box-shadow:0 0 0 1px rgba(23,16,47,.2),0 0 12px rgba(157,133,240,.5)}.grip.dragging.x .line,.grip.dragging.x2 .line{width:3px;height:48px}.grip.dragging.y .line{height:3px;width:48px}</style><div class="grip ${'AXIS'}" data-axis="${'AXIS'}" role="slider" aria-label="Arrastrar para ajustar el tamaño de los paneles" tabindex="0"><span class="line"></span></div>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
function microRefreshDocument() {
  const html = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}button{width:28px;height:28px;padding:0;display:grid;place-items:center;border:1px solid rgba(255,255,255,.18);border-radius:8px;color:#d5caff;background:rgba(20,22,31,.92);cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.25)}button:hover{background:#39304f;color:#fff;border-color:#a995ff}svg{width:15px;height:15px;pointer-events:none}</style><button type="button" title="Actualizar Microinfluencers" aria-label="Actualizar Microinfluencers"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.6 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.4-3"/></svg></button>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
function ensureMicroRefreshView() {
  if (microRefreshView) return;
  microRefreshView = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'splitter-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  microRefreshView.setBackgroundColor('#00000000');
  microRefreshView.webContents.loadURL(microRefreshDocument());
}
function syncMicroRefreshView() {
  if (!win) return;
  const index = Array.isArray(currentSplitIds) ? currentSplitIds.findIndex(id => (id?.includes('::') ? id.split('::').at(-1) : id) === 'microinfluencers') : -1;
  if (index < 0 || currentSplitIds.length < 2) {
    if (microRefreshAttached) { win.contentView.removeChildView(microRefreshView); microRefreshAttached = false; }
    currentMicroRefreshViewId = null;
    return;
  }
  ensureMicroRefreshView();
  currentMicroRefreshViewId = currentSplitIds[index];
  const rect = globalSplitCellRects(currentSplitIds, win.getContentBounds())[index];
  if (!rect) return;
  // Keep the control in the panel's native title strip, outside the embedded
  // page bounds. This avoids hit-testing conflicts with remote site content.
  microRefreshView.setBounds({ x: rect.x + 91, y: contentTop - 6, width: 29, height: 28 });
  if (!microRefreshAttached) { win.contentView.addChildView(microRefreshView); microRefreshAttached = true; }
}
function ensureSplitterViews() {
  const options = { webPreferences: { preload: path.join(__dirname, 'splitter-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } };
  if (!splitterXView) { splitterXView = new WebContentsView(options); splitterXView.setBackgroundColor('#00000000'); splitterXView.webContents.loadURL(splitterDocument().replaceAll('AXIS','x')); }
  if (!splitterX2View) { splitterX2View = new WebContentsView(options); splitterX2View.setBackgroundColor('#00000000'); splitterX2View.webContents.loadURL(splitterDocument().replaceAll('AXIS','x2')); }
  if (!splitterYView) { splitterYView = new WebContentsView(options); splitterYView.setBackgroundColor('#00000000'); splitterYView.webContents.loadURL(splitterDocument().replaceAll('AXIS','y')); }
}
function detachSplitterViews() {
  splitterDraggingAxis = null;
  if (splitterXAttached) { win.contentView.removeChildView(splitterXView); splitterXAttached = false; }
  if (splitterX2Attached) { win.contentView.removeChildView(splitterX2View); splitterX2Attached = false; }
  if (splitterYAttached) { win.contentView.removeChildView(splitterYView); splitterYAttached = false; }
}
function syncSplitterViews() {
  if (!win) return;
  const global = Array.isArray(currentSplitIds);
  const ids = global ? currentSplitIds : currentAiLayoutIds;
  const count = global ? Math.min(4, ids?.length || 0) : aiSplitEntries(ids || []).length;
  if (!ids || count < 2) { detachSplitterViews(); return; }
  ensureSplitterViews();
  const bounds = win.getContentBounds();
  const usableH = Math.max(220, bounds.height - contentTop - 25);
  const gap = 6;
  const threeGlobalColumns = global && count === 3;
  const x = global ? currentSplitRatio : currentAiRatios.x;
  const xEnabled = count >= 2;
  const xHeight = usableH;
  if (threeGlobalColumns) {
    const available = bounds.width - 10;
    const first = Math.floor(available * currentSplitRatio / 100);
    const second = Math.floor(available * (currentSplitRatio2 - currentSplitRatio) / 100);
    const x1 = first + 2.5;
    const x2 = first + second + 7.5;
    if (splitterDraggingAxis !== 'x') splitterXView.setBounds({ x: Math.max(0, Math.round(x1-gap/2)), y: contentTop, width: gap, height: usableH });
    if (!splitterXAttached) { win.contentView.addChildView(splitterXView); splitterXAttached = true; }
    if (splitterDraggingAxis !== 'x2') splitterX2View.setBounds({ x: Math.max(0, Math.round(x2-gap/2)), y: contentTop, width: gap, height: usableH });
    if (!splitterX2Attached) { win.contentView.addChildView(splitterX2View); splitterX2Attached = true; }
  } else if (splitterX2Attached) {
    win.contentView.removeChildView(splitterX2View); splitterX2Attached = false;
  }
  if (xEnabled) {
    const aiThreeColumnLayout = !global && count === 3;
    const xAvailable = aiThreeColumnLayout ? bounds.width - 2 * 5 : bounds.width - 5;
    const xPos = Math.round(xAvailable * x / 100) + (aiThreeColumnLayout ? 5 : 0);
    if (!threeGlobalColumns && splitterDraggingAxis !== 'x') splitterXView.setBounds({ x: Math.max(0, xPos-gap/2), y: contentTop, width: gap, height: xHeight });
    if (!splitterXAttached) { win.contentView.addChildView(splitterXView); splitterXAttached = true; }
  } else if (splitterXAttached) {
    win.contentView.removeChildView(splitterXView); splitterXAttached = false;
  }
  const yEnabled = (global && count >= 4) || (!global && count === 4);
  if (yEnabled) {
    const yPos = contentTop + Math.round((usableH-5) * currentAiRatios.y / 100) + 2.5;
    if (splitterDraggingAxis !== 'y') splitterYView.setBounds({ x: 0, y: Math.max(contentTop, yPos-gap/2), width: bounds.width, height: gap });
    if (!splitterYAttached) { win.contentView.addChildView(splitterYView); splitterYAttached = true; }
  } else if (splitterYAttached) {
    win.contentView.removeChildView(splitterYView); splitterYAttached = false;
  }
}
function resizeCurrentSplitViews() {
  if (!win) return;
  const bounds = win.getContentBounds();
  let rects;
  if (Array.isArray(currentSplitIds)) rects = globalSplitRects(currentSplitIds, bounds);
  else if (Array.isArray(currentAiLayoutIds) && currentAiLayoutIds.length) rects = aiSplitRects(currentAiLayoutIds, bounds);
  else return;
  const activeRects = rects.filter(Boolean);
  activeRects.forEach((rect,index) => currentViews[index]?.setBounds(rect));
  syncSplitterViews();
  syncMicroRefreshView();
}
function layoutViews(ids, bounds, splitIds = null, splitRatio = 50, aiLayoutIds = null, aiRatios = null, aiViewTargets = null) {
  let resetThreeColumns = false;
  currentLayoutIds = ids;
  currentSplitIds = splitIds;
  if (!Array.isArray(splitIds) && microRefreshAttached) { win.contentView.removeChildView(microRefreshView); microRefreshAttached = false; currentMicroRefreshViewId = null; }
  currentSplitRatio = Math.max(25, Math.min(75, Number(splitRatio) || 50));
  currentSplitRatio2 = Math.max(43, Math.min(82, Number(aiRatios?.x2) || 66.67));
  if (Array.isArray(splitIds) && splitIds.length === 3) currentSplitRatio = Math.min(currentSplitRatio, currentSplitRatio2 - 18);
  resetThreeColumns = Array.isArray(splitIds) && splitIds.length === 3 && currentSplitRatio !== (Number(splitRatio) || 50);
  currentAiLayoutIds = Array.isArray(aiLayoutIds) ? aiLayoutIds : null;
  const aiColumnsMax = !Array.isArray(splitIds) && aiSplitEntries(currentAiLayoutIds || []).length === 3 ? 50 : 75;
  currentAiRatios = { x: Math.max(25,Math.min(aiColumnsMax,Number(aiRatios?.x)||50)), x2: Math.max(43,Math.min(82,Number(aiRatios?.x2)||currentSplitRatio2)), y: Math.max(25,Math.min(75,Number(aiRatios?.y)||50)) };
  currentAiTargets = aiViewTargets && typeof aiViewTargets === 'object' ? aiViewTargets : {};
  detachSplitterViews();
  for (const v of currentViews) win.contentView.removeChildView(v);
  currentViews = [];
  const serviceId = id => id.includes('::') ? id.split('::').at(-1) : id;
  if (Array.isArray(splitIds)) {
    const { width, height } = bounds;
    const usableH = Math.max(220, height - contentTop - 25);
    const gap = 5;
    const count = Math.min(4, splitIds.length);
    const firstW = Math.floor((width - gap) * currentSplitRatio / 100);
    const secondW = width - firstW - gap;
    const topH = Math.floor((usableH - gap) * currentAiRatios.y / 100);
    const availableW3 = width - 2 * gap;
    const firstW3 = Math.floor(availableW3 * currentSplitRatio / 100);
    const secondW3 = Math.floor(availableW3 * (currentSplitRatio2 - currentSplitRatio) / 100);
    splitIds.forEach((id, index) => {
      if (!id || !sites[serviceId(id)]) return;
      const view = makeView(id);
      if (!view) return;
      win.contentView.addChildView(view);
      let rect;
      if (count === 1) rect = { x: 0, y: contentTop, width, height: usableH };
      else if (count === 2) rect = { x: index === 0 ? 0 : firstW + gap, y: contentTop, width: index === 0 ? firstW : secondW, height: usableH };
      else if (count === 3) rect = { x: index === 0 ? 0 : index === 1 ? firstW3 + gap : firstW3 + secondW3 + 2 * gap, y: contentTop, width: index === 0 ? firstW3 : index === 1 ? secondW3 : availableW3 - firstW3 - secondW3, height: usableH };
      else {
        const col = index % 2;
        const row = Math.floor(index / 2);
        rect = { x: col === 0 ? 0 : firstW + gap, y: row === 0 ? contentTop : contentTop + topH + gap, width: col === 0 ? firstW : secondW, height: row === 0 ? topH : usableH - topH - gap };
      }
      view.setBounds(id.includes('::') && id.split('::').at(-1) === 'microinfluencers' ? fitMobilePreview(rect) : rect);
      currentViews.push(view);
    });
    syncSplitterViews();
    syncMicroRefreshView();
    if (resetThreeColumns) publishSplitRatios();
    return;
  }
  if (Array.isArray(aiLayoutIds) && aiLayoutIds.length) {
    const unique = [...new Set(aiLayoutIds)].filter(id => sites[serviceId(id)]).slice(0, 4);
    const { width, height } = bounds;
    const usableH = Math.max(220, height - contentTop - 25);
    const gap = 5;
    const x = currentAiRatios.x / 100;
    const y = currentAiRatios.y / 100;
    const widths = unique.length === 2 ? [Math.floor((width-gap)*x), 0] : unique.length === 3 ? [Math.floor((width-2*gap)*x), 0, 0] : [Math.floor((width-gap)*x), 0, 0, 0];
    if (unique.length === 2) widths[1] = width - gap - widths[0];
    if (unique.length === 3) { widths[1] = widths[2] = Math.floor((width - 2*gap - widths[0]) / 2); widths[2] = width - 2*gap - widths[0] - widths[1]; }
    if (unique.length === 4) widths[1] = width - gap - widths[0];
    unique.forEach((id, index) => {
      const view = makeView(id);
      if (!view) return;
      win.contentView.addChildView(view);
      let rect;
      if (unique.length === 1) rect = { x: 0, y: contentTop, width, height: usableH };
      else if (unique.length < 4) rect = { x: index === 0 ? 0 : widths.slice(0,index).reduce((a,b)=>a+b,0) + gap*index, y: contentTop, width: widths[index], height: usableH };
      else {
        const row = Math.floor(index / 2), col = index % 2;
        const colW = widths[col];
        const topH = Math.floor((usableH-gap)*y);
        const rowY = row === 0 ? contentTop : contentTop + topH + gap;
        rect = { x: col === 0 ? 0 : widths[0] + gap, y: rowY, width: colW, height: row === 0 ? topH : usableH - topH - gap };
      }
      view.setBounds(rect);
      currentViews.push(view);
    });
    syncSplitterViews();
    return;
  }
  const unique = [...new Set(ids)].filter(id => sites[serviceId(id)]).slice(0, 6);
  const { width, height } = bounds;
  const usableH = Math.max(220, height - contentTop - 25);
  const gap = 5;
  const cols = unique.length === 4 ? 2 : unique.length >= 5 ? 3 : Math.max(1, unique.length);
  const rows = Math.ceil(unique.length / cols);
  const cellW = Math.floor((width - gap * (cols - 1)) / cols);
  const cellH = Math.floor((usableH - gap * (rows - 1)) / rows);
  unique.forEach((id, i) => {
    const view = makeView(id);
    if (!view) return;
    win.contentView.addChildView(view);
    const row = Math.floor(i / cols);
    const centeredFinalPair = unique.length === 5 && row === 1;
    const x = centeredFinalPair ? Math.floor((width - (cellW * 2 + gap)) / 2) + (i % cols) * (cellW + gap) : (i % cols) * (cellW + gap);
      const rect = { x, y: contentTop + row * (cellH + gap), width: cellW, height: cellH };
      view.setBounds(id === 'microinfluencers' ? fitMobilePreview(rect) : rect);
    currentViews.push(view);
  });
}
function showWindow() {
  // Start on the display placed furthest right in Windows' display layout.
  // Compare the right edge, which also handles displays with different widths.
  // Position before maximizing so the window manager maximizes on that display.
  const rightDisplay = screen.getAllDisplays().reduce((right, display) =>
    display.bounds.x + display.bounds.width > right.bounds.x + right.bounds.width ? display : right
  );
  const area = rightDisplay.workArea;
  win = new BrowserWindow({
    x: area.x, y: area.y, width: area.width, height: area.height,
    minWidth: 1040, minHeight: 700,
    backgroundColor: '#0b0f14', title: 'MSG Hub', frame: false, thickFrame: true,
    icon: path.join(__dirname, '../assets/msghub.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  require('./desktop-branding.cjs').applyDesktopBranding({app,shell,win,exe:desktopLauncher});
  win.maximize();
  win.setMenu(null);
  win.setMenuBarVisibility(false);
  if (process.argv.includes('--dev')) win.loadURL('http://127.0.0.1:5174');
  else win.loadURL(desktopUi.url);
  win.on('resize', () => {
    layoutViews(currentLayoutIds, win.getContentBounds(), currentSplitIds, currentSplitRatio, currentAiLayoutIds, currentAiRatios, currentAiTargets);
  });
  win.on('close', () => {
    // The dev launcher treats Vite's nonzero exit after Electron closes as a
    // failure and pauses the CMD window. Mark an intentional window close so
    // INICIAR-WORKHUB.bat can exit cleanly instead.
    try { fsSync.writeFileSync(path.join(__dirname, '..', '.msghub-closed'), `${Date.now()}\n`, 'utf8'); } catch {}
  });
  win.on('closed', () => { win = null; currentViews = []; });
}
if (ownsProfile) app.whenReady().then(async () => {
  if (process.platform === 'win32' && fsSync.existsSync(desktopLauncher) && !app.isDefaultProtocolClient('msghub', desktopLauncher)) {
    app.setAsDefaultProtocolClient('msghub', desktopLauncher);
  }
  if (!process.argv.includes('--dev')) desktopUi = await require('./desktop-ui-server.cjs').startDesktopUi({ root: path.resolve(__dirname, '..') });
  timerService = createTimerService({
    filePath: path.join(app.getPath('userData'), 'work-timer.json'),
    onAlarm: (kind) => {
      const title = kind === 'work' ? 'Terminó el bloque de trabajo' : 'Terminó el descanso';
      const body = kind === 'work' ? 'Podés empezar tu pausa cuando termines la tarea actual.' : 'Cuando estés listo, volvé al trabajo.';
      if (Notification.isSupported()) {
        const notification = new Notification({ title, body, silent: false });
        notification.on('click', () => { if (win?.isMinimized()) win.restore(); win?.show(); win?.focus(); });
        notification.show();
      }
      if (process.platform === 'win32') {
        const ps = 'Add-Type -AssemblyName System.Windows.Forms; [System.Media.SystemSounds]::Exclamation.Play()';
        const executable = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        const sound = spawn(executable, ['-NoLogo','-NoProfile','-NonInteractive','-Command',ps], { windowsHide: true, stdio: 'ignore' });
        sound.unref();
      }
      win?.webContents.send('timer-state', timerService?.getState());
    }
  });
  timerService.subscribe(state => win?.webContents.send('timer-state', state));
  showWindow();
  require('./desktop-update-ipc.cjs').installDesktopUpdater({ app, ipcMain, dialog, host: () => win, root: path.resolve(__dirname, '..') });
  stopActivityMonitor = startActivityMonitor({powerMonitor,timerService,remoteViews,onReview:showPauseReview,onStatus:status=>timerService.setMonitorStatus(status)});
  if (timerService.getState().reviewPause) showPauseReview();
}).catch(error => { dialog.showErrorBox('No se pudo abrir MSG Hub', error.message); app.quit(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (!win) showWindow(); });
function isMainRenderer(event) {
  return win && event.sender === win.webContents && event.senderFrame === event.sender.mainFrame;
}
ipcMain.handle('get-whatsapp-draft', event => isMainRenderer(event) ? pendingDraft?.id : undefined);
ipcMain.handle('layout-views', (event, { ids, top, splitIds, splitRatio, aiLayoutIds, aiRatios, aiViewTargets, whatsAppDraftId }) => {
  if (!win) return;
  contentTop = Math.max(80, Math.round(top || 112));
  layoutViews(Array.isArray(ids) ? ids : [], win.getContentBounds(), Array.isArray(splitIds) ? splitIds : null, splitRatio, Array.isArray(aiLayoutIds) ? aiLayoutIds : null, aiRatios, aiViewTargets);
  if (!pendingDraft || whatsAppDraftId !== pendingDraft.id || !isMainRenderer(event)) return;
  const view = remoteViews.get(personalWhatsApp);
  if (!view || currentViews.length !== 1 || currentViews[0] !== view) return;

  const { url } = pendingDraft;
  pendingDraft = null;
  // WhatsApp Web fills the composer when opening this click-to-chat page.
  view.webContents.loadURL(url).catch(error => {
    if (error.code !== 'ERR_ABORTED') win?.webContents.send('view-error', { id: personalWhatsApp, code: error.code || 'LOAD_FAILED' });
  });
});
function showPauseReview() {
  if (!win || timerQuitting || !timerService.getState().reviewPause) return;
  if (pauseReviewWindow && !pauseReviewWindow.isDestroyed()) { pauseReviewWindow.show(); pauseReviewWindow.focus(); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  const review = new BrowserWindow({icon:path.join(__dirname,'../assets/msghub.ico'),width:660,height:650,minWidth:560,minHeight:580,parent:win,modal:true,show:false,autoHideMenuBar:true,backgroundColor:'#151b26',webPreferences:{preload:path.join(__dirname,'pause-review-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  pauseReviewWindow=review;
  review.loadFile(path.join(__dirname,'pause-review.html'));
  review.once('ready-to-show',()=>{review.show();review.focus();});
  review.on('closed',()=>{pauseReviewWindow=null;if(timerQuitting)return;if(!review.reviewResolved&&!review.reviewCancelled&&timerService.getState().reviewPause)timerService.command('cancel-pause-review');if(review.reviewResolved&&timerService.getState().reviewPause)setImmediate(showPauseReview);});
}
function assertPauseReview(event) {
  if (!pauseReviewWindow || event.sender !== pauseReviewWindow.webContents) throw new Error('Ventana no autorizada');
}
ipcMain.handle('pause-review-state',event=>{assertPauseReview(event);return timerService.getState();});
ipcMain.handle('pause-review-save',(event,payload)=>{assertPauseReview(event);const result=timerService.command('classify-pause',payload);pauseReviewWindow.reviewResolved=true;pauseReviewWindow.close();return result;});
ipcMain.handle('pause-review-cancel',event=>{assertPauseReview(event);timerService.command('cancel-pause-review');pauseReviewWindow.reviewCancelled=true;pauseReviewWindow.close();});
ipcMain.handle('timer-get-state', () => timerService?.getState());
ipcMain.handle('timer-command', (_event, { action, payload } = {}) => {
  if (!timerService) throw new Error('El temporizador todavía no está listo.');
  const result = timerService.command(action, payload);
  if (result.reviewPause) showPauseReview();
  return result;
});
function publishSplitRatios() {
  const globalThree = Array.isArray(currentSplitIds) && currentSplitIds.length === 3;
  win?.webContents.send('split-ratios-changed', {
    x: Array.isArray(currentSplitIds) ? currentSplitRatio : currentAiRatios.x,
    x2: globalThree ? currentSplitRatio2 : currentAiRatios.x2,
    y: currentAiRatios.y
  });
}
function applySplitRatios({ x, x2, y } = {}) {
  const global = Array.isArray(currentSplitIds);
  const count = global ? Math.min(4, currentSplitIds?.length || 0) : aiSplitEntries(currentAiLayoutIds || []).length;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, Math.round((Number(value) || 50) * 100) / 100));
  const clampX = value => clamp(value, 25, global && count === 3 ? currentSplitRatio2 - 18 : !global && count === 3 ? 50 : 75);
  const clampY = value => clamp(value, 25, 75);
  if (x !== undefined) {
    currentSplitRatio = clampX(x);
    currentAiRatios.x = clampX(x);
  }
  if (x2 !== undefined && global && count === 3) { currentSplitRatio2 = clamp(x2, currentSplitRatio + 18, 82); currentAiRatios.x2 = currentSplitRatio2; }
  if (y !== undefined) currentAiRatios.y = clampY(y);
  resizeCurrentSplitViews();
  publishSplitRatios();
  return { x: Array.isArray(currentSplitIds) ? currentSplitRatio : currentAiRatios.x, y: currentAiRatios.y };
}
ipcMain.on('splitter-pointer', (_event, { axis, screenX, screenY } = {}) => {
  if (!win || !['x', 'x2', 'y'].includes(axis)) return;
  const bounds = win.getContentBounds();
  const usableH = Math.max(220, bounds.height - contentTop - 25);
  if (axis === 'x' || axis === 'x2') {
    const global = Array.isArray(currentSplitIds);
    const ids = global ? currentSplitIds : currentAiLayoutIds;
    const count = global ? Math.min(4, ids?.length || 0) : aiSplitEntries(ids || []).length;
    if (global && count === 3) {
      const available = bounds.width - 10;
      const ratio = ((Number(screenX) - bounds.x - (axis === 'x' ? 2.5 : 7.5)) / available) * 100;
      applySplitRatios(axis === 'x' ? { x: ratio } : { x2: ratio });
      return;
    }
    if (axis === 'x2') return;
    const available = !global && count === 3 ? bounds.width - 10 : bounds.width - 5;
    const offset = !global && count === 3 ? 5 : 0;
    const x = ((Number(screenX) - bounds.x - offset) / available) * 100;
    applySplitRatios({ x });
  } else {
    const y = ((Number(screenY) - bounds.y - contentTop - 2.5) / (usableH - 5)) * 100;
    applySplitRatios({ y });
  }
});
ipcMain.on('splitter-drag-state', (_event, axis) => {
  splitterDraggingAxis = axis === 'x' || axis === 'x2' || axis === 'y' ? axis : null;
  syncSplitterViews();
});
ipcMain.on('micro-preview-refresh', () => {
  const view = currentMicroRefreshViewId ? remoteViews.get(currentMicroRefreshViewId) : null;
  if (view && !view.webContents.isDestroyed()) view.webContents.reloadIgnoringCache();
});
ipcMain.handle('close-ai-view', (_event, viewId) => {
  if (typeof viewId !== 'string' || !viewId.startsWith('ai-chat-')) return { ok: false };
  const view = remoteViews.get(viewId);
  if (!view) return { ok: true };
  try { win?.contentView.removeChildView(view); } catch {}
  try { view.webContents.close({ waitForBeforeUnload: false }); } catch {}
  remoteViews.delete(viewId);
  currentViews = currentViews.filter(item => item !== view);
  return { ok: true };
});
ipcMain.handle('reload-view', async (_event, { viewId, login = false } = {}) => {
  const view = remoteViews.get(viewId);
  if (!view || view.webContents.isDestroyed()) return { ok: false, error: 'El panel no está disponible. Volvé a seleccionarlo.' };
  const serviceId = viewId.includes('::') ? viewId.split('::')[1] : viewId;
  try {
    if (login) {
      if (!['gpt-personal', 'gpt-alterframe'].includes(serviceId)) return { ok: false, error: 'Este panel no es ChatGPT.' };
      await view.webContents.loadURL('https://chatgpt.com/auth/login');
    } else {
      view.webContents.reloadIgnoringCache();
    }
    return { ok: true };
  } catch (error) {
    if (error.code === 'ERR_ABORTED') return { ok: true };
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('set-theme', (_event, theme) => {
  currentTheme = theme === 'light' ? 'light' : 'dark';
  for (const view of remoteViews.values()) {
    if (!view.webContents.isDestroyed()) applyRemoteTheme(view.webContents, currentTheme);
  }
  return currentTheme;
});
ipcMain.handle('set-messaging-mutes', (_event, ids) => {
  const valid = new Set(ACCOUNT_CATALOG.map(account => account.id));
  mutedMessagingServices = new Set(Array.isArray(ids) ? ids.filter(id => valid.has(id)) : []);
  const changed = applyMessagingAudioPreferences(remoteViews, [...mutedMessagingServices]);
  return { ok:true, muted:[...mutedMessagingServices], changed };
});
ipcMain.handle('window-control', (_event, action) => {
  if (!win) return;
  if (action === 'minimize') win.minimize();
  else if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
  else if (action === 'close') win.close();
});
ipcMain.handle('open-external', async (_event, url) => {
  if (/^https:\/\//.test(url)) await shell.openExternal(url);
});

ipcMain.on('private-config-get',(event)=>{event.returnValue=win&&event.sender===win.webContents&&event.senderFrame===event.sender.mainFrame?privateConfig:{};});
