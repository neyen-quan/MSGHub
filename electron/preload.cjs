const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('workhub', {
  privateConfig: ipcRenderer.sendSync('private-config-get'),
  desktopUpdate: () => ipcRenderer.invoke('desktop-update-install'),
  desktopReady: () => ipcRenderer.invoke('desktop-update-ready'),
  getTimerState: () => ipcRenderer.invoke('timer-get-state'),
  timerCommand: (action, payload = {}) => ipcRenderer.invoke('timer-command', { action, payload }),
  onTimerState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('timer-state', listener);
    return () => ipcRenderer.removeListener('timer-state', listener);
  },
  layout: (ids, top, splitIds = null, splitRatio = 50, aiLayoutIds = null, aiRatios = null, aiViewTargets = null, whatsAppDraftId = null) => ipcRenderer.invoke('layout-views', { ids, top, splitIds, splitRatio, aiLayoutIds, aiRatios, aiViewTargets, whatsAppDraftId }),
  getWhatsAppDraft: () => ipcRenderer.invoke('get-whatsapp-draft'),
  onWhatsAppDraft: callback => {
    const listener = (_event, id) => callback(id);
    ipcRenderer.on('whatsapp-draft', listener);
    return () => ipcRenderer.removeListener('whatsapp-draft', listener);
  },
  onSplitRatiosChanged: callback => {
    const listener = (_event, ratios) => callback(ratios);
    ipcRenderer.on('split-ratios-changed', listener);
    return () => ipcRenderer.removeListener('split-ratios-changed', listener);
  },
  reloadView: (viewId, login = false) => ipcRenderer.invoke('reload-view', { viewId, login }),
  closeAiView: viewId => ipcRenderer.invoke('close-ai-view', viewId),
  setTheme: theme => ipcRenderer.invoke('set-theme', theme),
  setMessagingMutes: ids => ipcRenderer.invoke('set-messaging-mutes', Array.isArray(ids) ? ids : []),
  removeMessageTab: id => ipcRenderer.invoke('remove-message-tab', id),
  windowControl: action => ipcRenderer.invoke('window-control', action),
  openExternal: url => ipcRenderer.invoke('open-external', url),
  onViewError: callback => ipcRenderer.on('view-error', (_event, data) => callback(data)),
  onAiViewNavigation: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('ai-view-navigation', listener);
    return () => ipcRenderer.removeListener('ai-view-navigation', listener);
  }
});
