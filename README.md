<p align="center">
    <img src="https://raw.githubusercontent.com/homebridge/branding/master/logos/homebridge-color-round-stylized.png" height="140"><br>
    <img src="https://user-images.githubusercontent.com/3979615/62948974-ba97f180-be28-11e9-8aef-d2a1d2f37cee.png" width="150">
</p>

# Homebridge to Google Smart Home

[![npm](https://img.shields.io/npm/v/homebridge-gsh.svg)](https://www.npmjs.com/package/homebridge-gsh)
[![npm](https://img.shields.io/npm/dt/homebridge-gsh.svg)](https://www.npmjs.com/package/homebridge-gsh)
[![Discord](https://img.shields.io/discord/432663330281226270?color=728ED5&logo=discord&label=discord)](https://discord.gg/cFFBuvp)
[![certified-by-homebridge](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-gsh.json&style=flat)](https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge)
[![Donate](https://img.shields.io/badge/donate-paypal-yellowgreen.svg)](https://paypal.me/oznu)

</span>

<!-- # Homebridge to Google Smart Home

[![npm](https://img.shields.io/npm/v/homebridge-gsh.svg)](https://www.npmjs.com/package/homebridge-gsh)
[![npm](https://img.shields.io/npm/dt/homebridge-gsh.svg)](https://www.npmjs.com/package/homebridge-gsh)
[![Discord](https://img.shields.io/discord/432663330281226270?color=728ED5&logo=discord&label=discord)](https://discord.gg/cFFBuvp)
[![certified-by-homebridge](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-gsh.json&style=flat)](https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge)
[![Donate](https://img.shields.io/badge/donate-paypal-yellowgreen.svg)](https://paypal.me/oznu) -->

Control your supported [Homebridge](https://github.com/homebridge/homebridge) accessories from any Google Home speaker or the Google Home mobile app. Inspired by [homebridge-alexa](https://github.com/NorthernMan54/homebridge-alexa).

- [Supported Device Types](#supported-device-types)
- [Installation Instructions](#installation-instructions)
- [Configuration](#configuration)
- [Known Issues](#known-issues)
- [Troubleshooting](#troubleshooting)
- [Credits](#credits)
- [License](#license)
- [Sponsors](#sponsors)

## Supported Device Types

- Switch
- Outlet
- Light Bulb
  - On / Off
  - Brightness
  - Color (Hue/Saturation)
- Fan / Fan v2
  - On / Off
  - Fan Speed (percentage and named speeds, see [Fan Voice Commands](#fan-voice-commands))
  - Reverse (when the fan supports Rotation Direction)
- Air Purifier
  - On / Off
  - Fan Speed
  - Auto mode and oscillation
- Humidifier / Dehumidifier
  - On / Off
  - Target humidity
  - Fan Speed
- Valve, Sprinkler, Shower and Faucet
- Window
- Window Coverings
- Door
- Camera (live video, experimental)
  - _Note: Off by default. Turn on **Enable cameras** under Advanced Settings in the plugin config._
  - _Note: Live video only works while your phone or display is on your home network. See [Known Issues](#known-issues)._
- Doorbell Notifications
  - _Note: When the doorbell is pressed, Google Home speakers announce that someone is at the door. A doorbell with a camera also shows live video when **Enable cameras** is on. Voice notifications for the doorbell must be enabled in the Google Home app._
- Garage Door (2FA required)
- Thermostat / Heater Cooler
- Television
  - On / Off, inputs, channels and apps
  - Volume and mute
- Speaker
  - _Note: The speaker of a camera or doorbell is not added._
- Lock Mechanism (2FA required)
- Security System (2FA required)
- Temperature Sensor
- Humidity Sensor
- Leak Sensor

_Note: Google Smart Home does not currently support all "sensor" devices such as Motion Sensors or Occupancy Sensors etc._

## Subscription Required

As of May 2025, homebridge-gsh requires a subscription to operate. This change supports the maintenance of the secure cloud infrastructure that enables integration with Google Smart Home. New users will receive a 7-day free trial. Existing users will be gradually enrolled starting in mid June 2025.

For more details on pricing, enrollment, and frequently asked questions, please visit the [Subscription Service wiki page](https://github.com/homebridge-plugins/homebridge-gsh/wiki/Subscription-Service).

## Installation Instructions

#### Option 1: Install via Homebridge Config UI X:

Search for "Google Home" in [homebridge-config-ui-x](https://github.com/homebridge/homebridge-config-ui-x) and install `homebridge-gsh`.

#### Option 2: Manually Install:

```
sudo npm install -g homebridge-gsh
```

## Configuration

To configure `homebridge-gsh` you must also be running [homebridge-config-ui-x](https://github.com/homebridge/homebridge-config-ui-x).

1. Navigate to the Plugins page in [homebridge-config-ui-x](https://github.com/homebridge/homebridge-config-ui-x).
2. Click the **Settings** button for the Google Smart Home plugin.
3. Click the **Link Account** button.
4. Sign in with your Google or GitHub account.
5. Your account is now linked.
6. Restart Homebridge for the changes to take effect.
7. Add the [Homebridge Action](https://assistant.google.com/services/a/uid/000000b558f0d5d1?hl=en) using the Google Home mobile app. [See Wiki](https://github.com/homebridge/homebridge-gsh/wiki#add-homebridge-to-google-home-app) for detailed instructions.

![homebridge-gsh-signup](https://user-images.githubusercontent.com/3979615/62948031-ff228d80-be26-11e9-9e07-ef1023f28fa8.gif)

### Enabling Accessory Control

Homebridge must be running in insecure mode to allow accessory control via this plugin. See [Enabling Accessory Control](https://github.com/homebridge/homebridge-config-ui-x/wiki/Enabling-Accessory-Control) for instructions.

### Multiple Homebridge Instances

This plugin **must** only be configured on one Homebridge instance on your network as the plugin will discover all your other Homebridge instances and be able to control them. For this to work:

- all instances must be running [in insecure mode](https://github.com/homebridge/homebridge-config-ui-x/wiki/Enabling-Accessory-Control)
- all instances must have the same PIN defined in the `config.json`

## Fan Voice Commands

Fans that expose a Rotation Speed characteristic can be controlled by percentage or by named speed. Every fan answers to "low", "medium" and "high". How they map depends on the Rotation Speed `minStep`:

| Fan reports | Named speeds | low | medium | high |
|---|---|---|---|---|
| `minStep` of 1 or none (continuous) | `low`, `medium`, `high` | 33% | 66% | 100% |
| 2 steps (e.g. `minStep` 50) | `low`, `high` | step 1 | step 2 | step 2 |
| 3 steps (e.g. `minStep` 33.33) | `low`, `medium`, `high` | step 1 | step 2 | step 3 |
| 4 to 10 steps (e.g. `minStep` 16.67 for a 6-speed fan) | `speed 1` … `speed N` | speed 1 | middle speed, rounded up (e.g. speed 3 of 6) | speed N |

Example commands, using a fan named "Bedroom Fan":

- "Hey Google, turn on / turn off Bedroom Fan"
- "Hey Google, set Bedroom Fan to low / medium / high"
- "Hey Google, set Bedroom Fan to speed 2" (also "level 2")
- "Hey Google, set Bedroom Fan to 40 percent"
- "Hey Google, what speed is Bedroom Fan on?"
- "Hey Google, reverse Bedroom Fan" (only if the fan supports Rotation Direction)

_Notes:_

- _Use "turn off" to stop the fan. Off is handled by On / Off, not as a named speed._
- _"Increase / decrease fan speed" is not supported yet._
- _Named speeds are English only. After updating, say "Hey Google, sync my devices" so Google picks up the new speeds._

## Known Issues

1. Only one Homebridge instance can be linked to an account (even across different local networks). You will experience unintended results if you try and link more than one instance to the same account.
2. Doorbells show no controls or status on home.google.com, and the Google Home iPhone app may list the doorbell as "Offline". This is a limitation of how Google Home displays doorbells without a camera; doorbell announcements still work.
3. Live camera video only works on your home network. Away from home, such as on cellular, Google Home shows the camera as unavailable. To watch from elsewhere, connect your phone to your home network with a VPN.

## Troubleshooting

#### 1. Errors during installation

Make sure you installed the package with `sudo` flag. Most installation errors can be fixed by removing the plugin and reinstalling:

```shell
# cleanup
sudo npm uninstall -g homebridge-gsh

# reinstall
sudo npm install -g homebridge-gsh
```

#### 2. Cannot control accessories

See [Enabling Accessory Control](https://github.com/homebridge/homebridge-config-ui-x/wiki/Enabling-Accessory-Control) and [Multiple Homebridge Instances](#multiple-homebridge-instances).

#### 3. Ask on Discord

Join the [Official Homebridge Discord](https://discord.gg/cFFBuvp) community and ask in the [#homebridge-gsh](https://discord.gg/cFFBuvp) channel.

## Contributing

Please see [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

- [NorthernMan54](https://github.com/NorthernMan54) - developer of the [Hap-Node-Client](https://github.com/NorthernMan54/Hap-Node-Client) module which is used by this plugin.

## License

Copyright (C) 2025 Homebridge

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the [GNU General Public License](./LICENSE) for more details.

## Sponsors

<a width="150" height="50" href="https://auth0.com/?utm_source=oss&utm_medium=gp&utm_campaign=oss" target="_blank" alt="Single Sign On & Token Based Authentication - Auth0"><img width="150" height="50" alt="JWT Auth for open source projects" src="https://cdn.auth0.com/oss/badges/a0-badge-dark.png"/></a>
