import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hap } from './hap';
import { Plugin } from './main';

vi.mock('@homebridge/ws-connect', async () => {
  const events = await import('node:events');
  return { WebSocket: class extends events.EventEmitter {} };
});

describe('shutdown', () => {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  let socket: any;
  let hap: any;

  beforeEach(() => {
    socket = {
      isConnected: vi.fn(() => true),
      send: vi.fn((message: string, sent: () => void) => sent()),
      sendJson: vi.fn(),
      close: vi.fn(),
    };
    hap = new Hap(socket, log as any, '031-45-154', {} as any, undefined);
    hap.types = {
      Lightbulb: { sync: (service: any) => ({ id: service.uniqueId }) },
      Speaker: { sync: () => undefined },
    };
    hap.services = [
      { uniqueId: 'light1', type: 'Lightbulb' },
      { uniqueId: 'light2', type: 'Lightbulb' },
      { uniqueId: 'speaker', type: 'Speaker' },
    ];
  });

  afterEach(async () => {
    await hap.destroy();
  });

  it('reports every device offline, then disconnects', async () => {
    await hap.buildSyncResponse();
    hap.shutdown();

    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(socket.send.mock.calls[0][0])).toEqual({
      type: 'report-state',
      body: { light1: { online: false }, light2: { online: false } },
    });
    expect(socket.close).toHaveBeenCalledTimes(1);
    expect(socket.send.mock.invocationCallOrder[0]).toBeLessThan(socket.close.mock.invocationCallOrder[0]);
  });

  it('does not disconnect until the report has been sent', async () => {
    let sent: () => void;
    socket.send.mockImplementation((message: string, callback: () => void) => {
      sent = callback;
    });
    await hap.buildSyncResponse();
    hap.shutdown();
    expect(socket.close).not.toHaveBeenCalled();
    sent();
    expect(socket.close).toHaveBeenCalledTimes(1);
  });

  it('uses the message prepared earlier, without rebuilding it', async () => {
    await hap.buildSyncResponse();
    const build = vi.spyOn(hap, 'buildSyncResponse');
    hap.services = [];
    hap.shutdown();
    expect(build).not.toHaveBeenCalled();
    expect(Object.keys(JSON.parse(socket.send.mock.calls[0][0]).body)).toEqual(['light1', 'light2']);
  });

  it('follows changes to the device list', async () => {
    await hap.buildSyncResponse();
    hap.services.push({ uniqueId: 'light3', type: 'Lightbulb' });
    await hap.buildSyncResponse();
    hap.shutdown();
    expect(Object.keys(JSON.parse(socket.send.mock.calls[0][0]).body)).toEqual(['light1', 'light2', 'light3']);
  });

  it('sends no state reports after shutdown, and reports offline only once', async () => {
    await hap.buildSyncResponse();
    hap.shutdown();
    hap.shutdown();
    await hap.sendStateReport({ light1: { on: true, online: true } });
    expect(socket.sendJson).not.toHaveBeenCalled();
    expect(socket.send).toHaveBeenCalledTimes(1);
  });

  it('only disconnects if there are no devices yet or no connection', async () => {
    hap.shutdown();
    expect(socket.send).not.toHaveBeenCalled();
    expect(socket.close).toHaveBeenCalledTimes(1);
  });

  it('runs on the Homebridge shutdown event', async () => {
    const api = new EventEmitter();
    const plugin = new Plugin(log, { token: 'x' } as any, { bridge: { username: 'AA:BB', pin: '031-45-154' } }, api);
    const shutdown = vi.spyOn(plugin.hap, 'shutdown').mockImplementation(() => undefined);
    api.emit('shutdown');
    expect(shutdown).toHaveBeenCalledTimes(1);
    await plugin.hap.destroy();
  });
});
