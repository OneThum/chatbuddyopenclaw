/**
 * ChatBuddy Plugin for OpenClaw — Entry Point
 *
 * Registers CLI commands, HTTP routes, and lifecycle hooks with the
 * OpenClaw plugin system. On startup, establishes the persistent
 * WebSocket relay connection to the ChatBuddy Azure relay service.
 */

import * as path from 'path';
import * as os from 'os';
import { RelayConnector, type RelayCredentials } from './relay/connector';
import { RelayHandler } from './relay/handler';
import { type AgentInfo } from './relay/protocol';
import { GatewayClient } from './gateway/client';
import { GatewayConfigurator } from './gateway/configurator';
import { DeviceStore } from './store/db';
import { readPluginConfig, readRelayCredentials, type PluginConfig } from './cli/config';
import { pairCommand } from './cli/pair';
import { statusCommand } from './cli/status';
import { devicesCommand } from './cli/devices';
import { revokeCommand } from './cli/revoke';
import { configCommand } from './cli/config';
import { renderPairingPage, handlePairingRefresh } from './routes/pairing-page';

const PLUGIN_VERSION = '1.0.0';

export interface PluginContext {
  connector: RelayConnector;
  handler: RelayHandler;
  gateway: GatewayClient;
  store: DeviceStore;
  config: PluginConfig;
  credentials: RelayCredentials;
  dataDir: string;
  gatewayPort: number;
  pluginVersion: string;
}

/**
 * Default data directory for plugin state.
 * OpenClaw may override this via its plugin API.
 */
function defaultDataDir(): string {
  return path.join(os.homedir(), '.openclaw', 'plugins', 'chatbuddy');
}

/**
 * Initialize and start the ChatBuddy plugin.
 *
 * Called by OpenClaw's plugin loader when the gateway starts.
 * Returns an object with cleanup/shutdown methods.
 */
export async function activate(openclawApi?: OpenClawPluginAPI): Promise<PluginHandle> {
  const dataDir = openclawApi?.getPluginDataDir?.() || defaultDataDir();
  const openclawConfigPath =
    openclawApi?.getConfigPath?.() ||
    path.join(os.homedir(), '.openclaw', 'openclaw.json');

  // Load stored configuration
  const pluginConfig = readPluginConfig(dataDir);
  if (!pluginConfig) {
    throw new Error(
      "ChatBuddy plugin not configured. Run 'openclaw plugin install chatbuddy' first.",
    );
  }

  const credentials = readRelayCredentials(dataDir);
  if (!credentials) {
    throw new Error(
      'Relay credentials not found. The plugin may need to be reinstalled.',
    );
  }

  // Set up gateway client
  const configurator = new GatewayConfigurator(openclawConfigPath);
  const authToken = configurator.getAuthToken();
  if (!authToken) {
    throw new Error('Gateway auth token not found. Check OpenClaw configuration.');
  }

  const gateway = new GatewayClient({
    port: pluginConfig.gatewayPort,
    authToken,
  });

  // Set up local store
  const store = new DeviceStore(dataDir);

  // Set up relay connector
  const connector = new RelayConnector(credentials);

  // Discover agents from OpenClaw (or use defaults)
  const agents = await discoverAgents(openclawApi);

  // Set up message handler
  const handler = new RelayHandler(connector, gateway, store, {
    serverName: pluginConfig.serverName,
    agents,
  });

  // Build plugin context
  const ctx: PluginContext = {
    connector,
    handler,
    gateway,
    store,
    config: pluginConfig,
    credentials,
    dataDir,
    gatewayPort: pluginConfig.gatewayPort,
    pluginVersion: PLUGIN_VERSION,
  };

  // Wire up connector logging
  connector.on('connected', (sessionId: string, version: string) => {
    log('info', `Relay connected (session: ${sessionId}, protocol: v${version})`);
  });
  connector.on('disconnected', (reason: string) => {
    log('warn', `Relay disconnected: ${reason}`);
  });
  connector.on('reconnecting', (delay: number, attempt: number) => {
    log('info', `Relay reconnecting in ${delay}ms (attempt ${attempt})`);
  });
  connector.on('auth_failed', (reason: string) => {
    log('error', `Relay authentication failed: ${reason}`);
  });
  connector.on('error', (err: Error) => {
    log('error', `Relay error: ${err.message}`);
  });

  // Start relay connection
  connector.connect();

  // Register CLI commands with OpenClaw
  if (openclawApi?.registerCommand) {
    openclawApi.registerCommand('chatbuddy pair', async (args) => {
      await pairCommand(ctx, { webOnly: args.includes('--web-only') });
    });
    openclawApi.registerCommand('chatbuddy status', async () => {
      await statusCommand(ctx);
    });
    openclawApi.registerCommand('chatbuddy devices', () => {
      devicesCommand(ctx);
    });
    openclawApi.registerCommand('chatbuddy revoke', (args) => {
      const all = args.includes('--all');
      const deviceName = all ? undefined : args.filter((a) => !a.startsWith('--'))[0];
      revokeCommand(ctx, { all, deviceName });
    });
    openclawApi.registerCommand('chatbuddy config', async (args) => {
      await configCommand(ctx, {
        regenerateSecret: args.includes('--regenerate-secret'),
        setServerName: getArgValue(args, '--server-name'),
      });
    });
    openclawApi.registerCommand('chatbuddy relay reconnect', () => {
      connector.disconnect('manual_reconnect');
      connector.connect();
      console.log('Relay reconnection initiated.');
    });
  }

  // Register HTTP routes with OpenClaw
  if (openclawApi?.registerRoute) {
    openclawApi.registerRoute('GET', '/chatbuddy/pair', async (_req, res) => {
      const html = await renderPairingPage(ctx);
      res.setHeader('Content-Type', 'text/html');
      res.end(html);
    });

    openclawApi.registerRoute('GET', '/chatbuddy/pair/refresh', async (_req, res) => {
      const data = await handlePairingRefresh(ctx);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(data));
    });
  }

  // Periodic cleanup of expired pairing tokens
  const cleanupInterval = setInterval(() => {
    store.cleanExpiredTokens();
  }, 5 * 60 * 1000);

  return {
    context: ctx,
    shutdown: () => {
      clearInterval(cleanupInterval);
      connector.disconnect('shutdown');
      store.close();
      log('info', 'ChatBuddy plugin shut down');
    },
  };
}

export interface PluginHandle {
  context: PluginContext;
  shutdown: () => void;
}

// --- OpenClaw Plugin API interface (expected from OpenClaw) ---

export interface OpenClawPluginAPI {
  getPluginDataDir?: () => string;
  getConfigPath?: () => string;
  registerCommand?: (name: string, handler: (args: string[]) => void | Promise<void>) => void;
  registerRoute?: (
    method: string,
    path: string,
    handler: (req: unknown, res: HttpResponse) => void | Promise<void>,
  ) => void;
  getAgents?: () => AgentInfo[];
  log?: (level: string, message: string) => void;
}

interface HttpResponse {
  setHeader: (name: string, value: string) => void;
  end: (body: string) => void;
}

// --- Helpers ---

async function discoverAgents(api?: OpenClawPluginAPI): Promise<AgentInfo[]> {
  if (api?.getAgents) {
    try {
      return api.getAgents();
    } catch {
      // Fall through to defaults
    }
  }

  return [
    {
      id: 'main',
      name: 'Main Assistant',
      model: 'default',
      supportsVision: true,
    },
  ];
}

function log(level: string, message: string): void {
  const timestamp = new Date().toISOString();
  const prefix = `[chatbuddy][${level}]`;
  if (level === 'error') {
    console.error(`${timestamp} ${prefix} ${message}`);
  } else if (level === 'warn') {
    console.warn(`${timestamp} ${prefix} ${message}`);
  } else {
    console.log(`${timestamp} ${prefix} ${message}`);
  }
}

function getArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}
