/**
 * Local SQLite store for pairing tokens and paired devices.
 *
 * Uses better-sqlite3 for synchronous, fast embedded storage.
 * Database file lives at ~/.openclaw/plugins/chatbuddy/chatbuddy.db
 */

import Database from 'better-sqlite3';
import * as path from 'path';
import * as fs from 'fs';

export interface PairingToken {
  token: string;
  createdAt: string;
  expiresAt: string;
  used: boolean;
  usedByDevice: string | null;
}

export interface PairedDevice {
  deviceId: string;
  deviceName: string;
  pairedAt: string;
  lastSeen: string;
  revoked: boolean;
}

export class DeviceStore {
  private db: Database.Database;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, 'chatbuddy.db');
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pairing_tokens (
        token TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,
        used_by_device TEXT
      );

      CREATE TABLE IF NOT EXISTS paired_devices (
        device_id TEXT PRIMARY KEY,
        device_name TEXT NOT NULL,
        paired_at TEXT NOT NULL,
        last_seen TEXT NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_pairing_expires
        ON pairing_tokens(expires_at);

      CREATE INDEX IF NOT EXISTS idx_devices_revoked
        ON paired_devices(revoked);
    `);
  }

  // --- Pairing tokens ---

  createPairingToken(token: string, ttlMinutes = 10): PairingToken {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);
    const record: PairingToken = {
      token,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      used: false,
      usedByDevice: null,
    };

    this.db
      .prepare(
        `INSERT INTO pairing_tokens (token, created_at, expires_at, used, used_by_device)
         VALUES (?, ?, ?, 0, NULL)`,
      )
      .run(record.token, record.createdAt, record.expiresAt);

    return record;
  }

  getPairingToken(token: string): PairingToken | null {
    const row = this.db
      .prepare('SELECT * FROM pairing_tokens WHERE token = ?')
      .get(token) as PairingTokenRow | undefined;

    if (!row) return null;
    return rowToPairingToken(row);
  }

  markTokenUsed(token: string, deviceId: string): void {
    this.db
      .prepare(
        'UPDATE pairing_tokens SET used = 1, used_by_device = ? WHERE token = ?',
      )
      .run(deviceId, token);
  }

  cleanExpiredTokens(): number {
    const result = this.db
      .prepare('DELETE FROM pairing_tokens WHERE expires_at < ?')
      .run(new Date().toISOString());
    return result.changes;
  }

  invalidateAllTokens(): void {
    this.db.prepare('DELETE FROM pairing_tokens').run();
  }

  // --- Paired devices ---

  addDevice(device: PairedDevice): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO paired_devices (device_id, device_name, paired_at, last_seen, revoked)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        device.deviceId,
        device.deviceName,
        device.pairedAt,
        device.lastSeen,
        device.revoked ? 1 : 0,
      );
  }

  getDevice(deviceId: string): PairedDevice | null {
    const row = this.db
      .prepare('SELECT * FROM paired_devices WHERE device_id = ?')
      .get(deviceId) as PairedDeviceRow | undefined;

    if (!row) return null;
    return rowToPairedDevice(row);
  }

  listDevices(): PairedDevice[] {
    const rows = this.db
      .prepare('SELECT * FROM paired_devices ORDER BY paired_at DESC')
      .all() as PairedDeviceRow[];

    return rows.map(rowToPairedDevice);
  }

  listActiveDevices(): PairedDevice[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM paired_devices WHERE revoked = 0 ORDER BY last_seen DESC',
      )
      .all() as PairedDeviceRow[];

    return rows.map(rowToPairedDevice);
  }

  updateLastSeen(deviceId: string): void {
    this.db
      .prepare('UPDATE paired_devices SET last_seen = ? WHERE device_id = ?')
      .run(new Date().toISOString(), deviceId);
  }

  revokeDevice(deviceId: string): boolean {
    const result = this.db
      .prepare('UPDATE paired_devices SET revoked = 1 WHERE device_id = ?')
      .run(deviceId);
    return result.changes > 0;
  }

  revokeDeviceByName(deviceName: string): PairedDevice | null {
    const device = this.db
      .prepare(
        'SELECT * FROM paired_devices WHERE device_name = ? AND revoked = 0',
      )
      .get(deviceName) as PairedDeviceRow | undefined;

    if (!device) return null;

    this.db
      .prepare('UPDATE paired_devices SET revoked = 1 WHERE device_id = ?')
      .run(device.device_id);

    return rowToPairedDevice({ ...device, revoked: 1 });
  }

  revokeAllDevices(): number {
    const result = this.db
      .prepare('UPDATE paired_devices SET revoked = 1 WHERE revoked = 0')
      .run();
    return result.changes;
  }

  removeDevice(deviceId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM paired_devices WHERE device_id = ?')
      .run(deviceId);
    return result.changes > 0;
  }

  deviceCount(): { total: number; active: number; revoked: number } {
    const total = (
      this.db
        .prepare('SELECT COUNT(*) as count FROM paired_devices')
        .get() as { count: number }
    ).count;
    const active = (
      this.db
        .prepare(
          'SELECT COUNT(*) as count FROM paired_devices WHERE revoked = 0',
        )
        .get() as { count: number }
    ).count;
    return { total, active, revoked: total - active };
  }

  close(): void {
    this.db.close();
  }
}

// --- Internal row types (SQLite returns integers for booleans) ---

interface PairingTokenRow {
  token: string;
  created_at: string;
  expires_at: string;
  used: number;
  used_by_device: string | null;
}

interface PairedDeviceRow {
  device_id: string;
  device_name: string;
  paired_at: string;
  last_seen: string;
  revoked: number;
}

function rowToPairingToken(row: PairingTokenRow): PairingToken {
  return {
    token: row.token,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    used: row.used === 1,
    usedByDevice: row.used_by_device,
  };
}

function rowToPairedDevice(row: PairedDeviceRow): PairedDevice {
  return {
    deviceId: row.device_id,
    deviceName: row.device_name,
    pairedAt: row.paired_at,
    lastSeen: row.last_seen,
    revoked: row.revoked === 1,
  };
}
