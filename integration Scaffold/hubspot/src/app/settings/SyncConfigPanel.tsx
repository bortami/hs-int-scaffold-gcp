import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Divider,
  Flex,
  hubspot,
  LoadingSpinner,
  Select,
  Text,
} from '@hubspot/ui-extensions';
import { INTEGRATION_API_BASE_URL } from './config';
import type { SyncConfig, SyncConfigState, SyncDirection } from './types';

/**
 * TODO: Define the object types this integration syncs.
 * Each entry is { label: display name, value: internal slug used by the backend }.
 */
const SYNCABLE_OBJECT_TYPES = [
  { label: 'Contacts', value: 'contacts' },
  // { label: 'Companies', value: 'companies' },
];

const SYNC_DIRECTION_OPTIONS: Array<{ label: string; value: SyncDirection }> = [
  { label: 'External → HubSpot (one-way)', value: 'external_to_hs' },
  { label: 'HubSpot → External (one-way)', value: 'hs_to_external' },
  { label: 'Bidirectional', value: 'bidirectional' },
];

type Props = {
  portalId: number;
};

export const SyncConfigPanel = ({ portalId }: Props) => {
  const [state, setState] = useState<SyncConfigState>({ status: 'loading' });
  // Local form state, separate from persisted config
  const [draft, setDraft] = useState<SyncConfig | null>(null);

  const fetchConfig = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const response = await hubspot.fetch(
        `${INTEGRATION_API_BASE_URL}/config`,
        { method: 'GET' }
      );

      if (!response.ok) {
        throw new Error(`Status ${response.status}`);
      }

      const config: SyncConfig = await response.json();
      setState({ status: 'ready', config });
      setDraft(config);
    } catch {
      setState({ status: 'error', message: 'Could not load sync configuration. Please refresh.' });
    }
  }, [portalId]);

  useEffect(() => {
    fetchConfig();
  }, [fetchConfig]);

  const handleSave = async () => {
    if (!draft) return;
    setState({ status: 'saving' });
    try {
      const response = await hubspot.fetch(
        `${INTEGRATION_API_BASE_URL}/config`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(draft),
        }
      );

      if (!response.ok) {
        throw new Error(`Status ${response.status}`);
      }

      const saved: SyncConfig = await response.json();
      setState({ status: 'saved' });
      setDraft(saved);
      // Reset to 'ready' after brief confirmation
      setTimeout(() => setState({ status: 'ready', config: saved }), 2000);
    } catch {
      setState({ status: 'error', message: 'Failed to save configuration. Please try again.' });
    }
  };

  const toggleObjectType = (value: string) => {
    if (!draft) return;
    const next = draft.enabledObjectTypes.includes(value)
      ? draft.enabledObjectTypes.filter((t) => t !== value)
      : [...draft.enabledObjectTypes, value];
    setDraft({ ...draft, enabledObjectTypes: next });
  };

  if (state.status === 'loading') {
    return (
      <Flex direction="row" gap="sm" align="center">
        <LoadingSpinner label="Loading configuration..." size="sm" />
        <Text>Loading configuration...</Text>
      </Flex>
    );
  }

  if (state.status === 'error') {
    return (
      <Flex direction="column" gap="md">
        <Alert title="Configuration error" variant="danger">
          {state.message}
        </Alert>
        <Button variant="secondary" onClick={fetchConfig}>
          Retry
        </Button>
      </Flex>
    );
  }

  const isSaving = state.status === 'saving';
  const justSaved = state.status === 'saved';

  return (
    <Flex direction="column" gap="lg">
      {justSaved && (
        <Alert title="Saved" variant="success">
          Sync configuration updated successfully.
        </Alert>
      )}

      <Select
        label="Sync direction"
        name="syncDirection"
        options={SYNC_DIRECTION_OPTIONS}
        value={draft?.syncDirection}
        onChange={(value) => draft && setDraft({ ...draft, syncDirection: value as SyncDirection })}
      />

      <Flex direction="column" gap="sm">
        <Text>Object types to sync</Text>
        {SYNCABLE_OBJECT_TYPES.map(({ label, value }) => {
          const isEnabled = draft?.enabledObjectTypes.includes(value) ?? false;
          return (
            <Flex key={value} direction="row" gap="sm" align="center">
              <Button
                variant={isEnabled ? 'primary' : 'secondary'}
                onClick={() => toggleObjectType(value)}
                disabled={isSaving}
              >
                {isEnabled ? '✓ ' : ''}{label}
              </Button>
            </Flex>
          );
        })}
        <Text format="microcopy">
          Only enabled object types will be synced on each poll cycle.
        </Text>
      </Flex>

      <Divider />

      <Button
        variant="primary"
        onClick={handleSave}
        disabled={isSaving || !draft}
      >
        {isSaving ? 'Saving...' : 'Save configuration'}
      </Button>
    </Flex>
  );
};
