import { describe, it, expect } from 'vitest';
import {
  serializeFrame,
  deserializeFrame,
  PROTOCOL_VERSION,
  RELAY_ENDPOINTS,
} from '../../src/relay/protocol';

describe('Frame serialization', () => {
  it('serializes auth frames', () => {
    const frame = {
      type: 'auth' as const,
      serverId: 'srv_test',
      secret: 'rs_secret',
      version: '1.0',
    };
    const json = serializeFrame(frame);
    const parsed = JSON.parse(json);
    expect(parsed.type).toBe('auth');
    expect(parsed.serverId).toBe('srv_test');
  });

  it('serializes chat_chunk frames', () => {
    const frame = {
      type: 'chat_chunk' as const,
      requestId: 'req_123',
      data: 'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
    };
    const json = serializeFrame(frame);
    const parsed = JSON.parse(json);
    expect(parsed.type).toBe('chat_chunk');
    expect(parsed.data).toContain('Hello');
  });

  it('serializes chat_error frames', () => {
    const frame = {
      type: 'chat_error' as const,
      requestId: 'req_123',
      status: 500,
      error: 'model_unavailable',
    };
    const json = serializeFrame(frame);
    const parsed = JSON.parse(json);
    expect(parsed.status).toBe(500);
  });
});

describe('Frame deserialization', () => {
  it('deserializes auth_ok frames', () => {
    const raw = JSON.stringify({
      type: 'auth_ok',
      sessionId: 'sess_abc',
      negotiatedVersion: '1.0',
    });
    const frame = deserializeFrame(raw);
    expect(frame.type).toBe('auth_ok');
  });

  it('deserializes chat_request frames', () => {
    const raw = JSON.stringify({
      type: 'chat_request',
      requestId: 'req_123',
      clientDeviceId: 'dev_abc',
      payload: { model: 'openclaw:main', stream: true, messages: [] },
      headers: {},
    });
    const frame = deserializeFrame(raw);
    expect(frame.type).toBe('chat_request');
  });

  it('throws on invalid JSON', () => {
    expect(() => deserializeFrame('not json')).toThrow();
  });

  it('throws on missing type field', () => {
    expect(() => deserializeFrame('{"foo":"bar"}')).toThrow(/missing "type"/);
  });
});

describe('Protocol constants', () => {
  it('has correct protocol version', () => {
    expect(PROTOCOL_VERSION).toBe('1.0');
  });

  it('has correct relay endpoints', () => {
    expect(RELAY_ENDPOINTS.ws).toBe('wss://relay.chatbuddyai.app/v1/server');
    expect(RELAY_ENDPOINTS.register).toContain('/v1/servers/register');
    expect(RELAY_ENDPOINTS.pairingCreate).toContain('/v1/pairing/create');
  });

  it('generates correct deregister URL', () => {
    const url = RELAY_ENDPOINTS.deregister('srv_test123');
    expect(url).toContain('/v1/servers/srv_test123');
  });
});
