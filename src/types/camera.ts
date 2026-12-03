import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands } from 'actions-on-google';
import { SERVER_ADDRESS } from '../settings.js';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

/**
 * Camera - https://developers.home.google.com/cloud-to-cloud/traits/camerastream
 *
 * SPIKE: exposes a HomeKit camera (CameraRTPStreamManagement) as action.devices.types.CAMERA with
 * WebRTC CameraStream. Signaling goes to the existing cloud /gsh endpoint (no cloud change): Google
 * authenticates with the account-linking token and the cloud relays it over the websocket.
 */
export class Camera extends ghToHap implements ghToHap_t {
  iceServers: { urls: string | string[]; username?: string; credential?: string }[] = [
    { urls: 'stun:stun.l.google.com:19302' },
  ];

  constructor(private hap?: { config?: { betaServer?: boolean }; services?: ServiceType[] }) {
    super();
  }

  /**
   * A HomeKit camera has one CameraRTPStreamManagement service per stream profile (UniFi Protect exposes ~10).
   * Expose only the first (lowest iid) per accessory, so each camera is one Google device.
   */
  isPrimaryStream(service: ServiceType): boolean {
    const siblings = (this.hap?.services || []).filter(x => x.type === service.type
      && x.aid === service.aid && x.instance?.username === service.instance?.username);
    return !siblings.some(x => x.iid < service.iid);
  }

  sync(service: ServiceType) {
    if (!this.isPrimaryStream(service)) {
      return undefined;
    }
    return this.createSyncData(service, {
      type: 'action.devices.types.CAMERA',
      traits: [
        'action.devices.traits.CameraStream',
      ],
      attributes: {
        cameraStreamSupportedProtocols: ['webrtc'],
        cameraStreamNeedAuthToken: true,
        cameraStreamNeedDrmEncryption: false,
      },
    });
  }

  query(service: ServiceType) {
    // only the primary stream is a Google device; reporting the others would make Home Graph reject the state report
    if (!this.isPrimaryStream(service)) {
      return undefined;
    }
    // online only: this also feeds report state, where QUERY-only fields such as status are rejected (400)
    return {
      online: true,
    } as any;
  }

  async execute(service: ServiceType, command: SmartHomeV1ExecuteRequestCommands): Promise<SmartHomeV1ExecuteResponseCommands> {
    if (command.execution[0].command !== 'action.devices.commands.GetCameraStream') {
      return { ids: [service.uniqueId], status: 'ERROR', errorCode: 'functionNotSupported' } as any;
    }
    return {
      ids: [service.uniqueId],
      status: 'SUCCESS',
      states: {
        online: true,
        cameraStreamProtocol: 'webrtc',
        cameraStreamIceServers: JSON.stringify(this.iceServers),
        cameraStreamSignalingUrl: `https://${this.hap?.config?.betaServer ? SERVER_ADDRESS.beta : SERVER_ADDRESS.prod}/gsh`,
      },
    } as any;
  }
}
