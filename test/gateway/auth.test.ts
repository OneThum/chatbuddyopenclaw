import { describe, it, expect } from 'vitest';
import { generateGatewayToken, isValidToken } from '../../src/gateway/auth';

describe('Gateway auth token', () => {
  it('generates 64-character hex tokens', () => {
    const token = generateGatewayToken();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
  });

  it('generates unique tokens', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateGatewayToken()));
    expect(tokens.size).toBe(50);
  });

  it('validates correct tokens', () => {
    expect(isValidToken(generateGatewayToken())).toBe(true);
  });

  it('rejects short strings', () => {
    expect(isValidToken('tooshort')).toBe(false);
  });

  it('rejects non-strings', () => {
    expect(isValidToken(null as unknown as string)).toBe(false);
    expect(isValidToken(undefined as unknown as string)).toBe(false);
  });
});
