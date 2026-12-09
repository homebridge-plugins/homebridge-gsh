import fs from 'fs-extra';
import { createRequire } from 'node:module';
import path from 'node:path';

async function readGshDuplexInventory(storagePath: string) {
  const invPath = path.join(storagePath || '', 'persist', 'gsh-duplex-inventory.json');
  const authPath = path.join(storagePath || '', 'persist', 'gsh-inbound-auth.json');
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

const req = createRequire(import.meta.url);
let HomebridgePluginUiServer: any;
try {
  ({ HomebridgePluginUiServer } = req('@homebridge/plugin-ui-utils'));
} catch {
  HomebridgePluginUiServer = null;
}

if (HomebridgePluginUiServer) {
  class GshDuplexUiServer extends HomebridgePluginUiServer {
    constructor() {
      super();
      this.onRequest('/duplex-inventory', async () => readGshDuplexInventory(this.homebridgeStoragePath || ''));
      this.ready();
    }
  }
  (() => new GshDuplexUiServer())();
} else {
  const storagePath = process.env.HOMEBRIDGE_STORAGE_PATH || '/var/lib/homebridge';
  process.on('message', async (msg: any) => {
    if (!msg || typeof msg !== 'object') {
      return;
    }
    if (msg.action === 'request' && msg.payload) {
      const { id, path: reqPath } = msg.payload;
      try {
        const data = reqPath === '/duplex-inventory'
          ? await readGshDuplexInventory(storagePath)
          : { error: 'Unknown route' };
        process.send?.({ action: 'response', payload: { id, data } });
      } catch (err: any) {
        process.send?.({ action: 'error', payload: { id, message: err.message } });
      }
    }
  });
  process.send?.({ action: 'ready' });
}
