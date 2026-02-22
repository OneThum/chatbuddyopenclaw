/**
 * Gateway authentication token management.
 *
 * Generates and reads the local gateway auth token used when
 * the plugin forwards relay requests to the OpenClaw gateway.
 */

import * as crypto from 'crypto';

const TOKEN_LENGTH_BYTES = 32;

export function generateGatewayToken(): string {
  return crypto.randomBytes(TOKEN_LENGTH_BYTES).toString('hex');
}

export function isValidToken(token: string): boolean {
  return typeof token === 'string' && token.length >= 32;
}
