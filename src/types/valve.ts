import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands, SmartHomeV1SyncDevices } from 'actions-on-google';
import { Characteristic } from '../hap-types.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

export class Valve extends ghToHap implements ghToHap_t {
  sync(service: ServiceType): SmartHomeV1SyncDevices {
    const valveType = Number(service.serviceCharacteristics.find(x => x.uuid === Characteristic.ValveType)?.value ?? 0);
    let type = 'action.devices.types.VALVE';
    if (valveType === 1) {
      type = 'action.devices.types.SPRINKLER';
    } else if (valveType === 2) {
      type = 'action.devices.types.SHOWER';
    } else if (valveType === 3) {
      type = 'action.devices.types.FAUCET';
    }

    return this.createSyncData(service, {
      type,
      traits: [
        'action.devices.traits.OnOff',
        'action.devices.traits.StartStop',
      ],
    });
  }

  query(service: ServiceType) {
    const active = Boolean(Number(service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active)?.value));
    const inUseChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.InUse);
    const isRunning = inUseChar ? Boolean(Number(inUseChar.value)) : active;

    return {
      on: active,
      isRunning,
      online: true,
    } as any;
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (!command.execution.length) {
      return { ids: [service.uniqueId], status: 'ERROR', debugString: 'missing command' };
    }
    const activeChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active);
    switch (command.execution[0].command) {
      case ('action.devices.commands.OnOff'): {
        await activeChar?.setValue(command.execution[0].params.on ? 1 : 0);
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      case ('action.devices.commands.StartStop'): {
        await activeChar?.setValue(command.execution[0].params.start ? 1 : 0);
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      default: {
        return { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${command.execution[0].command}` };
      }
    }
  }
}
