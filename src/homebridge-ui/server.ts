import fs from 'fs-extra';
import { createRequire } from 'node:module';
import path from 'node:path';

async function readGshDuplexInventory(storagePath: string) {
  const base = storagePath || process.env.HOMEBRIDGE_STORAGE_PATH || '/var/lib/homebridge';
  const invPath = path.join(base, 'persist', 'gsh-duplex-inventory.json');
  const outPath = path.join(base, 'persist', 'gsh-outbound-inventory.json');
  const authPath = path.join(base, 'persist', 'gsh-inbound-auth.json');

  let inv: Record<string, any> = { updatedAt: null, outboundCount: 0, inbound: [] };
  let outInv: Record<string, any> = { updatedAt: null, outboundCount: 0, outbound: [] };
  if (await fs.pathExists(invPath)) {
    try {
      inv = await fs.readJson(invPath);
    } catch {
      // Ignore unreadable cache
    }
  }
  if (await fs.pathExists(outPath)) {
    try {
      outInv = await fs.readJson(outPath);
    } catch {
      // Ignore unreadable cache
    }
  }
  const outboundList = Array.isArray(outInv.outbound) ? outInv.outbound : [];
  return {
    sdmLinked: await fs.pathExists(authPath),
    updatedAt: inv.updatedAt || outInv.updatedAt || null,
    outboundCount: outboundList.length || inv.outboundCount || 0,
    outbound: outboundList,
    inbound: Array.isArray(inv.inbound) ? inv.inbound : [],
  };
}

const req = createRequire(import.meta.url);
let HomebridgePluginUiServer: any;
try {
  ({ HomebridgePluginUiServer } = req('@homebridge/plugin-ui-utils'));
} catch {
  HomebridgePluginUiServer = undefined;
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
  process.addListener('message', async (request: any) => {
    if (!request || request.action !== 'request') {
      return;
    }
    if (request.path !== '/duplex-inventory') {
      process.send?.({
        action: 'response',
        payload: { requestId: request.requestId, success: false, data: { message: 'Not Found' } },
      });
      return;
    }
    try {
      const data = await readGshDuplexInventory(process.env.HOMEBRIDGE_STORAGE_PATH || '');
      process.send?.({
        action: 'response',
        payload: { requestId: request.requestId, success: true, data },
      });
    } catch (err: any) {
      process.send?.({
        action: 'response',
        payload: { requestId: request.requestId, success: false, data: { message: err.message } },
      });
    }
  });
  process.on('disconnect', () => {
    process.kill(process.pid, 'SIGTERM');
  });
  process.send?.({ action: 'ready', payload: { server: true } });
}
