import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { GatewayClient, GatewayError } from '../../src/gateway/client';

// ─── Test HTTP server helpers ──────────────────────────────────────────────

function createServer(
  handler: http.RequestListener,
): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, port });
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function makeClient(port: number, authToken = 'test_token'): GatewayClient {
  return new GatewayClient({ port, authToken, host: '127.0.0.1' });
}

describe('GatewayClient', () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    if (server) {
      await closeServer(server);
      server = undefined;
    }
  });

  // ─── healthCheck() ───────────────────────────────────────────────────────

  describe('healthCheck()', () => {
    it('returns reachable:true when the server responds 200', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(200);
        res.end('[]');
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      const result = await client.healthCheck();
      expect(result.reachable).toBe(true);
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    });

    it('returns reachable:false when the server responds non-200', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(503);
        res.end();
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      const result = await client.healthCheck();
      expect(result.reachable).toBe(false);
    });

    it('returns reachable:false when the server is not running', async () => {
      // Bind to an ephemeral port then close it immediately to get a guaranteed ECONNREFUSED
      const { server: closedServer, port: closedPort } = await createServer((_req, res) =>
        res.end(),
      );
      await closeServer(closedServer);

      const client = makeClient(closedPort);
      const result = await client.healthCheck();
      expect(result.reachable).toBe(false);
    });

    it('sends Authorization header on health check', async () => {
      let receivedAuth = '';
      ({ server } = await createServer((req, res) => {
        receivedAuth = req.headers.authorization || '';
        res.writeHead(200);
        res.end();
      }));
      const client = makeClient((server.address() as AddressInfo).port, 'health_tok');
      await client.healthCheck();
      expect(receivedAuth).toBe('Bearer health_tok');
    });
  });

  // ─── chatCompletions() ───────────────────────────────────────────────────

  describe('chatCompletions()', () => {
    it('streams SSE data lines as chunks', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":" world"},"finish_reason":"stop"}]}\n\n');
        res.end();
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      const chunks: string[] = [];
      for await (const chunk of client.chatCompletions({
        model: 'test',
        stream: true,
        messages: [],
      })) {
        chunks.push(chunk);
      }
      expect(chunks).toHaveLength(2);
      expect(chunks[0]).toContain('Hello');
      expect(chunks[1]).toContain('world');
    });

    it('stops iteration at the [DONE] sentinel', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"First"}}]}\n\n');
        res.write('data: [DONE]\n\n');
        res.write('data: {"choices":[{"delta":{"content":"Never"}}]}\n\n');
        res.end();
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      const chunks: string[] = [];
      for await (const chunk of client.chatCompletions({
        model: 'test',
        stream: true,
        messages: [],
      })) {
        chunks.push(chunk);
      }
      expect(chunks).toHaveLength(1);
      expect(chunks[0]).toContain('First');
    });

    it('stops early when a terminal finish_reason "stop" is detected', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(
          'data: {"choices":[{"delta":{"content":"Done"},"finish_reason":"stop"}]}\n\n',
        );
        // Server stays open — client should close stream regardless
        setTimeout(() => res.end(), 200);
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      const chunks: string[] = [];
      for await (const chunk of client.chatCompletions({
        model: 'test',
        stream: true,
        messages: [],
      })) {
        chunks.push(chunk);
      }
      expect(chunks).toHaveLength(1);
    });

    it('stops early when finish_reason is "length"', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(
          'data: {"choices":[{"delta":{"content":"Trunc"},"finish_reason":"length"}]}\n\n',
        );
        setTimeout(() => res.end(), 200);
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      const chunks: string[] = [];
      for await (const chunk of client.chatCompletions({
        model: 'test',
        stream: true,
        messages: [],
      })) {
        chunks.push(chunk);
      }
      expect(chunks).toHaveLength(1);
    });

    it('does NOT stop early when finish_reason is null (string)', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"A"},"finish_reason":null}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"B"},"finish_reason":"stop"}]}\n\n');
        res.end();
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      const chunks: string[] = [];
      for await (const chunk of client.chatCompletions({
        model: 'test',
        stream: true,
        messages: [],
      })) {
        chunks.push(chunk);
      }
      expect(chunks).toHaveLength(2);
    });

    it('throws GatewayError with correct statusCode on non-200 response', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(401);
        res.end('Unauthorized');
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      let caught: GatewayError | undefined;
      try {
        for await (const _ of client.chatCompletions({
          model: 'test',
          stream: true,
          messages: [],
        })) {
          // consume
        }
      } catch (err) {
        caught = err as GatewayError;
      }
      expect(caught).toBeInstanceOf(GatewayError);
      expect(caught?.statusCode).toBe(401);
    });

    it('throws GatewayError for 503 with the body as message', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(503);
        res.end('Service Unavailable');
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      let caught: GatewayError | undefined;
      try {
        for await (const _ of client.chatCompletions({
          model: 'test',
          stream: true,
          messages: [],
        })) {
          // consume
        }
      } catch (err) {
        caught = err as GatewayError;
      }
      expect(caught?.statusCode).toBe(503);
      expect(caught?.message).toContain('Service Unavailable');
    });

    it('sends the Authorization header', async () => {
      let receivedAuth = '';
      ({ server } = await createServer((req, res) => {
        receivedAuth = req.headers.authorization || '';
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end();
      }));
      const client = makeClient((server.address() as AddressInfo).port, 'my_secret_tok');
      for await (const _ of client.chatCompletions({
        model: 'test',
        stream: true,
        messages: [],
      })) {
        // consume
      }
      expect(receivedAuth).toBe('Bearer my_secret_tok');
    });

    it('skips blank lines and non-data SSE lines', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('\n');
        res.write('event: message\n');
        res.write('data: {"choices":[{"delta":{"content":"OK"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n');
        res.end();
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      const chunks: string[] = [];
      for await (const chunk of client.chatCompletions({
        model: 'test',
        stream: true,
        messages: [],
      })) {
        chunks.push(chunk);
      }
      expect(chunks.some((c) => c.includes('OK'))).toBe(true);
    });

    it('each yielded chunk includes the "data: " prefix', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"X"},"finish_reason":"stop"}]}\n\n');
        res.end();
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      const chunks: string[] = [];
      for await (const chunk of client.chatCompletions({
        model: 'test',
        stream: true,
        messages: [],
      })) {
        chunks.push(chunk);
      }
      expect(chunks[0]).toMatch(/^data: /);
    });

    it('respects an AbortSignal to cancel the stream', async () => {
      ({ server } = await createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        // Keep connection open — client should abort
      }));
      const client = makeClient((server.address() as AddressInfo).port);
      const controller = new AbortController();
      const chunks: string[] = [];
      const done = (async () => {
        try {
          for await (const chunk of client.chatCompletions(
            { model: 'test', stream: true, messages: [] },
            { signal: controller.signal },
          )) {
            chunks.push(chunk);
          }
        } catch {
          // abort error expected
        }
      })();
      setTimeout(() => controller.abort(), 20);
      await done;
      expect(chunks).toHaveLength(0);
    });
  });
});
