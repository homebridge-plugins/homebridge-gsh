import { ServiceType } from '@homebridge/hap-client';

/**
 * The widest temperature range covered by the given characteristics, as the attribute Google uses to avoid
 * asking for temperatures the device can't reach. Empty when the device doesn't say what its limits are.
 */
export function thermostatTemperatureRange(service: ServiceType, uuids: string[]) {
  const limits = service.serviceCharacteristics
    .filter(x => uuids.includes(x.uuid) && typeof x.minValue === 'number' && typeof x.maxValue === 'number');

  if (!limits.length) {
    return {};
  }

  return {
    thermostatTemperatureRange: {
      minThresholdCelsius: Math.min(...limits.map(x => x.minValue)),
      maxThresholdCelsius: Math.max(...limits.map(x => x.maxValue)),
    },
  };
}
