/* eslint-disable max-len */

import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands, SmartHomeV1SyncDevices } from 'actions-on-google';
import { Characteristic } from '../hap-types.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

export class Lightbulb extends ghToHap implements ghToHap_t {
  private miredToKelvinInt(service: ServiceType, rawVal?: number): number {
    const cctChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.ColorTemperature);
    const min = Number(cctChar?.minValue ?? 140);
    const max = Number(cctChar?.maxValue ?? 500);
    const cur = Number(rawVal ?? cctChar?.value ?? min);
    const span = max > min ? (max - min) : 360;
    const inverted = (max - min) - (cur - min) + min;
    const kelvin = Math.round(2000 + (6000 - 2000) * ((inverted - min) / span));
    return Math.max(2000, Math.min(6000, Number.isFinite(kelvin) ? kelvin : 4000));
  }

  sync(service: ServiceType): SmartHomeV1SyncDevices {
    const attributes = {} as any;
    const traits = [
      'action.devices.traits.OnOff',
    ];

    if (service.serviceCharacteristics.find(x => x.uuid === Characteristic.Brightness)) {
      traits.push('action.devices.traits.Brightness');
    }

    const hasHue = Boolean(service.serviceCharacteristics.find(x => x.uuid === Characteristic.Hue));
    const hasCct = Boolean(service.serviceCharacteristics.find(x => x.uuid === Characteristic.ColorTemperature));

    if (hasHue || hasCct) {
      traits.push('action.devices.traits.ColorSetting');
    }
    if (hasHue) {
      attributes.colorModel = 'hsv';
    }
    if (hasCct) {
      attributes.colorTemperatureRange = {
        temperatureMinK: 2000,
        temperatureMaxK: 6000,
      };
      attributes.commandOnlyColorSetting = false;
    }

    return this.createSyncData(service, {
      type: 'action.devices.types.LIGHT',
      traits,
      attributes,
    });
  }

  query(service: ServiceType) {
    const onChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.On);
    const briChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.Brightness);
    const hueChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.Hue);
    const satChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.Saturation);
    const cctChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.ColorTemperature);

    const response = {
      on: Boolean(onChar?.value),
      online: true,
    } as any;

    if (briChar) {
      response.brightness = Math.max(0, Math.min(100, Math.round(Number(briChar.value ?? 100))));
    }

    if (cctChar && (!satChar || Number(satChar.value ?? 0) <= 5)) {
      response.color = {
        temperatureK: this.miredToKelvinInt(service),
      };
    } else if (hueChar) {
      response.color = {
        spectrumHsv: {
          hue: Number(hueChar.value ?? 0),
          saturation: Math.max(0, Math.min(1, Number(satChar?.value ?? 0) / 100)),
          value: 1,
        },
      };
    } else if (cctChar) {
      response.color = {
        temperatureK: this.miredToKelvinInt(service),
      };
    }

    return response;
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (!command.execution.length) {
      return { ids: [service.uniqueId], status: 'ERROR', debugString: 'missing command' };
    }
    const exec = command.execution[0];
    const params: any = exec.params || {};

    const onChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.On);
    const isAlreadyOn = Boolean(onChar?.value);

    switch (exec.command) {
      case ('action.devices.commands.OnOff'): {
        const nextOn = Boolean(params.on);
        await onChar?.setValue(nextOn);
        const states = { ...this.query(service), on: nextOn, online: true };
        return { ids: [service.uniqueId], status: 'SUCCESS', states };
      }
      case ('action.devices.commands.BrightnessAbsolute'): {
        const nextBri = Math.max(0, Math.min(100, Math.round(Number(params.brightness ?? 100))));
        const nextOn = params.on !== undefined ? Boolean(params.on) : nextBri > 0;
        const writes: Promise<any>[] = [];
        if (!nextOn || !isAlreadyOn) {
          writes.push(Promise.resolve(onChar?.setValue(nextOn)));
        }
        if (nextBri > 0) {
          writes.push(Promise.resolve(service.serviceCharacteristics.find(x => x.uuid === Characteristic.Brightness)?.setValue(nextBri)));
        }
        await Promise.all(writes);
        const states = { ...this.query(service), on: nextOn, brightness: nextBri, online: true };
        return { ids: [service.uniqueId], status: 'SUCCESS', states };
      }
      case ('action.devices.commands.ColorAbsolute'): {
        const spectrum = params.color?.spectrumHSV || params.color?.spectrumHsv;
        if (spectrum) {
          const nextHue = Math.max(0, Math.min(360, Math.round(Number(spectrum.hue ?? 0))));
          const nextSatPct = Math.max(0, Math.min(100, Math.round(Number(spectrum.saturation ?? 0) * 100)));
          const writes: Promise<any>[] = [
            Promise.resolve(service.serviceCharacteristics.find(x => x.uuid === Characteristic.Hue)?.setValue(nextHue)),
            Promise.resolve(service.serviceCharacteristics.find(x => x.uuid === Characteristic.Saturation)?.setValue(nextSatPct)),
          ];
          if (!isAlreadyOn) {
            writes.unshift(Promise.resolve(onChar?.setValue(true)));
          }
          await Promise.all(writes);
          const states = {
            ...this.query(service),
            on: true,
            online: true,
            color: {
              spectrumHsv: {
                hue: nextHue,
                saturation: nextSatPct / 100,
                value: Number(spectrum.value ?? 1),
              },
            },
          };
          return { ids: [service.uniqueId], status: 'SUCCESS', states };
        }
        if (params.color?.temperature) {
          const cctChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.ColorTemperature);
          const satChar = service.serviceCharacteristics.find(x => x.uuid === Characteristic.Saturation);
          const min = Number(cctChar?.minValue ?? 140);
          const max = Number(cctChar?.maxValue ?? 500);
          const clampedK = Math.max(2000, Math.min(6000, Math.round(Number(params.color.temperature))));
          const hbAccessoryValue = min + (max - min) * ((clampedK - 2000) / (6000 - 2000));
          const targetMired = Math.max(min, Math.min(max, Math.round((max - min) - (hbAccessoryValue - min) + min)));
          const writes: Promise<any>[] = [Promise.resolve(cctChar?.setValue(targetMired))];
          if (!isAlreadyOn) {
            writes.unshift(Promise.resolve(onChar?.setValue(true)));
          }
          await Promise.all(writes);
          if (satChar) {
            satChar.value = 0;
          }
          const states = {
            ...this.query(service),
            on: true,
            online: true,
            color: { temperatureK: clampedK },
          };
          return { ids: [service.uniqueId], status: 'SUCCESS', states };
        }
        return { ids: [service.uniqueId], status: 'ERROR', debugString: 'missing color payload' };
      }
      default: {
        return { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${exec.command}` };
      }
    }
  }
}
