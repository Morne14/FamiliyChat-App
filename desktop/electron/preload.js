const { contextBridge, ipcRenderer } = require('electron');

// Minimal, explicit surface — the renderer gets no direct node access.
contextBridge.exposeInMainWorld('desktop', {
  notify: (title, body, conversationId) => ipcRenderer.invoke('notify', { title, body, conversationId }),
  flash: () => ipcRenderer.invoke('flash'),
  isFocused: () => ipcRenderer.invoke('isFocused'),
  setUnread: (n) => ipcRenderer.invoke('unread', n),
  // Fired by main.js when the user clicks a notification — lets the renderer
  // jump to the conversation it was for instead of just focusing the window.
  onNotificationClick: (callback) => {
    const handler = (_e, conversationId) => callback(conversationId);
    ipcRenderer.on('notification-click', handler);
    return () => ipcRenderer.removeListener('notification-click', handler);
  },
  fetchIcs: (url) => ipcRenderer.invoke('fetch-ics', url),
  isDesktop: true,
});
