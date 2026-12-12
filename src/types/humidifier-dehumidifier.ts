import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands, SmartHomeV1SyncDevices } from 'actions-on-google';
import { Characteristic } from '../hap-types.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

export class HumidifierDehumidifier extends ghToHap implements ghToHap_t {
  sync(service: ServiceType): SmartHomeV1SyncDevices {
    const targetModeChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.TargetHumidifierDehumidifierState);
    const hasHumThresh = Boolean(
      service.serviceCharacteristics.find(x => x.uuid === Characteristic.RelativeHumidityHumidifierThreshold),
    );
    const type = Number(targetModeChar?.value) === 2 && !hasHumThresh
      ? 'action.devices.types.DEHUMIDIFIER'
      : 'action.devices.types.HUMIDIFIER';

    const traits = [
      'action.devices.traits.OnOff',
      'action.devices.traits.HumiditySetting',
    ];
    const attributes: Record<string, any> = {
      humiditySetpointRange: {
        minPercent: 0,
        maxPercent: 100,
      },
    };

    if (service.serviceCharacteristics.find(x => x.uuid === Characteristic.RotationSpeed)) {
      traits.push('action.devices.traits.FanSpeed');
      attributes.supportsFanSpeedPercent = true;
    }

    return this.createSyncData(service, {
      type,
      traits,
      attributes,
    });
  }

  query(service: ServiceType) {
    const active = Boolean(Number(service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active)?.value));
    const ambient = service.serviceCharacteristics.find(x => x.uuid === Characteristic.CurrentRelativeHumidity)?.value;
    const humThresh = service.serviceCharacteristics.find(x => x.uuid === Characteristic.RelativeHumidityHumidifierThreshold)?.value;
    const dehumThresh = service.serviceCharacteristics.find(x => x.uuid === Characteristic.RelativeHumidityDehumidifierThreshold)?.value;
    const targetMode = Number(
      service.serviceCharacteristics.find(x => x.uuid === Characteristic.TargetHumidifierDehumidifierState)?.value ?? 1,
    );
    const setpoint = targetMode === 2 ? (dehumThresh ?? humThresh ?? 50) : (humThresh ?? dehumThresh ?? 50);

    const response: Record<string, any> = {
      on: active,
      online: true,
      humiditySetpointPercent: Math.round(Number(setpoint) || 50),
    };
    if (ambient !== undefined) {
      response.humidityAmbientPercent = Math.round(Number(ambient));
    }
    const speedChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.RotationSpeed);
    if (speedChar) {
      response.currentFanSpeedPercent = Number(speedChar.value) || 0;
    }

    return response as any;
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (!command.execution.length) {
      return { ids: [service.uniqueId], status: 'ERROR', debugString: 'missing command' };
    }
    switch (command.execution[0].command) {
      case ('action.devices.commands.OnOff'): {
        const activeChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active);
        await activeChar?.setValue(command.execution[0].params.on ? 1 : 0);
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      case ('action.devices.commands.SetHumidity'): {
        const pct = Math.max(0, Math.min(100, Math.round(Number(command.execution[0].params.humidity) || 50)));
        const targetMode = Number(
          service.serviceCharacteristics.find(x => x.uuid === Characteristic.TargetHumidifierDehumidifierState)?.value ?? 1,
        );
        const humChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.RelativeHumidityHumidifierThreshold);
        const dehumChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.RelativeHumidityDehumidifierThreshold);
        const chosen = targetMode === 2 ? (dehumChar || humChar) : (humChar || dehumChar);
        if (!chosen) {
          return { ids: [service.uniqueId], status: 'ERROR', debugString: 'Humidity threshold characteristic not found' };
        }
        await chosen.setValue(pct);
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      case ('action.devices.commands.SetFanSpeed'): {
        const speedChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.RotationSpeed);
        if (!speedChar) {
          return { ids: [service.uniqueId], status: 'ERROR', debugString: 'RotationSpeed characteristic not found' };
        }
        await speedChar.setValue(Number(command.execution[0].params.fanSpeedPercent ?? 100));
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      default: {
        return { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${command.execution[0].command}` };
      }
    }
  }
}
