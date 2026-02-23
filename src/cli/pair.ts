/**
 * CLI: openclaw chatbuddy pair
 *
 * Generates a one-time pairing token, registers it with the Azure relay,
 * and displays a QR code in the terminal for the user to scan.
 */

import { type PluginContext } from '../index';
import { generatePairingToken, buildPairingUrl } from '../pairing/token';
import { renderTerminalQR, formatPairingBox } from '../pairing/qr';
import { RELAY_ENDPOINTS } from '../relay/protocol';

const PAIRING_BASE_URL = 'https://chatbuddyai.app';
const TOKEN_TTL_MINUTES = 10;
const WAIT_FOR_CONNECT_TIMEOUT_MS = 8000;

export interface PairCommandOptions {
  webOnly?: boolean;
}

export async function pairCommand(
  ctx: PluginContext,
  options: PairCommandOptions = {},
): Promise<void> {
  const connected = await waitForRelayConnection(ctx, WAIT_FOR_CONNECT_TIMEOUT_MS);
  if (!connected) {
    console.error(
      'Error: Not connected to the ChatBuddy relay.\n' +
        'Run \'openclaw chatbuddy reconnect\' or check your internet connection.',
    );
    process.exitCode = 1;
    return;
  }

  const token = generatePairingToken();

  ctx.store.createPairingToken(token, TOKEN_TTL_MINUTES);

  let pairingUrl: string;
  try {
    pairingUrl = await registerPairingWithRelay(ctx, token);
  } catch (err) {
    console.error(`Error: Failed to register pairing token with relay: ${err}`);
    process.exitCode = 1;
    return;
  }

  if (!options.webOnly) {
    await renderTerminalQR(pairingUrl);

    const box = formatPairingBox({
      serverName: ctx.config.serverName,
      relayConnected: ctx.connector.connectionState === 'connected',
      pairingUrl,
      expiresInMinutes: TOKEN_TTL_MINUTES,
    });
    console.log(box);
  } else {
    console.log(`Pairing page available at: http://127.0.0.1:${ctx.gatewayPort}/chatbuddy/pair`);
  }

  console.log(
    '\nScan the QR code with your iPhone camera or the ChatBuddy app.',
  );
  console.log(`This code expires in ${TOKEN_TTL_MINUTES} minutes.`);
}

async function registerPairingWithRelay(
  ctx: PluginContext,
  token: string,
): Promise<string> {
  const response = await fetch(RELAY_ENDPOINTS.pairingCreate, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serverId: ctx.credentials.serverId,
      relaySecret: ctx.credentials.relaySecret,
      pairingToken: token,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Relay returned ${response.status}: ${body}`);
  }

  const data = (await response.json()) as { pairingUrl?: string };

  return data.pairingUrl || buildPairingUrl(PAIRING_BASE_URL, token);
}

export async function waitForRelayConnection(ctx: PluginContext, timeoutMs: number): Promise<boolean> {
  if (ctx.connector.connectionState === 'connected') {
    return true;
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;

    const cleanup = () => {
      clearTimeout(timeout);
      ctx.connector.off('connected', onConnected);
      ctx.connector.off('auth_failed', onAuthFailed);
      ctx.connector.off('disconnected', onDisconnected);
    };

    const finish = (connected: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(connected);
    };

    const onConnected = () => finish(true);
    const onAuthFailed = () => finish(false);
    const onDisconnected = () => {
      if (ctx.connector.connectionState === 'disconnected') {
        finish(false);
      }
    };

    const timeout = setTimeout(() => {
      finish(ctx.connector.connectionState === 'connected');
    }, timeoutMs);

    ctx.connector.once('connected', onConnected);
    ctx.connector.once('auth_failed', onAuthFailed);
    ctx.connector.on('disconnected', onDisconnected);
  });
}
