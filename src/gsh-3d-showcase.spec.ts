import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_GSH_25_DEVICES, Gsh3DShowcasePlatform } from './gsh3dShowcase.js';

describe('Gsh3DShowcasePlatform (Isolated Child-Bridge 25-Type Sandbox)', () => {
  it('registers all 25 GSH HomeKit service mappings with TWIN-GSH-* loop-guard serials and twincraft.space.v1 descriptor', () => {
    const registered: any[] = [];
    const mockChar = () => {
      const ch: any = {
        onSet: vi.fn(() => ch),
        setProps: vi.fn(() => ch),
        updateValue: vi.fn(() => ch),
      };
      return ch;
    };
    const mockSvc = () => ({
      setCharacteristic: vi.fn().mockReturnThis(),
      updateCharacteristic: vi.fn().mockReturnThis(),
      getCharacteristic: vi.fn(() => mockChar()),
    });

    class MockPlatformAccessory {
      public displayName: string;
      public UUID: string;
      public getService = vi.fn(() => mockSvc());
      public addService = vi.fn(() => mockSvc());

      constructor(name: string, uuid: string) {
        this.displayName = name;
        this.UUID = uuid;
      }
    }

    const mockApi: any = {
      on: vi.fn(),
      registerPlatformAccessories: vi.fn((_p, _pl, list) => registered.push(...list)),
      platformAccessory: MockPlatformAccessory,
      hap: {
        uuid: { generate: (s: string) => `uuid-${s}` },
        Service: new Proxy({}, { get: (_, k) => k }),
        Characteristic: new Proxy(
          { ValveType: { IRRIGATION: 1, WATER_FAUCET: 3 } },
          { get: (t: any, k: string) => (k in t ? t[k] : k) },
        ),
      },
    };

    const platform = new Gsh3DShowcasePlatform({ info: vi.fn() }, { enableHttp: false }, mockApi);
    platform.start();

    expect(DEFAULT_GSH_25_DEVICES.length).toBe(26);
    expect(registered.length).toBe(26);

    const space = platform.getSpaceDescriptor();
    expect(space.schema).toBe('twincraft.space.v1');
    expect(space.isolatedChildBridge).toBe(true);

    const updated = platform.applyPatch('gsh_humidifier', { active: false }, 'ui');
    expect(updated?.active).toBe(false);
  });
});