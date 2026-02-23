import { describe, it, expect, afterEach } from 'vitest';
import { __test } from '../src/index';

const ORIGINAL_ENV = {
  OPENCLAW_SERVICE_KIND: process.env.OPENCLAW_SERVICE_KIND,
  OPENCLAW_RUNTIME_KIND: process.env.OPENCLAW_RUNTIME_KIND,
  OPENCLAW_RUNTIME: process.env.OPENCLAW_RUNTIME,
  OPENCLAW_MODE: process.env.OPENCLAW_MODE,
};

describe('index runtime helpers', () => {
  afterEach(() => {
    process.env.OPENCLAW_SERVICE_KIND = ORIGINAL_ENV.OPENCLAW_SERVICE_KIND;
    process.env.OPENCLAW_RUNTIME_KIND = ORIGINAL_ENV.OPENCLAW_RUNTIME_KIND;
    process.env.OPENCLAW_RUNTIME = ORIGINAL_ENV.OPENCLAW_RUNTIME;
    process.env.OPENCLAW_MODE = ORIGINAL_ENV.OPENCLAW_MODE;
  });

  it('parseLiveTimeout defaults on invalid values', () => {
    expect(__test.parseLiveTimeout(undefined)).toBe(5000);
    expect(__test.parseLiveTimeout('bad')).toBe(5000);
    expect(__test.parseLiveTimeout(0)).toBe(5000);
    expect(__test.parseLiveTimeout(-1)).toBe(5000);
  });

  it('parseLiveTimeout accepts positive values', () => {
    expect(__test.parseLiveTimeout(1500)).toBe(1500);
    expect(__test.parseLiveTimeout('2500')).toBe(2500);
  });

  it('detects gateway from service kind', () => {
    process.env.OPENCLAW_SERVICE_KIND = 'gateway';
    expect(__test.isGatewayRuntime()).toBe(true);
  });

  it('detects gateway from route API capability', () => {
    expect(__test.isGatewayRuntime({ registerHttpRoute: () => undefined })).toBe(true);
  });

  it('returns false for non-gateway runtimes', () => {
    process.env.OPENCLAW_SERVICE_KIND = 'cli';
    expect(__test.isGatewayRuntime({ registerCli: () => undefined })).toBe(false);
  });
});
