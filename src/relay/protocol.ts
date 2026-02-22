/**
 * WebSocket relay protocol message types and serialization.
 *
 * Defines the frame format for communication between this plugin
 * and the ChatBuddy Azure relay service.
 */

// --- Server → Relay frame types ---

export interface AuthFrame {
  type: 'auth';
  serverId: string;
  secret: string;
  version: string;
}

export interface ChatChunkFrame {
  type: 'chat_chunk';
  requestId: string;
  data: string;
}

export interface ChatDoneFrame {
  type: 'chat_done';
  requestId: string;
}

export interface ChatErrorFrame {
  type: 'chat_error';
  requestId: string;
  status: number;
  error: string;
}

export interface RevokeDeviceFrame {
  type: 'revoke_device';
  deviceId: string;
}

export interface DisconnectFrame {
  type: 'disconnect';
  reason: string;
}

export interface PairingResponseFrame {
  type: 'pairing_response';
  pairingToken: string;
  serverName: string;
  agents: AgentInfo[];
}

export interface ModelsResponseFrame {
  type: 'models_response';
  requestId: string;
  agents: AgentInfo[];
}

export interface HealthResponseFrame {
  type: 'health_response';
  requestId: string;
  serverName: string;
  latencyMs: number;
}

export type ServerToRelayFrame =
  | AuthFrame
  | ChatChunkFrame
  | ChatDoneFrame
  | ChatErrorFrame
  | RevokeDeviceFrame
  | DisconnectFrame
  | PairingResponseFrame
  | ModelsResponseFrame
  | HealthResponseFrame;

// --- Relay → Server frame types ---

export interface AuthOkFrame {
  type: 'auth_ok';
  sessionId: string;
  negotiatedVersion: string;
}

export interface AuthFailFrame {
  type: 'auth_fail';
  reason: string;
}

export interface ChatRequestFrame {
  type: 'chat_request';
  requestId: string;
  clientDeviceId: string;
  payload: ChatRequestPayload;
  headers: Record<string, string>;
}

export interface ChatRequestPayload {
  model: string;
  stream: boolean;
  messages: ChatMessage[];
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
}

export interface ContentPart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: { url: string };
}

export interface ModelsRequestFrame {
  type: 'models_request';
  requestId: string;
  clientDeviceId: string;
}

export interface PairingExchangeFrame {
  type: 'pairing_exchange';
  pairingToken: string;
  deviceName: string;
  deviceId: string;
}

export interface HealthRequestFrame {
  type: 'health_request';
  requestId: string;
  clientDeviceId: string;
}

export interface PingFrame {
  type: 'ping';
}

export type RelayToServerFrame =
  | AuthOkFrame
  | AuthFailFrame
  | ChatRequestFrame
  | ModelsRequestFrame
  | PairingExchangeFrame
  | HealthRequestFrame
  | PingFrame;

// --- Shared types ---

export interface AgentInfo {
  id: string;
  name: string;
  description?: string;
  model: string;
  supportsVision: boolean;
}

// --- Protocol constants ---

export const PROTOCOL_VERSION = '1.0';

export const RELAY_ENDPOINTS = {
  ws: 'wss://relay.chatbuddyai.app/v1/server',
  register: 'https://relay.chatbuddyai.app/v1/servers/register',
  pairingCreate: 'https://relay.chatbuddyai.app/v1/pairing/create',
  deregister: (serverId: string) =>
    `https://relay.chatbuddyai.app/v1/servers/${serverId}`,
} as const;

// --- Serialization ---

export function serializeFrame(frame: ServerToRelayFrame): string {
  return JSON.stringify(frame);
}

export function deserializeFrame(data: string): RelayToServerFrame {
  const parsed = JSON.parse(data);
  if (!parsed || typeof parsed.type !== 'string') {
    throw new Error(`Invalid relay frame: missing "type" field`);
  }
  return parsed as RelayToServerFrame;
}
