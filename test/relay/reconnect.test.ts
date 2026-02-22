import { describe, it, expect } from 'vitest';
import { ReconnectStrategy, DEFAULT_RECONNECT_CONFIG } from '../../src/relay/reconnect';

describe('ReconnectStrategy', () => {
  it('starts at attempt 0', () => {
    const strategy = new ReconnectStrategy();
    expect(strategy.attempts).toBe(0);
  });

  it('increments attempt count on nextDelay()', () => {
    const strategy = new ReconnectStrategy();
    strategy.nextDelay();
    expect(strategy.attempts).toBe(1);
    strategy.nextDelay();
    expect(strategy.attempts).toBe(2);
  });

  it('produces increasing delays (exponential backoff)', () => {
    const strategy = new ReconnectStrategy({ jitterFactor: 0 });
    const delays: number[] = [];
    for (let i = 0; i < 5; i++) {
      delays.push(strategy.nextDelay());
    }
    // 1000, 2000, 4000, 8000, 16000
    expect(delays[0]).toBe(1000);
    expect(delays[1]).toBe(2000);
    expect(delays[2]).toBe(4000);
    expect(delays[3]).toBe(8000);
    expect(delays[4]).toBe(16000);
  });

  it('caps at maxDelayMs', () => {
    const strategy = new ReconnectStrategy({ jitterFactor: 0 });
    let lastDelay = 0;
    for (let i = 0; i < 20; i++) {
      lastDelay = strategy.nextDelay();
    }
    expect(lastDelay).toBeLessThanOrEqual(DEFAULT_RECONNECT_CONFIG.maxDelayMs);
  });

  it('resets attempt counter', () => {
    const strategy = new ReconnectStrategy();
    strategy.nextDelay();
    strategy.nextDelay();
    expect(strategy.attempts).toBe(2);
    strategy.reset();
    expect(strategy.attempts).toBe(0);
  });

  it('reports canRetry based on maxAttempts', () => {
    const strategy = new ReconnectStrategy({ maxAttempts: 3 });
    expect(strategy.canRetry).toBe(true);
    strategy.nextDelay();
    strategy.nextDelay();
    strategy.nextDelay();
    expect(strategy.canRetry).toBe(false);
  });

  it('applies jitter within bounds', () => {
    const strategy = new ReconnectStrategy({
      initialDelayMs: 1000,
      jitterFactor: 0.25,
    });
    const delays = Array.from({ length: 100 }, () => {
      const s = new ReconnectStrategy({ initialDelayMs: 1000, jitterFactor: 0.25 });
      return s.nextDelay();
    });
    const min = Math.min(...delays);
    const max = Math.max(...delays);
    expect(min).toBeGreaterThanOrEqual(750);
    expect(max).toBeLessThanOrEqual(1250);
  });
});
