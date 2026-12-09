import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PluginConfig } from '@homebridge/plugin-ui-utils/ui.interface';

interface GshUiDevice {
  id: string;
  name: string;
  category: string;
  manufacturer: string;
  model: string;
  source: string;
}

@Component({
  selector: 'app-duplex-mapping',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './duplex-mapping.component.html',
})
export class DuplexMappingComponent implements OnInit {
  @Input() pluginConfig: PluginConfig;

  private cdr = inject(ChangeDetectorRef);

  public activeTab: 'inbound' | 'rosetta' = 'inbound';
  public schemaVisible = false;
  public outboundCount = 0;
  public sdmLinked = false;
  public inboundDevices: GshUiDevice[] = [];

  public readonly categoryShields = [
    { key: 'LIGHT', label: 'Lights' },
    { key: 'THERMOSTAT', label: 'Climate / Nest' },
    { key: 'AIR_PURIFIER', label: 'Air Purifiers' },
    { key: 'FAN', label: 'Fans' },
    { key: 'CAMERA', label: 'Cameras' },
    { key: 'DOORBELL', label: 'Doorbells' },
    { key: 'LOCK', label: 'Smart Locks' },
    { key: 'GARAGE', label: 'Garage Doors' },
    { key: 'SECURITY_SYSTEM', label: 'Security Alarms' },
    { key: 'BLINDS', label: 'Blinds & Shades' },
    { key: 'VALVE', label: 'Valves & Sprinklers' },
    { key: 'SENSORS', label: 'All Sensors' },
  ];

  public readonly categories = [
    'AUTO',
    'LIGHT',
    'AIR_PURIFIER',
    'FAN',
    'THERMOSTAT',
    'SWITCH',
    'OUTLET',
    'DOORBELL',
    'CAMERA',
    'OCCUPANCY_SENSOR',
    'MOTION_SENSOR',
    'CONTACT_SENSOR',
    'LOCK',
    'BLINDS',
    'GARAGE',
    'SECURITY_SYSTEM',
    'VALVE',
    'LEAK_SENSOR',
    'SMOKE_SENSOR',
    'CO_SENSOR',
    'HUMIDITY_SENSOR',
    'LIGHT_SENSOR',
    'TEMP_SENSOR',
    'EXCLUDE',
  ];

  public readonly rosettaRows = [
    { gsh: 'LIGHT (OnOff / Bri / HSV / CCT)', hk: 'Lightbulb + Adaptive Lighting' },
    { gsh: 'AIRPURIFIER (OnOff / FanSpeed / Toggles)', hk: 'AirPurifier (Outbound & Inbound)' },
    { gsh: 'HUMIDIFIER / DEHUMIDIFIER', hk: 'HumidifierDehumidifier' },
    { gsh: 'THERMOSTAT / AC_UNIT / Nest SDM', hk: 'Thermostat (Heat / Cool / Auto)' },
    { gsh: 'DOORBELL (Nest SDM Chime / Person)', hk: 'Doorbell + Snapshot + Presence' },
    { gsh: 'CAMERA (Nest SDM / Snapshot / Motion)', hk: 'CameraController + Motion / Presence' },
    { gsh: 'OCCUPANCY_SENSOR / CameraPerson', hk: 'OccupancySensor (Human Presence)' },
    { gsh: 'LOCK (LockUnlock)', hk: 'LockMechanism' },
    { gsh: 'BLINDS / CURTAIN / SHUTTER / PERGOLA', hk: 'WindowCovering (0-100%)' },
    { gsh: 'GARAGE / GATE (OpenClose)', hk: 'GarageDoorOpener' },
    { gsh: 'SPRINKLER / VALVE / FAUCET / SHOWER', hk: 'Valve (Outbound & Inbound)' },
    { gsh: 'SENSOR (WaterLeak / Smoke / CO / Temp)', hk: 'Leak / Smoke / CO / Temp Sensors' },
  ];

  async ngOnInit(): Promise<void> {
    try {
      const res: any = await window.homebridge.request('/duplex-inventory');
      if (res) {
        this.sdmLinked = Boolean(res.sdmLinked);
        this.outboundCount = Number(res.outboundCount) || 0;
        this.inboundDevices = Array.isArray(res.inbound) ? res.inbound : [];
      }
    } catch {
      // Backend server initializes on next plugin build/restart
    }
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

  async toggleInbound(): Promise<void> {
    if (!this.pluginConfig) {
      return;
    }
    this.pluginConfig.inbound = !this.pluginConfig.inbound;
    await window.homebridge.updatePluginConfig([this.pluginConfig]);
    window.homebridge.toast.info('Click Save to apply Duplex Inbound Sync.');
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
    window.homebridge.toast.info('Category filter updated - click Save to apply.');
    this.cdr.markForCheck();
  }

  getSelectedCategory(dev: GshUiDevice): string {
    const ov = this.pluginConfig?.inboundOverrides?.[dev.id];
    if (ov?.exclude) {
      return 'EXCLUDE';
    }
    return ov?.category || 'AUTO';
  }

  getDisplayName(dev: GshUiDevice): string {
    return this.pluginConfig?.inboundOverrides?.[dev.id]?.name || dev.name;
  }

  async onRowChange(dev: GshUiDevice, selectedCat: string, customName: string): Promise<void> {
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
