/**
 * Device management utilities.
 *
 * Wraps the DeviceStore with higher-level operations like
 * formatted device lists and relay notification on revocation.
 */

import { type DeviceStore, type PairedDevice } from '../store/db';
import { type RelayConnector } from '../relay/connector';
import { type RevokeDeviceFrame } from '../relay/protocol';

export interface FormattedDevice {
  name: string;
  pairedDate: string;
  lastSeen: string;
  status: string;
}

/**
 * Revoke a device by name and notify the relay.
 */
export function revokeDeviceByName(
  store: DeviceStore,
  connector: RelayConnector,
  deviceName: string,
): PairedDevice | null {
  const device = store.revokeDeviceByName(deviceName);
  if (device) {
    notifyRelayRevocation(connector, device.deviceId);
  }
  return device;
}

/**
 * Revoke all devices and notify the relay for each.
 */
export function revokeAllDevices(
  store: DeviceStore,
  connector: RelayConnector,
): number {
  const active = store.listActiveDevices();
  const count = store.revokeAllDevices();

  for (const device of active) {
    notifyRelayRevocation(connector, device.deviceId);
  }

  return count;
}

function notifyRelayRevocation(connector: RelayConnector, deviceId: string): void {
  try {
    const frame: RevokeDeviceFrame = {
      type: 'revoke_device',
      deviceId,
    };
    connector.send(frame);
  } catch {
    // Connection may be down — revocation is still recorded locally
  }
}

export function formatDeviceList(devices: PairedDevice[]): FormattedDevice[] {
  return devices.map((d) => ({
    name: d.deviceName,
    pairedDate: formatRelativeDate(d.pairedAt),
    lastSeen: formatRelativeDate(d.lastSeen),
    status: d.revoked ? 'Revoked' : 'Active',
  }));
}

function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  const now = Date.now();
  const diffMs = now - date.getTime();

  if (diffMs < 60_000) return 'just now';
  if (diffMs < 3_600_000) {
    const mins = Math.floor(diffMs / 60_000);
    return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  }
  if (diffMs < 86_400_000) {
    const hours = Math.floor(diffMs / 3_600_000);
    return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  }
  const days = Math.floor(diffMs / 86_400_000);
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`;

  return date.toISOString().split('T')[0];
}

/**
 * Render a device table for terminal output.
 */
export function renderDeviceTable(devices: PairedDevice[]): string {
  if (devices.length === 0) {
    return 'No paired devices. Run \'openclaw chatbuddy pair\' to connect a device.';
  }

  const formatted = formatDeviceList(devices);

  const nameWidth = Math.max(4, ...formatted.map((d) => d.name.length));
  const pairedWidth = Math.max(6, ...formatted.map((d) => d.pairedDate.length));
  const seenWidth = Math.max(9, ...formatted.map((d) => d.lastSeen.length));
  const statusWidth = Math.max(6, ...formatted.map((d) => d.status.length));

  const header = [
    'NAME'.padEnd(nameWidth),
    'PAIRED'.padEnd(pairedWidth),
    'LAST SEEN'.padEnd(seenWidth),
    'STATUS'.padEnd(statusWidth),
  ].join('  ');

  const rows = formatted.map((d) =>
    [
      d.name.padEnd(nameWidth),
      d.pairedDate.padEnd(pairedWidth),
      d.lastSeen.padEnd(seenWidth),
      d.status.padEnd(statusWidth),
    ].join('  '),
  );

  return [header, ...rows].join('\n');
}
