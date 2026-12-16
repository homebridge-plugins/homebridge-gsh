import { describe, expect, it, vi } from 'vitest';
import { Characteristic, Service } from '../hap-types';
import { Television } from './television';

const HDMI = 3;
const APPLICATION = 10;

const instance = { username: 'AA:BB' };
const input = (name: string, id: number, type: number, hidden = 0) => ({
  aid: 1, instance, uuid: Service.InputSource, serviceName: name,
  serviceCharacteristics: [
    { uuid: Characteristic.ConfiguredName, value: name },
    { uuid: Characteristic.Identifier, value: id },
    { uuid: Characteristic.InputSourceType, value: type },
    { uuid: Characteristic.CurrentVisibilityState, value: hidden },
  ],
});

function setup(inputs: any[], active = 1) {
  const setValue = vi.fn();
  const service: any = {
    aid: 1, iid: 8, instance, uniqueId: 'tv', type: 'Television', serviceName: 'TV', accessoryInformation: {},
    serviceCharacteristics: [
      { uuid: Characteristic.Active, value: 1 },
      { uuid: Characteristic.ActiveIdentifier, value: active, setValue },
    ],
  };
  const tv = new Television({ services: inputs, config: {} } as any);
  const sync: any = tv.sync(service);
  const run = (command: string, params: any) => tv
    .execute(service, { devices: [], execution: [{ command: `action.devices.commands.${command}`, params }] } as any);
  return { tv, service, sync, setValue, run };
}

describe('television apps', () => {
  const inputs = [input('HDMI 1', 1, HDMI), input('Netflix', 2, APPLICATION), input('Hidden App', 3, APPLICATION, 1)];

  it('offers visible app inputs as apps, and keeps them as inputs', () => {
    const { sync } = setup(inputs);
    expect(sync.traits).toContain('action.devices.traits.AppSelector');
    expect(sync.attributes.availableApplications).toEqual([{ key: 'Netflix', names: [{ lang: 'en', name_synonym: ['Netflix'] }] }]);
    expect(sync.attributes.availableInputs.map(x => x.key)).toEqual(['HDMI 1', 'Netflix']);
  });

  it('does not offer apps for a TV that has none', () => {
    const { sync, tv, service } = setup([input('HDMI 1', 1, HDMI)]);
    expect(sync.traits).not.toContain('action.devices.traits.AppSelector');
    expect(sync.attributes).not.toHaveProperty('availableApplications');
    expect(tv.query(service)).not.toHaveProperty('currentApplication');
  });

  it('reports the app in use, or an empty one', () => {
    const app = setup(inputs, 2);
    expect(app.tv.query(app.service)).toMatchObject({ currentApplication: 'Netflix', currentInput: 'Netflix' });
    const hdmi = setup(inputs, 1);
    expect(hdmi.tv.query(hdmi.service)).toMatchObject({ currentApplication: '', currentInput: 'HDMI 1' });
  });

  it.each([{ newApplication: 'Netflix' }, { newApplicationName: 'netflix' }])('opens an app with %o', async (params) => {
    const { run, setValue } = setup(inputs);
    expect(await run('appSelect', params)).toMatchObject({ status: 'SUCCESS', states: { currentApplication: 'Netflix' } });
    expect(setValue).toHaveBeenCalledWith(2);
  });

  it.each([{ newApplication: 'Hulu' }, { newApplicationName: 'Hulu' }, {}])('refuses an unknown app with %o', async (params) => {
    const { run, setValue } = setup(inputs);
    expect(await run('appSelect', params)).toMatchObject({ status: 'ERROR', errorCode: 'noAvailableApp' });
    expect(setValue).not.toHaveBeenCalled();
  });

  it.each(['appInstall', 'appSearch'])('says %s is not supported', async (command) => {
    const { run } = setup(inputs);
    expect(await run(command, { newApplication: 'Netflix' })).toMatchObject({ status: 'ERROR', errorCode: 'functionNotSupported' });
  });
});
