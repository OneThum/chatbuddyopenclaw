import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { revokeCommand } from '../../src/cli/revoke';
import { DeviceStore, type PairedDevice } from '../../src/store/db';
import type { PluginContext } from '../../src/index';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chatbuddy-revoke-test-'));
}

function makeDevice(overrides: Partial<PairedDevice> = {}): PairedDevice {
  return {
    deviceId: 'dev_001',
    deviceName: "Alice's iPhone",
    pairedAt: new Date().toISOString(),
    lastSeen: new Date().toISOString(),
    revoked: false,
    ...overrides,
  };
}

function makeConnector() {
  return {
    send: vi.fn(),
  };
}

function makeCtx(store: DeviceStore, connector = makeConnector()): PluginContext {
  return { store, connector } as unknown as PluginContext;
}

describe('revokeCommand', () => {
  let tmpDir: string;
  let store: DeviceStore;

  beforeEach(() => {
    tmpDir = makeTempDir();
    store = new DeviceStore(tmpDir);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.exitCode = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = 0;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('revokes a device by name and logs confirmation', () => {
    store.addDevice(makeDevice());
    const ctx = makeCtx(store);

    revokeCommand(ctx, { deviceName: "Alice's iPhone" });

    expect(store.getDevice('dev_001')?.revoked).toBe(true);
    const output = (console.log as any).mock.calls.flat().join('\n');
    expect(output).toContain("Alice's iPhone");
  });

  it('sets exitCode 1 when the device name is not found', () => {
    const ctx = makeCtx(store);
    revokeCommand(ctx, { deviceName: 'Ghost Phone' });
    expect(process.exitCode).toBe(1);
  });

  it('logs an error when the device is not found', () => {
    const ctx = makeCtx(store);
    revokeCommand(ctx, { deviceName: 'Unknown' });
    const errOutput = (console.error as any).mock.calls.flat().join('\n');
    expect(errOutput).toContain('Unknown');
  });

  it('revokes all active devices with --all flag', () => {
    store.addDevice(makeDevice({ deviceId: 'dev_a' }));
    store.addDevice(makeDevice({ deviceId: 'dev_b', deviceName: "Bob's iPad" }));
    const ctx = makeCtx(store);

    revokeCommand(ctx, { all: true });

    expect(store.getDevice('dev_a')?.revoked).toBe(true);
    expect(store.getDevice('dev_b')?.revoked).toBe(true);
  });

  it('logs the count when revoking all', () => {
    store.addDevice(makeDevice({ deviceId: 'dev_a' }));
    store.addDevice(makeDevice({ deviceId: 'dev_b', deviceName: "Bob's iPad" }));
    const ctx = makeCtx(store);

    revokeCommand(ctx, { all: true });

    const output = (console.log as any).mock.calls.flat().join('\n');
    expect(output).toContain('2');
  });

  it('logs a no-devices message when --all has nothing to revoke', () => {
    const ctx = makeCtx(store);
    revokeCommand(ctx, { all: true });
    const output = (console.log as any).mock.calls.flat().join('\n');
    expect(output).toContain('No active devices');
  });

  it('sets exitCode 1 and logs usage when neither --all nor a device name is given', () => {
    const ctx = makeCtx(store);
    revokeCommand(ctx, {});
    expect(process.exitCode).toBe(1);
    const errOutput = (console.error as any).mock.calls.flat().join('\n');
    expect(errOutput).toContain('Usage:');
  });
});
