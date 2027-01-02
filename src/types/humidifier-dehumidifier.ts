import { CharacteristicType, ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands } from 'actions-on-google';
import { Characteristic } from '../hap-types.js';
import { Fanv2 } from './fan.js';

// Characteristic.TargetHumidifierDehumidifierState.DEHUMIDIFIER
const DEHUMIDIFY = 2;

/**
 * A humidifier or dehumidifier is switched on and off, and has speeds, like a Fan v2.
 * Google device types: https://developers.home.google.com/cloud-to-cloud/guides/humidifier
 * and https://developers.home.google.com/cloud-to-cloud/guides/dehumidifier
 */
export class HumidifierDehumidifier extends Fanv2 {
  private find(service: ServiceType, uuid: string): CharacteristicType | undefined {
    return service.serviceCharacteristics.find(x => x.uuid === uuid);
  }

  private thresholds(service: ServiceType) {
    return {
      humidify: this.find(service, Characteristic.RelativeHumidityHumidifierThreshold),
      dehumidify: this.find(service, Characteristic.RelativeHumidityDehumidifierThreshold),
    };
  }

  private isDehumidifying(service: ServiceType): boolean {
    return Number(this.find(service, Characteristic.TargetHumidifierDehumidifierState)?.value) === DEHUMIDIFY;
  }

  /** The target humidity. Google has one, HomeKit has one for each thing the device can do. */
  private setpoint(service: ServiceType): CharacteristicType | undefined {
    const { humidify, dehumidify } = this.thresholds(service);
    return this.isDehumidifying(service) ? dehumidify ?? humidify : humidify ?? dehumidify;
  }

  sync(service: ServiceType) {
    const response: any = super.sync(service);
    const { humidify, dehumidify } = this.thresholds(service);
    const setpoint = this.setpoint(service);
    // a device that can do both is a humidifier, unless it has no way to tell and is dehumidifying now
    const isDehumidifier = !humidify && (!!dehumidify || this.isDehumidifying(service));
    return {
      ...response,
      type: isDehumidifier ? 'action.devices.types.DEHUMIDIFIER' : 'action.devices.types.HUMIDIFIER',
      traits: [...response.traits, 'action.devices.traits.HumiditySetting'],
      attributes: {
        ...response.attributes,
        ...(setpoint
          ? { humiditySetpointRange: { minPercent: setpoint.minValue ?? 0, maxPercent: setpoint.maxValue ?? 100 } }
          : { queryOnlyHumiditySetting: true }),
      },
    };
  }

  query(service: ServiceType) {
    const response = super.query(service);
    const setpoint = this.setpoint(service)?.value;
    if (setpoint !== undefined && setpoint !== null) {
      response.humiditySetpointPercent = Math.round(Number(setpoint));
    }
    const ambient = this.find(service, Characteristic.CurrentRelativeHumidity)?.value;
    if (ambient !== undefined && ambient !== null) {
      response.humidityAmbientPercent = Math.round(Number(ambient));
    }
    return response;
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (command.execution[0]?.command !== 'action.devices.commands.SetHumidity') {
      return super.execute(service, command);
    }
    const humidity = command.execution[0].params?.humidity;
    const setpoint = this.setpoint(service);
    if (!setpoint) {
      return { ids: [service.uniqueId], status: 'ERROR', errorCode: 'functionNotSupported', debugString: 'no target humidity' };
    }
    if (typeof humidity !== 'number' || humidity < (setpoint.minValue ?? 0) || humidity > (setpoint.maxValue ?? 100)) {
      return { ids: [service.uniqueId], status: 'ERROR', errorCode: 'valueOutOfRange', debugString: `humidity ${humidity} is out of range` };
    }
    await setpoint.setValue(humidity);
    return { ids: [service.uniqueId], status: 'SUCCESS' };
  }
}
