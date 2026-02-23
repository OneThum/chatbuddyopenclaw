import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { DeviceStore, type PairedDevice } from '../../src/store/db';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chatbuddy-db-test-'));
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

describe('DeviceStore', () => {
  let tmpDir: string;
  let store: DeviceStore;

  beforeEach(() => {
    tmpDir = makeTempDir();
    store = new DeviceStore(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // ─── Initialization ───────────────────────────────────────────────────────

  describe('initialization', () => {
    it('creates the data directory if it does not exist', () => {
      const dir = path.join(tmpDir, 'nested', 'new');
      new DeviceStore(dir);
      expect(fs.existsSync(dir)).toBe(true);
    });

    it('starts with empty state on first run', () => {
      expect(store.listDevices()).toHaveLength(0);
      expect(store.deviceCount()).toEqual({ total: 0, active: 0, revoked: 0 });
    });

    it('loads existing data on subsequent construction', () => {
      store.addDevice(makeDevice());
      const store2 = new DeviceStore(tmpDir);
      expect(store2.listDevices()).toHaveLength(1);
      expect(store2.getDevice('dev_001')?.deviceName).toBe("Alice's iPhone");
    });

    it('recovers gracefully from a corrupted store.json', () => {
      fs.writeFileSync(path.join(tmpDir, 'store.json'), 'not-valid-json!!', 'utf8');
      const store2 = new DeviceStore(tmpDir);
      expect(store2.listDevices()).toHaveLength(0);
    });

    it('handles a store.json file with missing structure keys', () => {
      fs.writeFileSync(path.join(tmpDir, 'store.json'), JSON.stringify({}), 'utf8');
      const store2 = new DeviceStore(tmpDir);
      expect(store2.listDevices()).toHaveLength(0);
      expect(store2.getPairingToken('any')).toBeNull();
    });
  });

  // ─── Pairing Tokens ───────────────────────────────────────────────────────

  describe('pairing tokens', () => {
    it('creates a token with correct structure', () => {
      const record = store.createPairingToken('pt_abc123', 10);
      expect(record.token).toBe('pt_abc123');
      expect(record.used).toBe(false);
      expect(record.usedByDevice).toBeNull();
      const expiresMs = new Date(record.expiresAt).getTime();
      expect(expiresMs).toBeGreaterThan(Date.now() + 9 * 60 * 1000);
      expect(expiresMs).toBeLessThan(Date.now() + 11 * 60 * 1000);
    });

    it('uses default TTL of 10 minutes when not specified', () => {
      const record = store.createPairingToken('pt_default');
      const expiresMs = new Date(record.expiresAt).getTime();
      expect(expiresMs).toBeGreaterThan(Date.now() + 9 * 60 * 1000);
    });

    it('retrieves a created token', () => {
      store.createPairingToken('pt_test', 5);
      const record = store.getPairingToken('pt_test');
      expect(record).not.toBeNull();
      expect(record?.token).toBe('pt_test');
    });

    it('returns null for a non-existent token', () => {
      expect(store.getPairingToken('nonexistent')).toBeNull();
    });

    it('marks a token as used with the device ID', () => {
      store.createPairingToken('pt_used', 5);
      store.markTokenUsed('pt_used', 'dev_xyz');
      const record = store.getPairingToken('pt_used');
      expect(record?.used).toBe(true);
      expect(record?.usedByDevice).toBe('dev_xyz');
    });

    it('markTokenUsed is a no-op for an unknown token', () => {
      expect(() => store.markTokenUsed('no_such_token', 'dev_x')).not.toThrow();
    });

    it('persists token creation to disk', () => {
      store.createPairingToken('pt_persist', 5);
      const store2 = new DeviceStore(tmpDir);
      expect(store2.getPairingToken('pt_persist')).not.toBeNull();
    });

    it('cleanExpiredTokens removes past-expiry tokens and returns count', () => {
      store.createPairingToken('pt_fresh', 10);
      // Inject an expired token directly
      (store as any).data.pairing_tokens['pt_old'] = {
        token: 'pt_old',
        createdAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
        expiresAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
        used: false,
        usedByDevice: null,
      };
      (store as any).save();

      const removed = store.cleanExpiredTokens();
      expect(removed).toBe(1);
      expect(store.getPairingToken('pt_old')).toBeNull();
      expect(store.getPairingToken('pt_fresh')).not.toBeNull();
    });

    it('cleanExpiredTokens returns 0 and does not save when nothing is expired', () => {
      store.createPairingToken('pt_valid', 10);
      const result = store.cleanExpiredTokens();
      expect(result).toBe(0);
    });

    it('invalidateAllTokens removes every token', () => {
      store.createPairingToken('pt_a', 10);
      store.createPairingToken('pt_b', 10);
      store.invalidateAllTokens();
      expect(store.getPairingToken('pt_a')).toBeNull();
      expect(store.getPairingToken('pt_b')).toBeNull();
    });

    it('invalidateAllTokens persists the cleared state', () => {
      store.createPairingToken('pt_clear', 10);
      store.invalidateAllTokens();
      const store2 = new DeviceStore(tmpDir);
      expect(store2.getPairingToken('pt_clear')).toBeNull();
    });
  });

  // ─── Paired Devices ───────────────────────────────────────────────────────

  describe('paired devices', () => {
    it('adds and retrieves a device', () => {
      store.addDevice(makeDevice());
      const device = store.getDevice('dev_001');
      expect(device).not.toBeNull();
      expect(device?.deviceName).toBe("Alice's iPhone");
      expect(device?.revoked).toBe(false);
    });

    it('returns null for an unknown device ID', () => {
      expect(store.getDevice('dev_ghost')).toBeNull();
    });

    it('listDevices returns all devices sorted by pairedAt descending', () => {
      const older = makeDevice({
        deviceId: 'dev_old',
        pairedAt: new Date(Date.now() - 60_000).toISOString(),
      });
      const newer = makeDevice({
        deviceId: 'dev_new',
        pairedAt: new Date().toISOString(),
      });
      store.addDevice(older);
      store.addDevice(newer);
      const list = store.listDevices();
      expect(list[0].deviceId).toBe('dev_new');
      expect(list[1].deviceId).toBe('dev_old');
    });

    it('listActiveDevices excludes revoked devices', () => {
      store.addDevice(makeDevice({ deviceId: 'dev_active' }));
      store.addDevice(makeDevice({ deviceId: 'dev_revoked', revoked: true }));
      const active = store.listActiveDevices();
      expect(active.map((d) => d.deviceId)).toContain('dev_active');
      expect(active.map((d) => d.deviceId)).not.toContain('dev_revoked');
    });

    it('listActiveDevices returns empty array when all devices are revoked', () => {
      store.addDevice(makeDevice({ revoked: true }));
      expect(store.listActiveDevices()).toHaveLength(0);
    });

    it('updateLastSeen updates the timestamp', () => {
      const before = new Date(Date.now() - 5000).toISOString();
      store.addDevice(makeDevice({ lastSeen: before }));
      store.updateLastSeen('dev_001');
      const device = store.getDevice('dev_001');
      expect(new Date(device!.lastSeen).getTime()).toBeGreaterThan(
        new Date(before).getTime(),
      );
    });

    it('updateLastSeen is a no-op for an unknown device', () => {
      expect(() => store.updateLastSeen('nonexistent')).not.toThrow();
    });

    it('revokeDevice by ID marks it revoked and returns true', () => {
      store.addDevice(makeDevice());
      expect(store.revokeDevice('dev_001')).toBe(true);
      expect(store.getDevice('dev_001')?.revoked).toBe(true);
    });

    it('revokeDevice returns false for unknown device', () => {
      expect(store.revokeDevice('dev_ghost')).toBe(false);
    });

    it('revokeDeviceByName marks the matching active device revoked', () => {
      store.addDevice(makeDevice());
      const revoked = store.revokeDeviceByName("Alice's iPhone");
      expect(revoked).not.toBeNull();
      expect(revoked?.deviceId).toBe('dev_001');
      expect(store.getDevice('dev_001')?.revoked).toBe(true);
    });

    it('revokeDeviceByName returns null for an already-revoked device', () => {
      store.addDevice(makeDevice({ revoked: true }));
      expect(store.revokeDeviceByName("Alice's iPhone")).toBeNull();
    });

    it('revokeDeviceByName returns null when name is not found', () => {
      expect(store.revokeDeviceByName('Ghost Phone')).toBeNull();
    });

    it('revokeAllDevices revokes all active devices and returns count', () => {
      store.addDevice(makeDevice({ deviceId: 'dev_a' }));
      store.addDevice(makeDevice({ deviceId: 'dev_b' }));
      store.addDevice(makeDevice({ deviceId: 'dev_c', revoked: true }));
      const count = store.revokeAllDevices();
      expect(count).toBe(2);
      expect(store.getDevice('dev_a')?.revoked).toBe(true);
      expect(store.getDevice('dev_b')?.revoked).toBe(true);
    });

    it('revokeAllDevices returns 0 when all devices are already revoked', () => {
      store.addDevice(makeDevice({ revoked: true }));
      expect(store.revokeAllDevices()).toBe(0);
    });

    it('removeDevice deletes the device and returns true', () => {
      store.addDevice(makeDevice());
      expect(store.removeDevice('dev_001')).toBe(true);
      expect(store.getDevice('dev_001')).toBeNull();
    });

    it('removeDevice returns false for unknown device', () => {
      expect(store.removeDevice('dev_ghost')).toBe(false);
    });

    it('deviceCount returns correct totals', () => {
      store.addDevice(makeDevice({ deviceId: 'dev_a' }));
      store.addDevice(makeDevice({ deviceId: 'dev_b' }));
      store.addDevice(makeDevice({ deviceId: 'dev_c', revoked: true }));
      const counts = store.deviceCount();
      expect(counts.total).toBe(3);
      expect(counts.active).toBe(2);
      expect(counts.revoked).toBe(1);
    });

    it('deviceCount returns zeros when empty', () => {
      expect(store.deviceCount()).toEqual({ total: 0, active: 0, revoked: 0 });
    });
  });

  // ─── Persistence & Atomicity ─────────────────────────────────────────────

  describe('persistence and atomicity', () => {
    it('writes data to disk on every mutation', () => {
      store.addDevice(makeDevice());
      expect(fs.existsSync(path.join(tmpDir, 'store.json'))).toBe(true);
    });

    it('does not leave .tmp files behind after a write', () => {
      store.addDevice(makeDevice());
      expect(fs.existsSync(path.join(tmpDir, 'store.json.tmp'))).toBe(false);
    });

    it('data survives a store reload after multiple mutations', () => {
      store.addDevice(makeDevice({ deviceId: 'dev_a' }));
      store.addDevice(makeDevice({ deviceId: 'dev_b' }));
      store.revokeDevice('dev_a');
      store.createPairingToken('pt_1', 5);
      store.markTokenUsed('pt_1', 'dev_b');

      const store2 = new DeviceStore(tmpDir);
      expect(store2.getDevice('dev_a')?.revoked).toBe(true);
      expect(store2.getDevice('dev_b')?.revoked).toBe(false);
      expect(store2.getPairingToken('pt_1')?.used).toBe(true);
    });
  });

  // ─── close() ─────────────────────────────────────────────────────────────

  describe('close()', () => {
    it('is a no-op and does not throw', () => {
      expect(() => store.close()).not.toThrow();
    });
  });
});
