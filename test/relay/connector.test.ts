import { describe, it, expect } from 'vitest';
import { isReplacementSession } from '../../src/relay/connector';

describe('isReplacementSession', () => {
  it('matches explicit replaced close code', () => {
    expect(isReplacementSession(4004, 'normal')).toBe(true);
  });

  it('matches replaced reason text', () => {
    expect(isReplacementSession(1000, 'session replaced by new connection')).toBe(true);
  });

  it('returns false for unrelated close reasons', () => {
    expect(isReplacementSession(1000, 'normal closure')).toBe(false);
  });
});
