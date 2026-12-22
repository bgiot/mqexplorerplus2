/** IPC channel names: the single list shared by main and preload (ARC-030). */
export const Channels = {
  getStatus: 'app.getStatus',
  openQueueManager: 'qm.open',
  listObjects: 'qm.listObjects',
  describeObjects: 'qm.describeObjects',
  closeQueueManager: 'qm.close',
  connectionLost: 'qm.connectionLost',
  getTheme: 'settings.getTheme',
  setTheme: 'settings.setTheme',
} as const;
