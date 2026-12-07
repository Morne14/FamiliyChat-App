const { app, BrowserWindow, shell, Notification, ipcMain, Tray, Menu, nativeImage } = require('electron');
const path = require('path');

const isDev = !app.isPackaged;
let mainWindow = null;
let tray = null;
let quitting = false;

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// Closing the window hides it to the tray instead of quitting, so messages keep arriving and notifying.
function createTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'tray.png')).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('FamilyChat');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open FamilyChat', click: showWindow },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 760,
    minHeight: 520,
    title: 'FamilyChat',
    backgroundColor: '#111b21',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Standard Edit menu (Ctrl+C/V/X/A, undo) and a right-click menu, so copy/paste always work even with the menu bar hidden
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ role: 'quit' }] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] },
  ]));
  mainWindow.webContents.on('context-menu', (_e, p) => {
    const items = [];
    if (p.isEditable) items.push({ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' });
    if (p.selectionText || p.isEditable) items.push({ role: 'copy' });
    if (p.isEditable) items.push({ role: 'paste' }, { role: 'selectAll' });
    else if (p.selectionText) items.push({ role: 'selectAll' });
    if (items.length) Menu.buildFromTemplate(items).popup();
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5273');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  // External links open in the real browser, never inside the app window — and only web links: a message can
  // contain any text, so file:, smb:, ms-*: and other schemes must never reach the OS.
  const isWebUrl = (u) => {
    try { const p = new URL(u).protocol; return p === 'https:' || p === 'http:'; } catch { return false; }
  };
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // The app window itself must never navigate to anything else (a stray link click would replace the whole UI)
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const here = mainWindow.webContents.getURL();
    if (url !== here && !url.startsWith('http://localhost:5273')) {
      e.preventDefault();
      if (isWebUrl(url)) shell.openExternal(url);
    }
  });

  mainWindow.on('close', (e) => {
    if (!quitting) { e.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

// A second launch used to open a second window and a second realtime connection (double notifications):
// instead, bring the existing window forward.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

app.whenReady().then(() => {
  createWindow();
  // A tray failure must never stop the app from opening
  try { createTray(); } catch (e) { console.error('tray unavailable:', e.message); }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => { quitting = true; });

// The window only hides (see createTray); the app quits from the tray menu.
app.on('window-all-closed', () => {});

// Native desktop notification, raised from the renderer. conversationId is
// passed straight through unexamined — this process has no idea what it
// means, it just hands it back on click so the renderer can navigate there.
// Previously only title/body ever crossed this bridge, so a click could only
// focus the window, never jump to the conversation the message was for.
// Fetch a calendar (.ics) feed for the renderer: https only, size-capped, text only
ipcMain.handle('fetch-ics', async (_e, url) => {
  if (typeof url !== 'string' || !/^https:\/\/[^\s]+$/i.test(url)) throw new Error('Calendar link must start with https://');
  const res = await fetch(url, { headers: { Accept: 'text/calendar' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('Calendar link returned ' + res.status);
  const text = await res.text();
  if (text.length > 8 * 1024 * 1024) throw new Error('That calendar is too large');
  return text;
});

ipcMain.handle('notify', (_e, { title, body, conversationId }) => {
  if (!Notification.isSupported()) return false;
  const n = new Notification({ title: title || 'FamilyChat', body: body || '' });
  n.on('click', () => {
    if (!mainWindow) return;
    mainWindow.show();
    mainWindow.focus();
    if (conversationId) mainWindow.webContents.send('notification-click', conversationId);
  });
  n.show();
  return true;
});

// Badge / flash the taskbar when a message arrives while unfocused
ipcMain.handle('flash', () => {
  if (mainWindow && !mainWindow.isFocused()) mainWindow.flashFrame(true);
  return true;
});

// Unread count shown in the tray tooltip
ipcMain.handle('unread', (_e, n) => {
  if (tray) tray.setToolTip(n > 0 ? `FamilyChat — ${n} unread` : 'FamilyChat');
  return true;
});

ipcMain.handle('isFocused', () => !!(mainWindow && mainWindow.isFocused()));
