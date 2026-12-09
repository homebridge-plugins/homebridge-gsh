import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PluginConfig } from '@homebridge/plugin-ui-utils/ui.interface';

interface GshUiInboundDevice {
  id: string;
  name: string;
  category: string;
  manufacturer: string;
  model: string;
  source: string;
}

interface GshUiOutboundDevice {
  id: string;
  name: string;
  gshType: string;
  hapType: string;
  manufacturer: string;
}

@Component({
  selector: 'app-duplex-mapping',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './duplex-mapping.component.html',
  styles: [`
    @keyframes spinSlow { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    @keyframes pulseGlow { 0%, 100% { opacity: 0.7; transform: scale(1); } 50% { opacity: 1; transform: scale(1.13); } }
    .gsh-spin { animation: spinSlow 3.5s linear infinite; display: inline-block; }
    .gsh-pulse { animation: pulseGlow 2.2s ease-in-out infinite; display: inline-block; }
    .gsh-chip { transition: transform 0.12s ease, background-color 0.15s ease; }
    .gsh-chip:hover { transform: translateY(-1px); }
    .gsh-scroll { max-height: 255px; overflow-y: auto; }
  `],
})
export class DuplexMappingComponent implements OnInit {
  @Input() pluginConfig: PluginConfig;

  private cdr = inject(ChangeDetectorRef);

  public activeTab: 'outbound' | 'inbound' | 'rosetta' = 'outbound';
  public schemaVisible = false;
  public outboundCount = 0;
  public sdmLinked = false;
  public inboundDevices: GshUiInboundDevice[] = [];
  public outboundDevices: GshUiOutboundDevice[] = [];

  public readonly categoryShields = [
    { key: 'LIGHT', label: 'Lights', glyph: 'light' },
    { key: 'THERMOSTAT', label: 'Climate / Nest', glyph: 'thermo' },
    { key: 'AIR_PURIFIER', label: 'Purifiers', glyph: 'spin' },
    { key: 'FAN', label: 'Fans', glyph: 'spin' },
    { key: 'CAMERA', label: 'Cameras', glyph: 'cam' },
    { key: 'DOORBELL', label: 'Doorbells', glyph: 'cam' },
    { key: 'LOCK', label: 'Smart Locks', glyph: 'lock' },
    { key: 'GARAGE', label: 'Garage', glyph: 'home' },
    { key: 'SECURITY_SYSTEM', label: 'Alarms', glyph: 'radar' },
    { key: 'BLINDS', label: 'Blinds', glyph: 'home' },
    { key: 'VALVE', label: 'Valves', glyph: 'drop' },
    { key: 'SENSORS', label: 'Sensors', glyph: 'radar' },
  ];

  public readonly categories = [
    'AUTO', 'LIGHT', 'AIR_PURIFIER', 'FAN', 'THERMOSTAT', 'SWITCH', 'OUTLET',
    'DOORBELL', 'CAMERA', 'OCCUPANCY_SENSOR', 'MOTION_SENSOR', 'CONTACT_SENSOR',
    'LOCK', 'BLINDS', 'GARAGE', 'SECURITY_SYSTEM', 'VALVE',
    'LEAK_SENSOR', 'SMOKE_SENSOR', 'CO_SENSOR', 'HUMIDITY_SENSOR', 'LIGHT_SENSOR', 'TEMP_SENSOR', 'EXCLUDE',
  ];

  public readonly rosettaRows = [
    { gsh: 'LIGHT (OnOff / Bri / HSV / CCT)', hk: 'Lightbulb + Adaptive Lighting', glyph: 'light' },
    { gsh: 'AIRPURIFIER (FanSpeed / Toggles)', hk: 'AirPurifier (Outbound & Inbound)', glyph: 'spin' },
    { gsh: 'HUMIDIFIER / DEHUMIDIFIER', hk: 'HumidifierDehumidifier', glyph: 'drop' },
    { gsh: 'THERMOSTAT / AC_UNIT / Nest SDM', hk: 'Thermostat (Heat / Cool / Auto)', glyph: 'thermo' },
    { gsh: 'DOORBELL (Nest SDM Chime / Person)', hk: 'Doorbell + Snapshot + Presence', glyph: 'cam' },
    { gsh: 'CAMERA (Nest SDM / Motion)', hk: 'CameraController + Sensors', glyph: 'cam' },
    { gsh: 'OCCUPANCY / CameraPerson', hk: 'OccupancySensor (Human Presence)', glyph: 'radar' },
    { gsh: 'LOCK (LockUnlock)', hk: 'LockMechanism', glyph: 'lock' },
    { gsh: 'BLINDS / CURTAIN / PERGOLA', hk: 'WindowCovering (0-100%)', glyph: 'home' },
    { gsh: 'SPRINKLER / VALVE / FAUCET', hk: 'Valve (Outbound & Inbound)', glyph: 'drop' },
    { gsh: 'SENSOR (WaterLeak / Smoke / CO)', hk: 'Leak / Smoke / CO Sensors', glyph: 'radar' },
  ];

  async ngOnInit(): Promise<void> {
    try {
      const res: any = await window.homebridge.request('/duplex-inventory');
      if (res) {
        this.sdmLinked = Boolean(res.sdmLinked);
        this.outboundDevices = Array.isArray(res.outbound) ? res.outbound : [];
        this.inboundDevices = Array.isArray(res.inbound) ? res.inbound : [];
        this.outboundCount = Number(res.outboundCount) || this.outboundDevices.length;
        if (this.inboundDevices.length > 0) {
          this.activeTab = 'inbound';
        }
      }
    } catch {
      // Fallback until first sync snapshot
    }
    this.cdr.markForCheck();
  }

  glyphFor(typeStr: string): string {
    const k = String(typeStr || '').toUpperCase();
    if (k.includes('LIGHT')) {
      return 'light';
    }
    if (k.includes('FAN') || k.includes('PURIFIER')) {
      return 'spin';
    }
    if (k.includes('THERMO') || k.includes('AC') || k.includes('HEAT')) {
      return 'thermo';
    }
    if (k.includes('CAM') || k.includes('DOORBELL')) {
      return 'cam';
    }
    if (k.includes('LOCK')) {
      return 'lock';
    }
    if (k.includes('VALVE') || k.includes('SPRINKLER') || k.includes('HUMID')) {
      return 'drop';
    }
    if (k.includes('SENSOR') || k.includes('SECURITY')) {
      return 'radar';
    }
    return 'home';
  }

  async setDuplexMode(enableInbound: boolean): Promise<void> {
    if (!this.pluginConfig) {
      return;
    }
    this.pluginConfig.inbound = enableInbound;
    if (enableInbound) {
      this.activeTab = 'inbound';
    }
    await window.homebridge.updatePluginConfig([this.pluginConfig]);
    window.homebridge.toast.info(
      enableInbound
        ? 'Bidirectional Duplex enabled - click Save to apply.'
        : 'Outbound-Only mode selected - click Save to apply.',
    );
    this.cdr.markForCheck();
  }

  toggleAdvancedSchema(): void {
    this.schemaVisible = !this.schemaVisible;
    if (this.schemaVisible) {
      window.homebridge.showSchemaForm();
    } else {
      window.homebridge.hideSchemaForm();
    }
    this.cdr.markForCheck();
  }

  isCategoryBlocked(key: string): boolean {
    const list: string[] = Array.isArray(this.pluginConfig?.inboundDisabledCategories)
      ? this.pluginConfig.inboundDisabledCategories
      : [];
    return list.includes(key);
  }

  async toggleCategoryShield(key: string): Promise<void> {
    if (!this.pluginConfig) {
      return;
    }
    const cur = new Set<string>(
      Array.isArray(this.pluginConfig.inboundDisabledCategories)
        ? this.pluginConfig.inboundDisabledCategories
        : [],
    );
    if (cur.has(key)) {
      cur.delete(key);
    } else {
      cur.add(key);
    }
    if (cur.size > 0) {
      this.pluginConfig.inboundDisabledCategories = Array.from(cur);
    } else {
      delete this.pluginConfig.inboundDisabledCategories;
    }
    await window.homebridge.updatePluginConfig([this.pluginConfig]);
    this.cdr.markForCheck();
  }

  isOutboundBlocked(name: string): boolean {
    const list: string[] = Array.isArray(this.pluginConfig?.blocklist) ? this.pluginConfig.blocklist : [];
    return list.includes(name);
  }

  async toggleOutboundBlock(name: string): Promise<void> {
    if (!this.pluginConfig) {
      return;
    }
    const cur = new Set<string>(Array.isArray(this.pluginConfig.blocklist) ? this.pluginConfig.blocklist : []);
    if (cur.has(name)) {
      cur.delete(name);
    } else {
      cur.add(name);
    }
    this.pluginConfig.blocklist = Array.from(cur);
    await window.homebridge.updatePluginConfig([this.pluginConfig]);
    window.homebridge.toast.info('Updated Google Home outbound filter - click Save to apply.');
    this.cdr.markForCheck();
  }

  getSelectedCategory(dev: GshUiInboundDevice): string {
    const ov = this.pluginConfig?.inboundOverrides?.[dev.id];
    if (ov?.exclude) {
      return 'EXCLUDE';
    }
    return ov?.category || 'AUTO';
  }

  getDisplayName(dev: GshUiInboundDevice): string {
    return this.pluginConfig?.inboundOverrides?.[dev.id]?.name || dev.name;
  }

  async onRowChange(dev: GshUiInboundDevice, selectedCat: string, customName: string): Promise<void> {
    if (!this.pluginConfig) {
      return;
    }
    this.pluginConfig.inboundOverrides = this.pluginConfig.inboundOverrides || {};
    const trimmed = (customName || '').trim();
    if (selectedCat === 'AUTO' && (!trimmed || trimmed === dev.name)) {
      delete this.pluginConfig.inboundOverrides[dev.id];
    } else if (selectedCat === 'EXCLUDE') {
      this.pluginConfig.inboundOverrides[dev.id] = { exclude: true };
    } else {
      this.pluginConfig.inboundOverrides[dev.id] = {
        category: selectedCat,
        name: trimmed || dev.name,
      };
    }
    await window.homebridge.updatePluginConfig([this.pluginConfig]);
  }
}
