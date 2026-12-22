/** IPC channel names: the single list shared by main and preload (ARC-030). */
export const Channels = {
  getStatus: 'app.getStatus',
  openQueueManager: 'qm.open',
  listObjects: 'qm.listObjects',
  describeObjects: 'qm.describeObjects',
  closeQueueManager: 'qm.close',
  connectionLost: 'qm.connectionLost',
  getSettings: 'settings.get',
  saveSettings: 'settings.save',
  clearRecentConnections: 'settings.clearRecent',
  chooseMqClientFolder: 'settings.chooseMqClientFolder',
  settingsChanged: 'settings.changed',
  menuCommand: 'app.menuCommand',
} as const;
