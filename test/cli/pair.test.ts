import { EventEmitter } from 'events';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { waitForRelayConnection } from '../../src/cli/pair';

class FakeConnector extends EventEmitter {
  connectionState: 'connected' | 'connecting' | 'disconnected';

  constructor(state: 'connected' | 'connecting' | 'disconnected') {
    super();
    this.connectionState = state;
  }
}

describe('waitForRelayConnection', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns true immediately when already connected', async () => {
    const connector = new FakeConnector('connected');
    const connected = await waitForRelayConnection({ connector } as any, 1000);
    expect(connected).toBe(true);
  });

  it('waits for connected event before timing out', async () => {
    const connector = new FakeConnector('connecting');
    const pending = waitForRelayConnection({ connector } as any, 1000);

    setTimeout(() => {
      connector.connectionState = 'connected';
      connector.emit('connected');
    }, 20);

    await expect(pending).resolves.toBe(true);
  });

  it('returns false when timeout elapses without connection', async () => {
    vi.useFakeTimers();
    const connector = new FakeConnector('connecting');
    const pending = waitForRelayConnection({ connector } as any, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toBe(false);
  });
});
