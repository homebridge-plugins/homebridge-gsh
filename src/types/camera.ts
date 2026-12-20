import { ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands } from 'actions-on-google';
import { ghToHap, ghToHap_t } from './ghToHapTypes.js';

export const CAMERA_STREAM_TYPE = 'CameraRTPStreamManagement';
/** An iOS 27 camera's stream service, in place of RTP Stream Management */
export const CAMERA_TIER_STREAM_TYPE = 'CameraMultiTierRTPStreamManagement';

/**
 * Camera - https://developers.home.google.com/cloud-to-cloud/traits/camerastream
 *
 * Exposes a HomeKit camera (CameraRTPStreamManagement, or an iOS 27 CameraMultiTierRTPStreamManagement) as
 * action.devices.types.CAMERA with WebRTC CameraStream. Signaling goes to the cloud /gsh endpoint: Google
 * authenticates with the short-lived camera token the cloud issued in GetCameraStream, and the cloud relays it
 * over the websocket.
 * Google device type: https://developers.home.google.com/cloud-to-cloud/guides/camera
 */
export class Camera extends ghToHap implements ghToHap_t {
  iceServers: { urls: string | string[]; username?: string; credential?: string }[] = [
    { urls: 'stun:stun.l.google.com:19302' },
  ];

  constructor(private hap?: { services?: ServiceType[] }) {
    super();
  }

  /**
   * A HomeKit camera has one CameraRTPStreamManagement service per stream profile (UniFi Protect exposes ~10).
   * An iOS 27 camera has CameraMultiTierRTPStreamManagement instead, one per video sensor.
   * Expose one service per accessory, so each camera is one Google device: the lowest-iid classic stream,
   * else (an iOS 27-only camera) the lowest-iid tier stream.
   */
  isPrimaryStream(service: ServiceType): boolean {
    const services = this.hap?.services || [];
    const sameAccessory = (x: ServiceType) => x.aid === service.aid && x.instance?.username === service.instance?.username;
    if (service.type === CAMERA_TIER_STREAM_TYPE
      && services.some(x => x.type === CAMERA_STREAM_TYPE && sameAccessory(x))) {
      return false;
    }
    return !services.some(x => x.type === service.type && sameAccessory(x) && x.iid < service.iid);
  }

  /** A doorbell's camera is not a Google device of its own: the doorbell carries its stream */
  isOnDoorbell(service: ServiceType): boolean {
    return (this.hap?.services || []).some(x => x.type === 'Doorbell'
      && x.aid === service.aid && x.instance?.username === service.instance?.username);
  }

  /** The stream service of a doorbell's own camera, if its accessory has one */
  streamForDoorbell(doorbell: ServiceType): ServiceType | undefined {
    return (this.hap?.services || []).find(x => (x.type === CAMERA_STREAM_TYPE || x.type === CAMERA_TIER_STREAM_TYPE)
      && x.aid === doorbell.aid && x.instance?.username === doorbell.instance?.username && this.isPrimaryStream(x));
  }

  sync(service: ServiceType) {
    if (!this.isPrimaryStream(service) || this.isOnDoorbell(service)) {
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
    if (!this.isPrimaryStream(service) || this.isOnDoorbell(service)) {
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
        // the cloud server adds cameraStreamSignalingUrl and cameraStreamAuthToken
      },
    } as any;
  }
}
