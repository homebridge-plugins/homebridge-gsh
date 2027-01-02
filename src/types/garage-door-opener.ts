import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands, SmartHomeV1SyncDevices } from 'actions-on-google';
import { Characteristic } from '../hap-types.js';
import { Hap } from '../hap.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

/**
 * Google device type: https://developers.home.google.com/cloud-to-cloud/guides/garage
 */
export class GarageDoorOpener extends ghToHap implements ghToHap_t {
  public twoFactorRequired = true;

  constructor(
    private hap?: Hap,
  ) {
    super();
  }

  sync(service: ServiceType): SmartHomeV1SyncDevices {

    return this.createSyncData(service, {
      type: 'action.devices.types.GARAGE',
      traits: [
        'action.devices.traits.OpenClose',
      ],
      attributes: {
        // HomeKit garage doors can only be fully open or fully closed
        discreteOnlyOpenClose: true,
        // no openDirection: HomeKit only has one position, and Google expects a separate one for each direction listed
      },
    });
  }

  query(service: ServiceType) {
    const value = service.serviceCharacteristics.find(x => x.uuid === Characteristic.CurrentDoorState)?.value;
    if (value === undefined || value === null) {
      return { online: false } as any; // not measured yet: never make up a door state
    }

    /**
     * GSH impliments garrage door as an open percentage, while HomeKit impliments it as open/closed/opening/closing
     * To work around this we just set the values to something that works.
     */
    const currentDoorState: number = Number(value);
    // open, closed, opening, closing, stopped
    const openPercent = [100, 0, 50, 50, 50, 50][currentDoorState];

    return {
      online: true,
      openPercent,
    } as any;
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (!command.execution.length) {
      return { ids: [service.uniqueId], status: 'ERROR', debugString: 'missing command' };
    }

    switch (command.execution[0].command) {
      case ('action.devices.commands.OpenClose'): {
        await service.serviceCharacteristics.find(x => x.uuid === Characteristic.TargetDoorState).setValue(command.execution[0].params.openPercent ? 0 : 1);
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      default: { return { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${command.execution[0].command}` }; }
    }
  }

  is2faRequired(command: SmartHomeV1ExecuteRequestCommands): boolean {
    if (!command.execution.length) {
      return false;
    }

    switch (command.execution[0].command) {
      case ('action.devices.commands.OpenClose'): {
        // opening always needs the pin, closing only when that setting is on
        if (command.execution[0].params.openPercent > 0 || this.hap?.config.requirePinForOpenClose) {
          return true;
        }
      }
    }

    return false;
  }
}
