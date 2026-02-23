import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { preUpgrade, postUpgrade } from '../../src/lifecycle/upgrade';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chatbuddy-upgrade-test-'));
}

describe('preUpgrade', () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = makeTempDir();
  });

  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('creates a .backup copy of relay-credentials.json when it exists', async () => {
    const credsPath = path.join(dataDir, 'relay-credentials.json');
    fs.writeFileSync(credsPath, JSON.stringify({ serverId: 'srv_x' }));

    await preUpgrade({ dataDir, previousVersion: '1.0.9', newVersion: '1.0.10' });

    expect(fs.existsSync(credsPath + '.backup')).toBe(true);
    const backup = JSON.parse(fs.readFileSync(credsPath + '.backup', 'utf-8'));
    expect(backup.serverId).toBe('srv_x');
  });

  it('creates a .backup copy of chatbuddy.db when it exists', async () => {
    const dbPath = path.join(dataDir, 'chatbuddy.db');
    fs.writeFileSync(dbPath, 'fake-db-content');

    await preUpgrade({ dataDir, previousVersion: '1.0.9', newVersion: '1.0.10' });

    expect(fs.existsSync(dbPath + '.backup')).toBe(true);
  });

  it('does not throw when credentials file is absent', async () => {
    await expect(
      preUpgrade({ dataDir, previousVersion: '1.0.9', newVersion: '1.0.10' }),
    ).resolves.not.toThrow();
  });

  it('does not throw when db file is absent', async () => {
    await expect(
      preUpgrade({ dataDir, previousVersion: '1.0.9', newVersion: '1.0.10' }),
    ).resolves.not.toThrow();
  });

  it('does not overwrite an existing backup file with stale content', async () => {
    const credsPath = path.join(dataDir, 'relay-credentials.json');
    const backupPath = credsPath + '.backup';
    fs.writeFileSync(credsPath, JSON.stringify({ serverId: 'current' }));
    fs.writeFileSync(backupPath, JSON.stringify({ serverId: 'old_backup' }));

    await preUpgrade({ dataDir, previousVersion: '1.0.8', newVersion: '1.0.9' });

    // Backup should now reflect the current file
    const backup = JSON.parse(fs.readFileSync(backupPath, 'utf-8'));
    expect(backup.serverId).toBe('current');
  });
});

describe('postUpgrade', () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = makeTempDir();
  });

  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  function writeConfig(version: string): void {
    fs.writeFileSync(
      path.join(dataDir, 'config.json'),
      JSON.stringify({
        serverName: 'My Server',
        relayEndpoint: 'wss://relay.chatbuddyai.app/v1/server',
        gatewayPort: 18789,
        gatewayAuthMode: 'token',
        pluginVersion: version,
        installedAt: new Date().toISOString(),
      }),
      'utf-8',
    );
  }

  it('updates pluginVersion in config.json to newVersion', async () => {
    writeConfig('1.0.9');
    await postUpgrade({ dataDir, previousVersion: '1.0.9', newVersion: '1.0.10' });
    const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf-8'));
    expect(config.pluginVersion).toBe('1.0.10');
  });

  it('does not throw when config.json is absent', async () => {
    await expect(
      postUpgrade({ dataDir, previousVersion: '1.0.9', newVersion: '1.0.10' }),
    ).resolves.not.toThrow();
  });

  it('removes the credentials backup file after upgrade', async () => {
    writeConfig('1.0.9');
    const backupPath = path.join(dataDir, 'relay-credentials.json.backup');
    fs.writeFileSync(backupPath, '{}');

    await postUpgrade({ dataDir, previousVersion: '1.0.9', newVersion: '1.0.10' });
    expect(fs.existsSync(backupPath)).toBe(false);
  });

  it('removes the db backup file after upgrade', async () => {
    writeConfig('1.0.9');
    const dbBackup = path.join(dataDir, 'chatbuddy.db.backup');
    fs.writeFileSync(dbBackup, 'backup');

    await postUpgrade({ dataDir, previousVersion: '1.0.9', newVersion: '1.0.10' });
    expect(fs.existsSync(dbBackup)).toBe(false);
  });

  it('does not throw when backup files are absent', async () => {
    writeConfig('1.0.9');
    await expect(
      postUpgrade({ dataDir, previousVersion: '1.0.9', newVersion: '1.0.10' }),
    ).resolves.not.toThrow();
  });

  it('preserves all other config fields when updating version', async () => {
    writeConfig('1.0.9');
    await postUpgrade({ dataDir, previousVersion: '1.0.9', newVersion: '1.0.10' });
    const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf-8'));
    expect(config.serverName).toBe('My Server');
    expect(config.gatewayPort).toBe(18789);
  });

  it('handles a major version upgrade without throwing', async () => {
    writeConfig('1.0.0');
    await expect(
      postUpgrade({ dataDir, previousVersion: '1.0.0', newVersion: '2.0.0' }),
    ).resolves.not.toThrow();
  });
});
