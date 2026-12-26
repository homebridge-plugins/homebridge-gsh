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

  describe('views that Google gave up on', () => {
    const offer = { action: 'offer', deviceId: 'CameraRTPStreamManagement-8', sdp: 'v=0 m=video' };
    const view = (state: string) => {
      const session = { state, bridge: { close: vi.fn(async () => undefined) }, stream: { stop: vi.fn(async () => undefined) } };
      const sessions = hap.cameraSessions.get(offer.deviceId) ?? new Set();
      hap.cameraSessions.set(offer.deviceId, sessions.add(session));
      return session;
    };
    const busy = () => Object.assign(new Error('busy'), { type: 'ENDPOINT_BUSY' });

    beforeEach(() => {
      hap.services = [service('CameraRTPStreamManagement', 8)];
    });
    afterEach(() => vi.useRealTimers());

    it('are closed when the camera is full, and the offer is tried again', async () => {
      const [watched, connecting, gone] = [view('connected'), view('connecting'), view('disconnected')];
      hap.openCameraSession = vi.fn().mockRejectedValueOnce(busy()).mockResolvedValueOnce('answer');
      await expect(hap.cameraSignal(offer)).resolves.toMatchObject({ sdp: 'answer' });
      expect(connecting.stream.stop).toHaveBeenCalledTimes(1);
      expect(gone.stream.stop).toHaveBeenCalledTimes(1);
      expect(watched.stream.stop).not.toHaveBeenCalled();
    });

    it('do not lead to a second try when every view is watched, or for another error', async () => {
      const watched = view('connected');
      hap.openCameraSession = vi.fn().mockRejectedValue(busy());
      await expect(hap.cameraSignal(offer)).rejects.toThrow('busy');
      expect(hap.openCameraSession).toHaveBeenCalledTimes(1);
      const connecting = view('connecting');
      hap.openCameraSession = vi.fn().mockRejectedValue(new Error('other'));
      await expect(hap.cameraSignal(offer)).rejects.toThrow('other');
      expect(watched.stream.stop).not.toHaveBeenCalled();
      expect(connecting.stream.stop).not.toHaveBeenCalled();
    });

    it('are left alone when another of the camera\'s streams is free', async () => {
      const second = service('CameraRTPStreamManagement', 20);
      hap.services.push({ ...service('CameraRTPStreamManagement', 8), aid: 13 }, second);
      const connecting = view('connecting');
      hap.openCameraSession = vi.fn().mockRejectedValueOnce(busy()).mockResolvedValueOnce('answer');
      await hap.cameraSignal(offer);
      expect(hap.openCameraSession).toHaveBeenLastCalledWith(offer.deviceId, second, offer.sdp);
      expect(connecting.stream.stop).not.toHaveBeenCalled();
    });

    it('free whichever stream they held', async () => {
      const second = service('CameraRTPStreamManagement', 20);
      hap.services.push(second);
      view('connected');
      view('disconnected');
      hap.openCameraSession = vi.fn().mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy()).mockResolvedValueOnce('answer');
      await expect(hap.cameraSignal(offer)).resolves.toMatchObject({ sdp: 'answer' });
      expect(hap.openCameraSession).toHaveBeenLastCalledWith(offer.deviceId, second, offer.sdp);
      expect(hap.openCameraSession).toHaveBeenCalledTimes(4);
    });

    it('are closed after a while', async () => {
      vi.useFakeTimers();
      const session = view('disconnected');
      hap.closeCameraSessionAfter(10_000, offer.deviceId, session);
      await vi.advanceTimersByTimeAsync(9_000);
      expect(session.stream.stop).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(session.stream.stop).toHaveBeenCalledTimes(1);
    });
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
