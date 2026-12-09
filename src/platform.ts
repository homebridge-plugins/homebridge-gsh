/**
 * Homebridge Entry Point
 */

import fs from 'fs-extra';
import type { API, PlatformAccessory } from 'homebridge';
import path from 'node:path';
import { PluginConfig } from './interfaces.js';

export class HomebridgeGoogleSmartHome {
  private readonly cachedAccessories: PlatformAccessory[] = [];

  constructor(
    public log,
    public config: PluginConfig,
    public api: API,
  ) {
    if (this.config.token) {
      if (this.api?.on && this.config.inbound) {
        this.api.on('didFinishLaunching', () => {
          this.start();
        });
      } else {
        this.start();
      }
    }
  }

  configureAccessory(accessory: PlatformAccessory) {
    this.cachedAccessories.push(accessory);
  }

  async start() {
    const { Plugin } = await import('./main.js');
    const homebridgeConfig = await fs.readJson(
      path.resolve(this.api.user.configPath()),
    );

    const plugin = new Plugin(this.log, this.config, homebridgeConfig, this.api);
    if (plugin.inbound) {
      for (const acc of this.cachedAccessories) {
        plugin.inbound.configureAccessory(acc);
      }
      await plugin.inbound.start();
    }
    return plugin;
  }
}
