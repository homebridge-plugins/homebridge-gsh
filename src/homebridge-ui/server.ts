import fs from 'fs-extra';
import { createRequire } from 'node:module';
import path from 'node:path';

const req = createRequire(import.meta.url);
let HomebridgePluginUiServer: any;
try {
  ({ HomebridgePluginUiServer } = req('@homebridge/plugin-ui-utils'));
} catch {
  const globalUiUtils = path.resolve(
    process.execPath,
    '..',
    '..',
    'lib',
    'node_modules',
    'homebridge-config-ui-x',
    'node_modules',
    '@homebridge',
    'plugin-ui-utils',
  );
  ({ HomebridgePluginUiServer } = req(globalUiUtils));
}

class GshDuplexUiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.onRequest('/duplex-inventory', this.getDuplexInventory.bind(this));
    this.ready();
  }

  async getDuplexInventory() {
    const storagePath = this.homebridgeStoragePath || '';
    const invPath = path.join(storagePath, 'persist', 'gsh-duplex-inventory.json');
    const authPath = path.join(storagePath, 'persist', 'gsh-inbound-auth.json');
    let inventory: Record<string, any> = {
      updatedAt: null,
      outboundCount: 0,
      inbound: [],
    };
    if (storagePath && await fs.pathExists(invPath)) {
      try {
        inventory = await fs.readJson(invPath);
      } catch {
        // Ignore unreadable cache
      }
    }
    return {
      sdmLinked: Boolean(storagePath && await fs.pathExists(authPath)),
      ...inventory,
    };
  }
}

(() => new GshDuplexUiServer())();
