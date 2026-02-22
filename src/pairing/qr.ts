/**
 * QR code generation for terminal and web display.
 */

import QRCode from 'qrcode';
import * as qrcodeTerminal from 'qrcode-terminal';

/**
 * Render a QR code in the terminal using Unicode block characters.
 * Falls back to ASCII if the terminal doesn't support Unicode.
 */
export function renderTerminalQR(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    qrcodeTerminal.generate(url, { small: true }, (qr: string) => {
      if (qr) {
        console.log(qr);
        resolve();
      } else {
        reject(new Error('Failed to generate terminal QR code'));
      }
    });
  });
}

/**
 * Generate a QR code as an SVG string for embedding in an HTML page.
 */
export async function generateQRSvg(url: string): Promise<string> {
  return QRCode.toString(url, {
    type: 'svg',
    margin: 2,
    width: 256,
    errorCorrectionLevel: 'M',
  });
}

/**
 * Generate a QR code as a data URI (PNG) for embedding in HTML <img> tags.
 */
export async function generateQRDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, {
    margin: 2,
    width: 256,
    errorCorrectionLevel: 'M',
  });
}

/**
 * Format the pairing display box for terminal output.
 */
export function formatPairingBox(params: {
  serverName: string;
  relayConnected: boolean;
  pairingUrl: string;
  expiresInMinutes: number;
}): string {
  const { serverName, relayConnected, pairingUrl, expiresInMinutes } = params;
  const relayStatus = relayConnected ? 'Connected \u2713' : 'Disconnected \u2717';
  const divider = '\u2550'.repeat(50);
  const topBorder = `\u2554${divider}\u2557`;
  const midBorder = `\u2560${divider}\u2563`;
  const botBorder = `\u255A${divider}\u255D`;

  const pad = (s: string) => {
    const visible = s.replace(/[\u2713\u2717]/g, ' ').length;
    const padLen = 50 - visible;
    return `\u2551  ${s}${' '.repeat(Math.max(0, padLen - 2))}\u2551`;
  };

  return [
    topBorder,
    pad('          ChatBuddy Pairing QR Code'),
    midBorder,
    pad(''),
    pad(`Server:  ${serverName}`),
    pad(`Relay:   ${relayStatus}`),
    pad(`Expires: in ${expiresInMinutes} minutes`),
    pad(''),
    pad(`Or open: ${pairingUrl}`),
    botBorder,
  ].join('\n');
}
