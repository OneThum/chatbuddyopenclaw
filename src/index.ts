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
import { postInstall } from './lifecycle/install';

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

let _ctx: PluginContext | null = null;
let _cleanupInterval: ReturnType<typeof setInterval> | null = null;

/**
 * Export default function so OpenClaw can load the module correctly.
 */
export default async function register(openclawApi?: OpenClawPluginAPI): Promise<PluginHandle> {
  return activate(openclawApi);
}

/**
 * Initialize and start the ChatBuddy plugin.
 *
 * Called by OpenClaw's plugin loader when the gateway starts.
 * Must not throw during initialization so CLI commands can be registered.
 */
export async function activate(openclawApi?: OpenClawPluginAPI): Promise<PluginHandle> {
  const dataDir = openclawApi?.getPluginDataDir?.() || defaultDataDir();
  const openclawConfigPath =
    openclawApi?.getConfigPath?.() ||
    path.join(os.homedir(), '.openclaw', 'openclaw.json');

  // Register top-level CLI commands
  if (openclawApi?.registerCli) {
    openclawApi.registerCli(
      ({ program }: any) => {
        const chatbuddyGroup = program
          .command('chatbuddy')
          .description('ChatBuddy OpenClaw integration plugin');

        chatbuddyGroup
          .command('pair')
          .description('Pair this OpenClaw server with ChatBuddy')
          .option('--web-only', 'Use web-only pairing flow')
          .action(async (opts: any) => {
            const ctx = await ensureContext(dataDir, openclawConfigPath, openclawApi);
            await pairCommand(ctx, { webOnly: !!opts.webOnly });
          });

        chatbuddyGroup
          .command('status')
          .description('Show relay connection status and server info')
          .action(async () => {
            const ctx = await ensureContext(dataDir, openclawConfigPath, openclawApi);
            await statusCommand(ctx);
          });

        chatbuddyGroup
          .command('devices')
          .description('List paired ChatBuddy devices')
          .action(async () => {
            const ctx = await ensureContext(dataDir, openclawConfigPath, openclawApi);
            devicesCommand(ctx);
          });

        chatbuddyGroup
          .command('revoke [device_name]')
          .description('Revoke a device access')
          .option('--all', 'Revoke all devices')
          .action(async (deviceName?: string, opts?: any) => {
            const ctx = await ensureContext(dataDir, openclawConfigPath, openclawApi);
            revokeCommand(ctx, { all: !!opts?.all, deviceName });
          });

        chatbuddyGroup
          .command('config')
          .description('View or edit plugin configuration')
          .option('--regenerate-secret', 'Regenerate the relay secret')
          .option('--server-name <name>', 'Set the server name')
          .action(async (opts: any) => {
            const ctx = await ensureContext(dataDir, openclawConfigPath, openclawApi);
            await configCommand(ctx, {
              regenerateSecret: !!opts.regenerateSecret,
              setServerName: opts.serverName,
            });
          });

        chatbuddyGroup
          .command('reconnect')
          .description('Force a reconnection to the ChatBuddy relay')
          .action(async () => {
            const ctx = await ensureContext(dataDir, openclawConfigPath, openclawApi);
            ctx.connector.disconnect('manual_reconnect');
            ctx.connector.connect();
            console.log('Relay reconnection initiated.');
          });
      },
      { commands: ['chatbuddy'] }
    );
  }

  // Attempt background startup but don't crash the CLI if it fails (e.g. unconfigured)
  try {
    _ctx = await initContext(dataDir, openclawConfigPath, openclawApi);
    startContext(_ctx, openclawApi);
  } catch (err) {
    if (openclawApi?.log) {
      openclawApi.log('info', `ChatBuddy plugin not yet configured. Run 'openclaw chatbuddy-pair' to set up.`);
    }
  }

  return {
    context: _ctx as PluginContext,
    dispose: () => {
      if (_cleanupInterval) clearInterval(_cleanupInterval);
      if (_ctx) {
        _ctx.connector.disconnect('shutdown');
        _ctx.store.close();
      }
      if (openclawApi?.log) {
         openclawApi.log('info', 'ChatBuddy plugin shut down');
      }
    },
    shutdown: () => {
      if (_cleanupInterval) clearInterval(_cleanupInterval);
      if (_ctx) {
        _ctx.connector.disconnect('shutdown');
        _ctx.store.close();
      }
      if (openclawApi?.log) {
         openclawApi.log('info', 'ChatBuddy plugin shut down');
      }
    },
  };
}

/**
 * Initializes the context, throws if missing config.
 */
async function initContext(
  dataDir: string,
  openclawConfigPath: string,
  openclawApi?: OpenClawPluginAPI
): Promise<PluginContext> {
  const pluginConfig = readPluginConfig(dataDir);
  if (!pluginConfig) {
    throw new Error('Plugin not configured');
  }

  const credentials = readRelayCredentials(dataDir);
  if (!credentials) {
    throw new Error('Relay credentials not found');
  }

  const configurator = new GatewayConfigurator(openclawConfigPath);
  const authToken = configurator.getAuthToken();
  if (!authToken) {
    throw new Error('Gateway auth token not found');
  }

  const gateway = new GatewayClient({
    port: pluginConfig.gatewayPort,
    authToken,
  });

  const store = new DeviceStore(dataDir);
  const connector = new RelayConnector(credentials);
  const agents = await discoverAgents(openclawApi);

  const handler = new RelayHandler(connector, gateway, store, {
    serverName: pluginConfig.serverName,
    agents,
  });

  return {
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
}

/**
 * Ensures the context is loaded, running first-time setup if needed.
 */
async function ensureContext(
  dataDir: string,
  openclawConfigPath: string,
  openclawApi?: OpenClawPluginAPI
): Promise<PluginContext> {
  if (_ctx) return _ctx;

  try {
    _ctx = await initContext(dataDir, openclawConfigPath, openclawApi);
    startContext(_ctx, openclawApi);
    return _ctx;
  } catch (err) {
    console.log('\n--- ChatBuddy First Time Setup ---');
    console.log('Configuring your OpenClaw gateway and connecting to relay...\n');
    
    const result = await postInstall({ openclawConfigPath, dataDir, pluginVersion: PLUGIN_VERSION });
    if (!result.success && result.errors.length > 0) {
      console.error(result.errors.join('\n'));
    } else {
      console.log(result.messages.join('\n'));
    }
    
    // Try loading again
    _ctx = await initContext(dataDir, openclawConfigPath, openclawApi);
    startContext(_ctx, openclawApi);
    return _ctx;
  }
}

/**
 * Starts the relay connection and background tasks for a loaded context.
 */
function startContext(ctx: PluginContext, openclawApi?: OpenClawPluginAPI) {
  // Wire up connector logging
  ctx.connector.on('connected', (sessionId: string, version: string) => {
    log(openclawApi, 'info', `Relay connected (session: ${sessionId}, protocol: v${version})`);
  });
  ctx.connector.on('disconnected', (reason: string) => {
    log(openclawApi, 'warn', `Relay disconnected: ${reason}`);
  });
  ctx.connector.on('reconnecting', (delay: number, attempt: number) => {
    log(openclawApi, 'info', `Relay reconnecting in ${delay}ms (attempt ${attempt})`);
  });
  ctx.connector.on('auth_failed', (reason: string) => {
    log(openclawApi, 'error', `Relay authentication failed: ${reason}`);
  });
  ctx.connector.on('error', (err: Error) => {
    log(openclawApi, 'error', `Relay error: ${err.message}`);
  });

  // Start relay connection
  ctx.connector.connect();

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
  if (!_cleanupInterval) {
    _cleanupInterval = setInterval(() => {
      ctx.store.cleanExpiredTokens();
    }, 5 * 60 * 1000);
  }
}

export interface PluginHandle {
  context: PluginContext;
  dispose?: () => void;
  shutdown?: () => void;
}

// --- OpenClaw Plugin API interface (expected from OpenClaw) ---

export interface OpenClawPluginAPI {
  getPluginDataDir?: () => string;
  getConfigPath?: () => string;
  registerCli?: (
    setup: (context: { program: any }) => void,
    metadata: { commands: string[] }
  ) => void;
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

function log(api: OpenClawPluginAPI | undefined, level: string, message: string): void {
  if (api?.log) {
    api.log(level, message);
    return;
  }
  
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
