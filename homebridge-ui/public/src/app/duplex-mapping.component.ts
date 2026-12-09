import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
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
    :host {
      --bg-card: rgba(128, 128, 128, 0.06);
      --bg-elev: rgba(128, 128, 128, 0.11);
      --bdr: rgba(128, 128, 128, 0.22);
      --acc: #4285f4;
      --ok: #30d158;
      display: block;
      font-size: 13px;
    }
    @keyframes spinSlow { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    @keyframes pulseGlow { 0%, 100% { opacity: 0.72; transform: scale(1); } 50% { opacity: 1; transform: scale(1.12); } }
    @keyframes radarPing { 0% { opacity: 0.9; transform: scale(0.88); } 100% { opacity: 0.25; transform: scale(1.18); } }
    @keyframes flowSlide { 0%, 100% { transform: translateX(0); } 50% { transform: translateX(3px); } }

    ::ng-deep .ico-spin { animation: spinSlow 3.6s linear infinite; transform-origin: 12px 12px; }
    ::ng-deep .ico-glow { animation: pulseGlow 2.4s ease-in-out infinite; transform-origin: 12px 12px; }
    ::ng-deep .ico-radar { animation: radarPing 1.9s ease-out infinite alternate; transform-origin: 12px 12px; }
    .ico-flow { display: inline-block; animation: flowSlide 1.8s ease-in-out infinite; }

    .studio { border: 1px solid var(--bdr); border-radius: 12px; padding: 11px 13px; background: var(--bg-card); }
    .top-bar {
      display: flex; justify-content: space-between; align-items: center;
      gap: 8px; flex-wrap: wrap; padding-bottom: 9px; border-bottom: 1px solid var(--bdr);
    }
    .brand-title { font-size: 15px; font-weight: 700; margin: 0; display: flex; align-items: center; gap: 7px; }
    .sub-line { font-size: 11.5px; opacity: 0.75; margin-top: 2px; }

    .status-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; background: var(--ok); box-shadow: 0 0 8px var(--ok); }
    .status-pill {
      display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px; border-radius: 999px;
      font-size: 11px; font-weight: 600; border: 1px solid rgba(48, 209, 88, 0.45);
      color: var(--ok); background: rgba(48, 209, 88, 0.12);
    }

    .mode-seg { display: inline-flex; border: 1px solid var(--bdr); border-radius: 8px; overflow: hidden; background: var(--bg-elev); }
    .mode-btn {
      border: 0; background: transparent; color: inherit; padding: 5px 10px; font-size: 11.5px;
      font-weight: 600; cursor: pointer; text-transform: none; letter-spacing: normal; transition: all 0.15s;
    }
    .mode-btn.active-out { background: var(--acc); color: #fff; }
    .mode-btn.active-dup { background: var(--ok); color: #fff; }

    .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 9px 0; }
    .kpi {
      border: 1px solid var(--bdr); border-radius: 9px; padding: 6px 10px;
      background: var(--bg-elev); display: flex; align-items: center; justify-content: space-between;
    }
    .kpi-num { font-size: 18px; font-weight: 800; line-height: 1.1; }
    .kpi-lbl { font-size: 11px; opacity: 0.78; }

    .shield-wrap { border: 1px solid var(--bdr); border-radius: 9px; padding: 7px 10px; margin-bottom: 9px; }
    .shield-hdr { display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; margin-bottom: 5px; flex-wrap: wrap; gap: 4px; }
    .chips { display: flex; flex-wrap: wrap; gap: 5px; }
    .chip {
      display: inline-flex; align-items: center; gap: 5px; cursor: pointer; text-transform: none; letter-spacing: normal;
      padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
      border: 1px solid rgba(48, 209, 88, 0.42); background: rgba(48, 209, 88, 0.12);
      color: inherit; transition: transform 0.12s ease, background 0.15s ease;
    }
    .chip:hover { transform: translateY(-1px); }
    ::ng-deep .chip svg { width: 13px; height: 13px; flex-shrink: 0; }
    .chip.blocked { border-color: rgba(255, 69, 58, 0.55); background: rgba(255, 69, 58, 0.14); opacity: 0.78; text-decoration: line-through; }

    .nav-row { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
    .tab-pill {
      border: 1px solid var(--bdr); background: transparent; color: inherit; text-transform: none; letter-spacing: normal;
      padding: 4px 10px; border-radius: 7px; cursor: pointer; font-size: 11.5px; font-weight: 600;
    }
    .tab-pill.active { background: var(--acc); color: #fff; border-color: var(--acc); }
    .tab-adv { margin-left: auto; border-style: dashed; }

    .scroll-box { max-height: 205px; overflow-y: auto; border: 1px solid var(--bdr); border-radius: 8px; }
    table.studio-tbl { width: 100%; border-collapse: collapse; font-size: 12px; margin: 0; }
    table.studio-tbl thead th {
      position: sticky; top: 0; background: rgba(40, 44, 52, 0.95); color: #fff;
      padding: 6px 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; z-index: 1; text-align: left;
    }
    table.studio-tbl tbody td { padding: 5px 8px; border-bottom: 1px solid var(--bdr); vertical-align: middle; }
    table.studio-tbl tbody tr:last-child td { border-bottom: 0; }
    table.studio-tbl tbody tr:hover { background: rgba(66, 133, 244, 0.06); }

    .dev-cell { display: flex; align-items: center; gap: 8px; }
    .dev-ico {
      width: 27px; height: 27px; border-radius: 7px; display: inline-flex; align-items: center; justify-content: center;
      background: rgba(66, 133, 244, 0.14); color: var(--acc); border: 1px solid rgba(66, 133, 244, 0.32); flex-shrink: 0;
    }
    .dev-ico.out { color: var(--ok); border-color: rgba(48, 209, 88, 0.35); background: rgba(48, 209, 88, 0.12); }
    ::ng-deep .dev-ico svg { width: 15px; height: 15px; }
    .dev-meta { font-size: 10.5px; opacity: 0.75; }

    .studio-input {
      padding: 4px 6px; border-radius: 6px; border: 1px solid var(--bdr);
      background: var(--bg-elev); color: inherit; font-size: 11.5px; width: 100%;
    }
    .out-toggle {
      cursor: pointer; padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 600; text-transform: none;
      border: 1px solid rgba(48, 209, 88, 0.45); background: rgba(48, 209, 88, 0.14); color: inherit;
    }
    .out-toggle.denied { border-color: rgba(255, 69, 58, 0.55); background: rgba(255, 69, 58, 0.15); text-decoration: line-through; }

    .rosetta-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(195px, 1fr)); gap: 6px; max-height: 205px; overflow-y: auto; padding: 2px; }
    .r-card {
      border: 1px solid var(--bdr); border-radius: 8px; padding: 6px 8px;
      font-size: 11px; background: var(--bg-elev); display: flex; align-items: center; gap: 7px;
    }
  `],
})
export class DuplexMappingComponent implements OnInit {
  @Input() pluginConfig: PluginConfig;

  private cdr = inject(ChangeDetectorRef);
  private sanitizer = inject(DomSanitizer);
  private svgCache = new Map<string, SafeHtml>();

  public activeTab: 'outbound' | 'inbound' | 'rosetta' = 'outbound';
  public schemaVisible = false;
  public outboundCount = 0;
  public sdmLinked = false;
  public sandboxEnabled = false;
  public sandboxPort = 8590;
  public inboundDevices: GshUiInboundDevice[] = [];
  public outboundDevices: GshUiOutboundDevice[] = [];

  public readonly categoryShields = [
    { key: 'LIGHT', label: 'Lights', ico: 'LIGHT' },
    { key: 'THERMOSTAT', label: 'Climate', ico: 'THERMO' },
    { key: 'AIR_PURIFIER', label: 'Purifiers', ico: 'PURIFIER' },
    { key: 'FAN', label: 'Fans', ico: 'FAN' },
    { key: 'SWITCH', label: 'Switches', ico: 'SWITCH' },
    { key: 'OUTLET', label: 'Plugs', ico: 'OUTLET' },
    { key: 'CAMERA', label: 'Cameras', ico: 'CAM' },
    { key: 'DOORBELL', label: 'Doorbells', ico: 'DOORBELL' },
    { key: 'LOCK', label: 'Locks', ico: 'LOCK' },
    { key: 'GARAGE', label: 'Garage', ico: 'GARAGE' },
    { key: 'SECURITY_SYSTEM', label: 'Alarms', ico: 'SECURITY' },
    { key: 'BLINDS', label: 'Blinds', ico: 'BLIND' },
    { key: 'VALVE', label: 'Valves', ico: 'VALVE' },
    { key: 'SENSORS', label: 'Sensors', ico: 'SENSOR' },
  ];

  public readonly categories = [
    'AUTO', 'LIGHT', 'AIR_PURIFIER', 'FAN', 'THERMOSTAT', 'SWITCH', 'OUTLET',
    'DOORBELL', 'CAMERA', 'OCCUPANCY_SENSOR', 'MOTION_SENSOR', 'CONTACT_SENSOR',
    'LOCK', 'BLINDS', 'GARAGE', 'SECURITY_SYSTEM', 'VALVE',
    'LEAK_SENSOR', 'SMOKE_SENSOR', 'CO_SENSOR', 'HUMIDITY_SENSOR', 'LIGHT_SENSOR', 'TEMP_SENSOR', 'EXCLUDE',
  ];

  public readonly rosettaRows = [
    { gsh: 'LIGHT', hk: 'RGB/CCT Lightbulb', ico: 'LIGHT' },
    { gsh: 'AIRPURIFIER', hk: 'Native AirPurifier', ico: 'PURIFIER' },
    { gsh: 'FAN (Speeds)', hk: 'Fanv2 + Oscillation', ico: 'FAN' },
    { gsh: 'HUMIDIFIER', hk: 'HumidifierDehumidifier', ico: 'VALVE' },
    { gsh: 'THERMOSTAT', hk: 'Heat / Cool / Auto', ico: 'THERMO' },
    { gsh: 'DOORBELL', hk: 'Chime + Snapshot', ico: 'DOORBELL' },
    { gsh: 'CAMERA', hk: 'Camera + Motion', ico: 'CAM' },
    { gsh: 'OCCUPANCY', hk: 'Human Presence', ico: 'SENSOR' },
    { gsh: 'LOCK', hk: 'LockMechanism', ico: 'LOCK' },
    { gsh: 'BLINDS', hk: 'WindowCovering %', ico: 'BLIND' },
    { gsh: 'SPRINKLER', hk: 'Irrigation Valve', ico: 'VALVE' },
    { gsh: 'SENSOR', hk: 'Leak / Smoke / CO', ico: 'SENSOR' },
  ];

  async ngOnInit(): Promise<void> {
    try {
      const res: any = await window.homebridge.request('/duplex-inventory');
      if (res) {
        this.sdmLinked = Boolean(res.sdmLinked);
        this.sandboxEnabled = Boolean(res.sandbox?.enabled);
        this.sandboxPort = Number(res.sandbox?.port) || 8590;
        this.outboundDevices = Array.isArray(res.outbound) ? res.outbound : [];
        this.inboundDevices = Array.isArray(res.inbound) ? res.inbound : [];
        this.outboundCount = Number(res.outboundCount) || this.outboundDevices.length;
        if (this.inboundDevices.length > 0) {
          this.activeTab = 'inbound';
        }
      }
    } catch {
      // Fallback before initial sync
    }
    this.cdr.markForCheck();
  }

  iconSvg(kind: string): SafeHtml {
    const k = String(kind || 'OTHER').toUpperCase();
    if (this.svgCache.has(k)) {
      return this.svgCache.get(k)!;
    }
    const svgOpen = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">';
    let raw = svgOpen + '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v4M9 15h6"/></svg>';
    if (k.includes('LIGHT')) {
      raw = svgOpen + '<path class="ico-glow" d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/></svg>';
    } else if (k.includes('FAN') || k.includes('PURIFIER')) {
      raw = svgOpen + '<g class="ico-spin"><circle cx="12" cy="12" r="2"/>'
        + '<path d="M12 10c-2-4 1-7 4-6 2 1 2 4-2 6M14 12c4-2 7 1 6 4-1 2-4 2-6-2'
        + 'M12 14c2 4-1 7-4 6-2-1-2-4 2-6M10 12c-4 2-7-1-6-4 1-2 4-2 6 2"/></g></svg>';
    } else if (k.includes('THERMO') || k.includes('AC') || k.includes('CLIMATE') || k.includes('HEAT')) {
      raw = svgOpen + '<path class="ico-glow" d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"/></svg>';
    } else if (k.includes('CAM') || k.includes('DOORBELL')) {
      raw = svgOpen + '<rect x="2" y="6" width="14" height="12" rx="2"/>'
        + '<path d="M16 10l6-3v10l-6-3z"/><circle class="ico-radar" cx="9" cy="12" r="2.3"/></svg>';
    } else if (k.includes('LOCK')) {
      raw = svgOpen + '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
    } else if (k.includes('GARAGE') || k.includes('BLIND') || k.includes('CURTAIN') || k.includes('SHUTTER')) {
      raw = svgOpen + '<path d="M3 9l9-6 9 6v11H3z"/><path d="M7 13h10M7 17h10"/></svg>';
    } else if (k.includes('VALVE') || k.includes('SPRINKLER') || k.includes('FAUCET') || k.includes('HUMID')) {
      raw = svgOpen + '<path class="ico-glow" d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>';
    } else if (k.includes('SENSOR') || k.includes('SECURITY') || k.includes('OCCUPANCY') || k.includes('SMOKE')) {
      raw = svgOpen + '<circle cx="12" cy="12" r="2"/><circle class="ico-radar" cx="12" cy="12" r="6"/>'
        + '<circle class="ico-radar" cx="12" cy="12" r="9.5"/></svg>';
    }
    const safe = this.sanitizer.bypassSecurityTrustHtml(raw);
    this.svgCache.set(k, safe);
    return safe;
  }

  async setDuplexMode(enableInbound: boolean): Promise<void> {
    if (!this.pluginConfig) {
      return;
    }
    this.pluginConfig.inbound = enableInbound;
    if (enableInbound && this.inboundDevices.length > 0) {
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

  async open3dSandbox(): Promise<void> {
    if (!this.sandboxEnabled) {
      const res: any = await window.homebridge.request('/toggle-3d-sandbox', { enable: true });
      this.sandboxEnabled = Boolean(res?.enabled);
      this.sandboxPort = Number(res?.port) || 8590;
      window.homebridge.toast.success('Enabled isolated Gsh3DShowcase Child Bridge! Restart Homebridge once to launch :8590.');
      this.cdr.markForCheck();
      return;
    }
    const host = window.location?.hostname || 'localhost';
    window.open(`http://${host}:${this.sandboxPort}`, '_blank', 'noopener');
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
