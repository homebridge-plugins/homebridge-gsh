import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands, SmartHomeV1SyncDevices } from 'actions-on-google';
import { ServiceType } from '@homebridge/hap-client';
import { Hap } from '../hap.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

/**
 * Google device type: https://developers.home.google.com/cloud-to-cloud/guides/sensor
 */
export class Sensor extends ghToHap implements ghToHap_t {
  private syncResponse = {};

  constructor(
    private hap?: Hap,
  ) {
    super();
  }

  sync(service: ServiceType, primaryResponse?: SmartHomeV1SyncDevices): SmartHomeV1SyncDevices {
    const services = this.hap.services.filter(x => x.aid === service.aid && x.instance.username === service.instance.username) ?? [];
    if (!this.hap.secondaryServices[service.uniqueId] && !this.hap.primaryServices[service.uniqueId]) {
      const primaryService = services
        .filter(x => Object.keys(this.hap.types).includes(x.type))
        .filter(x => !this.hap.sensorServices.includes(x.type))
        // these are part of a TV, or not always a Google device
        .filter(x => !['InputSource', 'Speaker', 'SmartSpeaker'].includes(x.type))
        // a camera's secondary streams are not Google devices, so sensors can't be combined into them
        .filter(x => (this.hap.types[x.type] as any).isPrimaryStream?.(x) ?? true)?.[0]; // select first one.
      let primarySensor = undefined;

      Object.keys(this.hap.sensorTypes).forEach(sensor => {
        const sensors = services.filter(x => x.type === sensor);
        if (sensors.length > 1) { // multiple instances
          sensors.forEach(x => this.hap.log.warn(`Skipped to combine ${x.type} due to multiple service instances. ${x.serviceName}`));
          return;
        }
        const sensorService = sensors?.[0];
        if (sensorService) {
          if (sensorService.type === 'ContactSensor'
            && ['Door', 'GarageDoorOpener', 'Window', 'WindowCovering'].includes(primaryService?.type)) {
            this.hap.log.error(`Unable to combine ${sensorService.serviceName} due to conflicting traits. ${primaryService.serviceName}`);
            return;
          }
          if (primarySensor === undefined) {
            primarySensor = sensorService;
            this.hap.secondaryServices[primarySensor.uniqueId] = [];
            if (primaryService) {
              this.hap.primaryServices[primarySensor.uniqueId] = primaryService;
              const secondaries = this.hap.secondaryServices[primaryService.uniqueId] ??= []; // may have a TV's speaker
              if (!secondaries.some(x => x.uniqueId === primarySensor.uniqueId)) {
                secondaries.push(primarySensor);
              }
            }
          } else {
            this.hap.primaryServices[sensorService.uniqueId] = primarySensor;
            this.hap.secondaryServices[primarySensor.uniqueId].push(sensorService);
          }
        }
      });
      services  // initialize cache
        .filter(x => Object.keys(this.hap.sensorTypes).includes(x.type))
        .map(x => this.syncResponse[x.uniqueId] = undefined);
    }
    if (this.syncResponse[service.uniqueId]) {
      return this.syncResponse[service.uniqueId];
    } else {
      const response = this.hap.sensorTypes[service.type].sync(service, primaryResponse);
      if (!this.hap.primaryServices[service.uniqueId] || // root node of sensor hierarchy?
        !Object.keys(this.hap.sensorTypes).includes(this.hap.primaryServices[service.uniqueId].type)) {
        services // cache sync responses to reduce computational cost
          .filter(x => Object.keys(this.hap.sensorTypes).includes(x.type))
          .map(x => this.syncResponse[x.uniqueId] = response);
      }
      return response;
    }
  }

  query(service: ServiceType, primaryResponse?: SmartHomeV1SyncDevices) {
    const response = this.hap.sensorTypes[service.type].query(service, primaryResponse);

    return response;
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (!command.execution.length) {
      return { ids: [service.uniqueId], status: 'ERROR', debugString: 'missing command' };
    }
    return { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${command.execution[0].command}` };
  }
}
