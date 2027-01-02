import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hap } from './hap';
import { Characteristic } from './hap-types';
import { Log } from './logger';
import { Plugin } from './main';
import { CarbonMonoxideSensor } from './types/carbon-monoxide-sensor';
import { ContactSensor } from './types/contact-sensor';
import { GarageDoorOpener } from './types/garage-door-opener';
import { LockMechanism } from './types/lock-mechanism';
import { MotionSensor } from './types/motion-sensor';
import { OccupancySensor } from './types/occupancy-sensor';
import { SecuritySystem } from './types/security-system';
import { SmokeSensor } from './types/smoke-sensor';

const PIN = '031-45-154';

function makeLog(debug = true) {
  const lines: string[] = [];
  const logger = Object.fromEntries(['debug', 'info', 'warn', 'error'].map(level => [level, (msg: any) => lines.push(String(msg?.stack ?? msg))]));
  return { lines, log: new Log(logger, debug, [PIN]) };
}

describe('secrets stay out of the log', () => {
  const execution = [{ command: 'action.devices.commands.LockUnlock', params: { lock: false }, challenge: { pin: '987654' } }];
  const command = { devices: [{ id: 'a' }], execution };

  it('hides the pin somebody said to Google', async () => {
    const { log, lines } = makeLog();
    await Plugin.prototype.onExecute.call({ log, hap: { execute: async () => [] } } as any, { requestId: '1', inputs: [{ payload: { commands: [command] } }] });
    expect(lines.join()).toContain('LockUnlock');
    expect(lines.join()).not.toContain('987654');
  });

  it('hides both pins when a command fails, in the log and in the answer to Google', async () => {
    const { log, lines } = makeLog();
    const self = {
      log, pin: PIN, config: { debug: true },
      services: [{ uniqueId: 'a', type: 'T', serviceName: 'Door' }],
      types: { T: { execute: async () => {
        throw new Error(`Make sure the Homebridge pin is set to ${PIN}.`);
      } } },
    };
    const response = await Hap.prototype.execute.call(self as any, [command] as any);
    expect(lines.join()).toContain('Error executing command');
    expect(lines.join()).not.toContain('987654');
    expect(lines.join()).not.toContain(PIN);
    expect(JSON.stringify(response)).not.toContain(PIN);
  });

  it('hides the Homebridge pin in messages of hap-client, also inside objects', () => {
    const { log, lines } = makeLog(false);
    log.warn(`pin for this instance is set to ${PIN}.`);
    log.error({ headers: { Authorization: PIN } });
    expect(lines).toHaveLength(2);
    expect(lines.join()).not.toContain(PIN);
  });
});

describe('a state nobody measured', () => {
  it.each([
    [SmokeSensor, 'SmokeDetected'], [CarbonMonoxideSensor, 'CarbonMonoxideDetected'], [ContactSensor, 'ContactSensorState'],
    [MotionSensor, 'MotionDetected'], [OccupancySensor, 'OccupancyDetected'], [SecuritySystem, 'SecuritySystemCurrentState'],
    [GarageDoorOpener, 'CurrentDoorState'], [LockMechanism, 'LockCurrentState'],
  ])('%o is offline without a value', (Type: any, name) => {
    const query = (serviceCharacteristics: any[]) => new Type({ config: {} }).query({ serviceCharacteristics });
    expect(query([{ uuid: Characteristic[name], value: null }])).toEqual({ online: false });
    expect(query([])).toEqual({ online: false });
    expect(query([{ uuid: Characteristic[name], value: 0 }]).online).toBe(true);
  });
});

describe('bridges', () => {
  let hap: any;
  let client: any;
  let socket: any;
  const light = (username: string, value: any = 1) => ({
    aid: 2, iid: 8, uuid: 'x', type: 'Lightbulb', serviceName: username, instance: { username }, accessoryInformation: {},
    serviceCharacteristics: [{ iid: 9, uuid: Characteristic.On, value }],
  });
  const names = () => hap.services.map((x: any) => x.serviceName).sort();

  beforeEach(() => {
    vi.useFakeTimers();
    socket = { sendJson: vi.fn(), isConnected: () => true, close: vi.fn(), send: vi.fn() };
    hap = new Hap(socket, makeLog(false).log, PIN, {} as any, undefined);
    clearTimeout(hap.startTimeout);
    const listeners = new Set<() => void>();
    client = {
      instances: [{ username: 'A', connectionFailedCount: 0 }],
      services: [light('A')],
      getAllServices: vi.fn(async () => client.services),
      monitorCharacteristics: vi.fn(async () => ({ on: vi.fn() })),
      refreshInstances: vi.fn(),
      on: (_: string, f: () => void) => listeners.add(f),
      removeListener: (_: string, f: () => void) => listeners.delete(f),
      discovered: () => [...listeners].forEach(f => f()),
      destroy: vi.fn(),
    };
    hap.hapClient = client;
  });

  afterEach(async () => {
    await hap.destroy();
    vi.useRealTimers();
  });

  it('finds and loads a bridge that starts late, then asks for a SYNC', async () => {
    hap.waitForNoMoreDiscoveries();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(names()).toEqual(['A']);
    socket.sendJson.mockClear();

    client.refreshInstances.mockImplementationOnce(() => {
      client.instances.push({ username: 'B', connectionFailedCount: 0 });
      client.services = [light('A'), light('B')];
      client.discovered();
    });
    await vi.advanceTimersByTimeAsync(90_000);
    expect(names()).toEqual(['A', 'B']);
    expect(client.monitorCharacteristics).toHaveBeenCalledTimes(2);
    expect(socket.sendJson).toHaveBeenCalledWith({ type: 'request-sync' });
  });

  it('keeps the devices of a bridge that is away, and drops devices that are really gone', async () => {
    client.instances.push({ username: 'B', connectionFailedCount: 0 });
    client.services = [light('A'), light('B')];
    await hap.start();
    client.services = [light('A')];
    client.instances[1].connectionFailedCount = 1;
    await hap.start();
    expect(names()).toEqual(['A', 'B']);
    client.instances[1].connectionFailedCount = 0;
    await hap.start();
    expect(names()).toEqual(['A']);
  });

  it('reports fresh values, and offline for a bridge that does not answer', async () => {
    client.services = [light('A', 1), light('B', 1)];
    await hap.start();
    const [a, b] = ['A', 'B'].map(name => hap.services.find((x: any) => x.serviceName === name).uniqueId);
    client.services = [light('A', 0)];
    await hap.sendFullStateReport();
    const { body } = socket.sendJson.mock.calls.at(-1)[0];
    expect(body[a]).toMatchObject({ online: true, on: false });
    expect(body[b]).toEqual({ online: false });
  });

  it('answers a QUERY with offline when the bridge can not be reached', async () => {
    await hap.start();
    const [service] = hap.services;
    service.refreshCharacteristics = async () => undefined;
    expect(await hap.query([{ id: service.uniqueId }])).toEqual({ [service.uniqueId]: { online: false, status: 'OFFLINE', errorCode: 'deviceOffline' } });
  });
});
