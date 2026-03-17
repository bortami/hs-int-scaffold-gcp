import { useState } from 'react';
import {
  Divider,
  Flex,
  Heading,
  hubspot,
  Text,
} from '@hubspot/ui-extensions';
import { EXTERNAL_SYSTEM_NAME } from './config';
import { ConnectionPanel } from './ConnectionPanel';
import { SyncConfigPanel } from './SyncConfigPanel';

hubspot.extend<'settings'>(({ context }) => (
  <SettingsPage portalId={context.portal.id} />
));

type Props = {
  portalId: number;
};

const SettingsPage = ({ portalId }: Props) => {
  const [isConnected, setIsConnected] = useState(false);

  return (
    <Flex direction="column" gap="xl">
      <Flex direction="column" gap="xs">
        <Heading size="md">{EXTERNAL_SYSTEM_NAME} Integration</Heading>
        <Text format="smalltext">
          Manage your connection and configure how data syncs between HubSpot and{' '}
          {EXTERNAL_SYSTEM_NAME}.
        </Text>
      </Flex>

      <Divider />

      <Flex direction="column" gap="sm">
        <Heading size="sm">Connection</Heading>
        <ConnectionPanel
          portalId={portalId}
          onConnectionChange={setIsConnected}
        />
      </Flex>

      {isConnected && (
        <>
          <Divider />
          <Flex direction="column" gap="sm">
            <Heading size="sm">Sync Configuration</Heading>
            <Text format="smalltext">
              Control which objects are synced and in which direction.
            </Text>
            <SyncConfigPanel portalId={portalId} />
          </Flex>
        </>
      )}
    </Flex>
  );
};
