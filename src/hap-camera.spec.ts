import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hap } from './hap';

const instance = { username: '69:62:B7:AE:38:D4', ipAddress: '192.168.1.11', port: 51830 };
const service = (type: string, iid: number) => ({
  aid: 12,
  iid,
  uuid: type,
  type,
  uniqueId: `${type}-${iid}`,
  serviceName: 'Front Camera',
  serviceCharacteristics: [{ type: 'MotionDetected', value: true }],
  accessoryInformation: { Manufacturer: 'Homebridge', Model: 'Camera', Name: 'Front Camera' },
  instance,
  refreshCharacteristics: vi.fn(async () => undefined),
});

describe('cameras in Hap', () => {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const socket = { isConnected: () => true, send: vi.fn((m: string, sent: () => void) => sent()), sendJson: vi.fn(), close: vi.fn() };
  let hap: any;

  const create = (config: any = { enableCameras: true }) => {
    hap = new Hap(socket, log as any, '031-45-154', config as any, undefined);
  };

  const openSession = () => {
    const session = { bridge: { close: vi.fn(async () => undefined) }, stream: { stop: vi.fn(async () => undefined) } };
    hap.cameraSessions.set('camera', new Set([session]));
    return session;
  };

  beforeEach(() => create());
  afterEach(() => hap.destroy());

  it.each([[undefined, 0], [false, 0], [true, 1]])('with enableCameras %s, loads %i camera(s), dropping its motion sensor', async (enableCameras, count) => {
    await hap.destroy();
    create({ enableCameras });
    hap.hapClient = {
      getAllServices: async () => [service('CameraRTPStreamManagement', 8), service('MotionSensor', 30)],
      destroy: vi.fn(),
    };
    hap.services = await hap.loadAccessories();
    const devices = await hap.buildSyncResponse();
    expect(devices.filter((x: any) => x.type === 'action.devices.types.CAMERA')).toHaveLength(count);
    // Google won't show an accessory with a motion sensor as a camera
    expect(hap.services.some((x: any) => x.type === 'MotionSensor')).toBe(count === 0);
  });

  it('keeps a motion sensor on an accessory without a camera', async () => {
    hap.hapClient = {
      getAllServices: async () => [service('CameraRTPStreamManagement', 8), { ...service('MotionSensor', 30), aid: 13 }],
      destroy: vi.fn(),
    };
    hap.services = await hap.loadAccessories();
    expect(hap.services.some((x: any) => x.type === 'MotionSensor')).toBe(true);
  });

  it('answers a QUERY for a secondary stream without failing the other devices', async () => {
    hap.services = [service('CameraRTPStreamManagement', 8), service('CameraRTPStreamManagement', 20)];
    const response = await hap.query(hap.services.map((x: any) => ({ id: x.uniqueId })));
    expect(response['CameraRTPStreamManagement-8']).toEqual({ online: true });
    expect(response['CameraRTPStreamManagement-20']).toEqual({ online: false, status: 'ERROR', errorCode: 'deviceNotFound' });
  });

  it('closes open streams when Homebridge shuts down, and refuses new ones', async () => {
    const session = openSession();
    hap.shutdown();
    await vi.waitFor(() => expect(session.stream.stop).toHaveBeenCalledTimes(1));
    expect(session.bridge.close).toHaveBeenCalledTimes(1);
    await expect(hap.cameraSignal({ action: 'offer', deviceId: 'camera', sdp: 'v=0 m=video' })).rejects.toThrow('shutting down');
  });

  it('combines sensors into the primary stream, whatever order the services are listed in', async () => {
    await hap.destroy();
    create({ enableCameras: true, combineSensors: true });
    hap.services = [
      service('CameraRTPStreamManagement', 20),
      service('CameraRTPStreamManagement', 8),
      service('MotionSensor', 30),
    ];
    const devices = await hap.buildSyncResponse();
    expect(devices.map((x: any) => x.id)).toEqual(['CameraRTPStreamManagement-8']);
    expect(devices[0].type).toBe('action.devices.types.CAMERA');
    expect(devices[0].traits).toContain('action.devices.traits.CameraStream');
    expect(devices[0].traits.length).toBeGreaterThan(1);
  });
});
