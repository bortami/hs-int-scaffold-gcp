export type ConnectionStatus = 'loading' | 'connected' | 'disconnected' | 'error';

export type ConnectionState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'disconnected'; authUrl: string }
  | {
      status: 'connected';
      accountName: string;
      connectedAt: string;
    };

export type SyncDirection = 'external_to_hs' | 'hs_to_external' | 'bidirectional';

export type SyncConfig = {
  syncDirection: SyncDirection;
  enabledObjectTypes: string[];
};

export type SyncConfigState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; config: SyncConfig }
  | { status: 'saving' }
  | { status: 'saved' };
