import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { GatewayConfigurator } from '../../src/gateway/configurator';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chatbuddy-cfg-test-'));
}

describe('GatewayConfigurator', () => {
  let tmpDir: string;
  let configPath: string;
  let configurator: GatewayConfigurator;

  beforeEach(() => {
    tmpDir = makeTempDir();
    configPath = path.join(tmpDir, 'openclaw.json');
    configurator = new GatewayConfigurator(configPath);
    delete process.env.OPENCLAW_GATEWAY_TOKEN;
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.OPENCLAW_GATEWAY_TOKEN;
  });

  // ─── readConfig() ────────────────────────────────────────────────────────

  describe('readConfig()', () => {
    it('returns an empty object when the config file does not exist', () => {
      expect(configurator.readConfig()).toEqual({});
    });

    it('reads and parses an existing JSON config', () => {
      fs.writeFileSync(configPath, JSON.stringify({ gateway: { http: { port: 9000 } } }));
      expect(configurator.readConfig().gateway?.http?.port).toBe(9000);
    });
  });

  // ─── configure() ────────────────────────────────────────────────────────

  describe('configure()', () => {
    it('creates the config file on a fresh install', () => {
      configurator.configure();
      expect(fs.existsSync(configPath)).toBe(true);
    });

    it('reports the Chat Completions endpoint as enabled', () => {
      const result = configurator.configure();
      expect(result.endpointEnabled).toBe(true);
    });

    it('generates a 64-character hex auth token on first run', () => {
      const result = configurator.configure();
      expect(result.authToken).toMatch(/^[a-f0-9]{64}$/);
    });

    it('includes "Enabled Chat Completions endpoint" in changesApplied', () => {
      const result = configurator.configure();
      expect(result.changesApplied).toContain('Enabled Chat Completions endpoint');
    });

    it('includes "Generated gateway auth token" in changesApplied', () => {
      const result = configurator.configure();
      expect(result.changesApplied).toContain('Generated gateway auth token');
    });

    it('uses the default gateway port (18789) when none is configured', () => {
      expect(configurator.configure().gatewayPort).toBe(18789);
    });

    it('uses the port from an existing config', () => {
      fs.writeFileSync(configPath, JSON.stringify({ gateway: { http: { port: 9876 } } }));
      expect(configurator.configure().gatewayPort).toBe(9876);
    });

    it('does not overwrite a valid existing auth token', () => {
      const existing = 'a'.repeat(64);
      fs.writeFileSync(
        configPath,
        JSON.stringify({
          gateway: {
            http: { endpoints: { chatCompletions: { enabled: true } } },
            auth: { mode: 'token', token: existing },
          },
        }),
      );
      const result = configurator.configure();
      expect(result.authToken).toBe(existing);
      expect(result.changesApplied).not.toContain('Generated gateway auth token');
    });

    it('applies no changes when config is already fully set up', () => {
      const existing = 'b'.repeat(64);
      fs.writeFileSync(
        configPath,
        JSON.stringify({
          gateway: {
            http: { endpoints: { chatCompletions: { enabled: true } } },
            auth: { mode: 'token', token: existing },
          },
        }),
      );
      const mtime1 = fs.statSync(configPath).mtimeMs;
      const result = configurator.configure();
      const mtime2 = fs.statSync(configPath).mtimeMs;
      expect(result.changesApplied).toHaveLength(0);
      expect(mtime2).toBe(mtime1);
    });

    it('prefers OPENCLAW_GATEWAY_TOKEN env var over generating a new token', () => {
      process.env.OPENCLAW_GATEWAY_TOKEN = 'env_supplied_token';
      const result = configurator.configure();
      expect(result.authToken).toBe('env_supplied_token');
      expect(result.changesApplied).not.toContain('Generated gateway auth token');
    });

    it('preserves plugins.entries when writing config', () => {
      const initial = {
        gateway: { http: { port: 18789 } },
        plugins: { entries: { 'other-plugin': { enabled: true } } },
      };
      fs.writeFileSync(configPath, JSON.stringify(initial));
      configurator.configure();
      const written = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      expect(written.plugins?.entries?.['other-plugin']).toEqual({ enabled: true });
    });

    it('writes atomically (no .tmp file left behind)', () => {
      configurator.configure();
      expect(fs.existsSync(configPath + '.tmp')).toBe(false);
    });

    it('creates parent directories if they do not exist', () => {
      const deepPath = path.join(tmpDir, 'deep', 'nested', 'openclaw.json');
      const deepConfigurator = new GatewayConfigurator(deepPath);
      deepConfigurator.configure();
      expect(fs.existsSync(deepPath)).toBe(true);
    });
  });

  // ─── getPort() ──────────────────────────────────────────────────────────

  describe('getPort()', () => {
    it('returns the default port (18789) when no config exists', () => {
      expect(configurator.getPort()).toBe(18789);
    });

    it('returns the configured port', () => {
      fs.writeFileSync(configPath, JSON.stringify({ gateway: { http: { port: 5000 } } }));
      expect(configurator.getPort()).toBe(5000);
    });
  });

  // ─── getAuthToken() ─────────────────────────────────────────────────────

  describe('getAuthToken()', () => {
    it('returns null when no token is configured', () => {
      expect(configurator.getAuthToken()).toBeNull();
    });

    it('returns the token stored in the config file', () => {
      const token = 'c'.repeat(64);
      fs.writeFileSync(configPath, JSON.stringify({ gateway: { auth: { token } } }));
      expect(configurator.getAuthToken()).toBe(token);
    });

    it('prefers OPENCLAW_GATEWAY_TOKEN env var over the file token', () => {
      process.env.OPENCLAW_GATEWAY_TOKEN = 'env_tok';
      const token = 'd'.repeat(64);
      fs.writeFileSync(configPath, JSON.stringify({ gateway: { auth: { token } } }));
      expect(configurator.getAuthToken()).toBe('env_tok');
    });
  });
});
