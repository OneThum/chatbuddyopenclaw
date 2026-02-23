/**
 * Local JSON store for pairing tokens and paired devices.
 *
 * Uses a pure JavaScript implementation to avoid native bindings,
 * making installation fast and reliable across all environments.
 * Database file lives at ~/.openclaw/plugins/chatbuddy/store.json
 */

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
  private dbPath: string;
  private data: {
    pairing_tokens: Record<string, PairingToken>;
    paired_devices: Record<string, PairedDevice>;
  };

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.dbPath = path.join(dataDir, 'store.json');
    this.data = { pairing_tokens: {}, paired_devices: {} };
    this.load();
  }

  private load(): void {
    if (fs.existsSync(this.dbPath)) {
      try {
        const fileContent = fs.readFileSync(this.dbPath, 'utf8');
        this.data = JSON.parse(fileContent);
        
        // Ensure structure exists in case of an old or empty file
        if (!this.data.pairing_tokens) this.data.pairing_tokens = {};
        if (!this.data.paired_devices) this.data.paired_devices = {};
      } catch (err) {
        console.error('Failed to parse store.json:', err);
      }
    }
  }

  private save(): void {
    const tmpPath = this.dbPath + '.tmp';
    fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.dbPath);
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

    this.data.pairing_tokens[token] = record;
    this.save();

    return record;
  }

  getPairingToken(token: string): PairingToken | null {
    return this.data.pairing_tokens[token] || null;
  }

  markTokenUsed(token: string, deviceId: string): void {
    if (this.data.pairing_tokens[token]) {
      this.data.pairing_tokens[token].used = true;
      this.data.pairing_tokens[token].usedByDevice = deviceId;
      this.save();
    }
  }

  cleanExpiredTokens(): number {
    const now = new Date().toISOString();
    let changes = 0;

    for (const token of Object.keys(this.data.pairing_tokens)) {
      if (this.data.pairing_tokens[token].expiresAt < now) {
        delete this.data.pairing_tokens[token];
        changes++;
      }
    }

    if (changes > 0) {
      this.save();
    }
    return changes;
  }

  invalidateAllTokens(): void {
    this.data.pairing_tokens = {};
    this.save();
  }

  // --- Paired devices ---

  addDevice(device: PairedDevice): void {
    this.data.paired_devices[device.deviceId] = device;
    this.save();
  }

  getDevice(deviceId: string): PairedDevice | null {
    return this.data.paired_devices[deviceId] || null;
  }

  listDevices(): PairedDevice[] {
    return Object.values(this.data.paired_devices).sort((a, b) => 
      b.pairedAt.localeCompare(a.pairedAt)
    );
  }

  listActiveDevices(): PairedDevice[] {
    return Object.values(this.data.paired_devices)
      .filter((device) => !device.revoked)
      .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  }

  updateLastSeen(deviceId: string): void {
    if (this.data.paired_devices[deviceId]) {
      this.data.paired_devices[deviceId].lastSeen = new Date().toISOString();
      this.save();
    }
  }

  revokeDevice(deviceId: string): boolean {
    if (this.data.paired_devices[deviceId]) {
      this.data.paired_devices[deviceId].revoked = true;
      this.save();
      return true;
    }
    return false;
  }

  revokeDeviceByName(deviceName: string): PairedDevice | null {
    const device = Object.values(this.data.paired_devices).find(
      (d) => d.deviceName === deviceName && !d.revoked
    );

    if (device) {
      device.revoked = true;
      this.save();
      return device;
    }
    return null;
  }

  revokeAllDevices(): number {
    let changes = 0;
    for (const deviceId of Object.keys(this.data.paired_devices)) {
      if (!this.data.paired_devices[deviceId].revoked) {
        this.data.paired_devices[deviceId].revoked = true;
        changes++;
      }
    }

    if (changes > 0) {
      this.save();
    }
    return changes;
  }

  removeDevice(deviceId: string): boolean {
    if (this.data.paired_devices[deviceId]) {
      delete this.data.paired_devices[deviceId];
      this.save();
      return true;
    }
    return false;
  }

  deviceCount(): { total: number; active: number; revoked: number } {
    let total = 0;
    let active = 0;
    
    for (const device of Object.values(this.data.paired_devices)) {
      total++;
      if (!device.revoked) {
        active++;
      }
    }
    
    return { total, active, revoked: total - active };
  }

  close(): void {
    // No-op for JSON store
  }
}
