import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands } from 'actions-on-google';
import { Characteristic } from '../hap-types.js';
import { Fanv2 } from './fan.js';

const TOGGLES = [
  { name: 'auto', characteristic: Characteristic.TargetAirPurifierState, synonyms: ['auto', 'automatic', 'auto mode'] },
  { name: 'oscillation', characteristic: Characteristic.SwingMode, synonyms: ['oscillation', 'swing', 'rotation'] },
];

/**
 * An air purifier is switched on and off, and has speeds, like a Fan v2.
 * Google device type: https://developers.home.google.com/cloud-to-cloud/guides/airpurifier
 */
export class AirPurifier extends Fanv2 {
  private toggles(service: ServiceType) {
    return TOGGLES
      .map(toggle => ({ ...toggle, target: service.serviceCharacteristics.find(x => x.uuid === toggle.characteristic) }))
      .filter(toggle => toggle.target);
  }

  sync(service: ServiceType) {
    const response: any = { ...super.sync(service), type: 'action.devices.types.AIRPURIFIER' };
    const toggles = this.toggles(service);
    if (toggles.length) {
      response.traits = [...response.traits, 'action.devices.traits.Toggles'];
      response.attributes = {
        ...response.attributes,
        availableToggles: toggles.map(({ name, synonyms }) => ({ name, name_values: [{ name_synonym: synonyms, lang: 'en' }] })),
      };
    }
    return response;
  }

  query(service: ServiceType) {
    const response = super.query(service);
    const toggles = this.toggles(service);
    if (toggles.length) {
      response.currentToggleSettings = Object.fromEntries(toggles.map(({ name, target }) => [name, !!target.value]));
    }
    return response;
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (command.execution[0]?.command !== 'action.devices.commands.SetToggles') {
      return super.execute(service, command);
    }
    const settings = command.execution[0].params?.updateToggleSettings ?? {};
    const changes = this.toggles(service).filter(({ name }) => settings[name] !== undefined);
    if (!changes.length) {
      return { ids: [service.uniqueId], status: 'ERROR', debugString: `unsupported toggles ${Object.keys(settings)}` };
    }
    for (const { name, target } of changes) {
      await target.setValue(settings[name] ? 1 : 0);
    }
    return { ids: [service.uniqueId], status: 'SUCCESS' };
  }
}
