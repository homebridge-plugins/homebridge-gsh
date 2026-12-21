import { HomebridgePluginUiServer } from '@homebridge/plugin-ui-utils';
import { findDisplays } from '../cast/display-finder.js';

/** The settings page's server side: Homebridge UI runs it as dist/homebridge-ui/server.js */
class UiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    // Google displays to show the doorbell on, for the picker
    this.onRequest('/displays', async () => (await findDisplays()).map(({ name }) => ({ name })));
    this.ready();
  }
}

(() => new UiServer())();
