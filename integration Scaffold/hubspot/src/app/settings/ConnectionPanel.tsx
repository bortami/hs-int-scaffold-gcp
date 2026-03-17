import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Divider,
  Flex,
  hubspot,
  Link,
  LoadingSpinner,
  StatusTag,
  Text,
} from '@hubspot/ui-extensions';
import { EXTERNAL_SYSTEM_NAME, INTEGRATION_API_BASE_URL } from './config';
import type { ConnectionState } from './types';

type Props = {
  portalId: number;
  onConnectionChange: (connected: boolean) => void;
};

export const ConnectionPanel = ({ portalId, onConnectionChange }: Props) => {
  const [state, setState] = useState<ConnectionState>({ status: 'loading' });
  const [isDisconnecting, setIsDisconnecting] = useState(false);

  const fetchStatus = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const response = await hubspot.fetch(
        `${INTEGRATION_API_BASE_URL}/connection/status`,
        { method: 'GET' }
      );

      if (!response.ok) {
        throw new Error(`Status ${response.status}`);
      }

      const data = await response.json();

      if (data.connected) {
        setState({
          status: 'connected',
          accountName: data.accountName,
          connectedAt: data.connectedAt,
        });
        onConnectionChange(true);
      } else {
        setState({
          status: 'disconnected',
          // Backend generates the full auth URL including CSRF state token.
          // The URL is portal-scoped so each load produces a fresh one.
          authUrl: data.authUrl,
        });
        onConnectionChange(false);
      }
    } catch {
      setState({ status: 'error', message: 'Could not load connection status. Please refresh.' });
      onConnectionChange(false);
    }
  }, [portalId, onConnectionChange]);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  const handleDisconnect = async () => {
    setIsDisconnecting(true);
    try {
      const response = await hubspot.fetch(
        `${INTEGRATION_API_BASE_URL}/connection/disconnect`,
        { method: 'POST' }
      );

      if (!response.ok) {
        throw new Error(`Status ${response.status}`);
      }

      await fetchStatus();
    } catch {
      setState({ status: 'error', message: 'Disconnect failed. Please try again.' });
      onConnectionChange(false);
    } finally {
      setIsDisconnecting(false);
    }
  };

  if (state.status === 'loading') {
    return (
      <Flex direction="row" gap="sm" align="center">
        <LoadingSpinner label="Checking connection..." size="sm" />
        <Text>Checking connection...</Text>
      </Flex>
    );
  }

  if (state.status === 'error') {
    return (
      <Flex direction="column" gap="md">
        <Alert title="Connection error" variant="danger">
          {state.message}
        </Alert>
        <Button variant="secondary" onClick={fetchStatus}>
          Retry
        </Button>
      </Flex>
    );
  }

  if (state.status === 'disconnected') {
    return (
      <Flex direction="column" gap="md">
        <Flex direction="row" gap="sm" align="center">
          <StatusTag variant="danger">Disconnected</StatusTag>
          <Text>Not connected to {EXTERNAL_SYSTEM_NAME}.</Text>
        </Flex>
        <Text format="smalltext">
          Connect your {EXTERNAL_SYSTEM_NAME} account to enable syncing. You will be
          redirected to {EXTERNAL_SYSTEM_NAME} to authorize access and then returned here.
        </Text>
        {/*
         * HubSpot settings pages cannot use window.location. The backend
         * generates a signed, time-limited auth URL with a CSRF state token.
         * The user clicks this Link to begin the external OAuth flow.
         */}
        <Link href={state.authUrl}>
          Connect to {EXTERNAL_SYSTEM_NAME}
        </Link>
        <Divider />
        <Button variant="secondary" onClick={fetchStatus}>
          Refresh status
        </Button>
      </Flex>
    );
  }

  // status === 'connected'
  return (
    <Flex direction="column" gap="md">
      <Flex direction="row" gap="sm" align="center">
        <StatusTag variant="success">Connected</StatusTag>
        <Text>{state.accountName}</Text>
      </Flex>
      <Text format="smalltext">
        Connected since {new Date(state.connectedAt).toLocaleDateString()}.
      </Text>
      <Button
        variant="destructive"
        onClick={handleDisconnect}
        disabled={isDisconnecting}
      >
        {isDisconnecting ? 'Disconnecting...' : `Disconnect from ${EXTERNAL_SYSTEM_NAME}`}
      </Button>
    </Flex>
  );
};
