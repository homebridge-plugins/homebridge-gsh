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

const FALLBACK_SNAPSHOT_JPG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////'
  + '////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAA'
  + 'AAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64',
);

export type InboundDeviceCategory =
  | 'LIGHT'
  | 'THERMOSTAT'
  | 'AIR_PURIFIER'
  | 'FAN'
  | 'SWITCH'
  | 'OUTLET'
  | 'DOORBELL'
  | 'CAMERA'
  | 'OCCUPANCY_SENSOR'
  | 'MOTION_SENSOR'
  | 'CONTACT_SENSOR'
  | 'LOCK'
  | 'BLINDS'
  | 'GARAGE'
  | 'SECURITY_SYSTEM'
  | 'VALVE'
  | 'LEAK_SENSOR'
  | 'SMOKE_SENSOR'
  | 'CO_SENSOR'
  | 'HUMIDITY_SENSOR'
  | 'LIGHT_SENSOR'
  | 'TEMP_SENSOR';

export interface NormalizedInboundDevice {
  id: string;
  name: string;
  category: InboundDeviceCategory;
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
    hasMotion?: boolean;
    hasPresence?: boolean;
    hasBattery?: boolean;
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
    locked?: boolean;
    jammed?: boolean;
    openPercent?: number;
    armedState?: 'STAY' | 'AWAY' | 'NIGHT' | 'DISARMED';
    motionDetected?: boolean;
    occupancyDetected?: boolean;
    contactOpen?: boolean;
    leakDetected?: boolean;
    smokeDetected?: boolean;
    coDetected?: boolean;
    humidityPct?: number;
    lux?: number;
    batteryPct?: number;
    snapshotUrl?: string;
    doorbellChimeSeq?: number;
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

  private readonly mutationMeta = new Map<string, {
    lastMutationAt: number;
    settleUntil: number;
    inFlightOps: number;
    pendingTimers: number;
    expected: Partial<NormalizedInboundDevice['state']> | null;
  }>();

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

    const pollStartedAt = Date.now();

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

    const overrides = this.config.inboundOverrides || {};
    const disabledSet = new Set((this.config.inboundDisabledCategories || []).map((c) => String(c).toUpperCase()));
    let importedCount = 0;
    const activeList: NormalizedInboundDevice[] = [];

    for (const dev of discovered) {
      const ov = overrides[dev.id];
      if (ov?.exclude) {
        continue;
      }
      if (ov?.category && ov.category !== 'AUTO') {
        dev.category = ov.category as InboundDeviceCategory;
      }
      if (ov?.name && ov.name.trim()) {
        dev.name = ov.name.trim();
      }
      const isSensor = dev.category.endsWith('_SENSOR');
      if (disabledSet.has(dev.category) || (isSensor && disabledSet.has('SENSORS'))) {
        continue;
      }
      const prev = this.devices.get(dev.id);
      if (prev && !this.shouldAcceptInboundState(prev, dev, pollStartedAt)) {
        dev.state = { ...prev.state };
      } else if (prev) {
        Object.assign(prev.state, dev.state);
        dev.state = prev.state;
      }
      this.devices.set(dev.id, dev);
      this.upsertHomeKitAccessory(dev);
      activeList.push(dev);
      importedCount++;
    }

    await this.writeUiInventorySnapshot(activeList);

    if (importedCount > 0) {
      const summary = activeList.map((d) => `${d.name} [${d.category}]`).join(', ');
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
      const prev = this.devices.get(seed.id);
      const norm = this.normalizeSeedDevice(seed, 'webhook');
      if (prev && !this.shouldAcceptInboundState(prev, norm, Date.now())) {
        norm.state = { ...prev.state };
      } else if (prev) {
        Object.assign(prev.state, norm.state);
        norm.state = prev.state;
      }
      this.devices.set(norm.id, norm);
      this.upsertHomeKitAccessory(norm);
      count++;
    }
    return count;
  }

  private async writeUiInventorySnapshot(inboundList: NormalizedInboundDevice[]): Promise<void> {
    try {
      const invPath = path.join(path.dirname(this.authPath), 'gsh-duplex-inventory.json');
      await fs.ensureDir(path.dirname(invPath));
      await fs.writeJson(invPath, {
        updatedAt: new Date().toISOString(),
        outboundCount: this.outboundIdsProvider().size,
        inbound: inboundList.map((d) => ({
          id: d.id,
          name: d.name,
          category: d.category,
          manufacturer: d.manufacturer,
          model: d.model,
          source: d.source,
        })),
      }, { spaces: 2 });
    } catch {
      // Ignore non-fatal UI telemetry write error
    }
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
    try {
      await fs.ensureDir(path.dirname(this.authPath));
      await fs.writeJson(this.authPath, this.authBundle, { spaces: 2 });
      await fs.writeJson(path.join(path.dirname(this.authPath), 'gsh-duplex-health.json'), {
        ecosystem: 'google_sh', status: 'healthy', detail: 'Google OAuth2 token refreshed & persisted', updatedAt: new Date().toISOString(),
      }, { spaces: 2 });
    } catch {
      // ignore
    }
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
      } else if (rawType.includes('DOORBELL') || traits['sdm.devices.traits.DoorbellChime']) {
        list.push({
          id: `sdm:${shortId}`,
          name: customName,
          category: 'DOORBELL',
          manufacturer: 'Google Nest',
          model: 'Nest Doorbell',
          source: 'sdm',
          sdmResourceName: resourceName,
          capabilities: {
            hasMotion: Boolean(traits['sdm.devices.traits.CameraMotion']),
            hasPresence: Boolean(traits['sdm.devices.traits.CameraPerson']),
          },
          state: {
            motionDetected: false,
            occupancyDetected: false,
          },
        });
      } else if (rawType.includes('CAMERA') || traits['sdm.devices.traits.CameraLiveStream']) {
        list.push({
          id: `sdm:${shortId}`,
          name: customName,
          category: 'CAMERA',
          manufacturer: 'Google Nest',
          model: 'Nest Cam',
          source: 'sdm',
          sdmResourceName: resourceName,
          capabilities: {
            hasMotion: Boolean(traits['sdm.devices.traits.CameraMotion']),
            hasPresence: Boolean(traits['sdm.devices.traits.CameraPerson']),
          },
          state: {
            motionDetected: false,
            occupancyDetected: false,
          },
        });
      }
    }

    return list;
  }

  private normalizeSeedDevice(seed: InboundDeviceSeed, source: 'config' | 'webhook'): NormalizedInboundDevice {
    const rawType = String(seed.type || 'SWITCH').toUpperCase().replace(/^ACTION\.DEVICES\.TYPES\./, '');
    let category: NormalizedInboundDevice['category'] = 'SWITCH';
    if (rawType.includes('DOORBELL')) {
      category = 'DOORBELL';
    } else if (rawType.includes('CAMERA')) {
      category = 'CAMERA';
    } else if (rawType.includes('LOCK')) {
      category = 'LOCK';
    } else if (rawType.includes('BLIND') || rawType.includes('CURTAIN') || rawType.includes('SHUTTER') || rawType.includes('AWNING')) {
      category = 'BLINDS';
    } else if (rawType.includes('GARAGE') || rawType.includes('GATE')) {
      category = 'GARAGE';
    } else if (rawType.includes('SECURITY')) {
      category = 'SECURITY_SYSTEM';
    } else if (rawType.includes('PURIFIER')) {
      category = 'AIR_PURIFIER';
    } else if (rawType.includes('FAN')) {
      category = 'FAN';
    } else if (rawType.includes('VALVE') || rawType.includes('SPRINKLER') || rawType.includes('FAUCET')) {
      category = 'VALVE';
    } else if (rawType.includes('LIGHT')) {
      category = 'LIGHT';
    } else if (rawType.includes('THERMOSTAT') || rawType.includes('AC_UNIT')) {
      category = 'THERMOSTAT';
    } else if (rawType.includes('OCCUPANCY') || rawType.includes('PRESENCE')) {
      category = 'OCCUPANCY_SENSOR';
    } else if (rawType.includes('MOTION')) {
      category = 'MOTION_SENSOR';
    } else if (rawType.includes('CONTACT')) {
      category = 'CONTACT_SENSOR';
    } else if (rawType.includes('LEAK') || rawType.includes('WATER')) {
      category = 'LEAK_SENSOR';
    } else if (rawType.includes('SMOKE') || rawType.includes('FIRE')) {
      category = 'SMOKE_SENSOR';
    } else if (rawType.includes('CARBON_MONOXIDE') || rawType === 'CO_SENSOR') {
      category = 'CO_SENSOR';
    } else if (rawType.includes('HUMIDITY')) {
      category = 'HUMIDITY_SENSOR';
    } else if (rawType.includes('LIGHT_SENSOR') || rawType.includes('ILLUMINANCE')) {
      category = 'LIGHT_SENSOR';
    } else if (rawType.includes('TEMP_SENSOR') || (rawType === 'SENSOR' && seed.state?.currentTempC !== undefined)) {
      category = 'TEMP_SENSOR';
    } else if (rawType.includes('OUTLET') || rawType.includes('PLUG')) {
      category = 'OUTLET';
    }

    const traits = (seed.traits || []).map((t) => t.toLowerCase());
    const existing = this.devices.get(seed.id);
    const rawSeedState = seed.state || {};
    const st = (source === 'config' && existing) ? {} : rawSeedState;

    return {
      id: seed.id,
      name: seed.name,
      category,
      manufacturer: seed.manufacturer || 'Google Home',
      model: seed.model || `GSH ${category}`,
      source,
      executeWebhookUrl: seed.executeWebhookUrl || this.authBundle.webhookUrl,
      capabilities: {
        brightness: category === 'LIGHT' && (traits.some((t) => t.includes('brightness')) || rawSeedState.brightness !== undefined),
        colorHsv: category === 'LIGHT' && (traits.some((t) => t.includes('colorsetting')) && seed.attributes?.colorModel === 'hsv'
          || rawSeedState.hue !== undefined),
        colorTemp: category === 'LIGHT' && (Boolean(seed.attributes?.colorTemperatureRange) || rawSeedState.colorTempK !== undefined),
        fanSpeedSteps: Number(seed.attributes?.maxFanSpeedSteps) || undefined,
        fanSwing: traits.some((t) => t.includes('swing') || t.includes('toggles')) || rawSeedState.fanSwing !== undefined,
        hasMotion: traits.some((t) => t.includes('motion')) || rawSeedState.motionDetected !== undefined,
        hasPresence: traits.some((t) => t.includes('occupancy') || t.includes('person')) || rawSeedState.occupancyDetected !== undefined,
        hasBattery: traits.some((t) => t.includes('energystorage')) || typeof rawSeedState.batteryPct === 'number',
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
        outletInUse: st.outletInUse !== undefined ? Boolean(st.outletInUse) : (st.on !== undefined ? Boolean(st.on) : (existing?.state.outletInUse
          ?? existing?.state.on ?? false)),
        locked: st.isLocked !== undefined ? Boolean(st.isLocked) : (st.locked !== undefined ? Boolean(st.locked) : (existing?.state.locked ?? true)),
        jammed: Boolean(st.isJammed ?? existing?.state.jammed ?? false),
        openPercent: typeof st.openPercent === 'number' ? st.openPercent : (existing?.state.openPercent ?? 0),
        armedState: (st.armedState || existing?.state.armedState || 'DISARMED') as any,
        motionDetected: st.motionDetected !== undefined ? Boolean(st.motionDetected) : (existing?.state.motionDetected ?? false),
        occupancyDetected: st.occupancyDetected !== undefined ? Boolean(st.occupancyDetected) : (existing?.state.occupancyDetected ?? false),
        contactOpen: st.contactOpen !== undefined ? Boolean(st.contactOpen) : (st.openPercent !== undefined ? Number(st.openPercent) > 0 : (
          existing?.state.contactOpen ?? false)),
        leakDetected: Boolean(st.leakDetected ?? existing?.state.leakDetected ?? false),
        smokeDetected: Boolean(st.smokeDetected ?? existing?.state.smokeDetected ?? false),
        coDetected: Boolean(st.coDetected ?? existing?.state.coDetected ?? false),
        humidityPct: typeof st.humidityAmbientPercent === 'number' ? st.humidityAmbientPercent : (typeof st.humidityPct === 'number' ? st.humidityPct : (
          existing?.state.humidityPct ?? 50)),
        lux: typeof st.lux === 'number' ? st.lux : (existing?.state.lux ?? 100),
        batteryPct: typeof st.batteryPct === 'number' ? st.batteryPct : (existing?.state.batteryPct ?? 100),
        snapshotUrl: st.snapshotUrl || existing?.state.snapshotUrl,
        doorbellChimeSeq: typeof st.doorbellChimeSeq === 'number' ? st.doorbellChimeSeq : existing?.state.doorbellChimeSeq,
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
          if (dev.capabilities.colorHsv) {
            svc.updateCharacteristic(Char.Saturation, 0);
          }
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
          const rec = this.getMutationRecord(dev.id);
          if (colorTimer) {
            clearTimeout(colorTimer);
          } else {
            rec.pendingTimers++;
          }
          this.markDeviceMutation(dev);
          colorTimer = setTimeout(() => {
            colorTimer = undefined;
            rec.pendingTimers = Math.max(0, rec.pendingTimers - 1);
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
    } else if (dev.category === 'AIR_PURIFIER') {
      svc = accessory.getService(Svc.AirPurifier) || accessory.addService(Svc.AirPurifier, dev.name);
      svc.updateCharacteristic(Char.Active, dev.state.on ? Char.Active.ACTIVE : Char.Active.INACTIVE);
      svc.updateCharacteristic(
        Char.CurrentAirPurifierState,
        dev.state.on ? Char.CurrentAirPurifierState.PURIFYING_AIR : Char.CurrentAirPurifierState.INACTIVE,
      );
      this.bindSetter(svc, Char.Active, async (val) => {
        dev.state.on = Number(val) === Char.Active.ACTIVE;
        await this.dispatchCommand(dev, 'action.devices.commands.OnOff', { on: dev.state.on });
      });
      if (dev.capabilities.fanSpeedSteps) {
        svc.updateCharacteristic(Char.RotationSpeed, dev.state.fanSpeedPct ?? 100);
        this.bindSetter(svc, Char.RotationSpeed, async (val) => {
          dev.state.fanSpeedPct = Number(val);
          await this.dispatchCommand(dev, 'action.devices.commands.SetFanSpeed', { fanSpeedPercent: dev.state.fanSpeedPct });
        });
      }
    } else if (dev.category === 'DOORBELL' || dev.category === 'CAMERA') {
      if (dev.category === 'DOORBELL') {
        svc = accessory.getService(Svc.Doorbell) || accessory.addService(Svc.Doorbell, dev.name);
        if (dev.state.doorbellChimeSeq && (accessory as any)._lastChimeSeq !== dev.state.doorbellChimeSeq) {
          if ((accessory as any)._lastChimeSeq !== undefined) {
            svc.updateCharacteristic(Char.ProgrammableSwitchEvent, Char.ProgrammableSwitchEvent.SINGLE_PRESS);
          }
          (accessory as any)._lastChimeSeq = dev.state.doorbellChimeSeq;
        }
      } else {
        svc = accessory.getService(Svc.MotionSensor) || accessory.addService(Svc.MotionSensor, dev.name);
        svc.updateCharacteristic(Char.MotionDetected, Boolean(dev.state.motionDetected));
      }
      if (dev.capabilities.hasMotion && dev.category === 'DOORBELL') {
        const mSvc = accessory.getService(Svc.MotionSensor) || accessory.addService(Svc.MotionSensor, `${dev.name} Motion`);
        mSvc.updateCharacteristic(Char.MotionDetected, Boolean(dev.state.motionDetected));
      }
      if (dev.capabilities.hasPresence) {
        const oSvc = accessory.getService(Svc.OccupancySensor) || accessory.addService(Svc.OccupancySensor, `${dev.name} Presence`);
        oSvc.updateCharacteristic(
          Char.OccupancyDetected,
          dev.state.occupancyDetected ? Char.OccupancyDetected.OCCUPANCY_DETECTED : Char.OccupancyDetected.OCCUPANCY_NOT_DETECTED,
        );
      }
      if ((this.api.hap as any).CameraController && !(accessory as any)._gshCamCtrl) {
        try {
          const camCtrl = new (this.api.hap as any).CameraController({
            cameraStreamCount: 2,
            delegate: {
              handleSnapshotRequest: async (_req: any, cb: (err?: Error, buf?: Buffer) => void) => {
                if (dev.state.snapshotUrl) {
                  try {
                    const r = await fetch(dev.state.snapshotUrl);
                    if (r.ok) {
                      cb(undefined, Buffer.from(await r.arrayBuffer()));
                      return;
                    }
                  } catch {
                    // Fallback to placeholder JPEG
                  }
                }
                cb(undefined, FALLBACK_SNAPSHOT_JPG);
              },
              prepareStream: (_req: any, cb: (err?: Error) => void) => cb(new Error('Snapshot-only delegate')),
              handleStreamRequest: () => {},
            },
            streamingOptions: {
              supportedCryptoSuites: [0],
              video: { resolutions: [[1280, 720, 15]], codec: { profiles: [0], levels: [0] } },
            },
          });
          (accessory as any).configureController?.(camCtrl);
          (accessory as any)._gshCamCtrl = camCtrl;
        } catch {
          // Safe fallback under unit test mocks
        }
      }
    } else if (dev.category === 'LOCK') {
      svc = accessory.getService(Svc.LockMechanism) || accessory.addService(Svc.LockMechanism, dev.name);
      const curLock = dev.state.jammed
        ? Char.LockCurrentState.JAMMED
        : (dev.state.locked ? Char.LockCurrentState.SECURED : Char.LockCurrentState.UNSECURED);
      svc.updateCharacteristic(Char.LockCurrentState, curLock);
      svc.updateCharacteristic(Char.LockTargetState, dev.state.locked ? Char.LockTargetState.SECURED : Char.LockTargetState.UNSECURED);
      this.bindSetter(svc, Char.LockTargetState, async (val) => {
        dev.state.locked = Number(val) === Char.LockTargetState.SECURED;
        svc.updateCharacteristic(Char.LockCurrentState, dev.state.locked ? Char.LockCurrentState.SECURED : Char.LockCurrentState.UNSECURED);
        await this.dispatchCommand(dev, 'action.devices.commands.LockUnlock', { lock: dev.state.locked });
      });
    } else if (dev.category === 'BLINDS') {
      svc = accessory.getService(Svc.WindowCovering) || accessory.addService(Svc.WindowCovering, dev.name);
      const pct = Math.max(0, Math.min(100, Math.round(dev.state.openPercent ?? 0)));
      svc.updateCharacteristic(Char.CurrentPosition, pct);
      svc.updateCharacteristic(Char.TargetPosition, pct);
      svc.updateCharacteristic(Char.PositionState, Char.PositionState.STOPPED);
      this.bindSetter(svc, Char.TargetPosition, async (val) => {
        dev.state.openPercent = Math.max(0, Math.min(100, Math.round(Number(val))));
        svc.updateCharacteristic(Char.CurrentPosition, dev.state.openPercent);
        await this.dispatchCommand(dev, 'action.devices.commands.OpenClose', { openPercent: dev.state.openPercent });
      });
    } else if (dev.category === 'GARAGE') {
      svc = accessory.getService(Svc.GarageDoorOpener) || accessory.addService(Svc.GarageDoorOpener, dev.name);
      const isOpen = (dev.state.openPercent ?? 0) > 0;
      svc.updateCharacteristic(Char.CurrentDoorState, isOpen ? Char.CurrentDoorState.OPEN : Char.CurrentDoorState.CLOSED);
      svc.updateCharacteristic(Char.TargetDoorState, isOpen ? Char.TargetDoorState.OPEN : Char.TargetDoorState.CLOSED);
      this.bindSetter(svc, Char.TargetDoorState, async (val) => {
        const wantOpen = Number(val) === Char.TargetDoorState.OPEN;
        dev.state.openPercent = wantOpen ? 100 : 0;
        svc.updateCharacteristic(Char.CurrentDoorState, wantOpen ? Char.CurrentDoorState.OPEN : Char.CurrentDoorState.CLOSED);
        await this.dispatchCommand(dev, 'action.devices.commands.OpenClose', { openPercent: dev.state.openPercent });
      });
    } else if (dev.category === 'SECURITY_SYSTEM') {
      svc = accessory.getService(Svc.SecuritySystem) || accessory.addService(Svc.SecuritySystem, dev.name);
      const st = dev.state.armedState === 'STAY' ? Char.SecuritySystemCurrentState.STAY_ARM
        : dev.state.armedState === 'AWAY' ? Char.SecuritySystemCurrentState.AWAY_ARM
          : dev.state.armedState === 'NIGHT' ? Char.SecuritySystemCurrentState.NIGHT_ARM
            : Char.SecuritySystemCurrentState.DISARMED;
      svc.updateCharacteristic(Char.SecuritySystemCurrentState, st);
      this.bindSetter(svc, Char.SecuritySystemTargetState, async (val) => {
        const arm = Number(val) !== Char.SecuritySystemTargetState.DISARM;
        dev.state.armedState = Number(val) === Char.SecuritySystemTargetState.STAY_ARM ? 'STAY'
          : Number(val) === Char.SecuritySystemTargetState.AWAY_ARM ? 'AWAY'
            : Number(val) === Char.SecuritySystemTargetState.NIGHT_ARM ? 'NIGHT' : 'DISARMED';
        await this.dispatchCommand(dev, 'action.devices.commands.ArmDisarm', { arm });
      });
    } else if (dev.category === 'VALVE') {
      svc = accessory.getService(Svc.Valve) || accessory.addService(Svc.Valve, dev.name);
      svc.updateCharacteristic(Char.ValveType, Char.ValveType.IRRIGATION);
      svc.updateCharacteristic(Char.Active, dev.state.on ? Char.Active.ACTIVE : Char.Active.INACTIVE);
      svc.updateCharacteristic(Char.InUse, dev.state.on ? Char.InUse.IN_USE : Char.InUse.NOT_IN_USE);
      this.bindSetter(svc, Char.Active, async (val) => {
        dev.state.on = Number(val) === Char.Active.ACTIVE;
        svc.updateCharacteristic(Char.InUse, dev.state.on ? Char.InUse.IN_USE : Char.InUse.NOT_IN_USE);
        await this.dispatchCommand(dev, 'action.devices.commands.StartStop', { start: dev.state.on });
      });
    } else if (dev.category === 'OCCUPANCY_SENSOR') {
      svc = accessory.getService(Svc.OccupancySensor) || accessory.addService(Svc.OccupancySensor, dev.name);
      svc.updateCharacteristic(
        Char.OccupancyDetected,
        dev.state.occupancyDetected ? Char.OccupancyDetected.OCCUPANCY_DETECTED : Char.OccupancyDetected.OCCUPANCY_NOT_DETECTED,
      );
    } else if (dev.category === 'MOTION_SENSOR') {
      svc = accessory.getService(Svc.MotionSensor) || accessory.addService(Svc.MotionSensor, dev.name);
      svc.updateCharacteristic(Char.MotionDetected, Boolean(dev.state.motionDetected));
    } else if (dev.category === 'CONTACT_SENSOR') {
      svc = accessory.getService(Svc.ContactSensor) || accessory.addService(Svc.ContactSensor, dev.name);
      svc.updateCharacteristic(
        Char.ContactSensorState,
        dev.state.contactOpen ? Char.ContactSensorState.CONTACT_NOT_DETECTED : Char.ContactSensorState.CONTACT_DETECTED,
      );
    } else if (dev.category === 'LEAK_SENSOR') {
      svc = accessory.getService(Svc.LeakSensor) || accessory.addService(Svc.LeakSensor, dev.name);
      svc.updateCharacteristic(
        Char.LeakDetected,
        dev.state.leakDetected ? Char.LeakDetected.LEAK_DETECTED : Char.LeakDetected.LEAK_NOT_DETECTED,
      );
    } else if (dev.category === 'SMOKE_SENSOR') {
      svc = accessory.getService(Svc.SmokeSensor) || accessory.addService(Svc.SmokeSensor, dev.name);
      svc.updateCharacteristic(
        Char.SmokeDetected,
        dev.state.smokeDetected ? Char.SmokeDetected.SMOKE_DETECTED : Char.SmokeDetected.SMOKE_NOT_DETECTED,
      );
    } else if (dev.category === 'CO_SENSOR') {
      svc = accessory.getService(Svc.CarbonMonoxideSensor) || accessory.addService(Svc.CarbonMonoxideSensor, dev.name);
      svc.updateCharacteristic(
        Char.CarbonMonoxideDetected,
        dev.state.coDetected ? Char.CarbonMonoxideDetected.CO_LEVELS_ABNORMAL : Char.CarbonMonoxideDetected.CO_LEVELS_NORMAL,
      );
    } else if (dev.category === 'HUMIDITY_SENSOR') {
      svc = accessory.getService(Svc.HumiditySensor) || accessory.addService(Svc.HumiditySensor, dev.name);
      svc.updateCharacteristic(Char.CurrentRelativeHumidity, dev.state.humidityPct ?? 50);
    } else if (dev.category === 'LIGHT_SENSOR') {
      svc = accessory.getService(Svc.LightSensor) || accessory.addService(Svc.LightSensor, dev.name);
      svc.updateCharacteristic(Char.CurrentAmbientLightLevel, Math.max(0.0001, dev.state.lux ?? 100));
    } else if (dev.category === 'TEMP_SENSOR') {
      svc = accessory.getService(Svc.TemperatureSensor) || accessory.addService(Svc.TemperatureSensor, dev.name);
      svc.updateCharacteristic(Char.CurrentTemperature, dev.state.currentTempC ?? 21);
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

    if (dev.capabilities.hasBattery && Svc.Battery) {
      const bSvc = accessory.getService(Svc.Battery) || accessory.addService(Svc.Battery, `${dev.name} Battery`);
      const pct = Math.max(0, Math.min(100, Math.round(dev.state.batteryPct ?? 100)));
      bSvc.updateCharacteristic(Char.BatteryLevel, pct);
      bSvc.updateCharacteristic(
        Char.StatusLowBattery,
        pct <= 20 ? Char.StatusLowBattery.BATTERY_LEVEL_LOW : Char.StatusLowBattery.BATTERY_LEVEL_NORMAL,
      );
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

  private getMutationRecord(id: string) {
    let rec = this.mutationMeta.get(id);
    if (!rec) {
      rec = {
        lastMutationAt: 0,
        settleUntil: 0,
        inFlightOps: 0,
        pendingTimers: 0,
        expected: null,
      };
      this.mutationMeta.set(id, rec);
    }
    return rec;
  }

  private markDeviceMutation(dev: NormalizedInboundDevice): void {
    const rec = this.getMutationRecord(dev.id);
    rec.lastMutationAt = Date.now();
    rec.expected = { ...dev.state };
  }

  private hasInboundConverged(
    dev: NormalizedInboundDevice,
    candidate: NormalizedInboundDevice['state'],
    exp: Partial<NormalizedInboundDevice['state']>,
  ): boolean {
    if (dev.category === 'THERMOSTAT') {
      if (exp.thermostatMode && candidate.thermostatMode !== exp.thermostatMode) {
        return false;
      }
      return Math.abs((candidate.targetTempC ?? 21) - (exp.targetTempC ?? 21)) <= 0.6;
    }
    if (dev.category === 'LIGHT') {
      if (Boolean(candidate.on) !== Boolean(exp.on)) {
        return false;
      }
      if (exp.on && dev.capabilities.brightness && Math.abs((candidate.brightness ?? 100) - (exp.brightness ?? 100)) > 2) {
        return false;
      }
      return true;
    }
    if (dev.category === 'FAN' || dev.category === 'AIR_PURIFIER') {
      if (Boolean(candidate.on) !== Boolean(exp.on)) {
        return false;
      }
      if (exp.on && dev.capabilities.fanSpeedSteps && Math.abs((candidate.fanSpeedPct ?? 100) - (exp.fanSpeedPct ?? 100)) > 4) {
        return false;
      }
      return true;
    }
    if (dev.category === 'BLINDS' || dev.category === 'GARAGE') {
      return Math.abs((candidate.openPercent ?? 0) - (exp.openPercent ?? 0)) <= 3;
    }
    if (dev.category === 'LOCK') {
      return Boolean(candidate.locked) === Boolean(exp.locked);
    }
    if (dev.category === 'SECURITY_SYSTEM') {
      return candidate.armedState === exp.armedState;
    }
    return Boolean(candidate.on) === Boolean(exp.on);
  }

  private shouldAcceptInboundState(
    existing: NormalizedInboundDevice,
    incoming: NormalizedInboundDevice,
    pollStartedAt: number,
  ): boolean {
    const rec = this.mutationMeta.get(incoming.id);
    if (!rec) {
      return true;
    }
    if (rec.pendingTimers > 0 || rec.inFlightOps > 0) {
      return false;
    }
    if (rec.lastMutationAt > 0 && pollStartedAt < rec.lastMutationAt) {
      return false;
    }
    if (Date.now() < rec.settleUntil && rec.expected) {
      if (!this.hasInboundConverged(existing, incoming.state, rec.expected)) {
        return false;
      }
      rec.settleUntil = 0;
      rec.expected = null;
    }
    return true;
  }

  private async dispatchCommand(
    dev: NormalizedInboundDevice,
    command: string,
    params: Record<string, any>,
  ): Promise<void> {
    const rec = this.getMutationRecord(dev.id);
    rec.inFlightOps++;
    this.markDeviceMutation(dev);
    try {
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
    } finally {
      rec.inFlightOps = Math.max(0, rec.inFlightOps - 1);
      const now = Date.now();
      rec.lastMutationAt = now;
      rec.settleUntil = now + 1200;
      this.markDeviceMutation(dev);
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
    if (res.status === 401 || res.status === 403) {
      this.log.warn(`[GshDuplex-Inbound] SDM command hit HTTP ${res.status} — refreshing Google OAuth2 token & replaying...`);
      this.authBundle.expiresAt = 0;
      this.authBundle.accessToken = undefined;
      const freshToken = await this.ensureGoogleAccessToken();
      const retryRes = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${freshToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: sdmCmd, params: sdmParams }),
      });
      if (retryRes.ok) {
        return;
      }
      try {
        await fs.writeJson(path.join(path.dirname(this.authPath), 'gsh-duplex-health.json'), {
          ecosystem: 'google_sh', status: 'relink_required',
          detail: `Google SDM rejected refresh token (HTTP ${retryRes.status})`, updatedAt: new Date().toISOString(),
        }, { spaces: 2 });
      } catch {
        // ignore
      }
      throw new Error(`SDM executeCommand failed after token refresh (HTTP ${retryRes.status})`);
    }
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
