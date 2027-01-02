import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands } from 'actions-on-google';
import { Characteristic } from '../hap-types.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

/**
 * Google device type: https://developers.home.google.com/cloud-to-cloud/guides/sensor
 */
export class MotionSensor extends ghToHap implements ghToHap_t {
  sync(service: ServiceType) {
    return this.createSyncData(service, {
      type: 'action.devices.types.SENSOR',
      traits: [
        'action.devices.traits.OccupancySensing',
      ],
      attributes: {
        occupancySensorConfiguration: [{
          occupancySensorType: 'PHYSICAL_CONTACT',
        }],
      },
    });
  }

  query(service: ServiceType) {
    const value = service.serviceCharacteristics.find(x => x.uuid === Characteristic.MotionDetected)?.value;
    if (value === undefined || value === null) {
      return { online: false } as any; // not measured yet: never make up a motion state
    }

    return {
      online: true,
      occupancy: value ? 'OCCUPIED' : 'UNOCCUPIED',
    } as any;
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (!command.execution.length) {
      return { ids: [service.uniqueId], status: 'ERROR', debugString: 'missing command' };
    }
    return { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${command.execution[0].command}` };
  }
}
