/**
 * CLI: openclaw chatbuddy revoke <device-name>
 * CLI: openclaw chatbuddy revoke --all
 *
 * Revokes a specific device's access or all devices.
 * Propagates revocation to the Azure relay.
 */

import { type PluginContext } from '../index';
import { revokeDeviceByName, revokeAllDevices } from '../pairing/devices';

export interface RevokeOptions {
  all?: boolean;
  deviceName?: string;
}

export function revokeCommand(ctx: PluginContext, options: RevokeOptions): void {
  if (options.all) {
    const count = revokeAllDevices(ctx.store, ctx.connector);
    if (count === 0) {
      console.log('No active devices to revoke.');
    } else {
      console.log(`\u2713 Revoked access for ${count} device${count === 1 ? '' : 's'}.`);
      console.log('  Devices will be disconnected on next request.');
    }
    return;
  }

  if (!options.deviceName) {
    console.error(
      'Usage: openclaw chatbuddy revoke <device-name>\n' +
        '       openclaw chatbuddy revoke --all\n\n' +
        'Run \'openclaw chatbuddy devices\' to see device names.',
    );
    process.exitCode = 1;
    return;
  }

  const device = revokeDeviceByName(ctx.store, ctx.connector, options.deviceName);

  if (!device) {
    console.error(
      `No active device found with name "${options.deviceName}".\n` +
        'Run \'openclaw chatbuddy devices\' to see available devices.',
    );
    process.exitCode = 1;
    return;
  }

  console.log(`\u2713 Revoked access for "${device.deviceName}"`);
  console.log('  Device will be disconnected on next request.');
}
