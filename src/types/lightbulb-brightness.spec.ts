import { describe, expect, it, vi } from 'vitest';
import { Characteristic } from '../hap-types';
import { Lightbulb } from './lightbulb';

describe('the brightness command as Google sends it, without an on value', () => {
  async function run(brightness: number) {
    const on = { uuid: Characteristic.On, setValue: vi.fn() };
    const level = { uuid: Characteristic.Brightness, setValue: vi.fn() };
    const response = await new Lightbulb().execute({ uniqueId: 'a', serviceCharacteristics: [on, level] } as any, {
      devices: [{ id: 'a' }], execution: [{ command: 'action.devices.commands.BrightnessAbsolute', params: { brightness } }],
    } as any);
    expect(response).toEqual({ ids: ['a'], status: 'SUCCESS' });
    return { on: on.setValue.mock.calls, level: level.setValue.mock.calls };
  }

  it('turns the light on at that level', async () => {
    expect(await run(64)).toEqual({ on: [[true]], level: [[64]] });
  });

  it('turns the light off at 0, and keeps its level', async () => {
    expect(await run(0)).toEqual({ on: [[false]], level: [] });
  });
});
