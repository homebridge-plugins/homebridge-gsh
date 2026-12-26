import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands, SmartHomeV1SyncDevices } from 'actions-on-google';
import { Characteristic } from '../hap-types.js';
import { Hap } from '../hap.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

/**
 * Google device type: https://developers.home.google.com/cloud-to-cloud/guides/sensor
 */
export class TemperatureSensor extends ghToHap implements ghToHap_t {
  constructor(
    private hap: Hap,
  ) {
    super();
  }

  sync(service: ServiceType): SmartHomeV1SyncDevices {
    const temperature = service.serviceCharacteristics.find(x => x.uuid === Characteristic.CurrentTemperature);

    return this.createSyncData(service, {
      type: 'action.devices.types.SENSOR',
      traits: [
        'action.devices.traits.TemperatureControl',
      ],
      attributes: {
        queryOnlyTemperatureControl: true,
        // required by Google, even for a sensor that can't be set
        temperatureRange: {
          minThresholdCelsius: temperature?.minValue ?? -270,
          maxThresholdCelsius: temperature?.maxValue ?? 100,
        },
        temperatureUnitForUX: this.hap.config.forceFahrenheit ? 'F' : 'C',
      },
    });
  }

  query(service: ServiceType) {
    return {
      online: true,
      temperatureSetpointCelsius: service.serviceCharacteristics.find(x => x.uuid === Characteristic.CurrentTemperature)?.value,
      temperatureAmbientCelsius: service.serviceCharacteristics.find(x => x.uuid === Characteristic.CurrentTemperature)?.value,
    } as any;
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (!command.execution.length) {
      return { ids: [service.uniqueId], status: 'ERROR', debugString: 'missing command' };
    }
    return { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${command.execution[0].command}` };
  }
}
