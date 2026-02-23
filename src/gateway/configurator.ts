/**
 * Reads and writes the local OpenClaw gateway configuration.
 *
 * On plugin install, ensures the Chat Completions endpoint is enabled
 * and an auth token exists. Does not overwrite user-set values.
 */

import * as fs from 'fs';
import * as path from 'path';
import { generateGatewayToken, isValidToken } from './auth';

export interface OpenClawConfig {
  gateway?: {
    http?: {
      port?: number;
      endpoints?: {
        chatCompletions?: {
          enabled?: boolean;
        };
      };
    };
    auth?: {
      mode?: string;
      token?: string;
    };
  };
  plugins?: {
    entries?: Record<string, unknown>;
  };
  [key: string]: unknown;
}

export interface ConfiguratorResult {
  configPath: string;
  gatewayPort: number;
  authToken: string;
  endpointEnabled: boolean;
  changesApplied: string[];
}

const DEFAULT_GATEWAY_PORT = 18789;

export class GatewayConfigurator {
  private configPath: string;

  constructor(openclawConfigPath: string) {
    this.configPath = openclawConfigPath;
  }

  /**
   * Read the OpenClaw config, enable the Chat Completions endpoint
   * and generate an auth token if needed. Returns what was configured.
   */
  configure(): ConfiguratorResult {
    const config = this.readConfig();
    const changes: string[] = [];

    if (!config.gateway) config.gateway = {};
    if (!config.gateway.http) config.gateway.http = {};
    if (!config.gateway.http.endpoints) config.gateway.http.endpoints = {};
    if (!config.gateway.http.endpoints.chatCompletions) {
      config.gateway.http.endpoints.chatCompletions = {};
    }

    // Enable Chat Completions endpoint
    if (!config.gateway.http.endpoints.chatCompletions.enabled) {
      config.gateway.http.endpoints.chatCompletions.enabled = true;
      changes.push('Enabled Chat Completions endpoint');
    }

    // Set up auth token
    if (!config.gateway.auth) config.gateway.auth = {};

    let authToken: string;
    if (config.gateway.auth.token && isValidToken(config.gateway.auth.token)) {
      authToken = config.gateway.auth.token;
    } else if (process.env.OPENCLAW_GATEWAY_TOKEN) {
      authToken = process.env.OPENCLAW_GATEWAY_TOKEN;
    } else {
      authToken = generateGatewayToken();
      config.gateway.auth.mode = 'token';
      config.gateway.auth.token = authToken;
      changes.push('Generated gateway auth token');
    }

    const port = config.gateway.http.port || DEFAULT_GATEWAY_PORT;

    if (changes.length > 0) {
      this.writeConfig(config.gateway);
    }

    return {
      configPath: this.configPath,
      gatewayPort: port,
      authToken,
      endpointEnabled: true,
      changesApplied: changes,
    };
  }

  getPort(): number {
    const config = this.readConfig();
    return config.gateway?.http?.port || DEFAULT_GATEWAY_PORT;
  }

  getAuthToken(): string | null {
    if (process.env.OPENCLAW_GATEWAY_TOKEN) {
      return process.env.OPENCLAW_GATEWAY_TOKEN;
    }
    const config = this.readConfig();
    return config.gateway?.auth?.token || null;
  }

  readConfig(): OpenClawConfig {
    if (!fs.existsSync(this.configPath)) {
      return {};
    }
    const raw = fs.readFileSync(this.configPath, 'utf-8');
    return JSON.parse(raw) as OpenClawConfig;
  }

  private writeConfig(gatewayUpdates: any): void {
    const dir = path.dirname(this.configPath);
    fs.mkdirSync(dir, { recursive: true });
    
    // Read fresh from disk right before writing
    const diskConfig = this.readConfig();
    
    // Merge ONLY our gateway edits. We do NOT copy or touch plugins.entries
    diskConfig.gateway = gatewayUpdates;

    const tmpPath = `${this.configPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(diskConfig, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.configPath);
  }
}
