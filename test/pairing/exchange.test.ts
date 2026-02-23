import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { DeviceStore } from '../../src/store/db';
import { processPairingExchange } from '../../src/pairing/exchange';
import type { AgentInfo } from '../../src/relay/protocol';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chatbuddy-exchange-test-'));
}

const agents: AgentInfo[] = [
  { id: 'main', name: 'Main Assistant', model: 'default', supportsVision: true },
];

describe('processPairingExchange', () => {
  let tmpDir: string;
  let store: DeviceStore;

  beforeEach(() => {
    tmpDir = makeTempDir();
    store = new DeviceStore(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns not_found when the token does not exist in the store', () => {
    const result = processPairingExchange(
      store, 'no_such_token', 'dev_1', 'iPhone', 'My Server', agents,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('not_found');
  });

  it('returns already_used when the token was previously consumed', () => {
    store.createPairingToken('pt_used', 10);
    store.markTokenUsed('pt_used', 'dev_earlier');
    const result = processPairingExchange(
      store, 'pt_used', 'dev_1', 'iPhone', 'My Server', agents,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('already_used');
  });

  it('returns expired for a token past its expiry time', () => {
    store.createPairingToken('pt_exp', 10);
    (store as any).data.pairing_tokens['pt_exp'].expiresAt = new Date(
      Date.now() - 1000,
    ).toISOString();
    const result = processPairingExchange(
      store, 'pt_exp', 'dev_1', 'iPhone', 'My Server', agents,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('expired');
  });

  it('succeeds and returns serverName and agents on a valid token', () => {
    store.createPairingToken('pt_valid', 10);
    const result = processPairingExchange(
      store, 'pt_valid', 'dev_new', 'Bob Phone', 'My Server', agents,
    );
    expect(result.success).toBe(true);
    expect(result.serverName).toBe('My Server');
    expect(result.agents).toEqual(agents);
    expect(result.error).toBeUndefined();
  });

  it('marks the token as used after a successful exchange', () => {
    store.createPairingToken('pt_mark', 10);
    processPairingExchange(store, 'pt_mark', 'dev_new', 'iPhone', 'Srv', agents);
    const token = store.getPairingToken('pt_mark');
    expect(token?.used).toBe(true);
    expect(token?.usedByDevice).toBe('dev_new');
  });

  it('registers the new device in the store after success', () => {
    store.createPairingToken('pt_register', 10);
    processPairingExchange(
      store, 'pt_register', 'dev_registered', 'My iPad', 'Srv', agents,
    );
    const device = store.getDevice('dev_registered');
    expect(device).not.toBeNull();
    expect(device?.deviceName).toBe('My iPad');
    expect(device?.revoked).toBe(false);
  });

  it('does not modify the store on failure (not_found)', () => {
    processPairingExchange(store, 'bad_tok', 'dev_x', 'Phone', 'Srv', agents);
    expect(store.listDevices()).toHaveLength(0);
  });

  it('does not re-register the device on already_used failure', () => {
    store.createPairingToken('pt_reuse', 10);
    store.markTokenUsed('pt_reuse', 'dev_first');
    processPairingExchange(store, 'pt_reuse', 'dev_second', 'Phone', 'Srv', agents);
    expect(store.getDevice('dev_second')).toBeNull();
  });
});
