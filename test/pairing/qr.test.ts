import { describe, it, expect } from 'vitest';
import { formatPairingBox, generateQRSvg, generateQRDataUrl } from '../../src/pairing/qr';

describe('formatPairingBox', () => {
  const base = {
    serverName: 'My Mac',
    relayConnected: true,
    pairingUrl: 'https://chatbuddyai.app/connect?pairing=pt_abc',
    expiresInMinutes: 10,
  };

  it('includes the server name', () => {
    const box = formatPairingBox(base);
    expect(box).toContain('My Mac');
  });

  it('shows Connected when relay is connected', () => {
    const box = formatPairingBox({ ...base, relayConnected: true });
    expect(box).toContain('Connected');
  });

  it('shows Disconnected when relay is not connected', () => {
    const box = formatPairingBox({ ...base, relayConnected: false });
    expect(box).toContain('Disconnected');
  });

  it('includes the expiry time', () => {
    const box = formatPairingBox({ ...base, expiresInMinutes: 5 });
    expect(box).toContain('5');
  });

  it('includes the pairing URL', () => {
    const box = formatPairingBox(base);
    expect(box).toContain('chatbuddyai.app');
  });

  it('returns a multi-line string with box-drawing borders', () => {
    const box = formatPairingBox(base);
    const lines = box.split('\n');
    expect(lines.length).toBeGreaterThan(5);
    // Corners of box-drawing characters
    expect(box).toContain('╔');
    expect(box).toContain('╝');
  });
});

describe('generateQRSvg', () => {
  it('generates an SVG string for a valid URL', async () => {
    const svg = await generateQRSvg('https://example.com');
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
  });

  it('generates different SVGs for different URLs', async () => {
    const svg1 = await generateQRSvg('https://chatbuddyai.app/connect?pairing=pt_aaa');
    const svg2 = await generateQRSvg('https://chatbuddyai.app/connect?pairing=pt_bbb');
    expect(svg1).not.toBe(svg2);
  });
});

describe('generateQRDataUrl', () => {
  it('generates a data URI string', async () => {
    const dataUrl = await generateQRDataUrl('https://example.com');
    expect(dataUrl).toMatch(/^data:image\/png;base64,/);
  });
});
