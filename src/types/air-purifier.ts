import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands, SmartHomeV1SyncDevices } from 'actions-on-google';
import { Characteristic } from '../hap-types.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

export class AirPurifier extends ghToHap implements ghToHap_t {
  sync(service: ServiceType): SmartHomeV1SyncDevices {
    const traits = [
      'action.devices.traits.OnOff',
    ];
    const attributes: Record<string, any> = {};

    if (service.serviceCharacteristics.find(x => x.uuid === Characteristic.RotationSpeed)) {
      traits.push('action.devices.traits.FanSpeed');
      attributes.supportsFanSpeedPercent = true;
    }

    const availableToggles: Array<{ name: string; name_values: Array<{ name_synonym: string[]; lang: string }> }> = [];
    if (service.serviceCharacteristics.find(x => x.uuid === Characteristic.TargetAirPurifierState)) {
      availableToggles.push({
        name: 'auto',
        name_values: [{ name_synonym: ['auto', 'automatic', 'auto mode'], lang: 'en' }],
      });
    }
    if (service.serviceCharacteristics.find(x => x.uuid === Characteristic.SwingMode)) {
      availableToggles.push({
        name: 'oscillation',
        name_values: [{ name_synonym: ['oscillation', 'swing', 'rotate'], lang: 'en' }],
      });
    }
    if (availableToggles.length) {
      traits.push('action.devices.traits.Toggles');
      attributes.availableToggles = availableToggles;
    }

    return this.createSyncData(service, {
      type: 'action.devices.types.AIRPURIFIER',
      traits,
      attributes,
    });
  }

  query(service: ServiceType) {
    const activeChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active);
    const response: Record<string, any> = {
      on: Boolean(Number(activeChar?.value)),
      online: true,
    };

    const speedChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.RotationSpeed);
    if (speedChar) {
      response.currentFanSpeedPercent = Number(speedChar.value) || 0;
    }

    const toggles: Record<string, boolean> = {};
    const targetModeChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.TargetAirPurifierState);
    if (targetModeChar) {
      toggles.auto = Number(targetModeChar.value) === 1;
    }
    const swingChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.SwingMode);
    if (swingChar) {
      toggles.oscillation = Number(swingChar.value) === 1;
    }
    if (Object.keys(toggles).length) {
      response.currentToggleSettings = toggles;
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
      case ('action.devices.commands.SetFanSpeed'): {
        const speedChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.RotationSpeed);
        const activeChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active);
        if (!speedChar) {
          return { ids: [service.uniqueId], status: 'ERROR', debugString: 'RotationSpeed characteristic not found' };
        }
        const pct = Number(command.execution[0].params.fanSpeedPercent ?? 100);
        if (pct > 0 && activeChar) {
          await activeChar.setValue(1);
        }
        await speedChar.setValue(pct);
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      case ('action.devices.commands.SetToggles'): {
        const settings = command.execution[0].params.updateToggleSettings || {};
        if (settings.auto !== undefined) {
          const targetModeChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.TargetAirPurifierState);
          await targetModeChar?.setValue(settings.auto ? 1 : 0);
        }
        if (settings.oscillation !== undefined) {
          const swingChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.SwingMode);
          await swingChar?.setValue(settings.oscillation ? 1 : 0);
        }
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      default: {
        return { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${command.execution[0].command}` };
      }
    }
  }
}
