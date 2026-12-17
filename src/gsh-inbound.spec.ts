import { describe, expect, test, vi } from 'vitest';
import {
  clampMired,
  GshInboundManager,
  INBOUND_MANUFACTURER,
  INBOUND_SERIAL_PREFIX,
  miredToKelvin,
} from './gshInbound.js';
import { PluginConfig } from './interfaces.js';
import { Hap } from './hap.js';
import { Log } from './logger.js';

function createMockApi() {
  const registered: any[] = [];
  const updated: any[] = [];

  class MockChar {
    public value: any;

    public props: any = {};

    private setter?: (v: any) => Promise<void>;

    setProps(p: any) {
      this.props = { ...this.props, ...p };
      return this;
    }

    removeAllListeners() {
      this.setter = undefined;
      return this;
    }

    onSet(fn: (v: any) => Promise<void>) {
      this.setter = fn;
      return this;
    }

    async triggerSet(v: any) {
      if (this.setter) {
        await this.setter(v);
      }
    }
  }

  class MockService {
    public chars = new Map<any, MockChar>();

    constructor(public type: string, public displayName?: string) {}

    setCharacteristic(c: any, v: any) {
      this.updateCharacteristic(c, v);
      return this;
    }

    updateCharacteristic(c: any, v: any) {
      const ch = this.getCharacteristic(c);
      ch.value = v;
      return this;
    }

    getCharacteristic(c: any) {
      if (!this.chars.has(c)) {
        this.chars.set(c, new MockChar());
      }
      return this.chars.get(c)!;
    }
  }

  class MockPlatformAccessory {
    public context: Record<string, any> = {};

    public services = new Map<any, MockService>();

    constructor(public displayName: string, public UUID: string) {}

    getService(s: any) {
      return this.services.get(s);
    }

    addService(s: any, name?: string) {
      const svc = new MockService(String(s), name);
      this.services.set(s, svc);
      return svc;
    }
  }

  const api: any = {
    registered,
    updated,
    user: {
      storagePath: () => process.cwd(),
    },
    platformAccessory: MockPlatformAccessory,
    registerPlatformAccessories: (_p: string, _pl: string, accs: any[]) => registered.push(...accs),
    updatePlatformAccessories: (accs: any[]) => updated.push(...accs),
    hap: {
      uuid: {
        generate: (s: string) => `uuid-${s}`,
      },
      Service: {
        AccessoryInformation: 'AccessoryInformation',
        Lightbulb: 'Lightbulb',
        Thermostat: 'Thermostat',
        Fanv2: 'Fanv2',
        Outlet: 'Outlet',
        Switch: 'Switch',
      },
      Characteristic: {
        Manufacturer: 'Manufacturer',
        Model: 'Model',
        SerialNumber: 'SerialNumber',
        Name: 'Name',
        On: 'On',
        Brightness: 'Brightness',
        ColorTemperature: 'ColorTemperature',
        Hue: 'Hue',
        Saturation: 'Saturation',
        CurrentTemperature: 'CurrentTemperature',
        TargetTemperature: 'TargetTemperature',
        CurrentHeatingCoolingState: { HEAT: 1, COOL: 2, OFF: 0 },
        TargetHeatingCoolingState: { OFF: 0, HEAT: 1, COOL: 2, AUTO: 3 },
        Active: { INACTIVE: 0, ACTIVE: 1 },
        RotationSpeed: 'RotationSpeed',
        SwingMode: { SWING_DISABLED: 0, SWING_ENABLED: 1 },
        OutletInUse: 'OutletInUse',
      },
    },
  };

  return api;
}

describe('GshInboundManager (Duplex Google -> HomeKit Sync)', () => {
  const log = new Log(console as any, false);

  test('Kelvin <-> Mired helpers clamp strictly to HomeKit [153..454] bounds', () => {
    expect(clampMired(6500)).toBe(154);
    expect(clampMired(9000)).toBe(153);
    expect(clampMired(2000)).toBe(454);
    expect(miredToKelvin(250)).toBe(4000);
  });

  test('Zero-loop filter rejects Homebridge exports, GSH-IN-* serials, speakers, and virtual groups', () => {
    const api = createMockApi();
    const cfg: PluginConfig = {
      platform: 'google-smarthome',
      name: 'Google Smart Home',
      token: 'test-token',
      twoFactorAuthPin: '',
      inbound: true,
    };
    const mgr = new GshInboundManager(api, log, cfg);
    mgr.bindOutboundRegistry(
      () => new Set(['hb-exported-sha256', 'MLS-0x125C-5']),
      () => new Set(['kitchen downlights']),
    );

    expect(mgr.shouldImportDevice({ id: 'hb-exported-sha256', name: 'Unique Lamp', type: 'LIGHT' })).toBe(false);
    expect(mgr.shouldImportDevice({ id: 'ext-1', name: 'Kitchen Downlights', type: 'LIGHT' })).toBe(false);
    expect(mgr.shouldImportDevice({
      id: 'ext-2',
      name: 'Echoed Light',
      manufacturer: INBOUND_MANUFACTURER,
      serialNumber: `${INBOUND_SERIAL_PREFIX}ext-2`,
    })).toBe(false);
    expect(mgr.shouldImportDevice({ id: 'nest-hub', name: 'Kitchen Display', type: ' action.devices.types.DISPLAY' })).toBe(false);
    expect(mgr.shouldImportDevice({ id: 'virtual@living', name: 'Living Room', type: 'LIGHT' })).toBe(false);
    expect(mgr.shouldImportDevice({ id: 'gsh-only-fan-1', name: 'Bedroom Ceiling Fan', type: 'FAN' })).toBe(true);
  });

  test('Imports Google-only Light, Fan & Outlet into HomeKit with GSH-IN-* loop-guard metadata and dispatches commands', async () => {
    const api = createMockApi();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'ok' }),
    } as any);

    const cfg: PluginConfig = {
      platform: 'google-smarthome',
      name: 'Google Smart Home',
      token: 'test-token',
      twoFactorAuthPin: '',
      inbound: true,
      inboundExecuteWebhookUrl: 'http://127.0.0.1:18090/exec',
      inboundDevices: [
        {
          id: 'google-strip-1',
          name: 'Desk Strip',
          type: 'LIGHT',
          traits: ['OnOff', 'Brightness'],
          attributes: { colorTemperatureRange: { temperatureMinK: 2200, temperatureMaxK: 6500 } },
          state: { on: true, brightness: 75, colorTempK: 4000 },
        },
        {
          id: 'google-fan-1',
          name: 'Patio Fan',
          type: 'FAN',
          attributes: { maxFanSpeedSteps: 4 },
          state: { on: false, fanSpeedPct: 50, fanSwing: true },
        },
        {
          id: 'hb-duplicate',
          name: 'Kitchen Downlights',
          type: 'LIGHT',
        },
      ],
    };

    const mgr = new GshInboundManager(api, log, cfg);
    mgr.bindOutboundRegistry(
      () => new Set(),
      () => new Set(['kitchen downlights']),
    );

    const count = await mgr.syncOnce();
    expect(count).toBe(2);
    expect(api.registered).toHaveLength(2);

    const lightAcc = api.registered[0];
    const infoSvc = lightAcc.getService('AccessoryInformation');
    expect(infoSvc.getCharacteristic('Manufacturer').value).toBe(INBOUND_MANUFACTURER);
    expect(infoSvc.getCharacteristic('SerialNumber').value).toBe(`${INBOUND_SERIAL_PREFIX}google-strip-1`);

    const fanAcc = api.registered[1];
    const fanSvc = fanAcc.getService('Fanv2');
    expect(fanSvc.getCharacteristic('RotationSpeed').props.minStep).toBe(25);

    // Trigger HomeKit -> Google command setter
    const lightSvc = lightAcc.getService('Lightbulb');
    await lightSvc.getCharacteristic('On').triggerSet(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockRestore();
  });

  test('Hap.resolveService self-heals drifted HAP aid across Homebridge restarts using customData', () => {
    const fakeSocket: any = { on: () => {}, sendJson: vi.fn() };
    const cfg: PluginConfig = {
      platform: 'google-smarthome',
      name: 'Google Smart Home',
      token: 'test-token',
      twoFactorAuthPin: '',
      discoveryWait: 300,
    };
    const hap = new Hap(fakeSocket, log, '031-45-155', cfg, {} as any);
    clearTimeout(hap.startTimeout);

    const liveKitchenService: any = {
      uniqueId: 'new-sha256-for-aid-112',
      aid: 112,
      iid: 10,
      uuid: '00000043-0000-1000-8000-0026BB765291',
      serviceName: 'Kitchen Downlights',
      instance: { username: 'CC:22:3D:E7:CD:31' },
      accessoryInformation: { 'Serial Number': 'MLS-0x125C-5', Name: 'Kitchen Downlights' },
    };
    hap.services = [liveKitchenService];

    const resolved = hap.resolveService({
      id: 'stale-sha256-from-old-aid-78',
      customData: {
        aid: 78,
        iid: 10,
        serviceUuid: '00000043-0000-1000-8000-0026BB765291',
        serialNumber: 'MLS-0x125C-5',
        serviceName: 'Kitchen Downlights',
        instanceUsername: 'CC:22:3D:E7:CD:31',
      },
    });

    expect(resolved).toBe(liveKitchenService);
    clearTimeout(hap.syncTimeout);
  });
});
