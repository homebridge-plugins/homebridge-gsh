import { afterEach, describe, expect, it, vi } from 'vitest';
import { Hap } from './hap';
import { Characteristic, Service } from './hap-types';
import { Log } from './logger';

let iid = 1;

/** A service as hap-client gives it, with characteristics that keep what is written to them */
function makeService(type: string, values: Record<string, any>, extra: Record<string, any> = {}, aid = 2): any {
  return {
    aid,
    iid: ++iid,
    uuid: (Service as any)[type],
    type,
    serviceName: `My ${type}`,
    accessoryInformation: { Manufacturer: 'm', Model: 'm', Name: 'accessory', 'Serial Number': `s${aid}` },
    instance: { username: '11:22:33:44:55:66', ipAddress: '127.0.0.1', port: 1 },
    refreshCharacteristics: async () => true,
    serviceCharacteristics: Object.entries(values).map(([name, value]) => {
      const characteristic: any = { aid, iid: ++iid, uuid: (Characteristic as any)[name], type: name, value, ...extra[name] };
      characteristic.setValue = vi.fn(async (x: any) => {
        characteristic.value = x;
      });
      return characteristic;
    }),
  };
}

const written = (service: any, name: string) => service.serviceCharacteristics.find((x: any) => x.type === name).setValue.mock.calls.map((x: any) => x[0]);

/** A plugin that has loaded these services, and synced them */
async function load(services: any[], config: Record<string, any> = {}) {
  vi.useFakeTimers();
  const quiet = Object.fromEntries(['debug', 'info', 'warn', 'error'].map(x => [x, () => undefined]));
  const hap = new Hap({ sendJson: vi.fn() }, new Log(quiet, false), '031-45-154', { debug: false, ...config } as any, {});
  hap.hapClient = { getAllServices: async () => services } as any;
  hap.services = await hap.loadAccessories();
  const devices: any[] = await hap.buildSyncResponse();
  const id = (type: string) => hap.services.find(x => x.type === type)!.uniqueId;
  return {
    hap, devices, id,
    query: async (type: string) => (await hap.query([{ id: id(type) }]) as any)[id(type)],
    run: async (type: string, command: string, params: any) => (await hap.execute([{
      devices: [{ id: id(type) }], execution: [{ command: `action.devices.commands.${command}`, params }],
    }] as any))[0] as any,
  };
}

const traits = (device: any) => device.traits.map((x: string) => x.split('.').pop()).sort();

afterEach(() => {
  vi.useRealTimers();
});

describe('leak sensor', () => {
  it('reports a leak, and is offline while the state is unknown', async () => {
    const service = makeService('LeakSensor', { LeakDetected: 1 });
    const { devices, query } = await load([service]);
    expect(devices[0].type).toBe('action.devices.types.SENSOR');
    expect(traits(devices[0])).toEqual(['SensorState']);
    expect((await query('LeakSensor')).currentSensorStateData).toEqual([{ name: 'WaterLeak', currentSensorState: 'leak' }]);
    service.serviceCharacteristics[0].value = 0;
    expect((await query('LeakSensor')).currentSensorStateData[0].currentSensorState).toBe('no leak');
    service.serviceCharacteristics[0].value = null;
    expect(await query('LeakSensor')).toMatchObject({ online: false, status: 'OFFLINE' });
  });

  it('is watched for changes', async () => {
    const { hap } = await load([]);
    expect(hap.evTypes).toContain(Characteristic.LeakDetected);
  });

  it('keeps its leak state when sensors are combined', async () => {
    const { devices, query } = await load([
      makeService('LeakSensor', { LeakDetected: 1 }),
      makeService('TemperatureSensor', { CurrentTemperature: 20 }),
      makeService('Battery', { StatusLowBattery: 0, BatteryLevel: 80 }),
    ], { combineSensors: true });
    expect(devices).toHaveLength(1);
    expect(traits(devices[0])).toContain('SensorState');
    const state = await query('LeakSensor');
    expect(state.currentSensorStateData[0].currentSensorState).toBe('leak');
    expect(state).toHaveProperty('capacityRemaining');
  });
});

describe('valve', () => {
  it.each([[1, 'SPRINKLER'], [2, 'SHOWER'], [3, 'FAUCET']])('of type %i starts and stops as %s', async (valveType, type) => {
    const service = makeService('Valve', { Active: 0, InUse: 0, ValveType: valveType });
    const { devices, query, run } = await load([service]);
    expect(devices[0].type).toBe(`action.devices.types.${type}`);
    expect(traits(devices[0])).toEqual(['StartStop']);
    expect(await query('Valve')).toEqual({ online: true, isRunning: false });
    expect(await run('Valve', 'StartStop', { start: true })).toMatchObject({ status: 'SUCCESS', states: { isRunning: true } });
    expect(await run('Valve', 'StartStop', { start: false })).toMatchObject({ status: 'SUCCESS', states: { isRunning: false } });
    expect(written(service, 'Active')).toEqual([1, 0]);
  });

  it('of the generic type opens and closes', async () => {
    const service = makeService('Valve', { Active: 1, InUse: 1, ValveType: 0 });
    const { devices, query, run } = await load([service]);
    expect(devices[0]).toMatchObject({ type: 'action.devices.types.VALVE', attributes: { discreteOnlyOpenClose: true } });
    expect(traits(devices[0])).toEqual(['OpenClose']);
    expect(await query('Valve')).toEqual({ online: true, openPercent: 100 });
    expect(await run('Valve', 'OpenClose', { openPercent: 0 })).toMatchObject({ status: 'SUCCESS', states: { openPercent: 0 } });
    expect(written(service, 'Active')).toEqual([0]);
  });

  it('is offline while its state is unknown', async () => {
    const { query } = await load([makeService('Valve', { Active: null, ValveType: 1 })]);
    expect(await query('Valve')).toMatchObject({ online: false });
  });
});

describe('air purifier', () => {
  const values = { Active: 1, CurrentAirPurifierState: 2, TargetAirPurifierState: 1, RotationSpeed: 40.4, SwingMode: 0 };

  it('has on/off, speeds and toggles', async () => {
    const service = makeService('AirPurifier', values);
    const { devices, query, run } = await load([service]);
    expect(devices[0].type).toBe('action.devices.types.AIRPURIFIER');
    expect(traits(devices[0])).toEqual(['FanSpeed', 'OnOff', 'Toggles']);
    expect(devices[0].attributes.availableToggles.map((x: any) => x.name)).toEqual(['auto', 'oscillation']);
    expect(await query('AirPurifier')).toMatchObject({
      online: true, on: true, currentFanSpeedPercent: 40, currentToggleSettings: { auto: true, oscillation: false },
    });
    expect(await run('AirPurifier', 'SetToggles', { updateToggleSettings: { auto: false } })).toMatchObject({ status: 'SUCCESS' });
    expect(written(service, 'TargetAirPurifierState')).toEqual([0]);
    expect(written(service, 'SwingMode')).toEqual([]);
    await run('AirPurifier', 'SetFanSpeed', { fanSpeedPercent: 80 });
    expect(written(service, 'RotationSpeed')).toEqual([80]);
    await run('AirPurifier', 'OnOff', { on: false });
    expect(written(service, 'Active')).toEqual([0]);
  });

  it('only offers what it has', async () => {
    const { devices, run } = await load([makeService('AirPurifier', { Active: 1 })]);
    expect(traits(devices[0])).toEqual(['OnOff']);
    expect(await run('AirPurifier', 'SetToggles', { updateToggleSettings: { auto: true } })).toMatchObject({ status: 'ERROR' });
  });
});

describe('humidifier and dehumidifier', () => {
  const range = { minValue: 30, maxValue: 70 };

  it('sets the target humidity within its range', async () => {
    const service = makeService('HumidifierDehumidifier', {
      Active: 1, CurrentRelativeHumidity: 41.6, TargetHumidifierDehumidifierState: 1, RelativeHumidityHumidifierThreshold: 50,
    }, { RelativeHumidityHumidifierThreshold: range });
    const { devices, query, run } = await load([service]);
    expect(devices[0]).toMatchObject({
      type: 'action.devices.types.HUMIDIFIER', attributes: { humiditySetpointRange: { minPercent: 30, maxPercent: 70 } },
    });
    expect(traits(devices[0])).toEqual(['HumiditySetting', 'OnOff']);
    expect(await query('HumidifierDehumidifier')).toMatchObject({ on: true, humiditySetpointPercent: 50, humidityAmbientPercent: 42 });
    expect(await run('HumidifierDehumidifier', 'SetHumidity', { humidity: 60 })).toMatchObject({ status: 'SUCCESS' });
    expect(await run('HumidifierDehumidifier', 'SetHumidity', { humidity: 90 })).toMatchObject({ errorCode: 'valueOutOfRange' });
    expect(written(service, 'RelativeHumidityHumidifierThreshold')).toEqual([60]);
  });

  it('is a dehumidifier when that is all it can do', async () => {
    const service = makeService('HumidifierDehumidifier', { Active: 0, TargetHumidifierDehumidifierState: 2, RelativeHumidityDehumidifierThreshold: 45 });
    const { devices, run } = await load([service]);
    expect(devices[0].type).toBe('action.devices.types.DEHUMIDIFIER');
    await run('HumidifierDehumidifier', 'SetHumidity', { humidity: 40 });
    expect(written(service, 'RelativeHumidityDehumidifierThreshold')).toEqual([40]);
  });

  it('uses the target of what it is doing when it can do both', async () => {
    const service = makeService('HumidifierDehumidifier', {
      Active: 1, TargetHumidifierDehumidifierState: 2, RelativeHumidityHumidifierThreshold: 35, RelativeHumidityDehumidifierThreshold: 55,
    });
    const { devices, query, run } = await load([service]);
    expect(devices[0].type).toBe('action.devices.types.HUMIDIFIER');
    expect((await query('HumidifierDehumidifier')).humiditySetpointPercent).toBe(55);
    await run('HumidifierDehumidifier', 'SetHumidity', { humidity: 50 });
    expect(written(service, 'RelativeHumidityHumidifierThreshold')).toEqual([]);
    expect(written(service, 'RelativeHumidityDehumidifierThreshold')).toEqual([50]);
  });

  it('only shows the humidity when it has no target', async () => {
    const { devices, run } = await load([makeService('HumidifierDehumidifier', { Active: 1, CurrentRelativeHumidity: 40 })]);
    expect(devices[0].attributes).toEqual({ queryOnlyHumiditySetting: true });
    expect(await run('HumidifierDehumidifier', 'SetHumidity', { humidity: 50 })).toMatchObject({ errorCode: 'functionNotSupported' });
  });
});

describe('dimmable light', () => {
  it('takes the brightness command as Google sends it, without an on value', async () => {
    const service = makeService('Lightbulb', { On: false, Brightness: 40 });
    const { run } = await load([service]);
    expect(await run('Lightbulb', 'BrightnessAbsolute', { brightness: 64 }))
      .toMatchObject({ status: 'SUCCESS', states: { on: true, brightness: 64 } });
    expect(written(service, 'On')).toEqual([true]);
    expect(written(service, 'Brightness')).toEqual([64]);
  });

  it('turns off at brightness 0, and keeps its level', async () => {
    const service = makeService('Lightbulb', { On: true, Brightness: 40 });
    const { run } = await load([service]);
    expect(await run('Lightbulb', 'BrightnessAbsolute', { brightness: 0 })).toMatchObject({ status: 'SUCCESS', states: { on: false } });
    expect(written(service, 'On')).toEqual([false]);
    expect(written(service, 'Brightness')).toEqual([]);
  });
});

describe('speakers', () => {
  const tv = () => makeService('Television', { Active: 1, ActiveIdentifier: 1 });
  const speaker = (aid = 2) => makeService('Speaker', { Mute: false, Volume: 50 }, {}, aid);
  const battery = () => makeService('Battery', { StatusLowBattery: 0, BatteryLevel: 80 });

  it.each([
    ['TV first', () => [tv(), speaker()], false],
    ['speaker first', () => [speaker(), tv()], false],
    ['TV first, with a combined sensor', () => [tv(), speaker(), battery()], true],
    ['sensor first, with a combined sensor', () => [battery(), speaker(), tv()], true],
  ])('a TV and its speaker are one device: %s', async (_name, make, combineSensors) => {
    const services = make();
    const { hap, id, run, query } = await load(services, { combineSensors });
    for (let sync = 0; sync < 2; sync++) { // Google asks again later
      const devices: any[] = await hap.buildSyncResponse();
      expect(devices.map(x => x.id)).toEqual([id('Television')]);
      expect(traits(devices[0])).toContain('Volume');
      expect(traits(devices[0]).includes('EnergyStorage')).toBe(combineSensors);
    }
    expect(await query('Television')).toMatchObject({ on: true, isMuted: false, currentVolume: 10 });
    expect(await run('Television', 'mute', { mute: true })).toMatchObject({ ids: [id('Television')], status: 'SUCCESS', states: { isMuted: true } });
    expect(await run('Television', 'setVolume', { volumeLevel: 20 })).toMatchObject({ status: 'SUCCESS' });
    const own = services.find(x => x.type === 'Speaker');
    expect(written(own, 'Mute')).toEqual([true]);
    expect(written(own, 'Volume')).toEqual([100]);

    // a change of the speaker is reported as the TV's
    hap.sendStateReport = vi.fn();
    await hap.processPendingStateReports([id('Speaker')]);
    expect(hap.sendStateReport).toHaveBeenCalledWith({ [id('Television')]: expect.objectContaining({ isMuted: true, currentVolume: 20 }) });
  });

  it('a TV without a speaker refuses volume commands', async () => {
    const { devices, run } = await load([tv()]);
    expect(traits(devices[0])).not.toContain('Volume');
    expect(await run('Television', 'mute', { mute: true })).toMatchObject({ status: 'ERROR' });
  });

  it.each([true, false])('the speaker of a doorbell or camera is not a device (cameras on: %s)', async (enableCameras) => {
    const { devices, hap } = await load([
      makeService('Doorbell', { ProgrammableSwitchEvent: null }), speaker(),
      makeService('CameraRTPStreamManagement', {}, {}, 3), makeService('Microphone', { Mute: false }, {}, 3), speaker(3),
      speaker(4),
    ], { enableCameras });
    expect(hap.services.filter(x => x.type === 'Speaker').map(x => x.aid)).toEqual([4]);
    expect(devices.filter(x => x.type === 'action.devices.types.SPEAKER')).toHaveLength(1);
  });
});

describe('combined sensors', () => {
  it('only go offline when none of them has a value', async () => {
    const services = [
      makeService('OccupancySensor', { OccupancyDetected: null }),
      makeService('MotionSensor', { MotionDetected: 1 }),
    ];
    const { devices, query } = await load(services, { combineSensors: true });
    expect(devices).toHaveLength(1);
    expect(await query('OccupancySensor')).toMatchObject({ online: true, occupancy: 'OCCUPIED' });
    services[1].serviceCharacteristics[0].value = null;
    expect(await query('OccupancySensor')).toMatchObject({ online: false, status: 'OFFLINE' });
  });
});
