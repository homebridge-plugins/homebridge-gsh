import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands } from 'actions-on-google';
import type { Camera } from './camera.js';
import { Characteristic } from '../hap-types.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

/**
 * Doorbell - https://developers.home.google.com/cloud-to-cloud/guides/doorbell
 *
 * Exposed as action.devices.types.DOORBELL with the ObjectDetection trait. Doorbell
 * presses are delivered to Google as notifications rather than state, so there is no
 * queryable state beyond online.
 *
 * With cameras turned on, a doorbell whose accessory has a camera also carries CameraStream, so Google shows its
 * video on the doorbell itself; the camera is then not a device of its own.
 */
export class Doorbell extends ghToHap implements ghToHap_t {
  constructor(private hap?: { types?: Record<string, unknown> }) {
    super();
  }

  /** The camera type, when cameras are turned on and this doorbell's accessory has one */
  private camera(service: ServiceType): Camera | undefined {
    const camera = this.hap?.types?.CameraRTPStreamManagement as Camera | undefined;
    return camera?.streamForDoorbell?.(service)
      ? camera
      : undefined;
  }

  sync(service: ServiceType) {
    this.lastValues[service.uniqueId] = this.otherValues(service);
    const hasCamera = !!this.camera(service);
    return this.createSyncData(service, {
      type: 'action.devices.types.DOORBELL',
      traits: [
        'action.devices.traits.ObjectDetection',
        ...(hasCamera ? ['action.devices.traits.CameraStream'] : []),
      ],
      ...(hasCamera
        ? {
          attributes: {
            cameraStreamSupportedProtocols: ['webrtc'],
            cameraStreamNeedAuthToken: true,
            cameraStreamNeedDrmEncryption: false,
          },
        }
        : {}),
      notificationSupportedByAgent: true,
    });
  }

  query(service: ServiceType) {
    return {
      online: true,
    } as any;
  }

  /**
   * HAP raises an event for every 'ev' characteristic on the service, including optional ones
   * such as Volume or Mute. Only treat the event as a press when none of the other
   * characteristic values changed since the last event.
   */
  private lastValues: Record<string, string> = {};

  isPress(service: ServiceType): boolean {
    const otherValues = this.otherValues(service);
    const previous = this.lastValues[service.uniqueId];
    this.lastValues[service.uniqueId] = otherValues;
    return previous === undefined || previous === otherValues;
  }

  private otherValues(service: ServiceType) {
    return JSON.stringify(service.serviceCharacteristics
      .filter(x => x.uuid !== Characteristic.ProgrammableSwitchEvent)
      .map(x => [x.uuid, x.value]));
  }

  /**
   * Build the ObjectDetection notification for a doorbell press
   */
  notification(service: ServiceType, detectionTimestamp = Date.now()) {
    return {
      [service.uniqueId]: {
        ObjectDetection: {
          objects: {
            unclassified: 1,
          },
          priority: 0,
          detectionTimestamp,
        },
      },
    };
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (!command.execution.length) {
      return { ids: [service.uniqueId], status: 'ERROR', debugString: 'missing command' };
    }
    const camera = this.camera(service);
    if (camera && command.execution[0].command === 'action.devices.commands.GetCameraStream') {
      return camera.execute(service, command);
    }
    return { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${command.execution[0].command}` };
  }
}
