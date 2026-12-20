import { ServiceType } from '@homebridge/hap-client';
import { describe, expect, it } from 'vitest';
import { Camera } from './camera';
const camera = new Camera();

describe('camera', () => {
  describe('sync message', () => {
    it('camera', async () => {
      const response: any = camera.sync(cameraTemp);
      expect(response).toBeDefined();
      expect(response.id).toBe(cameraTemp.uniqueId);
      expect(response.type).toBe('action.devices.types.CAMERA');
      expect(response.traits).toEqual(['action.devices.traits.CameraStream']);
      expect(response.attributes.cameraStreamSupportedProtocols).toEqual(['webrtc']);
      expect(response.attributes.cameraStreamNeedAuthToken).toBe(true);
      expect(response.name.name).toBe('Front Camera');
    });
  });

  describe('iOS 27 tier camera', () => {
    const tier = (iid: number, aid = 12) => ({
      ...cameraTemp,
      aid,
      iid,
      uuid: '00008031-0000-1000-8000-0026BB765291',
      type: 'CameraMultiTierRTPStreamManagement',
      uniqueId: `tier-${aid}-${iid}`,
    }) as any;

    it('exposes the first tier stream of a tier-only camera', () => {
      const services = [tier(9, 20), tier(15, 20)];
      const tierCamera = new Camera({ services });
      expect((tierCamera.sync(services[0]) as any).type).toBe('action.devices.types.CAMERA');
      expect(tierCamera.sync(services[1])).toBeUndefined();
      expect(tierCamera.query(services[0])).toEqual({ online: true });
      expect(tierCamera.query(services[1])).toBeUndefined();
    });

    it('hides tier streams on a camera that also has a classic stream', () => {
      const services = [cameraTemp, tier(9)];
      const mixed = new Camera({ services });
      expect(mixed.sync(cameraTemp)).toBeDefined();
      expect(mixed.sync(services[1])).toBeUndefined();
    });
  });

  describe('query message', () => {
    it('camera', async () => {
      expect(camera.query(cameraTemp)).toEqual({ online: true });
    });
  });

  describe('execute message', () => {
    it('camera - GetCameraStream', async () => {
      const response: any = await camera.execute(cameraTemp, commandGetCameraStream);
      expect(response.ids).toEqual([cameraTemp.uniqueId]);
      expect(response.status).toBe('SUCCESS');
      expect(response.states.cameraStreamProtocol).toBe('webrtc');
      expect(JSON.parse(response.states.cameraStreamIceServers).length).toBeGreaterThan(0);
      // added by the cloud server
      expect(response.states).not.toHaveProperty('cameraStreamSignalingUrl');
    });

    it('camera - unsupported command', async () => {
      const response: any = await camera.execute(cameraTemp, commandOnOff);
      expect(response.status).toBe('ERROR');
    });
  });
});

const cameraTemp: ServiceType = {
  aid: 12,
  iid: 8,
  uuid: '00000110-0000-1000-8000-0026BB765291',
  type: 'CameraRTPStreamManagement',
  humanType: 'Camera RTP Stream Management',
  serviceName: 'Front Camera',
  serviceCharacteristics: [],
  accessoryInformation: {
    'Manufacturer': 'Homebridge',
    'Model': 'Camera',
    'Name': 'Front Camera',
    'Serial Number': 'Default Serial Number',
    'Firmware Revision': '1.0.0',
  },
  'values': {},
  'instance': {
    'name': 'Default Model',
    'username': '69:62:B7:AE:38:D4',
    'ipAddress': '192.168.1.11',
    'port': 51830,
    connectionFailedCount: 0,
    services: [],
    configurationNumber: 1,
  },
  'uniqueId': '7c1b0b1f5ad1d3c7a0e6f2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7',
} as any;

const device = {
  customData: {
    aid: 12,
    iid: 8,
    instanceIpAddress: '192.168.1.11',
    instancePort: 51830,
    instanceUsername: '69:62:B7:AE:38:D4',
  },
  id: '7c1b0b1f5ad1d3c7a0e6f2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7',
};

const commandGetCameraStream = {
  devices: [device],
  execution: [
    {
      command: 'action.devices.commands.GetCameraStream',
      params: { StreamToChromecast: false, SupportedStreamProtocols: ['webrtc'] },
    },
  ],
};

const commandOnOff = {
  devices: [device],
  execution: [
    {
      command: 'action.devices.commands.OnOff',
      params: { on: true },
    },
  ],
};
