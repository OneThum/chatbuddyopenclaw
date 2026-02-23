import { EventEmitter } from 'events';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { waitForRelayProbe, __test } from '../../src/cli/status';

const { formatState, formatUptime } = __test;

class FakeConnector extends EventEmitter {
  connectionState: 'connected' | 'connecting' | 'disconnected';

  constructor(state: 'connected' | 'connecting' | 'disconnected') {
    super();
    this.connectionState = state;
  }
}

describe('waitForRelayProbe', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns immediately when already connected', async () => {
    const connector = new FakeConnector('connected');
    await expect(waitForRelayProbe({ connector } as any, 500)).resolves.toBeUndefined();
  });

  it('resolves when connector emits connected', async () => {
    const connector = new FakeConnector('connecting');
    const pending = waitForRelayProbe({ connector } as any, 1000);

    setTimeout(() => {
      connector.connectionState = 'connected';
      connector.emit('connected');
    }, 20);

    await expect(pending).resolves.toBeUndefined();
  });

  it('resolves when timeout elapses', async () => {
    vi.useFakeTimers();
    const connector = new FakeConnector('connecting');
    const pending = waitForRelayProbe({ connector } as any, 500);
    await vi.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toBeUndefined();
  });

  it('resolves when auth_failed is emitted', async () => {
    const connector = new FakeConnector('connecting');
    const pending = waitForRelayProbe({ connector } as any, 2000);
    setTimeout(() => connector.emit('auth_failed', 'bad_creds'), 20);
    await expect(pending).resolves.toBeUndefined();
  });

  it('resolves when disconnected is emitted while state is disconnected', async () => {
    const connector = new FakeConnector('connecting');
    const pending = waitForRelayProbe({ connector } as any, 2000);
    setTimeout(() => {
      connector.connectionState = 'disconnected';
      connector.emit('disconnected', 'error');
    }, 20);
    await expect(pending).resolves.toBeUndefined();
  });
});

describe('formatState', () => {
  it('formats connected state with checkmark', () => {
    expect(formatState('connected')).toContain('Connected');
    expect(formatState('connected')).toContain('✓');
  });

  it('formats disconnected state with cross', () => {
    expect(formatState('disconnected')).toContain('Disconnected');
    expect(formatState('disconnected')).toContain('✗');
  });

  it('formats connecting state', () => {
    expect(formatState('connecting')).toContain('Connecting');
  });

  it('formats authenticating state', () => {
    expect(formatState('authenticating')).toContain('Authenticating');
  });

  it('returns the raw value for unknown states', () => {
    expect(formatState('unknown_state')).toBe('unknown_state');
  });
});

describe('formatUptime', () => {
  it('formats seconds when uptime is under a minute', () => {
    const result = formatUptime(45_000);
    expect(result).toContain('45 seconds');
  });

  it('formats minutes', () => {
    const result = formatUptime(3 * 60 * 1000);
    expect(result).toContain('3 minutes');
  });

  it('uses singular "minute" for exactly 1 minute', () => {
    const result = formatUptime(1 * 60 * 1000);
    expect(result).toContain('1 minute');
    expect(result).not.toContain('minutes');
  });

  it('formats hours without minutes when over a day', () => {
    const result = formatUptime(25 * 60 * 60 * 1000);
    expect(result).toContain('1 day');
    expect(result).toContain('1 hour');
  });

  it('formats days and hours', () => {
    const result = formatUptime(2 * 24 * 60 * 60 * 1000 + 3 * 60 * 60 * 1000);
    expect(result).toContain('2 days');
    expect(result).toContain('3 hours');
  });

  it('uses singular "day" for exactly 1 day', () => {
    const result = formatUptime(24 * 60 * 60 * 1000);
    expect(result).toContain('1 day');
    expect(result).not.toContain('days');
  });
});
