import fs from 'fs-extra';
import type { API, CharacteristicValue, PlatformAccessory, Service } from 'homebridge';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { GshInboundAuthBundle, InboundDeviceSeed, PluginConfig } from './interfaces.js';
import { Log } from './logger.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';

export const INBOUND_MANUFACTURER = 'homebridge-gsh-inbound';
export const INBOUND_SERIAL_PREFIX = 'GSH-IN-';

export interface NormalizedInboundDevice {
  id: string;
  name: string;
  category: 'LIGHT' | 'THERMOSTAT' | 'FAN' | 'SWITCH' | 'OUTLET';
  manufacturer: string;
  model: string;
  source: 'sdm' | 'webhook' | 'config';
  sdmResourceName?: string;
  executeWebhookUrl?: string;
  capabilities: {
    brightness?: boolean;
    colorHsv?: boolean;
    colorTemp?: boolean;
    fanSpeedSteps?: number;
    fanSwing?: boolean;
    thermostatModes?: string[];
  };
  state: {
    on?: boolean;
    brightness?: number;
    hue?: number;
    saturation?: number;
    colorTempK?: number;
    currentTempC?: number;
    targetTempC?: number;
    thermostatMode?: 'OFF' | 'HEAT' | 'COOL' | 'HEATCOOL';
    fanSpeedPct?: number;
    fanSwing?: boolean;
    outletInUse?: boolean;
  };
}

export function clampMired(kelvin: number): number {
  if (!Number.isFinite(kelvin) || kelvin <= 0) {
    return 250;
  }
  const mired = Math.round(1000000 / kelvin);
  return Math.max(153, Math.min(454, mired));
}

export function miredToKelvin(mired: number): number {
  if (!Number.isFinite(mired) || mired <= 0) {
    return 4000;
  }
  return Math.max(2000, Math.min(6500, Math.round(1000000 / mired)));
}

export function detectLanIpv4(): string {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface && iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

export class GshInboundManager {
  public readonly enabled: boolean;

  private readonly accessories = new Map<string, PlatformAccessory>();

  private readonly devices = new Map<string, NormalizedInboundDevice>();

  private readonly authPath: string;

  private authBundle: GshInboundAuthBundle = {};

  private pollTimer?: ReturnType<typeof setInterval>;

  private webhookServer?: http.Server;

  private readonly pollIntervalSec: number;

  private outboundIdsProvider: () => Set<string> = () => new Set<string>();

  private outboundNamesProvider: () => Set<string> = () => new Set<string>();

  constructor(
    private readonly api: API,
    private readonly log: Log,
    private readonly config: PluginConfig,
  ) {
    this.enabled = Boolean(this.config?.inbound);
    this.pollIntervalSec = Math.max(30, Number(this.config?.inboundPollSec) || 60);
    const storageDir = typeof this.api?.user?.storagePath === 'function'
      ? path.join(this.api.user.storagePath(), 'persist')
      : path.join(os.tmpdir(), 'homebridge-gsh-persist');
    this.authPath = path.join(storageDir, 'gsh-inbound-auth.json');
    this.mergeConfigAuth();
  }

  public bindOutboundRegistry(
    idsFn: () => Set<string>,
    namesFn: () => Set<string>,
  ): void {
    this.outboundIdsProvider = idsFn;
    this.outboundNamesProvider = namesFn;
  }

  public configureAccessory(accessory: PlatformAccessory): void {
    this.accessories.set(accessory.UUID, accessory);
  }

  public async start(): Promise<void> {
    if (!this.enabled) {
      return;
    }

    await this.loadPersistedAuth();
    this.mergeConfigAuth();

    const lanIp = detectLanIpv4();
    this.log.info(`[GshDuplex-Inbound] Starting Google -> HomeKit inbound sync on LAN ${lanIp}...`);

    if (this.config.inboundWebhookPort) {
      this.startWebhookServer(Number(this.config.inboundWebhookPort));
    }

    await this.syncOnce();

    this.pollTimer = setInterval(() => {
      this.syncOnce().catch((err) => {
        this.log.error(`[GshDuplex-Inbound] Poll error: ${err.message}`);
      });
    }, this.pollIntervalSec * 1000);
  }

  public async stop(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
    if (this.webhookServer) {
      await new Promise<void>((resolve) => {
        this.webhookServer!.close(() => resolve());
      });
      this.webhookServer = undefined;
    }
  }

  public async handleCloudDuplexAuth(bundle: GshInboundAuthBundle): Promise<void> {
    if (!bundle || typeof bundle !== 'object') {
      return;
    }
    this.authBundle = {
      ...this.authBundle,
      ...bundle,
    };
    await fs.ensureDir(path.dirname(this.authPath));
    await fs.writeJson(this.authPath, this.authBundle, { spaces: 2 });
    this.log.info('[GshDuplex-Inbound] Updated inbound auth bundle via gsh.homebridge.ca DuplexAuth hook');
    if (this.enabled) {
      await this.syncOnce();
    }
  }

  public shouldImportDevice(candidate: {
    id: string;
    name: string;
    type?: string;
    manufacturer?: string;
    model?: string;
    serialNumber?: string;
  }): boolean {
    if (!candidate || !candidate.id || !candidate.name) {
      return false;
    }

    const mfr = String(candidate.manufacturer || '').toLowerCase();
    const mdl = String(candidate.model || '').toLowerCase();
    const sn = String(candidate.serialNumber || '');
    const devType = String(candidate.type || '').toUpperCase();

    // 1. Never import our own inbound accessories or Homebridge-originated exports
    if (
      mfr === INBOUND_MANUFACTURER
      || mfr.includes('homebridge')
      || mdl.includes('homebridge')
      || sn.startsWith(INBOUND_SERIAL_PREFIX)
    ) {
      return false;
    }

    // 2. Skip Google Nest Hub / Speaker / Chromecast media-only endpoints & synthetic room groups
    if (
      devType.includes('SPEAKER')
      || devType.includes('DISPLAY')
      || devType.includes('CHROMECAST')
      || devType.includes('SCENE')
      || candidate.id.startsWith('virtual@')
      || candidate.id.startsWith('group:')
    ) {
      return false;
    }

    // 3. Skip any device ID or normalized display name currently exported outbound by Hap
    const exportedIds = this.outboundIdsProvider();
    if (exportedIds.has(candidate.id) || (sn && exportedIds.has(sn))) {
      return false;
    }

    const normName = candidate.name.trim().toLowerCase();
    const exportedNames = this.outboundNamesProvider();
    if (exportedNames.has(normName)) {
      return false;
    }

    return true;
  }

  public async syncOnce(): Promise<number> {
    if (!this.enabled) {
      return 0;
    }

    const discovered: NormalizedInboundDevice[] = [];

    // Source A: Declarative / Webhook-backed Google-only devices in config
    if (Array.isArray(this.config.inboundDevices)) {
      for (const seed of this.config.inboundDevices) {
        if (!this.shouldImportDevice(seed)) {
          continue;
        }
        discovered.push(this.normalizeSeedDevice(seed, 'config'));
      }
    }

    // Source B: Google Smart Device Management (SDM) OAuth2 REST API (Nest Thermostats / SDM devices)
    if (this.authBundle.sdmProjectId && (this.authBundle.refreshToken || this.authBundle.accessToken)) {
      try {
        const sdmDevices = await this.fetchSdmDevices();
        for (const dev of sdmDevices) {
          if (this.shouldImportDevice(dev)) {
            discovered.push(dev);
          }
        }
      } catch (err: any) {
        this.log.warn(`[GshDuplex-Inbound] SDM sync warning: ${err.message}`);
      }
    }

    let importedCount = 0;
    for (const dev of discovered) {
      this.devices.set(dev.id, dev);
      this.upsertHomeKitAccessory(dev);
      importedCount++;
    }

    if (importedCount > 0) {
      const summary = discovered.map((d) => `${d.name} [${d.category}]`).join(', ');
      this.log.debug(`[GshDuplex-Inbound] Synced ${importedCount} Google-only device(s) (0 loops): ${summary}`);
    }

    return importedCount;
  }

  public ingestWebhookDevices(seeds: InboundDeviceSeed[]): number {
    let count = 0;
    for (const seed of seeds) {
      if (!this.shouldImportDevice(seed)) {
        continue;
      }
      const norm = this.normalizeSeedDevice(seed, 'webhook');
      this.devices.set(norm.id, norm);
      this.upsertHomeKitAccessory(norm);
      count++;
    }
    return count;
  }

  private async loadPersistedAuth(): Promise<void> {
    try {
      if (await fs.pathExists(this.authPath)) {
        this.authBundle = await fs.readJson(this.authPath);
      }
    } catch (err: any) {
      this.log.warn(`[GshDuplex-Inbound] Could not read persisted auth bundle: ${err.message}`);
    }
  }

  private mergeConfigAuth(): void {
    if (this.config.sdmProjectId) {
      this.authBundle.sdmProjectId = this.config.sdmProjectId;
    }
    if (this.config.googleClientId) {
      this.authBundle.clientId = this.config.googleClientId;
    }
    if (this.config.googleClientSecret) {
      this.authBundle.clientSecret = this.config.googleClientSecret;
    }
    if (this.config.googleRefreshToken) {
      this.authBundle.refreshToken = this.config.googleRefreshToken;
    }
    if (this.config.inboundExecuteWebhookUrl) {
      this.authBundle.webhookUrl = this.config.inboundExecuteWebhookUrl;
    }
    if (this.config.inboundWebhookSecret) {
      this.authBundle.webhookSecret = this.config.inboundWebhookSecret;
    }
  }

  private async ensureGoogleAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.authBundle.accessToken && this.authBundle.expiresAt && now < this.authBundle.expiresAt - 60000) {
      return this.authBundle.accessToken;
    }
    if (!this.authBundle.refreshToken || !this.authBundle.clientId || !this.authBundle.clientSecret) {
      if (this.authBundle.accessToken) {
        return this.authBundle.accessToken;
      }
      throw new Error('Missing Google OAuth2 clientId/clientSecret/refreshToken for SDM polling');
    }

    const body = new URLSearchParams({
      client_id: this.authBundle.clientId,
      client_secret: this.authBundle.clientSecret,
      refresh_token: this.authBundle.refreshToken,
      grant_type: 'refresh_token',
    });

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!res.ok) {
      throw new Error(`Google OAuth2 token refresh failed (HTTP ${res.status})`);
    }
    const json: any = await res.json();
    this.authBundle.accessToken = json.access_token;
    this.authBundle.expiresAt = Date.now() + (Number(json.expires_in) || 3600) * 1000;
    return this.authBundle.accessToken!;
  }

  private async fetchSdmDevices(): Promise<NormalizedInboundDevice[]> {
    const token = await this.ensureGoogleAccessToken();
    const url = `https://smartdevicemanagement.googleapis.com/v1/enterprises/${this.authBundle.sdmProjectId}/devices`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`SDM devices list returned HTTP ${res.status}`);
    }
    const payload: any = await res.json();
    const list: NormalizedInboundDevice[] = [];

    for (const raw of payload.devices || []) {
      const traits = raw.traits || {};
      const resourceName = String(raw.name || '');
      const shortId = resourceName.split('/').pop() || resourceName;
      const customName = traits['sdm.devices.traits.Info']?.customName
        || raw.parentRelations?.[0]?.displayName
        || `Nest ${shortId.slice(-6)}`;
      const rawType = String(raw.type || '');

      if (rawType.includes('THERMOSTAT') || traits['sdm.devices.traits.ThermostatMode']) {
        const modeRaw = String(traits['sdm.devices.traits.ThermostatMode']?.mode || 'OFF').toUpperCase();
        const ambientC = traits['sdm.devices.traits.Temperature']?.ambientTemperatureCelsius;
        const heatC = traits['sdm.devices.traits.ThermostatTemperatureSetpoint']?.heatCelsius;
        const coolC = traits['sdm.devices.traits.ThermostatTemperatureSetpoint']?.coolCelsius;
        const targetC = modeRaw === 'COOL' ? (coolC ?? heatC ?? ambientC ?? 22) : (heatC ?? coolC ?? ambientC ?? 20);

        list.push({
          id: `sdm:${shortId}`,
          name: customName,
          category: 'THERMOSTAT',
          manufacturer: 'Google Nest',
          model: rawType.split('.').pop() || 'Thermostat',
          source: 'sdm',
          sdmResourceName: resourceName,
          capabilities: {
            thermostatModes: traits['sdm.devices.traits.ThermostatMode']?.availableModes || ['OFF', 'HEAT', 'COOL', 'HEATCOOL'],
          },
          state: {
            currentTempC: typeof ambientC === 'number' ? ambientC : 21,
            targetTempC: typeof targetC === 'number' ? targetC : 21,
            thermostatMode: (['OFF', 'HEAT', 'COOL', 'HEATCOOL'].includes(modeRaw) ? modeRaw : 'OFF') as any,
          },
        });
      }
    }

    return list;
  }

  private normalizeSeedDevice(seed: InboundDeviceSeed, source: 'config' | 'webhook'): NormalizedInboundDevice {
    const rawType = String(seed.type || 'SWITCH').toUpperCase().replace(/^ACTION\.DEVICES\.TYPES\./, '');
    let category: NormalizedInboundDevice['category'] = 'SWITCH';
    if (rawType.includes('LIGHT')) {
      category = 'LIGHT';
    } else if (rawType.includes('THERMOSTAT') || rawType.includes('AC_UNIT')) {
      category = 'THERMOSTAT';
    } else if (rawType.includes('FAN') || rawType.includes('PURIFIER')) {
      category = 'FAN';
    } else if (rawType.includes('OUTLET') || rawType.includes('PLUG')) {
      category = 'OUTLET';
    }

    const traits = (seed.traits || []).map((t) => t.toLowerCase());
    const st = seed.state || {};
    const existing = this.devices.get(seed.id);

    return {
      id: seed.id,
      name: seed.name,
      category,
      manufacturer: seed.manufacturer || 'Google Home',
      model: seed.model || `GSH ${category}`,
      source,
      executeWebhookUrl: seed.executeWebhookUrl || this.authBundle.webhookUrl,
      capabilities: {
        brightness: category === 'LIGHT' && (traits.some((t) => t.includes('brightness')) || st.brightness !== undefined),
        colorHsv: category === 'LIGHT' && (traits.some((t) => t.includes('colorsetting')) && seed.attributes?.colorModel === 'hsv' || st.hue !== undefined),
        colorTemp: category === 'LIGHT' && (Boolean(seed.attributes?.colorTemperatureRange) || st.colorTempK !== undefined),
        fanSpeedSteps: Number(seed.attributes?.maxFanSpeedSteps) || undefined,
        fanSwing: traits.some((t) => t.includes('swing') || t.includes('toggles')) || st.fanSwing !== undefined,
      },
      state: {
        on: st.on !== undefined ? Boolean(st.on) : (existing?.state.on ?? false),
        brightness: typeof st.brightness === 'number' ? st.brightness : (existing?.state.brightness ?? 100),
        hue: typeof st.hue === 'number' ? st.hue : (existing?.state.hue ?? 0),
        saturation: typeof st.saturation === 'number' ? st.saturation : (existing?.state.saturation ?? 0),
        colorTempK: typeof st.colorTempK === 'number' ? st.colorTempK : (existing?.state.colorTempK ?? 4000),
        currentTempC: typeof st.thermostatTemperatureAmbient === 'number'
          ? st.thermostatTemperatureAmbient
          : (typeof st.currentTempC === 'number' ? st.currentTempC : (existing?.state.currentTempC ?? 21)),
        targetTempC: typeof st.thermostatTemperatureSetpoint === 'number'
          ? st.thermostatTemperatureSetpoint
          : (typeof st.targetTempC === 'number' ? st.targetTempC : (existing?.state.targetTempC ?? 21)),
        thermostatMode: (String(st.thermostatMode || existing?.state.thermostatMode || 'OFF').toUpperCase()) as any,
        fanSpeedPct: typeof st.fanSpeedPct === 'number' ? st.fanSpeedPct : (existing?.state.fanSpeedPct ?? 100),
        fanSwing: st.fanSwing !== undefined ? Boolean(st.fanSwing) : (existing?.state.fanSwing ?? false),
        outletInUse: st.outletInUse !== undefined ? Boolean(st.outletInUse) : Boolean(st.on),
      },
    };
  }

  private upsertHomeKitAccessory(dev: NormalizedInboundDevice): PlatformAccessory {
    const hap = this.api.hap;
    const uuid = hap.uuid.generate(`${PLUGIN_NAME}:inbound:${dev.id}`);
    let accessory = this.accessories.get(uuid);
    const isNew = !accessory;

    if (!accessory) {
      accessory = new this.api.platformAccessory(dev.name, uuid);
      this.accessories.set(uuid, accessory);
    }

    accessory.context.gshInboundId = dev.id;
    const serial = `${INBOUND_SERIAL_PREFIX}${dev.id}`.slice(0, 64);

    const infoSvc = accessory.getService(hap.Service.AccessoryInformation)
      || accessory.addService(hap.Service.AccessoryInformation);
    infoSvc
      .setCharacteristic(hap.Characteristic.Manufacturer, INBOUND_MANUFACTURER)
      .setCharacteristic(hap.Characteristic.Model, dev.model)
      .setCharacteristic(hap.Characteristic.SerialNumber, serial)
      .setCharacteristic(hap.Characteristic.Name, dev.name);

    this.bindCategoryService(accessory, dev);

    if (isNew) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.log.info(`[GshDuplex-Inbound] Registered Google-only accessory in HomeKit: ${dev.name} (${dev.category})`);
    } else {
      this.api.updatePlatformAccessories([accessory]);
    }

    return accessory;
  }

  private bindCategoryService(accessory: PlatformAccessory, dev: NormalizedInboundDevice): void {
    const { Service: Svc, Characteristic: Char } = this.api.hap;
    let svc: Service;

    if (dev.category === 'LIGHT') {
      svc = accessory.getService(Svc.Lightbulb) || accessory.addService(Svc.Lightbulb, dev.name);
      svc.updateCharacteristic(Char.On, Boolean(dev.state.on));
      this.bindSetter(svc, Char.On, async (val) => {
        dev.state.on = Boolean(val);
        await this.dispatchCommand(dev, 'action.devices.commands.OnOff', { on: dev.state.on });
      });

      if (dev.capabilities.brightness) {
        svc.updateCharacteristic(Char.Brightness, dev.state.brightness ?? 100);
        this.bindSetter(svc, Char.Brightness, async (val) => {
          dev.state.brightness = Number(val);
          dev.state.on = dev.state.brightness > 0;
          await this.dispatchCommand(dev, 'action.devices.commands.BrightnessAbsolute', { brightness: dev.state.brightness });
        });
      }

      if (dev.capabilities.colorTemp) {
        svc.updateCharacteristic(Char.ColorTemperature, clampMired(dev.state.colorTempK ?? 4000));
        this.bindSetter(svc, Char.ColorTemperature, async (val) => {
          dev.state.colorTempK = miredToKelvin(Number(val));
          dev.state.saturation = 0;
          await this.dispatchCommand(dev, 'action.devices.commands.ColorAbsolute', {
            color: { temperature: dev.state.colorTempK },
          });
        });
      }

      if (dev.capabilities.colorHsv) {
        if (dev.capabilities.colorTemp && (this.api.hap as any).AdaptiveLightingController && !(accessory as any)._gshAlCtrl) {
          try {
            const alCtrl = new (this.api.hap as any).AdaptiveLightingController(svc);
            (accessory as any).configureController?.(alCtrl);
            (accessory as any)._gshAlCtrl = alCtrl;
          } catch {
            // Safe fallback when running under unit test mocks
          }
        }
        svc.updateCharacteristic(Char.Hue, dev.state.hue ?? 0);
        svc.updateCharacteristic(Char.Saturation, dev.state.saturation ?? 0);
        let colorTimer: ReturnType<typeof setTimeout> | undefined;
        const scheduleHsv = () => {
          if (colorTimer) {
            clearTimeout(colorTimer);
          }
          colorTimer = setTimeout(() => {
            colorTimer = undefined;
            if (dev.capabilities.colorTemp && (dev.state.saturation ?? 0) <= 6) {
              dev.state.colorTempK = 4000;
              this.dispatchCommand(dev, 'action.devices.commands.ColorAbsolute', {
                color: { temperature: 4000 },
              }).catch(() => {});
              return;
            }
            this.dispatchCommand(dev, 'action.devices.commands.ColorAbsolute', {
              color: {
                spectrumHSV: {
                  hue: dev.state.hue ?? 0,
                  saturation: (dev.state.saturation ?? 100) / 100,
                  value: Math.max(0.1, (dev.state.brightness ?? 100) / 100),
                },
              },
            }).catch(() => {});
          }, 90);
        };
        this.bindSetter(svc, Char.Hue, async (val) => {
          dev.state.hue = Number(val);
          scheduleHsv();
        });
        this.bindSetter(svc, Char.Saturation, async (val) => {
          dev.state.saturation = Number(val);
          scheduleHsv();
        });
      }
    } else if (dev.category === 'THERMOSTAT') {
      svc = accessory.getService(Svc.Thermostat) || accessory.addService(Svc.Thermostat, dev.name);
      const modeMap: Record<string, number> = {
        OFF: Char.TargetHeatingCoolingState.OFF,
        HEAT: Char.TargetHeatingCoolingState.HEAT,
        COOL: Char.TargetHeatingCoolingState.COOL,
        HEATCOOL: Char.TargetHeatingCoolingState.AUTO,
      };
      const hkTargetMode = modeMap[dev.state.thermostatMode || 'OFF'] ?? Char.TargetHeatingCoolingState.OFF;
      const hkCurrentMode = hkTargetMode === Char.TargetHeatingCoolingState.AUTO
        ? Char.CurrentHeatingCoolingState.HEAT
        : hkTargetMode;

      svc.updateCharacteristic(Char.CurrentTemperature, dev.state.currentTempC ?? 21);
      svc.updateCharacteristic(Char.TargetTemperature, dev.state.targetTempC ?? 21);
      svc.updateCharacteristic(Char.CurrentHeatingCoolingState, hkCurrentMode);
      svc.updateCharacteristic(Char.TargetHeatingCoolingState, hkTargetMode);

      this.bindSetter(svc, Char.TargetHeatingCoolingState, async (val) => {
        const rev: Record<number, 'OFF' | 'HEAT' | 'COOL' | 'HEATCOOL'> = {
          [Char.TargetHeatingCoolingState.OFF]: 'OFF',
          [Char.TargetHeatingCoolingState.HEAT]: 'HEAT',
          [Char.TargetHeatingCoolingState.COOL]: 'COOL',
          [Char.TargetHeatingCoolingState.AUTO]: 'HEATCOOL',
        };
        dev.state.thermostatMode = rev[Number(val)] || 'OFF';
        await this.dispatchCommand(dev, 'action.devices.commands.ThermostatSetMode', {
          thermostatMode: dev.state.thermostatMode.toLowerCase(),
        });
      });

      this.bindSetter(svc, Char.TargetTemperature, async (val) => {
        dev.state.targetTempC = Number(val);
        await this.dispatchCommand(dev, 'action.devices.commands.ThermostatTemperatureSetpoint', {
          thermostatTemperatureSetpoint: dev.state.targetTempC,
        });
      });
    } else if (dev.category === 'FAN') {
      svc = accessory.getService(Svc.Fanv2) || accessory.addService(Svc.Fanv2, dev.name);
      svc.updateCharacteristic(Char.Active, dev.state.on ? Char.Active.ACTIVE : Char.Active.INACTIVE);
      this.bindSetter(svc, Char.Active, async (val) => {
        dev.state.on = Number(val) === Char.Active.ACTIVE;
        await this.dispatchCommand(dev, 'action.devices.commands.OnOff', { on: dev.state.on });
      });

      const rotChar = svc.getCharacteristic(Char.RotationSpeed);
      if (dev.capabilities.fanSpeedSteps && dev.capabilities.fanSpeedSteps > 0 && dev.capabilities.fanSpeedSteps <= 12) {
        const minStep = Math.max(1, Math.round(100 / dev.capabilities.fanSpeedSteps));
        rotChar.setProps({ minValue: 0, maxValue: 100, minStep });
      }
      svc.updateCharacteristic(Char.RotationSpeed, dev.state.fanSpeedPct ?? 100);
      this.bindSetter(svc, Char.RotationSpeed, async (val) => {
        dev.state.fanSpeedPct = Number(val);
        await this.dispatchCommand(dev, 'action.devices.commands.SetFanSpeed', {
          fanSpeedPercent: dev.state.fanSpeedPct,
        });
      });

      if (dev.capabilities.fanSwing) {
        svc.updateCharacteristic(
          Char.SwingMode,
          dev.state.fanSwing ? Char.SwingMode.SWING_ENABLED : Char.SwingMode.SWING_DISABLED,
        );
        this.bindSetter(svc, Char.SwingMode, async (val) => {
          dev.state.fanSwing = Number(val) === Char.SwingMode.SWING_ENABLED;
          await this.dispatchCommand(dev, 'action.devices.commands.SetToggles', {
            updateToggleSettings: { oscillation: dev.state.fanSwing },
          });
        });
      }
    } else if (dev.category === 'OUTLET') {
      svc = accessory.getService(Svc.Outlet) || accessory.addService(Svc.Outlet, dev.name);
      svc.updateCharacteristic(Char.On, Boolean(dev.state.on));
      svc.updateCharacteristic(Char.OutletInUse, Boolean(dev.state.outletInUse ?? dev.state.on));
      this.bindSetter(svc, Char.On, async (val) => {
        dev.state.on = Boolean(val);
        dev.state.outletInUse = dev.state.on;
        svc.updateCharacteristic(Char.OutletInUse, dev.state.outletInUse);
        await this.dispatchCommand(dev, 'action.devices.commands.OnOff', { on: dev.state.on });
      });
    } else {
      svc = accessory.getService(Svc.Switch) || accessory.addService(Svc.Switch, dev.name);
      svc.updateCharacteristic(Char.On, Boolean(dev.state.on));
      this.bindSetter(svc, Char.On, async (val) => {
        dev.state.on = Boolean(val);
        await this.dispatchCommand(dev, 'action.devices.commands.OnOff', { on: dev.state.on });
      });
    }
  }

  private bindSetter(
    service: Service,
    charType: any,
    handler: (value: CharacteristicValue) => Promise<void>,
  ): void {
    const characteristic = service.getCharacteristic(charType);
    characteristic.removeAllListeners('set');
    characteristic.onSet(async (value) => {
      await handler(value);
    });
  }

  private async dispatchCommand(
    dev: NormalizedInboundDevice,
    command: string,
    params: Record<string, any>,
  ): Promise<void> {
    if (dev.source === 'sdm' && dev.sdmResourceName) {
      await this.executeSdmCommand(dev, command, params);
      return;
    }

    const webhook = dev.executeWebhookUrl || this.authBundle.webhookUrl;
    if (webhook) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.authBundle.webhookSecret) {
        headers['X-GSH-Secret'] = this.authBundle.webhookSecret;
      }
      const res = await fetch(webhook, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          deviceId: dev.id,
          deviceName: dev.name,
          command,
          params,
        }),
      });
      if (!res.ok) {
        throw new Error(`Inbound execute webhook failed (HTTP ${res.status})`);
      }
    }
  }

  private async executeSdmCommand(
    dev: NormalizedInboundDevice,
    command: string,
    params: Record<string, any>,
  ): Promise<void> {
    const token = await this.ensureGoogleAccessToken();
    let sdmCmd: string;
    let sdmParams: Record<string, any>;

    if (command === 'action.devices.commands.ThermostatSetMode') {
      sdmCmd = 'sdm.devices.commands.ThermostatMode.SetMode';
      sdmParams = { mode: String(params.thermostatMode || 'OFF').toUpperCase() };
    } else if (command === 'action.devices.commands.ThermostatTemperatureSetpoint') {
      const mode = dev.state.thermostatMode || 'HEAT';
      if (mode === 'COOL') {
        sdmCmd = 'sdm.devices.commands.ThermostatTemperatureSetpoint.SetCool';
        sdmParams = { coolCelsius: Number(params.thermostatTemperatureSetpoint) };
      } else {
        sdmCmd = 'sdm.devices.commands.ThermostatTemperatureSetpoint.SetHeat';
        sdmParams = { heatCelsius: Number(params.thermostatTemperatureSetpoint) };
      }
    } else {
      return;
    }

    const url = `https://smartdevicemanagement.googleapis.com/v1/${dev.sdmResourceName}:executeCommand`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ command: sdmCmd, params: sdmParams }),
    });
    if (!res.ok) {
      throw new Error(`SDM executeCommand failed (HTTP ${res.status})`);
    }
  }

  private startWebhookServer(port: number): void {
    this.webhookServer = http.createServer((req, res) => {
      const expectedSecret = this.authBundle.webhookSecret || this.config.inboundWebhookSecret;
      if (expectedSecret && req.headers['x-gsh-secret'] !== expectedSecret) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }

      if (req.method === 'POST' && (req.url === '/gsh-inbound/sync' || req.url === '/gsh-inbound/state')) {
        let raw = '';
        req.on('data', (chunk) => {
          raw += chunk;
        });
        req.on('end', () => {
          try {
            const parsed = JSON.parse(raw || '{}');
            const devices: InboundDeviceSeed[] = Array.isArray(parsed.devices)
              ? parsed.devices
              : (parsed.device ? [parsed.device] : []);
            const imported = this.ingestWebhookDevices(devices);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: 'ok', imported }));
          } catch (err: any) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
        });
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
    });

    this.webhookServer.listen(port, '0.0.0.0', () => {
      this.log.info(`[GshDuplex-Inbound] Local inbound webhook listening on port ${port}`);
    });
  }
}
