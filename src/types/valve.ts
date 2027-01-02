import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands } from 'actions-on-google';
import { Characteristic } from '../hap-types.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

// Google types of the HomeKit valve types 1, 2 and 3. They start and stop; any other valve opens and closes.
const WATER_TYPES = {
  1: 'action.devices.types.SPRINKLER',
  2: 'action.devices.types.SHOWER',
  3: 'action.devices.types.FAUCET',
};

/**
 * Google device types: https://developers.home.google.com/cloud-to-cloud/guides/valve
 * and the sprinkler, shower and faucet guides
 */
export class Valve extends ghToHap implements ghToHap_t {
  private waterType(service: ServiceType): string | undefined {
    return WATER_TYPES[Number(service.serviceCharacteristics.find(x => x.uuid === Characteristic.ValveType)?.value)];
  }

  sync(service: ServiceType) {
    const waterType = this.waterType(service);
    if (waterType) {
      return this.createSyncData(service, {
        type: waterType,
        traits: [
          'action.devices.traits.StartStop',
        ],
        attributes: {
          pausable: false,
        },
      });
    }
    return this.createSyncData(service, {
      type: 'action.devices.types.VALVE',
      traits: [
        'action.devices.traits.OpenClose',
      ],
      attributes: {
        discreteOnlyOpenClose: true,
      },
    });
  }

  query(service: ServiceType) {
    // Active is the valve's setting. InUse follows it once water flows, which can take a while.
    const value = service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active)?.value;
    if (value === undefined || value === null) {
      return { online: false } as any; // not known yet: never make up a closed valve
    }
    return {
      online: true,
      ...(this.waterType(service) ? { isRunning: !!value } : { openPercent: value ? 100 : 0 }),
    } as any;
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (!command.execution.length) {
      return { ids: [service.uniqueId], status: 'ERROR', debugString: 'missing command' };
    }
    const { command: name, params } = command.execution[0];
    switch (name) {
      case ('action.devices.commands.StartStop'):
      case ('action.devices.commands.OpenClose'): {
        const open = name === 'action.devices.commands.StartStop' ? params.start : params.openPercent > 0;
        await service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active).setValue(open ? 1 : 0);
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      default: { return { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${name}` }; }
    }
  }
}
