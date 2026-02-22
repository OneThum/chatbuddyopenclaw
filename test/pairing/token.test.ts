import { describe, it, expect } from 'vitest';
import {
  generatePairingToken,
  isValidTokenFormat,
  isTokenExpired,
  buildPairingUrl,
} from '../../src/pairing/token';

describe('Pairing token generation', () => {
  it('generates tokens with correct prefix', () => {
    const token = generatePairingToken();
    expect(token).toMatch(/^pt_/);
  });

  it('generates tokens of sufficient length (>32 chars)', () => {
    const token = generatePairingToken();
    expect(token.length).toBeGreaterThan(32);
  });

  it('generates unique tokens', () => {
    const tokens = new Set(Array.from({ length: 100 }, () => generatePairingToken()));
    expect(tokens.size).toBe(100);
  });

  it('generates URL-safe tokens (no +, /, =)', () => {
    for (let i = 0; i < 50; i++) {
      const token = generatePairingToken();
      expect(token).not.toMatch(/[+/=]/);
    }
  });
});

describe('Token format validation', () => {
  it('validates correct tokens', () => {
    expect(isValidTokenFormat(generatePairingToken())).toBe(true);
  });

  it('rejects tokens without prefix', () => {
    expect(isValidTokenFormat('no_prefix_token_1234567890123456')).toBe(false);
  });

  it('rejects short tokens', () => {
    expect(isValidTokenFormat('pt_short')).toBe(false);
  });

  it('rejects non-strings', () => {
    expect(isValidTokenFormat(null as unknown as string)).toBe(false);
    expect(isValidTokenFormat(undefined as unknown as string)).toBe(false);
    expect(isValidTokenFormat(123 as unknown as string)).toBe(false);
  });
});

describe('Token expiry', () => {
  it('reports future timestamps as not expired', () => {
    const future = new Date(Date.now() + 600_000).toISOString();
    expect(isTokenExpired(future)).toBe(false);
  });

  it('reports past timestamps as expired', () => {
    const past = new Date(Date.now() - 1000).toISOString();
    expect(isTokenExpired(past)).toBe(true);
  });
});

describe('Pairing URL builder', () => {
  it('builds correct URL', () => {
    const url = buildPairingUrl('https://chatbuddyai.app', 'pt_test123');
    expect(url).toBe('https://chatbuddyai.app/connect?pairing=pt_test123');
  });

  it('encodes special characters in tokens', () => {
    const url = buildPairingUrl('https://chatbuddyai.app', 'pt_with spaces&chars');
    expect(url).toContain('pairing=pt_with');
    expect(url).not.toContain(' ');
  });
});
