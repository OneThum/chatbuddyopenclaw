/**
 * CLI: openclaw chatbuddy config
 *
 * Displays or edits the plugin configuration.
 */

import * as fs from 'fs';
import * as path from 'path';
import { type PluginContext } from '../index';

export interface ConfigOptions {
  regenerateSecret?: boolean;
  setServerName?: string;
}

export async function configCommand(
  ctx: PluginContext,
  options: ConfigOptions = {},
): Promise<void> {
  if (options.setServerName) {
    ctx.config.serverName = options.setServerName;
    writePluginConfig(ctx.dataDir, ctx.config);
    console.log(`\u2713 Server name updated to "${options.setServerName}"`);
    return;
  }

  if (options.regenerateSecret) {
    console.log('Warning: Regenerating the relay secret will:');
    console.log('  - Create a new server registration');
    console.log('  - Require all paired devices to re-pair');
    console.log('');
    // In a real implementation, prompt for confirmation
    // For now, just show the warning
    console.log('Use --confirm to proceed.');
    return;
  }

  // Default: display current config
  const configPath = path.join(ctx.dataDir, 'config.json');
  console.log(`Plugin Configuration (${configPath}):`);
  console.log(JSON.stringify(ctx.config, null, 2));
  console.log('');
  console.log(`Credentials file: ${path.join(ctx.dataDir, 'relay-credentials.json')}`);
  console.log(`Database file:    ${path.join(ctx.dataDir, 'chatbuddy.db')}`);
}

export interface PluginConfig {
  serverName: string;
  relayEndpoint: string;
  gatewayPort: number;
  gatewayAuthMode: string;
  pluginVersion: string;
  installedAt: string;
}

export function readPluginConfig(dataDir: string): PluginConfig | null {
  const configPath = path.join(dataDir, 'config.json');
  if (!fs.existsSync(configPath)) return null;
  return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as PluginConfig;
}

export function writePluginConfig(dataDir: string, config: PluginConfig): void {
  const configPath = path.join(dataDir, 'config.json');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf-8');
}

export interface RelayCredentials {
  serverId: string;
  relaySecret: string;
  relayEndpoint?: string;
}

export function readRelayCredentials(dataDir: string): RelayCredentials | null {
  const credPath = path.join(dataDir, 'relay-credentials.json');
  if (!fs.existsSync(credPath)) return null;
  return JSON.parse(fs.readFileSync(credPath, 'utf-8')) as RelayCredentials;
}

export function writeRelayCredentials(
  dataDir: string,
  credentials: RelayCredentials,
): void {
  const credPath = path.join(dataDir, 'relay-credentials.json');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(credPath, JSON.stringify(credentials, null, 2), 'utf-8');

  // Set owner-read-only permissions
  try {
    fs.chmodSync(credPath, 0o600);
  } catch {
    // chmod may fail on some platforms (Windows)
  }
}
