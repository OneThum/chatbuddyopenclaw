/**
 * Lifecycle tests for RelayConnector using a real in-process WebSocket server.
 *
 * The connector accepts an optional `relayEndpoint` credential so tests can
 * point it at a local server instead of the production relay.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WebSocketServer, WebSocket as WS } from 'ws';
import type { AddressInfo } from 'net';
import { RelayConnector } from '../../src/relay/connector';

// ─── Helpers ──────────────────────────────────────────────────────────────

function createRelayServer(): Promise<{
  wss: WebSocketServer;
  port: number;
  url: string;
}> {
  return new Promise((resolve) => {
    const wss = new WebSocketServer({ port: 0 });
    wss.on('listening', () => {
      const { port } = wss.address() as AddressInfo;
      resolve({ wss, port, url: `ws://127.0.0.1:${port}` });
    });
  });
}

function closeServer(wss: WebSocketServer): Promise<void> {
  return new Promise((resolve, reject) => wss.close((err) => (err ? reject(err) : resolve())));
}

function settle(ms = 50): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Returns a promise that resolves to the first WebSocket that connects. */
function nextConnection(wss: WebSocketServer): Promise<WS> {
  return new Promise((resolve) => wss.once('connection', resolve));
}

function authOk(ws: WS): void {
  ws.send(
    JSON.stringify({
      type: 'auth_ok',
      sessionId: 'sess_test',
      negotiatedVersion: '1.0',
    }),
  );
}

function authFail(ws: WS, reason = 'bad_credentials'): void {
  ws.send(JSON.stringify({ type: 'auth_fail', reason }));
}

// ─── Tests ────────────────────────────────────────────────────────────────

describe('RelayConnector lifecycle', () => {
  let wss: WebSocketServer;
  let serverUrl: string;
  let connector: RelayConnector;

  beforeEach(async () => {
    const srv = await createRelayServer();
    wss = srv.wss;
    serverUrl = srv.url;
    connector = new RelayConnector({
      serverId: 'srv_test',
      relaySecret: 'test_secret',
      relayEndpoint: serverUrl,
    });
  });

  afterEach(async () => {
    connector.disconnect('test_cleanup');
    await settle(30);
    await closeServer(wss);
  });

  // ─── Initial state ──────────────────────────────────────────────────

  it('starts in "disconnected" state', () => {
    expect(connector.connectionState).toBe('disconnected');
  });

  it('has no session ID before connecting', () => {
    expect(connector.currentSessionId).toBeNull();
  });

  it('has null uptime before connecting', () => {
    expect(connector.uptime).toBeNull();
  });

  it('reports 0 reconnections initially', () => {
    expect(connector.reconnections).toBe(0);
  });

  // ─── Successful connection flow ─────────────────────────────────────

  it('transitions through connecting → authenticating → connected', async () => {
    const states: string[] = [];
    connector.on('connecting', () => states.push('connecting'));
    connector.on('authenticating', () => states.push('authenticating'));
    connector.on('connected', () => states.push('connected'));

    const wsPromise = nextConnection(wss);
    connector.connect();
    const clientWs = await wsPromise;
    authOk(clientWs);

    await settle(100);
    expect(states).toEqual(['connecting', 'authenticating', 'connected']);
    expect(connector.connectionState).toBe('connected');
  });

  it('emits "connected" with sessionId and version', async () => {
    let emittedSession: string | undefined;
    let emittedVersion: string | undefined;
    connector.on('connected', (sid: string, ver: string) => {
      emittedSession = sid;
      emittedVersion = ver;
    });

    const wsPromise = nextConnection(wss);
    connector.connect();
    authOk(await wsPromise);
    await settle(100);

    expect(emittedSession).toBe('sess_test');
    expect(emittedVersion).toBe('1.0');
  });

  it('sets currentSessionId after auth_ok', async () => {
    const wsPromise = nextConnection(wss);
    connector.connect();
    authOk(await wsPromise);
    await settle(100);
    expect(connector.currentSessionId).toBe('sess_test');
  });

  it('has non-null uptime once connected', async () => {
    const wsPromise = nextConnection(wss);
    connector.connect();
    authOk(await wsPromise);
    await settle(100);
    expect(connector.uptime).toBeGreaterThanOrEqual(0);
  });

  it('sends an auth frame with serverId and secret on open', async () => {
    let receivedAuth: any;
    wss.once('connection', (ws) => {
      ws.once('message', (data) => {
        receivedAuth = JSON.parse(data.toString());
        authOk(ws);
      });
    });

    connector.connect();
    await settle(200);

    expect(receivedAuth?.type).toBe('auth');
    expect(receivedAuth?.serverId).toBe('srv_test');
    expect(receivedAuth?.secret).toBe('test_secret');
    expect(receivedAuth?.version).toBe('1.0');
  });

  // ─── Auth failure ───────────────────────────────────────────────────

  it('emits "auth_failed" with reason on auth_fail frame', async () => {
    let failedReason: string | undefined;
    connector.on('auth_failed', (r: string) => {
      failedReason = r;
    });

    const wsPromise = nextConnection(wss);
    connector.connect();
    authFail(await wsPromise, 'invalid_secret');
    await settle(100);

    expect(failedReason).toBe('invalid_secret');
  });

  // ─── Disconnect ─────────────────────────────────────────────────────

  it('transitions to "disconnected" and emits event on disconnect()', async () => {
    const wsPromise = nextConnection(wss);
    connector.connect();
    authOk(await wsPromise);
    await settle(100);

    let disconnectReason: string | undefined;
    connector.on('disconnected', (r: string) => {
      disconnectReason = r;
    });

    connector.disconnect('manual_test');
    expect(connector.connectionState).toBe('disconnected');
    expect(disconnectReason).toBe('manual_test');
  });

  it('clears sessionId after disconnect', async () => {
    const wsPromise = nextConnection(wss);
    connector.connect();
    authOk(await wsPromise);
    await settle(100);
    connector.disconnect();
    expect(connector.currentSessionId).toBeNull();
  });

  it('connect() is idempotent — does not open a second connection when already connected', async () => {
    const connections: WS[] = [];
    wss.on('connection', (ws) => {
      connections.push(ws);
      authOk(ws);
    });

    connector.connect();
    await settle(200);
    connector.connect(); // second call
    await settle(100);

    expect(connections).toHaveLength(1);
  });

  // ─── Frame routing ──────────────────────────────────────────────────

  it('emits "chat_request" when the relay sends a chat_request frame', async () => {
    const wsPromise = nextConnection(wss);
    connector.connect();
    const clientWs = await wsPromise;
    authOk(clientWs);
    await settle(100);

    let received: any;
    connector.on('chat_request', (frame: any) => {
      received = frame;
    });

    clientWs.send(
      JSON.stringify({
        type: 'chat_request',
        requestId: 'req_1',
        clientDeviceId: 'dev_x',
        payload: { model: 'test', stream: true, messages: [] },
        headers: {},
      }),
    );
    await settle(50);
    expect(received?.requestId).toBe('req_1');
  });

  it('emits "models_request" for models_request frames', async () => {
    const wsPromise = nextConnection(wss);
    connector.connect();
    const clientWs = await wsPromise;
    authOk(clientWs);
    await settle(100);

    let received: any;
    connector.on('models_request', (frame: any) => {
      received = frame;
    });

    clientWs.send(
      JSON.stringify({ type: 'models_request', requestId: 'req_m', clientDeviceId: 'dev_x' }),
    );
    await settle(50);
    expect(received?.type).toBe('models_request');
  });

  it('emits "health_request" for health_request frames', async () => {
    const wsPromise = nextConnection(wss);
    connector.connect();
    const clientWs = await wsPromise;
    authOk(clientWs);
    await settle(100);

    let received: any;
    connector.on('health_request', (frame: any) => {
      received = frame;
    });

    clientWs.send(
      JSON.stringify({ type: 'health_request', requestId: 'req_h', clientDeviceId: 'dev_x' }),
    );
    await settle(50);
    expect(received?.type).toBe('health_request');
  });

  it('emits "pairing_exchange" for pairing_exchange frames', async () => {
    const wsPromise = nextConnection(wss);
    connector.connect();
    const clientWs = await wsPromise;
    authOk(clientWs);
    await settle(100);

    let received: any;
    connector.on('pairing_exchange', (frame: any) => {
      received = frame;
    });

    clientWs.send(
      JSON.stringify({
        type: 'pairing_exchange',
        pairingToken: 'pt_abc',
        deviceName: 'iPhone',
        deviceId: 'dev_new',
      }),
    );
    await settle(50);
    expect(received?.pairingToken).toBe('pt_abc');
  });

  it('emits "error" for malformed frames', async () => {
    const wsPromise = nextConnection(wss);
    connector.connect();
    const clientWs = await wsPromise;
    authOk(clientWs);
    await settle(100);

    let errorEmitted = false;
    connector.on('error', () => {
      errorEmitted = true;
    });

    clientWs.send('not-valid-json!!');
    await settle(50);
    expect(errorEmitted).toBe(true);
  });

  // ─── send() ─────────────────────────────────────────────────────────

  it('send() throws when not connected', () => {
    expect(() =>
      connector.send({ type: 'chat_done', requestId: 'req_x' }),
    ).toThrow('Cannot send: WebSocket not connected');
  });

  it('send() delivers a frame to the server when connected', async () => {
    const received: string[] = [];
    wss.once('connection', (ws) => {
      ws.on('message', (data) => received.push(data.toString()));
      authOk(ws);
    });

    connector.connect();
    await settle(200);

    connector.send({ type: 'chat_done', requestId: 'req_done' });
    await settle(50);

    const frames = received.map((r) => JSON.parse(r));
    const done = frames.find((f) => f.type === 'chat_done');
    expect(done?.requestId).toBe('req_done');
  });

  // ─── Reconnection ───────────────────────────────────────────────────

  it('emits "reconnecting" when the server closes the connection unexpectedly', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    let reconnectingEmitted = false;
    connector.on('reconnecting', () => {
      reconnectingEmitted = true;
    });

    const wsPromise = nextConnection(wss);
    connector.connect();
    const clientWs = await wsPromise;
    authOk(clientWs);
    await settle(100);

    // Server closes unexpectedly
    clientWs.close(1001, 'going away');
    await settle(100);

    expect(reconnectingEmitted).toBe(true);

    vi.useRealTimers();
  });

  it('does not reconnect after an explicit disconnect() call', async () => {
    let reconnectingEmitted = false;
    connector.on('reconnecting', () => {
      reconnectingEmitted = true;
    });

    const wsPromise = nextConnection(wss);
    connector.connect();
    authOk(await wsPromise);
    await settle(100);

    connector.disconnect('explicit');
    await settle(200);

    expect(reconnectingEmitted).toBe(false);
  });

  // ─── measureLatency() ────────────────────────────────────────────────

  it('measureLatency() rejects when not connected', async () => {
    await expect(connector.measureLatency()).rejects.toThrow('Not connected');
  });
});
