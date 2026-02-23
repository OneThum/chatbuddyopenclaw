/**
 * HTTP client for the local OpenClaw gateway (127.0.0.1).
 *
 * Forwards relay chat requests to the gateway's Chat Completions
 * endpoint and yields SSE chunks as an async iterable.
 */

import * as http from 'http';
import { type ChatRequestPayload } from '../relay/protocol';

export interface GatewayClientConfig {
  port: number;
  authToken: string;
  host?: string;
}

export interface RequestOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export class GatewayError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'GatewayError';
    this.statusCode = statusCode;
  }
}

export class GatewayClient {
  private config: GatewayClientConfig;

  constructor(config: GatewayClientConfig) {
    this.config = config;
  }

  /**
   * POST /v1/chat/completions to the local gateway.
   * Returns an async iterable of SSE data lines.
   */
  async *chatCompletions(
    payload: ChatRequestPayload,
    options?: RequestOptions,
  ): AsyncIterable<string> {
    const body = JSON.stringify(payload);

    const reqHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.config.authToken}`,
      Accept: 'text/event-stream',
      ...options?.headers,
    };

    const response = await this.post(
      '/v1/chat/completions',
      body,
      reqHeaders,
      options?.signal,
    );

    if (response.statusCode !== 200) {
      const errorBody = await readFullBody(response);
      throw new GatewayError(
        errorBody || `Gateway returned ${response.statusCode}`,
        response.statusCode || 500,
      );
    }

    yield* parseSSEStream(response, options?.signal);
  }

  /**
   * Simple connectivity check — can we reach the gateway?
   */
  async healthCheck(): Promise<{ reachable: boolean; latencyMs: number }> {
    const start = Date.now();
    try {
      const res = await this.get('/v1/models');
      const latencyMs = Date.now() - start;
      return { reachable: res.statusCode === 200, latencyMs };
    } catch {
      return { reachable: false, latencyMs: Date.now() - start };
    }
  }

  private post(
    urlPath: string,
    body: string,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<http.IncomingMessage> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: this.config.host || '127.0.0.1',
          port: this.config.port,
          path: urlPath,
          method: 'POST',
          headers: {
            ...headers,
            'Content-Length': Buffer.byteLength(body),
          },
        },
        resolve,
      );

      req.on('error', reject);

      if (signal) {
        signal.addEventListener('abort', () => {
          req.destroy(new Error('Request aborted'));
        });
      }

      req.write(body);
      req.end();
    });
  }

  private get(urlPath: string): Promise<http.IncomingMessage> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: this.config.host || '127.0.0.1',
          port: this.config.port,
          path: urlPath,
          method: 'GET',
          headers: {
            Authorization: `Bearer ${this.config.authToken}`,
          },
        },
        resolve,
      );
      req.on('error', reject);
      req.end();
    });
  }
}

async function* parseSSEStream(
  response: http.IncomingMessage,
  signal?: AbortSignal,
): AsyncIterable<string> {
  let buffer = '';

  for await (const chunk of response) {
    if (signal?.aborted) break;

    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      if (trimmed === 'data: [DONE]') {
        return;
      }

      // Yield the raw SSE line (including "data: " prefix) for relay passthrough
      if (trimmed.startsWith('data: ')) {
        yield trimmed + '\n\n';

        // Protocol-level completion: if the LLM has emitted a terminal
        // finish_reason, stop iterating immediately so chat_done is sent
        // without waiting for [DONE] or HTTP stream close — many local
        // gateways leave the connection open after the last chunk.
        if (hasTerminalFinishReason(trimmed)) {
          return;
        }
      }
    }
  }

  if (buffer.trim()) {
    const trimmed = buffer.trim();
    if (trimmed.startsWith('data: ') && trimmed !== 'data: [DONE]') {
      yield trimmed + '\n\n';
    }
  }
}

/**
 * Checks whether an SSE data line contains a terminal finish_reason
 * (e.g. "stop", "length") indicating the LLM has completed generation.
 */
function hasTerminalFinishReason(sseLine: string): boolean {
  try {
    const json = JSON.parse(sseLine.slice('data: '.length));
    const choices = json?.choices;
    if (Array.isArray(choices) && choices.length > 0) {
      const reason = choices[0]?.finish_reason;
      return reason != null && reason !== '' && reason !== 'null';
    }
  } catch {
    // Not valid JSON — not a terminal chunk
  }
  return false;
}

function readFullBody(response: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    response.on('data', (chunk) => (body += chunk));
    response.on('end', () => resolve(body));
    response.on('error', reject);
  });
}
