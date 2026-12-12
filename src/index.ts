/**
 * Homebridge Entry Point
 */

import { API } from 'homebridge';

import { GSH_SHOWCASE_PLATFORM, Gsh3DShowcasePlatform } from './gsh3dShowcase.js';
import { HomebridgeGoogleSmartHome } from './platform.js';
import { PLATFORM_NAME } from './settings.js';

/**
 * This method registers the platform with Homebridge
 */
export default (api: API) => {
  api.registerPlatform(PLATFORM_NAME, HomebridgeGoogleSmartHome);
  api.registerPlatform(GSH_SHOWCASE_PLATFORM, Gsh3DShowcasePlatform);
};
