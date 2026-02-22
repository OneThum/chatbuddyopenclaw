import { describe, it, expect } from 'vitest';
import { formatDeviceList, renderDeviceTable } from '../../src/pairing/devices';
import { type PairedDevice } from '../../src/store/db';

function makeDevice(overrides: Partial<PairedDevice> = {}): PairedDevice {
  return {
    deviceId: 'dev_test',
    deviceName: "Dave's iPhone",
    pairedAt: new Date().toISOString(),
    lastSeen: new Date().toISOString(),
    revoked: false,
    ...overrides,
  };
}

describe('formatDeviceList', () => {
  it('formats active devices', () => {
    const devices = [makeDevice()];
    const formatted = formatDeviceList(devices);
    expect(formatted).toHaveLength(1);
    expect(formatted[0].name).toBe("Dave's iPhone");
    expect(formatted[0].status).toBe('Active');
  });

  it('formats revoked devices', () => {
    const devices = [makeDevice({ revoked: true })];
    const formatted = formatDeviceList(devices);
    expect(formatted[0].status).toBe('Revoked');
  });

  it('handles relative dates', () => {
    const recent = new Date(Date.now() - 30_000).toISOString();
    const devices = [makeDevice({ lastSeen: recent })];
    const formatted = formatDeviceList(devices);
    expect(formatted[0].lastSeen).toBe('just now');
  });
});

describe('renderDeviceTable', () => {
  it('shows empty message when no devices', () => {
    const output = renderDeviceTable([]);
    expect(output).toContain('No paired devices');
  });

  it('renders table headers', () => {
    const devices = [makeDevice()];
    const output = renderDeviceTable(devices);
    expect(output).toContain('NAME');
    expect(output).toContain('LAST SEEN');
    expect(output).toContain('STATUS');
  });

  it('includes device name in output', () => {
    const devices = [makeDevice({ deviceName: 'Test Phone' })];
    const output = renderDeviceTable(devices);
    expect(output).toContain('Test Phone');
  });
});
