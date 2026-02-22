/**
 * CLI: openclaw chatbuddy devices
 *
 * Lists all paired ChatBuddy devices with name, paired date, last seen, and status.
 */

import { type PluginContext } from '../index';
import { renderDeviceTable } from '../pairing/devices';

export function devicesCommand(ctx: PluginContext): void {
  const devices = ctx.store.listDevices();
  console.log(renderDeviceTable(devices));
}
