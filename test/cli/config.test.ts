import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import {
  readPluginConfig,
  writePluginConfig,
  readRelayCredentials,
  writeRelayCredentials,
  configCommand,
  type PluginConfig,
  type RelayCredentials,
} from '../../src/cli/config';
import type { PluginContext } from '../../src/index';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chatbuddy-config-cli-test-'));
}

function makeConfig(overrides: Partial<PluginConfig> = {}): PluginConfig {
  return {
    serverName: 'Test Server',
    relayEndpoint: 'wss://relay.chatbuddyai.app/v1/server',
    gatewayPort: 18789,
    gatewayAuthMode: 'token',
    pluginVersion: '1.0.10',
    installedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeCreds(overrides: Partial<RelayCredentials> = {}): RelayCredentials {
  return {
    serverId: 'srv_abc',
    relaySecret: 'rs_xyz',
    ...overrides,
  };
}

// ─── readPluginConfig / writePluginConfig ────────────────────────────────

describe('readPluginConfig', () => {
  let tmpDir: string;
  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  it('returns null when config.json does not exist', () => {
    tmpDir = makeTempDir();
    expect(readPluginConfig(tmpDir)).toBeNull();
  });

  it('reads and parses a valid config.json', () => {
    tmpDir = makeTempDir();
    writePluginConfig(tmpDir, makeConfig({ serverName: 'My Machine' }));
    const config = readPluginConfig(tmpDir);
    expect(config?.serverName).toBe('My Machine');
    expect(config?.pluginVersion).toBe('1.0.10');
  });
});

describe('writePluginConfig', () => {
  let tmpDir: string;
  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  it('creates config.json in the given directory', () => {
    tmpDir = makeTempDir();
    writePluginConfig(tmpDir, makeConfig());
    expect(fs.existsSync(path.join(tmpDir, 'config.json'))).toBe(true);
  });

  it('creates the directory if it does not exist', () => {
    tmpDir = makeTempDir();
    const nested = path.join(tmpDir, 'deep', 'dir');
    writePluginConfig(nested, makeConfig());
    expect(fs.existsSync(path.join(nested, 'config.json'))).toBe(true);
  });

  it('round-trips all fields correctly', () => {
    tmpDir = makeTempDir();
    const original = makeConfig({ serverName: 'Studio Mac', gatewayPort: 9000 });
    writePluginConfig(tmpDir, original);
    const read = readPluginConfig(tmpDir);
    expect(read).toMatchObject(original);
  });
});

// ─── readRelayCredentials / writeRelayCredentials ────────────────────────

describe('readRelayCredentials', () => {
  let tmpDir: string;
  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  it('returns null when relay-credentials.json does not exist', () => {
    tmpDir = makeTempDir();
    expect(readRelayCredentials(tmpDir)).toBeNull();
  });

  it('reads and parses valid credentials', () => {
    tmpDir = makeTempDir();
    writeRelayCredentials(tmpDir, makeCreds({ serverId: 'srv_read_test' }));
    const creds = readRelayCredentials(tmpDir);
    expect(creds?.serverId).toBe('srv_read_test');
    expect(creds?.relaySecret).toBe('rs_xyz');
  });
});

describe('writeRelayCredentials', () => {
  let tmpDir: string;
  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  it('creates relay-credentials.json in the given directory', () => {
    tmpDir = makeTempDir();
    writeRelayCredentials(tmpDir, makeCreds());
    expect(fs.existsSync(path.join(tmpDir, 'relay-credentials.json'))).toBe(true);
  });

  it('stores all credential fields', () => {
    tmpDir = makeTempDir();
    writeRelayCredentials(tmpDir, makeCreds({ relayEndpoint: 'wss://custom.relay/v1' }));
    const creds = readRelayCredentials(tmpDir);
    expect(creds?.relayEndpoint).toBe('wss://custom.relay/v1');
  });

  it('sets the file to owner-read-only permissions on Unix', () => {
    tmpDir = makeTempDir();
    writeRelayCredentials(tmpDir, makeCreds());
    const credPath = path.join(tmpDir, 'relay-credentials.json');
    // chmod may not work on all platforms but should not throw
    if (process.platform !== 'win32') {
      const stat = fs.statSync(credPath);
      expect(stat.mode & 0o777).toBe(0o600);
    }
  });
});

// ─── configCommand ───────────────────────────────────────────────────────

describe('configCommand', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTempDir();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function makeCtx(config: PluginConfig): PluginContext {
    return {
      dataDir: tmpDir,
      config,
      credentials: makeCreds(),
      gatewayPort: config.gatewayPort,
    } as unknown as PluginContext;
  }

  it('updates serverName in config when --server-name is provided', async () => {
    const config = makeConfig({ serverName: 'Old Name' });
    writePluginConfig(tmpDir, config);
    const ctx = makeCtx(config);

    await configCommand(ctx, { setServerName: 'New Name' });

    const saved = readPluginConfig(tmpDir);
    expect(saved?.serverName).toBe('New Name');
    expect(ctx.config.serverName).toBe('New Name');
  });

  it('prints the current config when no options are given', async () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const config = makeConfig();
    const ctx = makeCtx(config);

    await configCommand(ctx, {});

    const allOutput = consoleSpy.mock.calls.flat().join('\n');
    expect(allOutput).toContain('Test Server');
    expect(allOutput).toContain('1.0.10');
  });

  it('shows a warning and instructions when --regenerate-secret is given', async () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const ctx = makeCtx(makeConfig());

    await configCommand(ctx, { regenerateSecret: true });

    const allOutput = consoleSpy.mock.calls.flat().join('\n');
    expect(allOutput).toContain('re-pair');
  });
});
