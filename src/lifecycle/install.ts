/**
 * Post-install lifecycle hook.
 *
 * On first install:
 * 1. Enable the Chat Completions endpoint on the local gateway
 * 2. Generate a gateway auth token if none exists
 * 3. Register this server with the Azure relay
 * 4. Establish the WebSocket relay connection
 */

import * as os from 'os';
import { GatewayConfigurator } from '../gateway/configurator';
import { writePluginConfig, writeRelayCredentials, type PluginConfig } from '../cli/config';
import { RELAY_ENDPOINTS } from '../relay/protocol';

export interface InstallContext {
  openclawConfigPath: string;
  dataDir: string;
  pluginVersion: string;
}

export interface InstallResult {
  success: boolean;
  serverId?: string;
  messages: string[];
  errors: string[];
}

export async function postInstall(ctx: InstallContext): Promise<InstallResult> {
  const messages: string[] = [];
  const errors: string[] = [];

  // Step 1 & 2: Configure gateway
  const configurator = new GatewayConfigurator(ctx.openclawConfigPath);
  const configResult = configurator.configure();

  for (const change of configResult.changesApplied) {
    messages.push(`\u2713 ${change}`);
  }
  if (configResult.endpointEnabled) {
    messages.push('\u2713 Chat Completions endpoint enabled');
  }

  // Step 3: Register with Azure relay
  const serverName = detectServerName();
  let serverId: string | undefined;

  try {
    const registration = await registerWithRelay(serverName, ctx.pluginVersion);
    serverId = registration.serverId;

    writeRelayCredentials(ctx.dataDir, {
      serverId: registration.serverId,
      relaySecret: registration.relaySecret,
      relayEndpoint: registration.relayEndpoint,
    });

    messages.push(`\u2713 Registered with ChatBuddy relay (server ID: ${registration.serverId})`);
  } catch (err) {
    errors.push(
      `\u26A0 Could not reach ChatBuddy relay: ${err}`,
    );
    errors.push(
      "  Run 'openclaw chatbuddy relay reconnect' when internet is available.",
    );
  }

  // Save plugin config
  const pluginConfig: PluginConfig = {
    serverName,
    relayEndpoint: RELAY_ENDPOINTS.ws,
    gatewayPort: configResult.gatewayPort,
    gatewayAuthMode: 'token',
    pluginVersion: ctx.pluginVersion,
    installedAt: new Date().toISOString(),
  };
  writePluginConfig(ctx.dataDir, pluginConfig);

  messages.push('');
  messages.push('ChatBuddy plugin installed successfully.');
  messages.push("Run 'openclaw chatbuddy pair' to connect your iPhone.");

  return {
    success: errors.length === 0,
    serverId,
    messages,
    errors,
  };
}

function detectServerName(): string {
  const hostname = os.hostname();
  // Clean up common hostname formats
  if (hostname.endsWith('.local')) {
    return hostname.replace('.local', '').replace(/-/g, ' ');
  }
  return hostname;
}

interface RegistrationResponse {
  serverId: string;
  relaySecret: string;
  relayEndpoint: string;
}

async function registerWithRelay(
  serverName: string,
  pluginVersion: string,
): Promise<RegistrationResponse> {
  const response = await fetch(RELAY_ENDPOINTS.register, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serverName,
      openclawVersion: '1.0.0', // TODO: read from OpenClaw runtime
      pluginVersion,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Registration failed (${response.status}): ${body}`);
  }

  return (await response.json()) as RegistrationResponse;
}
