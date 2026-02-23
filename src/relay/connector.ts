/**
 * Persistent WebSocket connection to the ChatBuddy Azure relay.
 *
 * Handles authentication, heartbeat, automatic reconnection,
 * and dispatches incoming frames to registered handlers.
 */

import WebSocket from 'ws';
import { EventEmitter } from 'events';
import {
  type ServerToRelayFrame,
  type RelayToServerFrame,
  type AuthFrame,
  type DisconnectFrame,
  serializeFrame,
  deserializeFrame,
  PROTOCOL_VERSION,
  RELAY_ENDPOINTS,
} from './protocol';
import { ReconnectStrategy } from './reconnect';

export interface RelayCredentials {
  serverId: string;
  relaySecret: string;
  relayEndpoint?: string;
}

export type ConnectionState = 'disconnected' | 'connecting' | 'authenticating' | 'connected';

const HEARTBEAT_INTERVAL_MS = 30_000;
const HEARTBEAT_TIMEOUT_MS = 10_000;
const REPLACED_RECONNECT_DELAY_FLOOR_MS = 5000;

export class RelayConnector extends EventEmitter {
  private ws: WebSocket | null = null;
  private credentials: RelayCredentials;
  private reconnect: ReconnectStrategy;
  private state: ConnectionState = 'disconnected';
  private sessionId: string | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private shuttingDown = false;
  private suppressCloseEvent = false;
  private connectedSince: Date | null = null;
  private reconnectionCount = 0;

  constructor(credentials: RelayCredentials) {
    super();
    this.credentials = credentials;
    this.reconnect = new ReconnectStrategy();
  }

  get connectionState(): ConnectionState {
    return this.state;
  }

  get currentSessionId(): string | null {
    return this.sessionId;
  }

  get uptime(): number | null {
    return this.connectedSince
      ? Date.now() - this.connectedSince.getTime()
      : null;
  }

  get reconnections(): number {
    return this.reconnectionCount;
  }

  connect(): void {
    if (this.state !== 'disconnected') return;
    if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) return;
    this.shuttingDown = false;
    this.doConnect();
  }

  disconnect(reason = 'shutdown'): void {
    this.shuttingDown = true;
    this.clearTimers();

    if (this.ws) {
      this.suppressCloseEvent = true;
      if (this.ws.readyState === WebSocket.OPEN) {
        const frame: DisconnectFrame = { type: 'disconnect', reason };
        this.ws.send(serializeFrame(frame));
        this.ws.close(1000, reason);
      } else if (
        this.ws.readyState === WebSocket.CONNECTING ||
        this.ws.readyState === WebSocket.CLOSING
      ) {
        this.ws.terminate();
      }
    }

    this.ws = null;
    this.state = 'disconnected';
    this.sessionId = null;
    this.connectedSince = null;
    this.emit('disconnected', reason);
  }

  send(frame: ServerToRelayFrame): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Cannot send: WebSocket not connected');
    }
    this.ws.send(serializeFrame(frame));
  }

  /**
   * Measure round-trip latency to the relay via WebSocket ping/pong.
   */
  async measureLatency(): Promise<number> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return reject(new Error('Not connected'));
      }
      const start = Date.now();
      this.ws.ping();
      const onPong = () => {
        resolve(Date.now() - start);
        clearTimeout(timeout);
      };
      const timeout = setTimeout(() => {
        this.ws?.removeListener('pong', onPong);
        reject(new Error('Ping timeout'));
      }, HEARTBEAT_TIMEOUT_MS);
      this.ws.once('pong', onPong);
    });
  }

  private doConnect(): void {
    if (this.shuttingDown) return;
    
    const endpoint = this.credentials.relayEndpoint || RELAY_ENDPOINTS.ws;
    this.state = 'connecting';
    this.emit('connecting');

    // Clean up any old socket before creating a new one
    if (this.ws) {
      try {
        this.ws.terminate();
      } catch {
        // ignore
      }
    }

    this.ws = new WebSocket(endpoint);

    this.ws.on('open', () => {
      this.state = 'authenticating';
      this.emit('authenticating');
      this.sendAuth();
    });

    this.ws.on('message', (data: WebSocket.Data) => {
      try {
        const frame = deserializeFrame(data.toString());
        this.handleFrame(frame);
      } catch (err) {
        this.emit('error', new Error(`Failed to parse relay frame: ${err}`));
      }
    });

    this.ws.on('close', (code, reason) => {
      this.onDisconnected(code, reason.toString());
    });

    this.ws.on('error', (err) => {
      this.emit('error', err);
    });

    this.ws.on('pong', () => {
      this.clearPongTimer();
    });
  }

  private sendAuth(): void {
    const frame: AuthFrame = {
      type: 'auth',
      serverId: this.credentials.serverId,
      secret: this.credentials.relaySecret,
      version: PROTOCOL_VERSION,
    };
    this.ws?.send(serializeFrame(frame));
  }

  private handleFrame(frame: RelayToServerFrame): void {
    switch (frame.type) {
      case 'auth_ok':
        this.sessionId = frame.sessionId;
        this.state = 'connected';
        this.connectedSince = new Date();
        this.reconnect.reset();
        this.startHeartbeat();
        this.emit('connected', frame.sessionId, frame.negotiatedVersion);
        break;

      case 'auth_fail':
        this.emit('auth_failed', frame.reason);
        this.ws?.close(4001, 'auth_failed');
        break;

      case 'ping':
        // Relay-level ping — respond inline (distinct from WebSocket-level ping/pong)
        break;

      case 'chat_request':
        this.emit('chat_request', frame);
        break;

      case 'models_request':
        this.emit('models_request', frame);
        break;

      case 'pairing_exchange':
        this.emit('pairing_exchange', frame);
        break;

      case 'health_request':
        this.emit('health_request', frame);
        break;

      default:
        this.emit('unknown_frame', frame);
    }
  }

  private onDisconnected(code: number, reason: string): void {
    if (this.suppressCloseEvent) {
      this.suppressCloseEvent = false;
      return;
    }

    const closeReason = reason || `close_${code}`;
    this.clearTimers();
    this.state = 'disconnected';
    this.sessionId = null;
    this.connectedSince = null;
    this.ws = null;
    this.emit('disconnected', closeReason);

    if (!this.shuttingDown && this.reconnect.canRetry) {
      const minimumDelay = isReplacementSession(code, closeReason)
        ? REPLACED_RECONNECT_DELAY_FLOOR_MS
        : 0;
      this.scheduleReconnect(minimumDelay);
    }
  }

  private scheduleReconnect(minimumDelay = 0): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    const delay = Math.max(this.reconnect.nextDelay(), minimumDelay);
    this.emit('reconnecting', delay, this.reconnect.attempts);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectionCount++;
      this.doConnect();
    }, delay);
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.ping();
        this.pongTimer = setTimeout(() => {
          this.emit('error', new Error('Heartbeat pong timeout'));
          this.ws?.terminate();
        }, HEARTBEAT_TIMEOUT_MS);
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private clearPongTimer(): void {
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearPongTimer();
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

export function isReplacementSession(code: number, reason: string): boolean {
  return code === 4004 || reason.toLowerCase().includes('replaced');
}
