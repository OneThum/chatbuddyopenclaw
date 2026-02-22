/**
 * CLI: openclaw chatbuddy status
 *
 * Displays relay connection status, server info, and paired device summary.
 */

import { type PluginContext } from '../index';

export async function statusCommand(ctx: PluginContext): Promise<void> {
  const state = ctx.connector.connectionState;
  const sessionId = ctx.connector.currentSessionId;
  const uptimeMs = ctx.connector.uptime;
  const reconnections = ctx.connector.reconnections;
  const deviceCounts = ctx.store.deviceCount();

  let latencyStr = 'N/A';
  if (state === 'connected') {
    try {
      const latency = await ctx.connector.measureLatency();
      latencyStr = `${latency}ms`;
    } catch {
      latencyStr = 'timeout';
    }
  }

  const uptime = uptimeMs ? formatUptime(uptimeMs) : 'N/A';
  const stateLabel = formatState(state);

  const gatewayHealth = await ctx.gateway.healthCheck();
  const gatewayStatus = gatewayHealth.reachable
    ? `reachable \u2713 (${gatewayHealth.latencyMs}ms)`
    : 'unreachable \u2717';

  const output = `
ChatBuddy Plugin v${ctx.pluginVersion}
${'─'.repeat(30)}
Server ID:       ${ctx.credentials.serverId}
Server Name:     ${ctx.config.serverName}
Relay Endpoint:  ${ctx.credentials.relayEndpoint || 'wss://relay.chatbuddyai.app/v1/server'}
Relay Status:    ${stateLabel}${sessionId ? ` (session: ${sessionId})` : ''}
Relay Latency:   ${latencyStr}
Uptime:          ${uptime}
Reconnections:   ${reconnections}

Gateway:
  Address:       127.0.0.1:${ctx.gatewayPort}
  Auth Mode:     token
  Status:        ${gatewayStatus}

Paired Devices:  ${deviceCounts.active} active, ${deviceCounts.revoked} revoked (${deviceCounts.total} total)

Plugin Data:     ${ctx.dataDir}
`.trim();

  console.log(output);
}

function formatState(state: string): string {
  switch (state) {
    case 'connected':
      return 'Connected \u2713';
    case 'connecting':
      return 'Connecting...';
    case 'authenticating':
      return 'Authenticating...';
    case 'disconnected':
      return 'Disconnected \u2717';
    default:
      return state;
  }
}

function formatUptime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  const parts: string[] = [];
  if (days > 0) parts.push(`${days} day${days === 1 ? '' : 's'}`);
  if (hours % 24 > 0) parts.push(`${hours % 24} hour${hours % 24 === 1 ? '' : 's'}`);
  if (minutes % 60 > 0 && days === 0) parts.push(`${minutes % 60} minute${minutes % 60 === 1 ? '' : 's'}`);
  if (parts.length === 0) parts.push(`${seconds} seconds`);

  return parts.join(', ');
}
