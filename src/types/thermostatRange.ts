import { CharacteristicType, ServiceType } from '@homebridge/hap-client';

/**
 * The temperature range covered by the given characteristics, as the attribute Google uses to avoid asking for
 * temperatures the device can't reach. Empty when the device doesn't say what its limits are.
 *
 * Google only takes one range for all modes, and expects its lowest temperature to work in any of them. So it
 * starts at the lowest temperature that both heating and cooling reach, if there is one.
 */
export function thermostatTemperatureRange(service: ServiceType, uuids: string[]) {
  const limits = service.serviceCharacteristics
    .filter(x => uuids.includes(x.uuid) && typeof x.minValue === 'number' && typeof x.maxValue === 'number');

  if (!limits.length) {
    return {};
  }

  const highestMin = Math.max(...limits.map(x => x.minValue));
  const overlaps = highestMin < Math.min(...limits.map(x => x.maxValue));

  return {
    thermostatTemperatureRange: {
      minThresholdCelsius: overlaps ? highestMin : Math.min(...limits.map(x => x.minValue)),
      maxThresholdCelsius: Math.max(...limits.map(x => x.maxValue)),
    },
  };
}

/**
 * Whether the device can be set to this temperature. A device that doesn't say what its limits are gets the benefit of the doubt.
 */
export function acceptsTemperature(characteristic: CharacteristicType | undefined, temperature: number): boolean {
  return !!characteristic
    && !(typeof characteristic.minValue === 'number' && temperature < characteristic.minValue)
    && !(typeof characteristic.maxValue === 'number' && temperature > characteristic.maxValue);
}
