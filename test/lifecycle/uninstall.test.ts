import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { preUninstall } from '../../src/lifecycle/uninstall';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chatbuddy-uninstall-test-'));
}

function writeCredentials(dataDir: string): void {
  fs.writeFileSync(
    path.join(dataDir, 'relay-credentials.json'),
    JSON.stringify({ serverId: 'srv_123', relaySecret: 'rs_abc' }),
    'utf-8',
  );
}

describe('preUninstall', () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = makeTempDir();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('deletes config.json when it exists', async () => {
    const configFile = path.join(dataDir, 'config.json');
    fs.writeFileSync(configFile, '{}');
    writeCredentials(dataDir);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200 }));

    await preUninstall({ dataDir });
    expect(fs.existsSync(configFile)).toBe(false);
  });

  it('deletes relay-credentials.json when it exists', async () => {
    const credsFile = path.join(dataDir, 'relay-credentials.json');
    writeCredentials(dataDir);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200 }));

    await preUninstall({ dataDir });
    expect(fs.existsSync(credsFile)).toBe(false);
  });

  it('does not throw when data files are absent', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200 }));
    await expect(preUninstall({ dataDir })).resolves.not.toThrow();
  });

  it('deregisters from the relay using a DELETE request when credentials exist', async () => {
    writeCredentials(dataDir);
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', mockFetch);

    await preUninstall({ dataDir });

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('srv_123'),
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('sends the relay secret in the Authorization header for deregistration', async () => {
    writeCredentials(dataDir);
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', mockFetch);

    await preUninstall({ dataDir });

    const callHeaders = mockFetch.mock.calls[0][1].headers as Record<string, string>;
    expect(callHeaders['Authorization']).toBe('Bearer rs_abc');
  });

  it('handles relay deregistration failure gracefully (no throw)', async () => {
    writeCredentials(dataDir);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));
    await expect(preUninstall({ dataDir })).resolves.not.toThrow();
  });

  it('handles non-ok relay response gracefully (no throw)', async () => {
    writeCredentials(dataDir);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }));
    await expect(preUninstall({ dataDir })).resolves.not.toThrow();
  });

  it('does not call fetch when no credentials file exists', async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);

    await preUninstall({ dataDir });

    expect(mockFetch).not.toHaveBeenCalled();
  });
});
