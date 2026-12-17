export type SyncEventMessage =
  | { type: 'PROJECT_SAVED'; projectId: string; revision: number; tabId: string; timestamp: string }
  | { type: 'PROJECT_TRASHED'; projectId: string; tabId: string }
  | { type: 'PROJECT_RESTORED'; projectId: string; tabId: string }
  | { type: 'BACKUP_IMPORTED'; tabId: string };

const CHANNEL_NAME = 'rheolyra_1_4_development_sync';

export class TabSyncBus {
  readonly tabId: string;
  private channel: BroadcastChannel | null = null;
  private listeners = new Set<(msg: SyncEventMessage) => void>();

  constructor(tabId?: string) {
    this.tabId =
      tabId ??
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `tab-${Math.random().toString(36).slice(2, 10)}`);

    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(CHANNEL_NAME);
      this.channel.onmessage = (ev) => {
        const msg = ev.data as SyncEventMessage;
        if (!msg || msg.tabId === this.tabId) return;
        for (const cb of this.listeners) cb(msg);
      };
    }
  }

  publish(msg: SyncEventMessage): void {
    this.channel?.postMessage(msg);
  }

  subscribe(cb: (msg: SyncEventMessage) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  close(): void {
    this.listeners.clear();
    this.channel?.close();
    this.channel = null;
  }
}
