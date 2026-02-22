/**
 * HTTP route: GET /chatbuddy/pair
 *
 * Serves a local web page displaying a QR code for device pairing.
 * Also provides GET /chatbuddy/pair/refresh for AJAX token refresh.
 *
 * Only accessible on localhost (the gateway's bind address).
 */

import * as fs from 'fs';
import * as path from 'path';
import { type PluginContext } from '../index';
import { generatePairingToken, buildPairingUrl } from '../pairing/token';
import { generateQRSvg } from '../pairing/qr';
import { RELAY_ENDPOINTS } from '../relay/protocol';

const PAIRING_BASE_URL = 'https://chatbuddyai.app';
const TOKEN_TTL_MINUTES = 10;

export interface PairingPageData {
  qrSvg: string;
  pairingUrl: string;
  serverName: string;
  relayConnected: boolean;
  expiresInMinutes: number;
  deepLink: string;
}

/**
 * Generate pairing page data: token, QR code, and metadata.
 */
export async function generatePairingPageData(
  ctx: PluginContext,
): Promise<PairingPageData> {
  const token = generatePairingToken();

  ctx.store.createPairingToken(token, TOKEN_TTL_MINUTES);

  let pairingUrl: string;
  try {
    pairingUrl = await registerPairingWithRelay(ctx, token);
  } catch {
    pairingUrl = buildPairingUrl(PAIRING_BASE_URL, token);
  }

  const qrSvg = await generateQRSvg(pairingUrl);
  const deepLink = `chatbuddy://connect?pairing=${encodeURIComponent(token)}`;

  return {
    qrSvg,
    pairingUrl,
    serverName: ctx.config.serverName,
    relayConnected: ctx.connector.connectionState === 'connected',
    expiresInMinutes: TOKEN_TTL_MINUTES,
    deepLink,
  };
}

/**
 * Render the pairing HTML page from the template.
 */
export async function renderPairingPage(ctx: PluginContext): Promise<string> {
  const data = await generatePairingPageData(ctx);

  const templatePath = path.join(__dirname, '..', '..', 'assets', 'pairing-page.html');
  let html: string;

  if (fs.existsSync(templatePath)) {
    html = fs.readFileSync(templatePath, 'utf-8');
  } else {
    html = getInlineTemplate();
  }

  return html
    .replace('{{QR_SVG}}', data.qrSvg)
    .replace('{{PAIRING_URL}}', escapeHtml(data.pairingUrl))
    .replace('{{SERVER_NAME}}', escapeHtml(data.serverName))
    .replace('{{RELAY_STATUS}}', data.relayConnected ? 'Connected' : 'Disconnected')
    .replace('{{RELAY_STATUS_CLASS}}', data.relayConnected ? 'connected' : 'disconnected')
    .replace('{{EXPIRES_MINUTES}}', String(data.expiresInMinutes))
    .replace('{{DEEP_LINK}}', escapeHtml(data.deepLink))
    .replace('{{UNIVERSAL_LINK}}', escapeHtml(data.pairingUrl));
}

/**
 * Handle the AJAX token refresh endpoint.
 * Returns JSON with a new QR code and pairing URL.
 */
export async function handlePairingRefresh(
  ctx: PluginContext,
): Promise<PairingPageData> {
  return generatePairingPageData(ctx);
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
    throw new Error(`Relay returned ${response.status}`);
  }

  const data = (await response.json()) as { pairingUrl?: string };
  return data.pairingUrl || buildPairingUrl(PAIRING_BASE_URL, token);
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getInlineTemplate(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ChatBuddy Pairing</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 480px; margin: 40px auto; padding: 0 20px; text-align: center; background: #f8f9fa; color: #333; }
    .card { background: white; border-radius: 16px; padding: 32px; box-shadow: 0 2px 12px rgba(0,0,0,0.08); }
    h1 { font-size: 24px; margin-bottom: 8px; }
    .qr { margin: 24px 0; }
    .qr svg { max-width: 256px; }
    .status { font-size: 14px; color: #666; margin: 8px 0; }
    .status.connected { color: #22c55e; }
    .status.disconnected { color: #ef4444; }
    .btn { display: inline-block; background: #007AFF; color: white; padding: 14px 28px; border-radius: 12px; text-decoration: none; font-weight: 600; margin: 8px 4px; }
    .btn-secondary { background: #6c757d; }
    .url { font-size: 12px; color: #999; word-break: break-all; margin-top: 16px; }
    .timer { font-size: 14px; color: #f59e0b; margin: 12px 0; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Connect to ChatBuddy</h1>
    <p>Server: <strong>{{SERVER_NAME}}</strong></p>
    <p class="status {{RELAY_STATUS_CLASS}}">Relay: {{RELAY_STATUS}}</p>
    <div class="qr" id="qr">{{QR_SVG}}</div>
    <p class="timer">Expires in <span id="countdown">{{EXPIRES_MINUTES}}</span> minutes</p>
    <a href="{{UNIVERSAL_LINK}}" class="btn">Open in ChatBuddy</a>
    <a href="https://apps.apple.com/app/chatbuddy-ai" class="btn btn-secondary">Download ChatBuddy</a>
    <p class="url">{{PAIRING_URL}}</p>
  </div>
  <script>
    let remaining = {{EXPIRES_MINUTES}} * 60;
    const el = document.getElementById('countdown');
    setInterval(() => {
      remaining--;
      if (remaining <= 0) {
        fetch('/chatbuddy/pair/refresh')
          .then(r => r.json())
          .then(data => {
            document.getElementById('qr').innerHTML = data.qrSvg;
            remaining = data.expiresInMinutes * 60;
          })
          .catch(() => { el.textContent = 'expired — reload page'; });
      } else {
        const m = Math.floor(remaining / 60);
        const s = remaining % 60;
        el.textContent = m + ':' + String(s).padStart(2, '0');
      }
    }, 1000);
  </script>
</body>
</html>`;
}
