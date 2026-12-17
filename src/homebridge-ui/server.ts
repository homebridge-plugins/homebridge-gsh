import fs from 'fs-extra';
import { createRequire } from 'node:module';
import path from 'node:path';

function resolveGshConfigPath(cfgPath?: string): string {
  if (cfgPath) {
    return cfgPath;
  }
  if (process.env.HOMEBRIDGE_CONFIG_PATH) {
    return process.env.HOMEBRIDGE_CONFIG_PATH;
  }
  const base = process.env.HOMEBRIDGE_STORAGE_PATH || '/var/lib/homebridge';
  return path.join(base, 'config.json');
}

async function getGshSandboxStatus(cfgPath?: string) {
  const p = resolveGshConfigPath(cfgPath);
  let cfg: Record<string, any> = { platforms: [] };
  if (await fs.pathExists(p)) {
    try {
      cfg = await fs.readJson(p);
    } catch {
      cfg = { platforms: [] };
    }
  }
  const plat = (cfg.platforms || []).find((x: any) => x?.platform === 'Gsh3DShowcase');
  return { enabled: Boolean(plat), port: Number(plat?.port) || 8590 };
}

async function toggleGshSandboxConfig(cfgPath: string | undefined, enable: boolean) {
  const p = resolveGshConfigPath(cfgPath);
  let cfg: Record<string, any> = { platforms: [] };
  if (await fs.pathExists(p)) {
    cfg = await fs.readJson(p);
  }
  cfg.platforms = Array.isArray(cfg.platforms) ? cfg.platforms : [];
  const idx = cfg.platforms.findIndex((x: any) => x?.platform === 'Gsh3DShowcase');
  if (enable && idx < 0) {
    cfg.platforms.push({
      platform: 'Gsh3DShowcase',
      name: 'Google 3D Sandbox',
      port: 8590,
      _bridge: { username: '0E:58:90:3D:47:01', port: 51841 },
    });
    await fs.writeJson(p, cfg, { spaces: 2 });
  } else if (!enable && idx >= 0) {
    cfg.platforms.splice(idx, 1);
    await fs.writeJson(p, cfg, { spaces: 2 });
  }
  return getGshSandboxStatus(p);
}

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
    sandbox: await getGshSandboxStatus(),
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
      this.onRequest('/toggle-3d-sandbox', async (body: any) => toggleGshSandboxConfig(this.homebridgeConfigPath, Boolean(body?.enable)));
      this.ready();
    }
  }
  (() => new GshDuplexUiServer())();
} else {
  process.addListener('message', async (request: any) => {
    if (!request || request.action !== 'request') {
      return;
    }
    if (request.path !== '/duplex-inventory' && request.path !== '/toggle-3d-sandbox') {
      process.send?.({
        action: 'response',
        payload: { requestId: request.requestId, success: false, data: { message: 'Not Found' } },
      });
      return;
    }
    try {
      const data = request.path === '/toggle-3d-sandbox'
        ? await toggleGshSandboxConfig(process.env.HOMEBRIDGE_CONFIG_PATH, Boolean(request.body?.enable))
        : await readGshDuplexInventory(process.env.HOMEBRIDGE_STORAGE_PATH || '');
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
