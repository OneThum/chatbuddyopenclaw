/**
 * Exponential backoff reconnection strategy for the relay WebSocket.
 *
 * Delays: 1s, 2s, 4s, 8s, 16s, 32s, 60s (capped).
 * Jitter: ±25% to avoid thundering herd on relay restarts.
 */

export interface ReconnectConfig {
  initialDelayMs: number;
  maxDelayMs: number;
  jitterFactor: number;
  maxAttempts: number;
}

export const DEFAULT_RECONNECT_CONFIG: ReconnectConfig = {
  initialDelayMs: 1000,
  maxDelayMs: 60_000,
  jitterFactor: 0.25,
  maxAttempts: Infinity,
};

export class ReconnectStrategy {
  private attempt = 0;
  private config: ReconnectConfig;

  constructor(config: Partial<ReconnectConfig> = {}) {
    this.config = { ...DEFAULT_RECONNECT_CONFIG, ...config };
  }

  nextDelay(): number {
    const base = Math.min(
      this.config.initialDelayMs * Math.pow(2, this.attempt),
      this.config.maxDelayMs,
    );
    const jitter = base * this.config.jitterFactor * (Math.random() * 2 - 1);
    this.attempt++;
    return Math.max(0, Math.round(base + jitter));
  }

  get attempts(): number {
    return this.attempt;
  }

  get canRetry(): boolean {
    return this.attempt < this.config.maxAttempts;
  }

  reset(): void {
    this.attempt = 0;
  }
}
