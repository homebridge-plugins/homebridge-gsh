/* [HAP_CAMERA_CONTROLLER_BRIDGE_V1] */
import { spawn, ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
const FALLBACK_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAA' +
    'AAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64');
import type { API, PlatformAccessory } from 'homebridge';
import { Buffer } from 'node:buffer';
import http from 'node:http';
import { GSH_SHOWCASE_HTML } from './gsh3dShowcaseHtml.js';
import { PLUGIN_NAME } from './settings.js';

export const GSH_SHOWCASE_PLATFORM = 'Gsh3DShowcase';

export interface GshShowcaseDevice {
  id: string;
  name: string;
  room: string;
  kind: string;
  hapService: string;
  hapNote?: string;
  pos3d: [number, number, number];
  on?: boolean;
  active?: boolean;
  open?: boolean;
  locked?: boolean;
  detected?: boolean;
  autoMode?: boolean;
  bri?: number;
  hue?: number;
  sat?: number;
  speed?: number;
  humidity?: number;
  position?: number;
  currentTemp?: number;
  targetTemp?: number;
  tempC?: number;
  humidityPct?: number;
  lux?: number;
  mode?: string;
  stateCode?: number;
}

export const DEFAULT_GSH_25_DEVICES: GshShowcaseDevice[] = [
  { id: 'gsh_rgb_cove', name: 'GSH Lounge Light', room: 'Living Room', kind: 'rgb_light',
    hapService: 'Lightbulb', on: true, bri: 85, hue: 210, sat: 65, pos3d: [-3.8, 2.2, -0.4] },
  { id: 'gsh_patio_switch', name: 'GSH Patio Switch', room: 'Entrance', kind: 'switch', hapService: 'Switch', on: true, pos3d: [-0.8, 1.3, 1.7] },
  { id: 'gsh_fountain_plug', name: 'GSH Fountain Plug', room: 'Front Lawn', kind: 'outlet', hapService: 'Outlet', on: true, pos3d: [0.9, 0.5, 5.2] },
  { id: 'gsh_ceiling_fan', name: 'GSH Ceiling Fan', room: 'Living Room', kind: 'fan',
    hapService: 'Fanv2', active: true, speed: 60, pos3d: [-3.8, 2.3, 0.5] },
  { id: 'gsh_air_purifier', name: 'GSH Air Purifier', room: 'Bedroom', kind: 'purifier',
    hapService: 'AirPurifier', active: true, autoMode: true, speed: 75, pos3d: [-5.6, 1.0, -3.0] },
  { id: 'gsh_humidifier', name: 'GSH Mist Humidifier', room: 'Study', kind: 'humidifier',
    hapService: 'HumidifierDehumidifier', active: true, humidity: 55, pos3d: [1.5, 1.0, -0.6] },
  { id: 'gsh_thermostat', name: 'GSH Nest Thermostat', room: 'Bedroom', kind: 'thermostat',
    hapService: 'Thermostat', active: true, currentTemp: 22, targetTemp: 20, pos3d: [-4.6, 2.2, -4.6] },
  { id: 'gsh_heater_cooler', name: 'GSH Split AC Unit', room: 'Living Room', kind: 'heater_cooler',
    hapService: 'HeaterCooler', active: true, currentTemp: 22, targetTemp: 21, pos3d: [-5.9, 2.1, -0.2] },
  { id: 'gsh_blinds', name: 'GSH Study Blinds', room: 'Study', kind: 'blind',
    hapService: 'WindowCovering', open: true, position: 70, pos3d: [1.5, 1.8, 1.7] },
  { id: 'gsh_skylight_win', name: 'GSH Motorized Window', room: 'Study', kind: 'window',
    hapService: 'Window', open: false, position: 0, pos3d: [1.5, 2.4, -2.5] },
  { id: 'gsh_side_door', name: 'GSH Motorized Door', room: 'Entrance', kind: 'door',
    hapService: 'Door', open: false, position: 0, pos3d: [0.6, 1.2, 0.2] },
  { id: 'gsh_garage', name: 'GSH Garage Door', room: 'Garage', kind: 'garage',
    hapService: 'GarageDoorOpener', open: false, position: 0, pos3d: [4.3, 1.6, 1.8] },
  { id: 'gsh_gate', name: 'GSH Entrance Gate', room: 'Driveway', kind: 'gate',
    hapService: 'GarageDoorOpener', hapNote: 'uses GarageDoorOpener', open: false, position: 0, pos3d: [4.3, 1.35, 9.5] },
  { id: 'gsh_front_lock', name: 'GSH Smart Deadbolt', room: 'Entrance', kind: 'lock',
    hapService: 'LockMechanism', locked: true, pos3d: [-0.2, 1.2, 1.8] },
  { id: 'gsh_security', name: 'GSH Security Panel', room: 'Whole Home', kind: 'security',
    hapService: 'SecuritySystem', mode: 'disarmed', stateCode: 3, pos3d: [0.5, 1.5, 1.7] },
  { id: 'gsh_sprinkler', name: 'GSH Lawn Sprinkler', room: 'Front Lawn', kind: 'valve', hapService: 'Valve', active: false, pos3d: [-3.2, 0.4, 5.4] },
  { id: 'gsh_garden_faucet', name: 'GSH Garden Faucet', room: 'Front Lawn', kind: 'faucet',
    hapService: 'Valve (Faucet)', active: false, pos3d: [-1.4, 0.5, 3.6] },
  { id: 'gsh_tv_media', name: 'GSH Lounge OLED TV', room: 'Living Room', kind: 'media', hapService: 'Television', on: true, pos3d: [0.3, 1.3, -0.2] },
  { id: 'gsh_doorbell', name: 'GSH Nest Doorbell', room: 'Entrance', kind: 'doorbell', hapService: 'Doorbell', detected: false, pos3d: [0.2, 1.4, 1.9] },
  { id: 'gsh_occupancy', name: 'GSH Radar Presence', room: 'Living Room', kind: 'occupancy',
    hapService: 'OccupancySensor', detected: true, pos3d: [-2.4, 2.3, 0.2] },
  { id: 'gsh_motion', name: 'GSH Driveway Camera', room: 'Driveway', kind: 'camera', hapService: 'MotionSensor', hapNote: 'CameraStream / Motion',
    detected: false, pos3d: [6.05, 2.52, 2.02] },
  { id: 'gsh_contact', name: 'GSH Patio Contact', room: 'Living Room', kind: 'contact',
    hapService: 'ContactSensor', detected: false, pos3d: [-4.8, 1.6, 1.8] },
  { id: 'gsh_leak', name: 'GSH Laundry Leak', room: 'Hall / Bath', kind: 'leak', hapService: 'LeakSensor', detected: false, pos3d: [-1.2, 0.3, -4.1] },
  { id: 'gsh_smoke', name: 'GSH Nest Protect Smoke', room: 'Hall / Bath', kind: 'smoke',
    hapService: 'SmokeSensor', detected: false, pos3d: [-1.1, 2.3, -3.2] },
  { id: 'gsh_co', name: 'GSH Garage CO Alarm', room: 'Garage', kind: 'co',
    hapService: 'CarbonMonoxideSensor', detected: false, pos3d: [4.3, 2.1, -2.5] },
  { id: 'gsh_temp_humidity', name: 'GSH Room Climate Sensor', room: 'Study', kind: 'temp_sensor',
    hapService: 'TemperatureSensor', tempC: 22.4, humidityPct: 47, pos3d: [1.5, 1.4, -1.8] },
];

export class Gsh3DShowcasePlatform {
  private latestCamFrames = new Map<string, Buffer>();
  private activeStreams = new Map<string, any>();
  private frameTmpDir = os.tmpdir();
  public readonly devices = new Map<string, GshShowcaseDevice>();
  private readonly accessories = new Map<string, PlatformAccessory>();
  private readonly svcMap = new Map<string, any>();
  private readonly sseClients = new Set<http.ServerResponse>();
  private httpServer: http.Server | null = null;
  private readonly httpPort: number;

  constructor(
    public readonly log: any,
    public readonly config: Record<string, any>,
    public readonly api: API,
  ) {
    this.httpPort = Number(this.config?.port) || 8590;
    for (const d of DEFAULT_GSH_25_DEVICES) {
      this.devices.set(d.id, { ...d });
    }
    if (this.api?.on) {
      this.api.on('didFinishLaunching', () => this.start());
      this.api.on('shutdown', () => this.stop());
    }
  }

  configureAccessory(accessory: PlatformAccessory): void {
    this.accessories.set(accessory.UUID, accessory);
  }

  getSpaceDescriptor() {
    return {
      schema: 'twincraft.space.v1',
      spaceId: 'gsh-25-type-showcase',
      ecosystem: 'homebridge-gsh',
      isolatedChildBridge: true,
      devices: Array.from(this.devices.values()),
    };
  }

  start(): void {
    this.syncHapAccessories();
    if (this.config?.enableHttp !== false) {
      this.startHttpServer();
    }
    this.log?.info?.(`[Gsh3DShowcase] Ready with ${this.devices.size} virtual HomeKit devices on port :${this.httpPort}`);
  }

  stop(): void {
    if (this.httpServer) {
      this.httpServer.close();
      this.httpServer = null;
    }
  }

  private serviceForKind(kind: string): any {
    const S = this.api.hap.Service;
    const map: Record<string, any> = {
      rgb_light: S.Lightbulb,
      switch: S.Switch,
      outlet: S.Outlet,
      fan: S.Fanv2,
      purifier: S.AirPurifier,
      humidifier: S.HumidifierDehumidifier,
      thermostat: S.Thermostat,
      heater_cooler: S.HeaterCooler,
      blind: S.WindowCovering,
      window: S.Window,
      door: S.Door,
      garage: S.GarageDoorOpener,
      lock: S.LockMechanism,
      security: S.SecuritySystem,
      valve: S.Valve,
      faucet: S.Valve,
      media: S.Switch,
      doorbell: S.Doorbell,
      occupancy: S.OccupancySensor,
      motion: S.MotionSensor,
      contact: S.ContactSensor,
      leak: S.LeakSensor,
      smoke: S.SmokeSensor,
      co: S.CarbonMonoxideSensor,
      temp_sensor: S.TemperatureSensor,
    };
    return map[kind] || S.Switch;
  }

  private syncHapAccessories(): void {
    if (!this.api?.hap) {
      return;
    }
    const S = this.api.hap.Service;
    const C = this.api.hap.Characteristic;
    const toRegister: PlatformAccessory[] = [];

    for (const dev of this.devices.values()) {
      const uuid = this.api.hap.uuid.generate(`gsh-3d-showcase-${dev.id}`);
      let acc = this.accessories.get(uuid);
      const isNew = !acc;
      if (!acc) {
        acc = new this.api.platformAccessory(dev.name, uuid);
      }
      acc.getService(S.AccessoryInformation)!
        .setCharacteristic(C.Manufacturer, 'VirtualSmartWorld 3D Twin')
        .setCharacteristic(C.Model, `GSH 3D ${dev.hapService}`)
        .setCharacteristic(C.SerialNumber, `TWIN-GSH-${dev.id.toUpperCase()}`);

      const svcType = this.serviceForKind(dev.kind);
      const svc = acc.getService(svcType) || acc.addService(svcType, dev.name);
      this.bindHapService(svc, dev);
      if ((dev.kind === 'camera' || dev.kind === 'doorbell') && (this.api.hap as any).CameraController
        && typeof (acc as any).configureController === 'function') {
        this.attachHapCameraController(acc, dev);
      }
      this.svcMap.set(dev.id, svc);
      this.pushStateToHap(dev);

      if (isNew) {
        this.accessories.set(uuid, acc);
        toRegister.push(acc);
      }
    }
    if (toRegister.length > 0) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, GSH_SHOWCASE_PLATFORM, toRegister);
    }
  }


  private getLiveOrSyntheticJpeg(kind: string, width: number, height: number, cb: (err?: Error, buf?: Buffer) => void): void {
    const existing = this.latestCamFrames.get(kind) || this.latestCamFrames.get('camera');
    if (existing && existing.length > 120) {
      cb(undefined, existing);
      return;
    }
    const jpgPath = path.join(this.frameTmpDir, `twin_gsh_${kind}.jpg`);
    const w = Math.max(320, Number(width) || 640);
    const h = Math.max(180, Number(height) || 360);
    const ff = spawn('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', `color=c=0x0f172a:s=${w}x${h}:d=0.1`,
      '-frames:v', '1', '-q:v', '5', jpgPath,
    ], { stdio: 'ignore' });
    ff.on('error', () => cb(undefined, FALLBACK_JPEG));
    ff.on('close', () => {
      try {
        const buf = fs.readFileSync(jpgPath);
        this.latestCamFrames.set(kind, buf);
        cb(undefined, buf);
      } catch {
        cb(undefined, FALLBACK_JPEG);
      }
    });
  }

  private attachHapCameraController(acc: any, dev: GshShowcaseDevice): void {
    try {
      const hap: any = this.api.hap;
      const kind = dev.kind === 'doorbell' ? 'doorbell' : 'camera';
      const delegate = {
        handleSnapshotRequest: (request: any, callback: any) => {
          this.getLiveOrSyntheticJpeg(kind, request.width, request.height, callback);
        },
        prepareStream: (request: any, callback: any) => {
          const sessionId = request.sessionID;
          const v = request.video || {};
          const localVPort = 49000 + Math.floor(Math.random() * 4000);
          this.activeStreams.set(sessionId, {
            kind,
            targetAddress: request.targetAddress,
            targetVideoPort: v.port,
            videoKey: Buffer.concat([v.srtp_key || Buffer.alloc(16), v.srtp_salt || Buffer.alloc(14)]),
            localVideoPort: localVPort,
            proc: null as ChildProcess | null,
          });
          callback(undefined, {
            video: {
              port: localVPort,
              ssrc: hap.CameraController.generateSynchronisationSource(),
              srtp_key: v.srtp_key,
              srtp_salt: v.srtp_salt,
            },
          });
        },
        handleStreamRequest: (request: any, callback: any) => {
          const sessionId = request.sessionID;
          const sess = this.activeStreams.get(sessionId);
          if (request.type === 'start' && sess) {
            const jpgPath = path.join(this.frameTmpDir, `twin_gsh_${sess.kind}.jpg`);
            if (!fs.existsSync(jpgPath)) {
              try {
                fs.writeFileSync(jpgPath, this.latestCamFrames.get(sess.kind) || FALLBACK_JPEG);
              } catch {
                // ignore
              }
            }
            const v = request.video || {};
            const w = Math.min(1280, Number(v.width) || 640);
            const h = Math.min(720, Number(v.height) || 360);
            const fps = Math.min(15, Number(v.fps) || 10);
            const srtpB64 = sess.videoKey.toString('base64');
            try {
              sess.proc = spawn('ffmpeg', [
                '-re', '-f', 'image2', '-loop', '1', '-framerate', String(fps), '-i', jpgPath,
                '-vf', `scale=${w}:${h}`,
                '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-tune', 'zerolatency',
                '-b:v', '500k', '-payload_type', String(v.pt || 99),
                '-f', 'rtp', '-srtp_out_suite', 'AES_CM_128_HMAC_SHA1_80', '-srtp_out_params', srtpB64,
                `srtp://${sess.targetAddress}:${sess.targetVideoPort}?rtcpport=${sess.targetVideoPort}&pkt_size=1316`,
              ], { stdio: 'ignore' });
              sess.proc.on('error', () => {});
            } catch {
              // ignore
            }
          } else if (request.type === 'stop') {
            if (sess?.proc) {
              try {
                sess.proc.kill('SIGKILL');
              } catch {
                // ignore
              }
            }
            this.activeStreams.delete(sessionId);
          }
          callback();
        },
      };
      const controller = new hap.CameraController({
        cameraStreamCount: 2,
        delegate,
        streamingOptions: {
          supportedCryptoSuites: [hap.SRTPCryptoSuites.AES_CM_128_HMAC_SHA1_80],
          video: {
            resolutions: [[1280, 720, 15], [640, 360, 15], [320, 240, 15], [320, 180, 15]],
            codec: {
              profiles: [hap.H264Profile.BASELINE, hap.H264Profile.MAIN],
              levels: [hap.H264Level.LEVEL3_1, hap.H264Level.LEVEL3_2],
            },
          },
        },
      });
      acc.configureController(controller);
    } catch {
      // ignore
    }
  }

  private bindHapService(svc: any, dev: GshShowcaseDevice): void {
    const C = this.api.hap.Characteristic;
    const apply = (p: Partial<GshShowcaseDevice>) => this.applyPatch(dev.id, p, 'homekit');

    /* [DOORBELL_RING_PUSH_V1] */
    if (dev.kind === 'doorbell') {
      if (dev.detected) {
        try {
          svc.updateCharacteristic(C.ProgrammableSwitchEvent, 0);
        } catch {
          // ignore
        }
      }
      return;
    }
    if (dev.kind === 'rgb_light') {
      svc.getCharacteristic(C.On).onSet((v: any) => apply({ on: Boolean(v) }));
      svc.getCharacteristic(C.Brightness).onSet((v: any) => apply({ bri: Number(v), on: Number(v) > 0 }));
      svc.getCharacteristic(C.Hue).onSet((v: any) => apply({ hue: Number(v) }));
      svc.getCharacteristic(C.Saturation).onSet((v: any) => apply({ sat: Number(v) }));
    } else if (dev.kind === 'switch' || dev.kind === 'outlet' || dev.kind === 'media') {
      svc.getCharacteristic(C.On).onSet((v: any) => apply({ on: Boolean(v) }));
    } else if (dev.kind === 'fan' || dev.kind === 'purifier') {
      svc.getCharacteristic(C.Active).onSet((v: any) => apply({ active: Boolean(v) }));
      svc.getCharacteristic(C.RotationSpeed).onSet((v: any) => apply({ speed: Number(v), active: Number(v) > 0 }));
    } else if (dev.kind === 'humidifier') {
      svc.getCharacteristic(C.Active).onSet((v: any) => apply({ active: Boolean(v) }));
    } else if (dev.kind === 'thermostat') {
      svc.getCharacteristic(C.TargetHeatingCoolingState).onSet((v: any) => apply({ active: Number(v) !== 0 }));
      svc.getCharacteristic(C.TargetTemperature).onSet((v: any) => apply({ targetTemp: Number(v) }));
    } else if (dev.kind === 'heater_cooler') {
      svc.getCharacteristic(C.Active).onSet((v: any) => apply({ active: Boolean(v) }));
    } else if (dev.kind === 'blind' || dev.kind === 'window' || dev.kind === 'door') {
      svc.getCharacteristic(C.TargetPosition).onSet((v: any) => apply({ position: Number(v), open: Number(v) > 3 }));
    } else if ((dev.kind === 'garage' || dev.kind === 'gate')) {
      svc.getCharacteristic(C.TargetDoorState).onSet((v: any) => apply({ open: Number(v) === 0, position: Number(v) === 0 ? 100 : 0 }));
    } else if (dev.kind === 'lock') {
      svc.getCharacteristic(C.LockTargetState).onSet((v: any) => apply({ locked: Number(v) === 1 }));
    } else if (dev.kind === 'security') {
      const modes: Record<number, string> = { 0: 'stay', 1: 'away', 2: 'night', 3: 'disarmed' };
      svc.getCharacteristic(C.SecuritySystemTargetState).onSet((v: any) => apply({ stateCode: Number(v), mode: modes[Number(v)] || 'disarmed' }));
    } else if (dev.kind === 'valve' || dev.kind === 'faucet') {
      svc.setCharacteristic(C.ValveType, dev.kind === 'faucet' ? C.ValveType.WATER_FAUCET : C.ValveType.IRRIGATION);
      svc.getCharacteristic(C.Active).onSet((v: any) => apply({ active: Boolean(v) }));
    }
  }

  private pushStateToHap(dev: GshShowcaseDevice): void {
    const svc = this.svcMap.get(dev.id);
    if (!svc || !this.api?.hap) {
      return;
    }
    const C = this.api.hap.Characteristic;
    if (dev.kind === 'rgb_light') {
      svc.updateCharacteristic(C.On, Boolean(dev.on));
      svc.updateCharacteristic(C.Brightness, dev.bri || 0);
      svc.updateCharacteristic(C.Hue, dev.hue || 0);
      svc.updateCharacteristic(C.Saturation, dev.sat || 0);
    } else if (dev.kind === 'switch' || dev.kind === 'media') {
      svc.updateCharacteristic(C.On, Boolean(dev.on));
    } else if (dev.kind === 'outlet') {
      svc.updateCharacteristic(C.On, Boolean(dev.on));
      svc.updateCharacteristic(C.OutletInUse, Boolean(dev.on));
    } else if (dev.kind === 'fan') {
      svc.updateCharacteristic(C.Active, dev.active ? 1 : 0);
      svc.updateCharacteristic(C.RotationSpeed, dev.speed || 0);
    } else if (dev.kind === 'purifier') {
      svc.updateCharacteristic(C.Active, dev.active ? 1 : 0);
      svc.updateCharacteristic(C.CurrentAirPurifierState, dev.active ? 2 : 0);
      svc.updateCharacteristic(C.TargetAirPurifierState, dev.autoMode ? 1 : 0);
      svc.updateCharacteristic(C.RotationSpeed, dev.speed || 0);
    } else if (dev.kind === 'humidifier') {
      svc.updateCharacteristic(C.Active, dev.active ? 1 : 0);
      svc.updateCharacteristic(C.CurrentHumidifierDehumidifierState, dev.active ? 2 : 0);
      svc.updateCharacteristic(C.TargetHumidifierDehumidifierState, 1);
      svc.updateCharacteristic(C.CurrentRelativeHumidity, dev.humidity || 55);
    } else if (dev.kind === 'thermostat') {
      svc.updateCharacteristic(C.CurrentHeatingCoolingState, dev.active ? 2 : 0);
      svc.updateCharacteristic(C.TargetHeatingCoolingState, dev.active ? 2 : 0);
      svc.updateCharacteristic(C.CurrentTemperature, dev.currentTemp || 22);
      svc.updateCharacteristic(C.TargetTemperature, dev.targetTemp || 20);
    } else if (dev.kind === 'heater_cooler') {
      svc.updateCharacteristic(C.Active, dev.active ? 1 : 0);
      svc.updateCharacteristic(C.CurrentHeaterCoolerState, dev.active ? 3 : 0);
      svc.updateCharacteristic(C.TargetHeaterCoolerState, 2);
      svc.updateCharacteristic(C.CurrentTemperature, dev.currentTemp || 22);
    } else if (dev.kind === 'blind' || dev.kind === 'window' || dev.kind === 'door') {
      svc.updateCharacteristic(C.CurrentPosition, dev.position || 0);
      svc.updateCharacteristic(C.TargetPosition, dev.position || 0);
      svc.updateCharacteristic(C.PositionState, 2);
    } else if ((dev.kind === 'garage' || dev.kind === 'gate')) {
      svc.updateCharacteristic(C.CurrentDoorState, dev.open ? 0 : 1);
      svc.updateCharacteristic(C.TargetDoorState, dev.open ? 0 : 1);
    } else if (dev.kind === 'lock') {
      svc.updateCharacteristic(C.LockCurrentState, dev.locked ? 1 : 0);
      svc.updateCharacteristic(C.LockTargetState, dev.locked ? 1 : 0);
    } else if (dev.kind === 'security') {
      svc.updateCharacteristic(C.SecuritySystemCurrentState, Number(dev.stateCode ?? 3));
      svc.updateCharacteristic(C.SecuritySystemTargetState, Number(dev.stateCode ?? 3));
    } else if (dev.kind === 'valve' || dev.kind === 'faucet') {
      svc.updateCharacteristic(C.Active, dev.active ? 1 : 0);
      svc.updateCharacteristic(C.InUse, dev.active ? 1 : 0);
    } else if (dev.kind === 'doorbell' && dev.detected) {
      svc.updateCharacteristic(C.ProgrammableSwitchEvent, 0);
    } else if (dev.kind === 'occupancy') {
      svc.updateCharacteristic(C.OccupancyDetected, dev.detected ? 1 : 0);
    } else if (dev.kind === 'motion') {
      svc.updateCharacteristic(C.MotionDetected, Boolean(dev.detected));
    } else if (dev.kind === 'contact') {
      svc.updateCharacteristic(C.ContactSensorState, dev.detected ? 1 : 0);
    } else if (dev.kind === 'leak') {
      svc.updateCharacteristic(C.LeakDetected, dev.detected ? 1 : 0);
    } else if (dev.kind === 'smoke') {
      svc.updateCharacteristic(C.SmokeDetected, dev.detected ? 1 : 0);
    } else if (dev.kind === 'co') {
      svc.updateCharacteristic(C.CarbonMonoxideDetected, dev.detected ? 1 : 0);
    } else if (dev.kind === 'temp_sensor') {
      svc.updateCharacteristic(C.CurrentTemperature, dev.tempC ?? 22.4);
    }
  }

  applyPatch(id: string, patch: Partial<GshShowcaseDevice>, source = 'ui'): GshShowcaseDevice | null {
    const dev = this.devices.get(id);
    if (!dev) {
      return null;
    }
    Object.assign(dev, patch);
    if (source !== 'homekit') {
      this.pushStateToHap(dev);
    }
    this.broadcast('state_patch', { source, device: dev });
    return dev;
  }

  resetAll(): void {
    for (const d of DEFAULT_GSH_25_DEVICES) {
      this.devices.set(d.id, { ...d });
      this.pushStateToHap(this.devices.get(d.id)!);
    }
    this.broadcast('init', { devices: Array.from(this.devices.values()) });
  }

  private broadcast(event: string, data: unknown): void {
    const msg = `event: ${event}
data: ${JSON.stringify(data)}

`;
    for (const res of this.sseClients) {
      try {
        res.write(msg);
      } catch {
        this.sseClients.delete(res);
      }
    }
  }

  private startHttpServer(): void {
    this.httpServer = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      const u = new URL(req.url || '/', 'http://localhost');
      const readBody = (): Promise<Record<string, any>> => new Promise((resolve) => {
        let b = '';
        req.on('data', (c) => (b += c));
        req.on('end', () => {
          try {
            resolve(JSON.parse(b || '{}'));
          } catch {
            resolve({});
          }
        });
      });

      if (req.method === 'GET' && u.pathname.startsWith('/models/')) {
        const safeName = path.basename(u.pathname);
        const baseDir = path.dirname(fileURLToPath(import.meta.url));
        const cand1 = path.join(baseDir, 'models', safeName);
        const cand2 = path.join(baseDir, '..', 'models', safeName);
        const fileP = fs.existsSync(cand1) ? cand1 : cand2;
        if (fs.existsSync(fileP) && fs.statSync(fileP).isFile()) {
          const ext = path.extname(safeName).toLowerCase();
          const mime = ext === '.glb' ? 'model/gltf-binary' : (ext === '.json' ? 'application/json' : 'application/javascript; charset=utf-8');
          res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': ext === '.json' ? 'no-cache' : 'public, max-age=86400' });
          fs.createReadStream(fileP).pipe(res);
          return;
        }
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      if (req.method === 'POST' && u.pathname === '/api/camera/frame') {
        readBody().then((j) => {
          const kind = j.kind === 'doorbell' ? 'doorbell' : 'camera';
          const b64 = String(j.jpegBase64 || '').replace(/^data:image\/jpeg;base64,/, '');
          if (b64.length > 64) {
            const buf = Buffer.from(b64, 'base64');
            this.latestCamFrames.set(kind, buf);
            try {
              fs.writeFileSync(path.join(this.frameTmpDir, `twin_gsh_${kind}.jpg`), buf);
            } catch {
              // ignore
            }
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        });
        return;
      }
      if (req.method === 'GET' && u.pathname === '/api/camera/snapshot.jpg') {
        const kind = u.searchParams.get('kind') === 'doorbell' ? 'doorbell' : 'camera';
        this.getLiveOrSyntheticJpeg(kind, 640, 360, (_err, buf) => {
          res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
          res.end(buf || FALLBACK_JPEG);
        });
        return;
      }
      if (req.method === 'GET' && u.pathname === '/api/state') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ devices: Array.from(this.devices.values()) }));
      } else if (u.pathname === '/api/twincraft/space') {
        if (req.method === 'POST') {
          readBody().then((doc) => {
            if (Array.isArray(doc.devices)) {
              for (const sd of doc.devices) {
                if (sd?.id) {
                  this.applyPatch(sd.id, sd, 'twincraft');
                }
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(this.getSpaceDescriptor()));
          });
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(this.getSpaceDescriptor(), null, 2));
        }
      } else if (req.method === 'GET' && u.pathname === '/api/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(`event: init
data: ${JSON.stringify({ devices: Array.from(this.devices.values()) })}

`);
        this.sseClients.add(res);
        req.on('close', () => this.sseClients.delete(res));
      } else if (req.method === 'POST' && u.pathname === '/api/command') {
        readBody().then((body) => {
          const id = String(body.id || '');
          delete body.id;
          const updated = this.applyPatch(id, body, 'ui');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: Boolean(updated), device: updated }));
        });
      } else if (req.method === 'POST' && u.pathname === '/api/reset') {
        this.resetAll();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } else {
        const buf = Buffer.from(GSH_SHOWCASE_HTML, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': buf.length });
        res.end(buf);
      }
    });
    this.httpServer.on('error', () => undefined);
    this.httpServer.listen(this.httpPort, '0.0.0.0');
  }
}
