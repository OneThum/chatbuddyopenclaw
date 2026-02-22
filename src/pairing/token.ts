/**
 * Pairing token generation and validation.
 *
 * Tokens are cryptographically random, URL-safe base64 strings
 * with a configurable TTL (default 10 minutes).
 */

import * as crypto from 'crypto';

const TOKEN_BYTES = 32;
const TOKEN_PREFIX = 'pt_';

export function generatePairingToken(): string {
  const bytes = crypto.randomBytes(TOKEN_BYTES);
  const encoded = bytes
    .toString('base64url')
    .replace(/[=]+$/, '');
  return `${TOKEN_PREFIX}${encoded}`;
}

export function isValidTokenFormat(token: string): boolean {
  return (
    typeof token === 'string' &&
    token.startsWith(TOKEN_PREFIX) &&
    token.length >= TOKEN_PREFIX.length + 20
  );
}

export function isTokenExpired(expiresAt: string): boolean {
  return new Date(expiresAt).getTime() < Date.now();
}

export function buildPairingUrl(baseUrl: string, token: string): string {
  return `${baseUrl}/connect?pairing=${encodeURIComponent(token)}`;
}
