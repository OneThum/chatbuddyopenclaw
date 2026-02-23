import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';
import { RelayHandler } from '../../src/relay/handler';
import type {
  ChatRequestFrame,
  ModelsRequestFrame,
  PairingExchangeFrame,
  HealthRequestFrame,
  AgentInfo,
} from '../../src/relay/protocol';

// ─── Mock connector ───────────────────────────────────────────────────────

class MockConnector extends EventEmitter {
  sent: unknown[] = [];
  send = vi.fn((frame: unknown) => {
    this.sent.push(frame);
  });
  measureLatency = vi.fn().mockResolvedValue(42);
}

// ─── Mock gateway ─────────────────────────────────────────────────────────

function makeGateway() {
  return {
    chatCompletions: vi.fn(),
    healthCheck: vi.fn(),
  };
}

// ─── Mock store ───────────────────────────────────────────────────────────

function makeStore(
  devices: Record<string, { deviceId: string; deviceName: string; revoked: boolean }> = {},
) {
  return {
    getDevice: vi.fn((id: string) => devices[id] ?? null),
    updateLastSeen: vi.fn(),
    addDevice: vi.fn(),
  };
}

const defaultAgents: AgentInfo[] = [
  { id: 'main', name: 'Main', model: 'default', supportsVision: true },
];

// ─── Helpers ──────────────────────────────────────────────────────────────

function settle(ms = 30): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe('RelayHandler', () => {
  let connector: MockConnector;
  let gateway: ReturnType<typeof makeGateway>;
  let store: ReturnType<typeof makeStore>;

  beforeEach(() => {
    connector = new MockConnector();
    gateway = makeGateway();
    store = makeStore({
      dev_good: { deviceId: 'dev_good', deviceName: 'iPhone', revoked: false },
    });
    vi.clearAllMocks();
  });

  function makeHandler(
    overrides: Partial<{
      store: ReturnType<typeof makeStore>;
      serverName: string;
      agents: AgentInfo[];
    }> = {},
  ) {
    return new RelayHandler(
      connector as never,
      gateway as never,
      (overrides.store ?? store) as never,
      {
        serverName: overrides.serverName ?? 'Test Server',
        agents: overrides.agents ?? defaultAgents,
      },
    );
  }

  // ─── chat_request ─────────────────────────────────────────────────────

  describe('chat_request', () => {
    const chatFrame: ChatRequestFrame = {
      type: 'chat_request',
      requestId: 'req_001',
      clientDeviceId: 'dev_good',
      payload: { model: 'test', stream: true, messages: [] },
      headers: {},
    };

    it('sends chat_error 401 for an unknown device', async () => {
      makeHandler();
      connector.emit('chat_request', { ...chatFrame, clientDeviceId: 'dev_unknown' });
      await settle();
      const err = connector.sent.find((f: any) => f.type === 'chat_error') as any;
      expect(err?.status).toBe(401);
      expect(err?.error).toContain('device_unauthorized');
    });

    it('sends chat_error 401 for a revoked device', async () => {
      const revokedStore = makeStore({
        dev_bad: { deviceId: 'dev_bad', deviceName: 'Bad', revoked: true },
      });
      makeHandler({ store: revokedStore });
      connector.emit('chat_request', { ...chatFrame, clientDeviceId: 'dev_bad' });
      await settle();
      const err = connector.sent.find((f: any) => f.type === 'chat_error') as any;
      expect(err?.status).toBe(401);
    });

    it('calls updateLastSeen for an authorized device', async () => {
      async function* empty() { /* no chunks */ }
      gateway.chatCompletions.mockReturnValue(empty());
      makeHandler();
      connector.emit('chat_request', chatFrame);
      await settle();
      expect(store.updateLastSeen).toHaveBeenCalledWith('dev_good');
    });

    it('streams chunks and sends chat_done on success', async () => {
      async function* fakeStream() {
        yield 'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n';
        yield 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n';
      }
      gateway.chatCompletions.mockReturnValue(fakeStream());
      makeHandler();
      connector.emit('chat_request', chatFrame);
      await settle(100);

      const chunks = connector.sent.filter((f: any) => f.type === 'chat_chunk') as any[];
      const done = connector.sent.find((f: any) => f.type === 'chat_done') as any;
      expect(chunks).toHaveLength(2);
      expect(done?.requestId).toBe('req_001');
    });

    it('sends chat_error with statusCode when gateway throws a GatewayError', async () => {
      const err: any = new Error('Gateway overloaded');
      err.statusCode = 503;
      gateway.chatCompletions.mockRejectedValue(err);
      makeHandler();
      connector.emit('chat_request', chatFrame);
      await settle(50);
      const errFrame = connector.sent.find((f: any) => f.type === 'chat_error') as any;
      expect(errFrame?.status).toBe(503);
    });

    it('sends chat_error 500 for generic errors', async () => {
      gateway.chatCompletions.mockRejectedValue(new Error('unexpected'));
      makeHandler();
      connector.emit('chat_request', chatFrame);
      await settle(50);
      const errFrame = connector.sent.find((f: any) => f.type === 'chat_error') as any;
      expect(errFrame?.status).toBe(500);
    });

    it('tracks activeRequestCount while a request is in flight', async () => {
      let unblock: (() => void) | undefined;
      async function* slow() {
        await new Promise<void>((r) => {
          unblock = r;
        });
        yield 'data: chunk\n\n';
      }
      gateway.chatCompletions.mockReturnValue(slow());
      const handler = makeHandler();
      connector.emit('chat_request', chatFrame);
      await settle(10);
      expect(handler.activeRequestCount).toBe(1);
      unblock!();
      await settle(50);
      expect(handler.activeRequestCount).toBe(0);
    });

    it('forwards request headers to the gateway', async () => {
      async function* empty() { /* no chunks */ }
      gateway.chatCompletions.mockReturnValue(empty());
      makeHandler();
      const frameWithHeaders = {
        ...chatFrame,
        headers: { 'X-Custom': 'header-value' },
      };
      connector.emit('chat_request', frameWithHeaders);
      await settle(50);
      const callArgs = gateway.chatCompletions.mock.calls[0];
      expect(callArgs[1].headers?.['X-Custom']).toBe('header-value');
    });
  });

  // ─── models_request ───────────────────────────────────────────────────

  describe('models_request', () => {
    const modelsFrame: ModelsRequestFrame = {
      type: 'models_request',
      requestId: 'req_m',
      clientDeviceId: 'dev_good',
    };

    it('sends models_response with the configured agents', () => {
      makeHandler();
      connector.emit('models_request', modelsFrame);
      const resp = connector.sent.find((f: any) => f.type === 'models_response') as any;
      expect(resp?.agents).toEqual(defaultAgents);
      expect(resp?.requestId).toBe('req_m');
    });

    it('ignores an unknown device', () => {
      makeHandler();
      connector.emit('models_request', { ...modelsFrame, clientDeviceId: 'unknown' });
      expect(connector.sent).toHaveLength(0);
    });

    it('ignores a revoked device', () => {
      const revokedStore = makeStore({
        dev_r: { deviceId: 'dev_r', deviceName: 'X', revoked: true },
      });
      makeHandler({ store: revokedStore });
      connector.emit('models_request', { ...modelsFrame, clientDeviceId: 'dev_r' });
      expect(connector.sent).toHaveLength(0);
    });

    it('calls updateLastSeen for an authorized device', () => {
      makeHandler();
      connector.emit('models_request', modelsFrame);
      expect(store.updateLastSeen).toHaveBeenCalledWith('dev_good');
    });
  });

  // ─── pairing_exchange ─────────────────────────────────────────────────

  describe('pairing_exchange', () => {
    const pairingFrame: PairingExchangeFrame = {
      type: 'pairing_exchange',
      pairingToken: 'pt_abc',
      deviceName: 'New iPhone',
      deviceId: 'dev_new',
    };

    it('sends pairing_response with token, serverName, and agents', () => {
      makeHandler();
      connector.emit('pairing_exchange', pairingFrame);
      const resp = connector.sent.find((f: any) => f.type === 'pairing_response') as any;
      expect(resp?.pairingToken).toBe('pt_abc');
      expect(resp?.serverName).toBe('Test Server');
      expect(resp?.agents).toEqual(defaultAgents);
    });

    it('registers the new device in the store', () => {
      makeHandler();
      connector.emit('pairing_exchange', pairingFrame);
      expect(store.addDevice).toHaveBeenCalledWith(
        expect.objectContaining({ deviceId: 'dev_new', deviceName: 'New iPhone' }),
      );
    });

    it('registers the device as non-revoked', () => {
      makeHandler();
      connector.emit('pairing_exchange', pairingFrame);
      const addedDevice = (store.addDevice as any).mock.calls[0][0];
      expect(addedDevice.revoked).toBe(false);
    });
  });

  // ─── health_request ───────────────────────────────────────────────────

  describe('health_request', () => {
    const healthFrame: HealthRequestFrame = {
      type: 'health_request',
      requestId: 'req_h',
      clientDeviceId: 'dev_good',
    };

    it('sends health_response with latency from measureLatency', async () => {
      makeHandler();
      connector.emit('health_request', healthFrame);
      await settle(50);
      const resp = connector.sent.find((f: any) => f.type === 'health_response') as any;
      expect(resp?.latencyMs).toBe(42);
      expect(resp?.serverName).toBe('Test Server');
      expect(resp?.requestId).toBe('req_h');
    });

    it('sends latencyMs: 0 when measureLatency throws', async () => {
      connector.measureLatency.mockRejectedValue(new Error('timeout'));
      makeHandler();
      connector.emit('health_request', healthFrame);
      await settle(50);
      const resp = connector.sent.find((f: any) => f.type === 'health_response') as any;
      expect(resp?.latencyMs).toBe(0);
    });
  });

  // ─── updateConfig() ───────────────────────────────────────────────────

  describe('updateConfig()', () => {
    it('applies partial updates to the handler config', () => {
      const handler = makeHandler();
      handler.updateConfig({ serverName: 'Updated Name' });
      connector.emit('models_request', {
        type: 'models_request',
        requestId: 'x',
        clientDeviceId: 'dev_good',
      });
      const resp = connector.sent.find((f: any) => f.type === 'models_response') as any;
      expect(resp).toBeDefined();
    });
  });
});
