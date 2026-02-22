/**
 * Routes incoming relay messages to the local OpenClaw gateway
 * and streams responses back over the WebSocket.
 *
 * Supports concurrent request multiplexing by requestId.
 */

import { type RelayConnector } from './connector';
import { type GatewayClient } from '../gateway/client';
import { type DeviceStore } from '../store/db';
import {
  type ChatRequestFrame,
  type ModelsRequestFrame,
  type PairingExchangeFrame,
  type HealthRequestFrame,
  type ChatChunkFrame,
  type ChatDoneFrame,
  type ChatErrorFrame,
  type ModelsResponseFrame,
  type HealthResponseFrame,
  type PairingResponseFrame,
  type AgentInfo,
} from './protocol';

export interface HandlerConfig {
  serverName: string;
  agents: AgentInfo[];
}

export class RelayHandler {
  private connector: RelayConnector;
  private gateway: GatewayClient;
  private deviceStore: DeviceStore;
  private config: HandlerConfig;
  private activeRequests = new Map<string, AbortController>();

  constructor(
    connector: RelayConnector,
    gateway: GatewayClient,
    deviceStore: DeviceStore,
    config: HandlerConfig,
  ) {
    this.connector = connector;
    this.gateway = gateway;
    this.deviceStore = deviceStore;
    this.config = config;
    this.bindEvents();
  }

  updateConfig(config: Partial<HandlerConfig>): void {
    Object.assign(this.config, config);
  }

  get activeRequestCount(): number {
    return this.activeRequests.size;
  }

  private bindEvents(): void {
    this.connector.on('chat_request', (frame: ChatRequestFrame) => {
      this.handleChatRequest(frame).catch((err) => {
        this.sendChatError(frame.requestId, 500, `internal_error: ${err.message}`);
      });
    });

    this.connector.on('models_request', (frame: ModelsRequestFrame) => {
      this.handleModelsRequest(frame);
    });

    this.connector.on('pairing_exchange', (frame: PairingExchangeFrame) => {
      this.handlePairingExchange(frame);
    });

    this.connector.on('health_request', (frame: HealthRequestFrame) => {
      this.handleHealthRequest(frame).catch(() => {});
    });
  }

  private async handleChatRequest(frame: ChatRequestFrame): Promise<void> {
    const device = this.deviceStore.getDevice(frame.clientDeviceId);
    if (!device || device.revoked) {
      this.sendChatError(frame.requestId, 401, 'device_unauthorized');
      return;
    }

    this.deviceStore.updateLastSeen(frame.clientDeviceId);

    const controller = new AbortController();
    this.activeRequests.set(frame.requestId, controller);

    try {
      const stream = await this.gateway.chatCompletions(frame.payload, {
        signal: controller.signal,
        headers: frame.headers,
      });

      for await (const chunk of stream) {
        if (controller.signal.aborted) break;

        const chunkFrame: ChatChunkFrame = {
          type: 'chat_chunk',
          requestId: frame.requestId,
          data: chunk,
        };
        this.connector.send(chunkFrame);
      }

      if (!controller.signal.aborted) {
        const doneFrame: ChatDoneFrame = {
          type: 'chat_done',
          requestId: frame.requestId,
        };
        this.connector.send(doneFrame);
      }
    } catch (err: unknown) {
      const error = err as Error & { statusCode?: number };
      const status = error.statusCode || 500;
      const message = error.message || 'gateway_error';
      this.sendChatError(frame.requestId, status, message);
    } finally {
      this.activeRequests.delete(frame.requestId);
    }
  }

  private handleModelsRequest(frame: ModelsRequestFrame): void {
    const device = this.deviceStore.getDevice(frame.clientDeviceId);
    if (!device || device.revoked) return;

    this.deviceStore.updateLastSeen(frame.clientDeviceId);

    const response: ModelsResponseFrame = {
      type: 'models_response',
      requestId: frame.requestId,
      agents: this.config.agents,
    };
    this.connector.send(response);
  }

  private handlePairingExchange(frame: PairingExchangeFrame): void {
    const response: PairingResponseFrame = {
      type: 'pairing_response',
      pairingToken: frame.pairingToken,
      serverName: this.config.serverName,
      agents: this.config.agents,
    };
    this.connector.send(response);

    this.deviceStore.addDevice({
      deviceId: frame.deviceId,
      deviceName: frame.deviceName,
      pairedAt: new Date().toISOString(),
      lastSeen: new Date().toISOString(),
      revoked: false,
    });
  }

  private async handleHealthRequest(frame: HealthRequestFrame): Promise<void> {
    let latencyMs = 0;
    try {
      latencyMs = await this.connector.measureLatency();
    } catch {
      // If latency measurement fails, report 0
    }

    const response: HealthResponseFrame = {
      type: 'health_response',
      requestId: frame.requestId,
      serverName: this.config.serverName,
      latencyMs,
    };
    this.connector.send(response);
  }

  private sendChatError(requestId: string, status: number, error: string): void {
    const frame: ChatErrorFrame = {
      type: 'chat_error',
      requestId,
      status,
      error,
    };
    try {
      this.connector.send(frame);
    } catch {
      // Connection may already be closed
    }
  }
}
