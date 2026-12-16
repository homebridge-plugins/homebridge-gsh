/* eslint-disable max-len */

import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands } from 'actions-on-google';
import { Characteristic } from '../hap-types.js';
import { Hap } from '../hap.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';
import { acceptsTemperature, thermostatTemperatureRange } from './thermostatRange.js';

/**
 * Google device type: https://developers.home.google.com/cloud-to-cloud/guides/acunit
 * Google device type: https://developers.home.google.com/cloud-to-cloud/guides/thermostat
 */
export class HeaterCooler extends ghToHap implements ghToHap_t {
  constructor(
    private hap: Hap,
  ) {
    super();
  }

  sync(service: ServiceType) {
    const availableThermostatModes = ['off', 'heat', 'cool'];

    if (service.serviceCharacteristics.find(x => x.uuid === Characteristic.CoolingThresholdTemperature)
      && service.serviceCharacteristics.find(x => x.uuid === Characteristic.HeatingThresholdTemperature)) {
      availableThermostatModes.push('heatcool');
    } else {
      availableThermostatModes.push('auto');
    }

    const traits = [
      'action.devices.traits.TemperatureSetting',
      // 'action.devices.traits.OnOff',
    ];

    const attributes: any = {
      availableThermostatModes,
      thermostatTemperatureUnit: this.hap.config.forceFahrenheit
        ? 'F'
        : service.serviceCharacteristics.find(x => x.uuid === Characteristic.TemperatureDisplayUnits)?.value ? 'F' : 'C',
      ...thermostatTemperatureRange(service, [Characteristic.CoolingThresholdTemperature, Characteristic.HeatingThresholdTemperature]),
      // commandOnlyOnOff: false,
      // queryOnlyOnOff: false,
    };

    const type = this.hap.config.showHeaterCoolerAsACUnit ? 'action.devices.types.AC_UNIT' : 'action.devices.types.THERMOSTAT';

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
    const targetHeatingCoolingState: number = Number(service.serviceCharacteristics.find(x => x.uuid === Characteristic.TargetHeaterCoolerState).value);
    const activeState = service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active).value;
    const thermostatMode = activeState ? ['auto', 'heat', 'cool'][targetHeatingCoolingState] : 'off';

    const response = {
      online: true,
      // on: !!activeState,
      thermostatMode,
      activeThermostatMode: thermostatMode,
      thermostatTemperatureAmbient: service.serviceCharacteristics.find(x => x.uuid === Characteristic.CurrentTemperature).value,
    } as any;

    // check if device reports CurrentRelativeHumidity
    const currentRelativeHumidity = service.serviceCharacteristics.find(x => x.uuid === Characteristic.CurrentRelativeHumidity);
    if (currentRelativeHumidity) {
      response.thermostatHumidityAmbient = currentRelativeHumidity.value;
    }

    // check if device reports CoolingThresholdTemperature and HeatingThresholdTemperature
    if (service.serviceCharacteristics.find(x => x.uuid === Characteristic.CoolingThresholdTemperature)
      && service.serviceCharacteristics.find(x => x.uuid === Characteristic.HeatingThresholdTemperature)) {
      if (response.thermostatMode === 'heat') {
        response.thermostatTemperatureSetpoint = service.serviceCharacteristics.find(x => x.uuid === Characteristic.HeatingThresholdTemperature).value;
      } else if (response.thermostatMode === 'cool') {
        response.thermostatTemperatureSetpoint = service.serviceCharacteristics.find(x => x.uuid === Characteristic.CoolingThresholdTemperature).value;
      } else if (response.thermostatMode === 'auto') {
        response.thermostatMode = 'heatcool';
        response.thermostatTemperatureSetpointLow = service.serviceCharacteristics.find(x => x.uuid === Characteristic.HeatingThresholdTemperature).value;
        response.thermostatTemperatureSetpointHigh = service.serviceCharacteristics.find(x => x.uuid === Characteristic.CoolingThresholdTemperature).value;
      } else {
        // Google requires a setpoint even when the device is off
        response.thermostatTemperatureSetpoint = service.serviceCharacteristics.find(x => x.uuid === (
          targetHeatingCoolingState === 1 ? Characteristic.HeatingThresholdTemperature : Characteristic.CoolingThresholdTemperature
        )).value;
      }
    }

    if (service.serviceCharacteristics.find(x => x.uuid === Characteristic.RotationSpeed)) {
      response.currentFanSpeedPercent = service.serviceCharacteristics.find(x => x.uuid === Characteristic.RotationSpeed).value;
    }

    return response;
  }

  private outOfRange(service: ServiceType, temperature: number | string): SmartHomeV1ExecuteResponseCommands {
    return { ids: [service.uniqueId], status: 'ERROR', errorCode: 'valueOutOfRange', debugString: `temperature out of range ${temperature}` };
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (!command.execution.length) {
      return { ids: [service.uniqueId], status: 'ERROR', debugString: 'missing command' };
    }

    switch (command.execution[0].command) {
      case ('action.devices.commands.ThermostatSetMode'): {
        const mode = {
          auto: 0,
          heat: 1,
          cool: 2,
          heatcool: 0,
        };

        if (command.execution[0].params.thermostatMode === 'off') {
          await service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active).setValue(0);
        } else {
          await service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active).setValue(1);

          await service.serviceCharacteristics.find(x => x.uuid === Characteristic.TargetHeaterCoolerState).setValue(mode[command.execution[0].params.thermostatMode]);
        }
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      case ('action.devices.commands.ThermostatTemperatureSetpoint'): {
        const temperature = command.execution[0].params.thermostatTemperatureSetpoint;
        const cooling = service.serviceCharacteristics.find(x => x.uuid === Characteristic.CoolingThresholdTemperature);
        const heating = service.serviceCharacteristics.find(x => x.uuid === Characteristic.HeatingThresholdTemperature);
        const isHeating = service.serviceCharacteristics.find(x => x.uuid === Characteristic.TargetHeaterCoolerState)?.value === 1;

        // the temperature has to suit the mode in use, a device without that mode's setting uses its other one
        const inUse = isHeating ? heating ?? cooling : cooling ?? heating;
        if (!acceptsTemperature(inUse, temperature)) {
          return this.outOfRange(service, temperature);
        }
        for (const threshold of [cooling, heating]) {
          if (acceptsTemperature(threshold, temperature)) {
            await threshold.setValue(temperature);
          }
        }
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      case ('action.devices.commands.ThermostatTemperatureSetRange'): {
        const { thermostatTemperatureSetpointHigh: high, thermostatTemperatureSetpointLow: low } = command.execution[0].params;
        const cooling = service.serviceCharacteristics.find(x => x.uuid === Characteristic.CoolingThresholdTemperature);
        const heating = service.serviceCharacteristics.find(x => x.uuid === Characteristic.HeatingThresholdTemperature);
        if (!acceptsTemperature(cooling, high) || !acceptsTemperature(heating, low)) {
          return this.outOfRange(service, `${low} - ${high}`);
        }
        await cooling.setValue(high);
        await heating.setValue(low);
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      case ('action.devices.commands.SetFanSpeed'): {

        if (!service.serviceCharacteristics.find(x => x.uuid === Characteristic.RotationSpeed)) {
          return { ids: [service.uniqueId], status: 'ERROR', debugString: 'fan speed not supported' };
        }
        await service.serviceCharacteristics.find(x => x.uuid === Characteristic.RotationSpeed).setValue(command.execution[0].params.fanSpeedPercent);
        return { ids: [service.uniqueId], status: 'SUCCESS' };
      }
      // case ('action.devices.commands.OnOff'): {

      //   await service.serviceCharacteristics.find(x => x.uuid === Characteristic.Active).setValue(command.execution[0].params.on ? 1 : 0);
      //   return { ids: [service.uniqueId], status: 'SUCCESS' };
      // }
      default: { return { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${command.execution[0].command}` }; }
    }
  }
}
