import { describe, expect, it, vi } from 'vitest';
import { Characteristic } from '../hap-types';
import { HeaterCooler } from './heater-cooler';
import { thermostatTemperatureRange } from './thermostatRange';

const HEAT = 1;
const COOL = 2;

function setup(mode: number, { heat = [0, 25], cool = [10, 35] }: { heat?: number[]; cool?: number[] } = {}) {
  const setHeat = vi.fn();
  const setCool = vi.fn();
  const threshold = (uuid: string, limits: number[], setValue) => ({ uuid, value: 20, minValue: limits[0], maxValue: limits[1], setValue });
  const service: any = {
    uniqueId: 'hc',
    serviceCharacteristics: [
      { uuid: Characteristic.TargetHeaterCoolerState, value: mode },
      ...(heat ? [threshold(Characteristic.HeatingThresholdTemperature, heat, setHeat)] : []),
      ...(cool ? [threshold(Characteristic.CoolingThresholdTemperature, cool, setCool)] : []),
    ],
  };
  const run = (command: string, params: any) => new HeaterCooler({ config: {} } as any)
    .execute(service, { devices: [], execution: [{ command: `action.devices.commands.${command}`, params }] } as any);
  return { service, setHeat, setCool, run };
}

describe('heater cooler temperature limits', () => {
  it('sets both temperatures when both accept it', async () => {
    const { run, setHeat, setCool } = setup(COOL);
    expect(await run('ThermostatTemperatureSetpoint', { thermostatTemperatureSetpoint: 20 })).toMatchObject({ status: 'SUCCESS' });
    expect(setHeat).toHaveBeenCalledWith(20);
    expect(setCool).toHaveBeenCalledWith(20);
  });

  it('only needs the mode in use to accept the temperature', async () => {
    const heating = setup(HEAT);
    expect(await heating.run('ThermostatTemperatureSetpoint', { thermostatTemperatureSetpoint: 5 })).toMatchObject({ status: 'SUCCESS' });
    expect(heating.setHeat).toHaveBeenCalledWith(5);
    expect(heating.setCool).not.toHaveBeenCalled();
  });

  it('refuses a temperature the mode in use cannot reach, without changing anything', async () => {
    const { run, setHeat, setCool } = setup(COOL);
    expect(await run('ThermostatTemperatureSetpoint', { thermostatTemperatureSetpoint: 0 })).toMatchObject({ status: 'ERROR', errorCode: 'valueOutOfRange' });
    expect(setHeat).not.toHaveBeenCalled();
    expect(setCool).not.toHaveBeenCalled();
  });

  it('works for a device that only cools', async () => {
    const { run, setCool } = setup(COOL, { heat: null });
    expect(await run('ThermostatTemperatureSetpoint', { thermostatTemperatureSetpoint: 22 })).toMatchObject({ status: 'SUCCESS' });
    expect(setCool).toHaveBeenCalledWith(22);
  });

  it('checks both ends of a range', async () => {
    const { run, setHeat, setCool } = setup(0);
    expect(await run('ThermostatTemperatureSetRange', { thermostatTemperatureSetpointLow: 18, thermostatTemperatureSetpointHigh: 40 }))
      .toMatchObject({ status: 'ERROR', errorCode: 'valueOutOfRange' });
    expect(setHeat).not.toHaveBeenCalled();
    expect(await run('ThermostatTemperatureSetRange', { thermostatTemperatureSetpointLow: 18, thermostatTemperatureSetpointHigh: 26 }))
      .toMatchObject({ status: 'SUCCESS' });
    expect(setHeat).toHaveBeenCalledWith(18);
    expect(setCool).toHaveBeenCalledWith(26);
  });

  it.each([
    [{}, 10, 35],                                  // starts where both modes work
    [{ heat: [5, 15], cool: [20, 30] }, 5, 30],    // no shared temperatures, so all of them
    [{ cool: null }, 0, 25],
  ])('tells Google the range for %o', (limits, min, max) => {
    const { service } = setup(COOL, limits as any);
    expect(thermostatTemperatureRange(service, [Characteristic.CoolingThresholdTemperature, Characteristic.HeatingThresholdTemperature]))
      .toEqual({ thermostatTemperatureRange: { minThresholdCelsius: min, maxThresholdCelsius: max } });
  });
});
