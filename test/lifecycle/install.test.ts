import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { postInstall } from '../../src/lifecycle/install';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chatbuddy-install-test-'));
}

function makeConfigDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chatbuddy-oclaw-test-'));
}

function stubFetchSuccess(overrides: object = {}): void {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        serverId: 'srv_registered',
        relaySecret: 'rs_secret_abc',
        relayEndpoint: 'wss://relay.chatbuddyai.app/v1/server',
        ...overrides,
      }),
      text: async () => '',
    }),
  );
}

function stubFetchFailure(status = 500, body = 'Internal Server Error'): void {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: false,
      status,
      json: async () => ({}),
      text: async () => body,
    }),
  );
}

describe('postInstall', () => {
  let dataDir: string;
  let configDir: string;
  let openclawConfigPath: string;

  beforeEach(() => {
    dataDir = makeTempDir();
    configDir = makeConfigDir();
    openclawConfigPath = path.join(configDir, 'openclaw.json');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(configDir, { recursive: true, force: true });
  });

  it('returns success:true when relay registration succeeds', async () => {
    stubFetchSuccess();
    const result = await postInstall({
      openclawConfigPath,
      dataDir,
      pluginVersion: '1.0.10',
    });
    expect(result.success).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it('writes plugin config to disk on success', async () => {
    stubFetchSuccess();
    await postInstall({ openclawConfigPath, dataDir, pluginVersion: '1.0.10' });
    const configFile = path.join(dataDir, 'config.json');
    expect(fs.existsSync(configFile)).toBe(true);
    const config = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
    expect(config.pluginVersion).toBe('1.0.10');
  });

  it('writes relay credentials to disk on success', async () => {
    stubFetchSuccess({ serverId: 'srv_xyz', relaySecret: 'rs_123' });
    await postInstall({ openclawConfigPath, dataDir, pluginVersion: '1.0.10' });
    const credsFile = path.join(dataDir, 'relay-credentials.json');
    expect(fs.existsSync(credsFile)).toBe(true);
    const creds = JSON.parse(fs.readFileSync(credsFile, 'utf-8'));
    expect(creds.serverId).toBe('srv_xyz');
    expect(creds.relaySecret).toBe('rs_123');
  });

  it('returns the registered serverId', async () => {
    stubFetchSuccess({ serverId: 'srv_my_server' });
    const result = await postInstall({
      openclawConfigPath,
      dataDir,
      pluginVersion: '1.0.10',
    });
    expect(result.serverId).toBe('srv_my_server');
  });

  it('includes success messages', async () => {
    stubFetchSuccess();
    const result = await postInstall({
      openclawConfigPath,
      dataDir,
      pluginVersion: '1.0.10',
    });
    const allMessages = result.messages.join('\n');
    expect(allMessages).toContain('ChatBuddy plugin installed successfully');
  });

  it('returns success:false with error messages when relay is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    const result = await postInstall({
      openclawConfigPath,
      dataDir,
      pluginVersion: '1.0.10',
    });
    expect(result.success).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.some((e) => e.includes('relay'))).toBe(true);
  });

  it('returns success:false when relay registration returns non-ok response', async () => {
    stubFetchFailure(403, 'Forbidden');
    const result = await postInstall({
      openclawConfigPath,
      dataDir,
      pluginVersion: '1.0.10',
    });
    expect(result.success).toBe(false);
  });

  it('still writes plugin config even when relay registration fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));
    await postInstall({ openclawConfigPath, dataDir, pluginVersion: '1.0.10' });
    expect(fs.existsSync(path.join(dataDir, 'config.json'))).toBe(true);
  });

  it('enables the Chat Completions endpoint in the gateway config', async () => {
    stubFetchSuccess();
    await postInstall({ openclawConfigPath, dataDir, pluginVersion: '1.0.10' });
    const config = JSON.parse(fs.readFileSync(openclawConfigPath, 'utf-8'));
    expect(config.gateway?.http?.endpoints?.chatCompletions?.enabled).toBe(true);
  });
});
