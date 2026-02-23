import { EventEmitter } from 'events';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { waitForRelayProbe } from '../../src/cli/status';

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
});
