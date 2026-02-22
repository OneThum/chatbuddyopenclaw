/**
 * Pre-uninstall lifecycle hook.
 *
 * 1. Disconnect the relay WebSocket gracefully
 * 2. Deregister this server from the Azure relay
 * 3. Revoke all outstanding pairing tokens
 * 4. Clean up plugin data
 */

import * as fs from 'fs';
import * as path from 'path';
import { readRelayCredentials } from '../cli/config';
import { RELAY_ENDPOINTS } from '../relay/protocol';

export interface UninstallContext {
  dataDir: string;
}

export async function preUninstall(ctx: UninstallContext): Promise<void> {
  const credentials = readRelayCredentials(ctx.dataDir);

  // Deregister from relay
  if (credentials) {
    try {
      const url = RELAY_ENDPOINTS.deregister(credentials.serverId);
      const response = await fetch(url, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${credentials.relaySecret}`,
        },
      });

      if (response.ok) {
        console.log('\u2713 Deregistered from ChatBuddy relay');
      } else {
        console.warn(`\u26A0 Could not deregister from relay (${response.status})`);
      }
    } catch (err) {
      console.warn(`\u26A0 Could not reach relay for deregistration: ${err}`);
    }
  }

  // Clean up plugin data files
  const filesToClean = [
    'config.json',
    'relay-credentials.json',
    'chatbuddy.db',
    'chatbuddy.db-wal',
    'chatbuddy.db-shm',
  ];

  for (const file of filesToClean) {
    const filePath = path.join(ctx.dataDir, file);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  console.log('\u2713 Plugin data cleaned up');
  console.log('');
  console.log('Note: ChatBuddy clients paired to this server will no longer be able to connect.');
  console.log('They will see a "server offline" message in the app.');
}
