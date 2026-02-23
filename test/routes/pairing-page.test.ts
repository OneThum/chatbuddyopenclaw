import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import {
  generatePairingPageData,
  renderPairingPage,
  handlePairingRefresh,
} from '../../src/routes/pairing-page';
import { DeviceStore } from '../../src/store/db';
import type { PluginContext } from '../../src/index';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chatbuddy-routes-test-'));
}

function makeContext(overrides: {
  connected?: boolean;
  serverName?: string;
  store?: DeviceStore;
}): PluginContext {
  const connected = overrides.connected ?? true;
  return {
    connector: {
      connectionState: connected ? 'connected' : 'disconnected',
    },
    store: overrides.store ?? {
      createPairingToken: vi.fn(),
    },
    config: {
      serverName: overrides.serverName ?? 'Test Mac',
      relayEndpoint: 'wss://relay.chatbuddyai.app/v1/server',
      gatewayPort: 18789,
      gatewayAuthMode: 'token',
      pluginVersion: '1.0.10',
      installedAt: new Date().toISOString(),
    },
    credentials: {
      serverId: 'srv_test',
      relaySecret: 'rs_secret',
    },
  } as unknown as PluginContext;
}

function stubRelaySuccess(pairingUrl: string): void {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ pairingUrl }),
    }),
  );
}

function stubRelayFailure(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: false, status: 500 }),
  );
}

describe('generatePairingPageData', () => {
  let tmpDir: string;
  let store: DeviceStore;

  beforeEach(() => {
    tmpDir = makeTempDir();
    store = new DeviceStore(tmpDir);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generates a QR SVG string', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_test');
    const ctx = makeContext({ store });
    const data = await generatePairingPageData(ctx);
    expect(data.qrSvg).toContain('<svg');
  });

  it('includes the server name', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_x');
    const ctx = makeContext({ store, serverName: 'Dave Mac Studio' });
    const data = await generatePairingPageData(ctx);
    expect(data.serverName).toBe('Dave Mac Studio');
  });

  it('reports relayConnected:true when connector is connected', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_y');
    const ctx = makeContext({ store, connected: true });
    const data = await generatePairingPageData(ctx);
    expect(data.relayConnected).toBe(true);
  });

  it('reports relayConnected:false when connector is disconnected', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_z');
    const ctx = makeContext({ store, connected: false });
    const data = await generatePairingPageData(ctx);
    expect(data.relayConnected).toBe(false);
  });

  it('uses the relay-provided pairingUrl when registration succeeds', async () => {
    const expectedUrl = 'https://chatbuddyai.app/connect?pairing=pt_relay';
    stubRelaySuccess(expectedUrl);
    const ctx = makeContext({ store });
    const data = await generatePairingPageData(ctx);
    expect(data.pairingUrl).toBe(expectedUrl);
  });

  it('falls back to a local pairingUrl when relay registration fails', async () => {
    stubRelayFailure();
    const ctx = makeContext({ store });
    const data = await generatePairingPageData(ctx);
    expect(data.pairingUrl).toContain('chatbuddyai.app');
    expect(data.pairingUrl).toContain('pairing=');
  });

  it('falls back gracefully when fetch throws', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));
    const ctx = makeContext({ store });
    const data = await generatePairingPageData(ctx);
    expect(data.pairingUrl).toContain('pairing=');
  });

  it('includes a deep link for the ChatBuddy app', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_dl');
    const ctx = makeContext({ store });
    const data = await generatePairingPageData(ctx);
    expect(data.deepLink).toContain('chatbuddy://connect?pairing=');
  });

  it('sets expiresInMinutes to 10', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_exp');
    const ctx = makeContext({ store });
    const data = await generatePairingPageData(ctx);
    expect(data.expiresInMinutes).toBe(10);
  });

  it('creates a pairing token in the store', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_tok');
    const mockStore = { createPairingToken: vi.fn() };
    const ctx = makeContext({ store: mockStore as never });
    await generatePairingPageData(ctx);
    expect(mockStore.createPairingToken).toHaveBeenCalledWith(
      expect.any(String),
      10,
    );
  });
});

describe('renderPairingPage', () => {
  let tmpDir: string;
  let store: DeviceStore;

  beforeEach(() => {
    tmpDir = makeTempDir();
    store = new DeviceStore(tmpDir);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns a valid HTML string', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_render');
    const ctx = makeContext({ store });
    const html = await renderPairingPage(ctx);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('</html>');
  });

  it('embeds the server name in the HTML', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_srv');
    const ctx = makeContext({ store, serverName: 'My Studio Mac' });
    const html = await renderPairingPage(ctx);
    expect(html).toContain('My Studio Mac');
  });

  it('shows "Connected" relay status when connected', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_con');
    const ctx = makeContext({ store, connected: true });
    const html = await renderPairingPage(ctx);
    expect(html).toContain('Connected');
  });

  it('shows "Disconnected" relay status when not connected', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_dis');
    const ctx = makeContext({ store, connected: false });
    const html = await renderPairingPage(ctx);
    expect(html).toContain('Disconnected');
  });

  it('HTML-escapes special characters in server name', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_esc');
    const ctx = makeContext({ store, serverName: 'Server <script>alert(1)</script>' });
    const html = await renderPairingPage(ctx);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('handlePairingRefresh', () => {
  let tmpDir: string;
  let store: DeviceStore;

  beforeEach(() => {
    tmpDir = makeTempDir();
    store = new DeviceStore(tmpDir);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns PairingPageData with a fresh token', async () => {
    stubRelaySuccess('https://chatbuddyai.app/connect?pairing=pt_ref');
    const ctx = makeContext({ store });
    const data = await handlePairingRefresh(ctx);
    expect(data.qrSvg).toContain('<svg');
    expect(data.pairingUrl).toContain('pairing=');
    expect(data.expiresInMinutes).toBe(10);
  });
});
