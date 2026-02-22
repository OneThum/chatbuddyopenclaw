/**
 * Pairing exchange logic.
 *
 * When the relay forwards a pairing_exchange frame from a ChatBuddy device,
 * this module validates the token and registers the device locally.
 */

import { type DeviceStore } from '../store/db';
import { isTokenExpired } from './token';
import { type AgentInfo } from '../relay/protocol';

export interface ExchangeResult {
  success: boolean;
  error?: 'expired' | 'already_used' | 'not_found';
  serverName?: string;
  agents?: AgentInfo[];
}

export function processPairingExchange(
  store: DeviceStore,
  pairingToken: string,
  deviceId: string,
  deviceName: string,
  serverName: string,
  agents: AgentInfo[],
): ExchangeResult {
  const tokenRecord = store.getPairingToken(pairingToken);

  if (!tokenRecord) {
    return { success: false, error: 'not_found' };
  }

  if (tokenRecord.used) {
    return { success: false, error: 'already_used' };
  }

  if (isTokenExpired(tokenRecord.expiresAt)) {
    return { success: false, error: 'expired' };
  }

  store.markTokenUsed(pairingToken, deviceId);

  store.addDevice({
    deviceId,
    deviceName,
    pairedAt: new Date().toISOString(),
    lastSeen: new Date().toISOString(),
    revoked: false,
  });

  return {
    success: true,
    serverName,
    agents,
  };
}
