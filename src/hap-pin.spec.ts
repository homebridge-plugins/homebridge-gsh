import { describe, expect, it, vi } from 'vitest';
import { Hap } from './hap';
import { Door } from './types/door';
import { GarageDoorOpener } from './types/garage-door-opener';
import { Window } from './types/window';

// execute() is called on a stand-in rather than a Hap that would start discovery
async function send(Type: any, config: any, openPercent: number, pin?: string) {
  const type = new Type({ config });
  type.execute = vi.fn(async () => ({ ids: ['a'], status: 'SUCCESS' }));
  const self = {
    config,
    services: [{ uniqueId: 'a', type: 'T', serviceName: 'Test' }],
    types: { T: type },
    log: { debug: () => {}, info: () => {}, error: () => {} },
    withExecuteStates: (_service, result) => result,
  };
  const execution = [{ command: 'action.devices.commands.OpenClose', params: { openPercent }, ...(pin ? { challenge: { pin } } : {}) }];
  const [result] = await Hap.prototype.execute.call(self, [{ devices: [{ id: 'a' }], execution }]);
  expect(type.execute).toHaveBeenCalledTimes(result.status === 'SUCCESS' ? 1 : 0);
  return result.errorCode ?? result.status;
}

describe('pin for opening and closing', () => {
  const off = { twoFactorAuthPin: '1234' };
  const on = { ...off, requirePinForOpenClose: true };

  it.each([[Door, 100], [Door, 0], [Window, 100], [Window, 0], [GarageDoorOpener, 0]])('%o to %i only asks when the setting is on', async (Type, percent) => {
    expect(await send(Type, off, percent)).toBe('SUCCESS');
    expect(await send(Type, on, percent)).toBe('challengeNeeded');
    expect(await send(Type, on, percent, '9999')).toBe('challengeNeeded');
    expect(await send(Type, on, percent, '1234')).toBe('SUCCESS');
  });

  it('always asks to open a garage door', async () => {
    expect(await send(GarageDoorOpener, off, 100)).toBe('challengeNeeded');
  });

  it('works without a pin when none has been set', async () => {
    expect(await send(Door, { requirePinForOpenClose: true }, 100)).toBe('SUCCESS');
  });
});
