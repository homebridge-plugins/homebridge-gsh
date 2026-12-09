import { describe, expect, it, vi } from 'vitest';
import { Characteristic } from '../hap-types.js';
import { AirPurifier } from './air-purifier.js';
import { HumidifierDehumidifier } from './humidifier-dehumidifier.js';
import { LeakSensor } from './leak-sensor.js';
import { Valve } from './valve.js';

function makeService(type: string, serviceName: string, chars: Array<{ uuid: string; value: any }>) {
  return {
    aid: 10,
    iid: 9,
    uuid: '00000001-0000-1000-8000-0026BB765291',
    type,
    humanType: type,
    serviceName,
    uniqueId: `uid-${type.toLowerCase()}`,
    instance: { username: '11:22:33:44:55:66', ipAddress: '127.0.0.1', port: 51826 },
    accessoryInformation: {
      Manufacturer: 'Homebridge',
      Model: type,
      Name: serviceName,
      'Serial Number': `SN-${type}`,
      'Firmware Revision': '1.0.0',
    },
    serviceCharacteristics: chars.map((c, idx) => ({
      aid: 10,
      iid: 10 + idx,
      uuid: c.uuid,
      type: c.uuid,
      serviceType: type,
      serviceName,
      description: c.uuid,
      value: c.value,
      format: 'int',
      perms: ['pr', 'pw', 'ev'],
      setValue: vi.fn().mockImplementation(async (v: any) => {
        c.value = v;
      }),
    })),
  } as any;
}

describe('Outbound GSH Types: AirPurifier, Valve, HumidifierDehumidifier & LeakSensor', () => {
  it('AirPurifier syncs AIRPURIFIER with OnOff/FanSpeed/Toggles, queries state, and executes commands', async () => {
    const handler = new AirPurifier();
    const svc = makeService('AirPurifier', 'Bedroom Dyson', [
      { uuid: Characteristic.Active, value: 1 },
      { uuid: Characteristic.RotationSpeed, value: 65 },
      { uuid: Characteristic.TargetAirPurifierState, value: 1 },
      { uuid: Characteristic.SwingMode, value: 0 },
    ]);

    const syncData = handler.sync(svc);
    expect(syncData.type).toBe('action.devices.types.AIRPURIFIER');
    expect(syncData.traits).toEqual(expect.arrayContaining([
      'action.devices.traits.OnOff',
      'action.devices.traits.FanSpeed',
      'action.devices.traits.Toggles',
    ]));

    const q = handler.query(svc);
    expect(q.on).toBe(true);
    expect(q.currentFanSpeedPercent).toBe(65);
    expect(q.currentToggleSettings.auto).toBe(true);

    const res = await handler.execute(svc, {
      devices: [{ id: svc.uniqueId }],
      execution: [{ command: 'action.devices.commands.SetFanSpeed', params: { fanSpeedPercent: 80 } }],
    } as any);
    expect(res.status).toBe('SUCCESS');
  });

  it('Valve maps IRRIGATION ValveType to SPRINKLER and executes StartStop/OnOff', async () => {
    const handler = new Valve();
    const svc = makeService('Valve', 'Front Lawn Sprinkler', [
      { uuid: Characteristic.Active, value: 0 },
      { uuid: Characteristic.InUse, value: 0 },
      { uuid: Characteristic.ValveType, value: 1 },
    ]);

    const syncData = handler.sync(svc);
    expect(syncData.type).toBe('action.devices.types.SPRINKLER');

    const res = await handler.execute(svc, {
      devices: [{ id: svc.uniqueId }],
      execution: [{ command: 'action.devices.commands.StartStop', params: { start: true } }],
    } as any);
    expect(res.status).toBe('SUCCESS');
  });

  it('HumidifierDehumidifier syncs HUMIDIFIER with HumiditySetting and executes SetHumidity', async () => {
    const handler = new HumidifierDehumidifier();
    const svc = makeService('HumidifierDehumidifier', 'Nursery Humidifier', [
      { uuid: Characteristic.Active, value: 1 },
      { uuid: Characteristic.CurrentRelativeHumidity, value: 42 },
      { uuid: Characteristic.TargetHumidifierDehumidifierState, value: 1 },
      { uuid: Characteristic.RelativeHumidityHumidifierThreshold, value: 55 },
    ]);

    const syncData = handler.sync(svc);
    expect(syncData.type).toBe('action.devices.types.HUMIDIFIER');
    expect(handler.query(svc).humiditySetpointPercent).toBe(55);

    const res = await handler.execute(svc, {
      devices: [{ id: svc.uniqueId }],
      execution: [{ command: 'action.devices.commands.SetHumidity', params: { humidity: 60 } }],
    } as any);
    expect(res.status).toBe('SUCCESS');
  });

  it('LeakSensor syncs SENSOR with WaterLeak SensorState and reports leak / no leak', () => {
    const handler = new LeakSensor();
    const svc = makeService('LeakSensor', 'Laundry Leak Sensor', [
      { uuid: Characteristic.LeakDetected, value: 1 },
    ]);

    const syncData = handler.sync(svc);
    expect(syncData.type).toBe('action.devices.types.SENSOR');
    const q = handler.query(svc);
    expect(q.currentSensorStateData[0]).toEqual({
      name: 'WaterLeak',
      currentSensorState: 'leak',
    });
  });
});
