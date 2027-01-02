# Change Log

All notable changes to `homebridge-gsh` will be documented in this file. This project tries to adhere to [Semantic Versioning](http://semver.org/).

## v4.3.0 (unreleased)

### Changes

- New device types: leak sensors, air purifiers, humidifiers and dehumidifiers, and valves, including sprinklers, showers and faucets. Thanks to @pauleec for the idea and first version.
- Speakers that are not part of a TV are now sent to Google as speakers, with volume and mute. The speakers of cameras and doorbells are not. Thanks to @banboobee. #101
- TVs whose speaker has a volume level can now be set to a volume, and report it to Google. Thanks to @banboobee. #101

### Fixes

- Changing a light's brightness works again. Before, Homebridge refused the change and Google was told the light was offline.
- Muting a TV or changing its volume is now reported to Google right away. Thanks to @banboobee. #101
- "Turn the volume up by 5" now changes a TV's volume by 5 steps instead of 1. Thanks to @banboobee. #101

## v4.2.4 (unreleased)

### Fixes

- Pin codes are no longer written to the log. Before, debug logging included the pin code you say to Google to open a lock or garage door, and the Homebridge pin could be logged, and sent to the cloud server, when a bridge refused it.
- A Homebridge bridge that starts after the plugin is now found and added without a restart. A bridge that is briefly away keeps its devices in Google Home.
- Smoke, carbon monoxide, contact, motion and occupancy sensors, alarms, locks and garage doors without a known state now show as offline, instead of as safe, closed or armed.
- Devices on a bridge that can't be reached now show as offline, instead of with their last known state.
- An unexpected error while answering Google no longer stops Homebridge.

### Changes

- The certificate of the beta server is now checked, like that of the normal server.

## v4.2.3 (2027-01-01)

### Changes

- Added the `hb-voice-assistant` keyword, which puts the plugin in the new Voice category on the Add Plugins page of the Homebridge UI.

## v4.2.2 (2026-12-28)

### Fixes

- Fix the way required settings are listed in the settings schema, which Homebridge's plugin checks reported as a problem.
- Declare HAP support with the `supports-hap` keyword, which Homebridge's plugin checks now ask for.
- Dependency updates, including security fixes

## v4.2.1 (2026-12-26)

### Changes

- New optional setting, off by default: add HomeKit cameras, including iOS 27 cameras, to Google Home with live video. This is experimental, and video only works on your home network or through a VPN to it.
- Node.js 22.12 or later is now required.
- New optional setting, off by default: require the pin code to open or close doors and windows, and to close garage doors.
- Devices now show as offline in Google Home when Homebridge shuts down, and come back once it has restarted and synced. They will briefly show as offline during a normal restart. #127
- With cameras turned on, a doorbell that has a camera is now one device in Google Home: it announces presses and shows live video. Its camera no longer appears separately.
- With cameras turned on, a camera's own motion sensor is no longer sent to Google, because Google Home won't show an accessory that has one as a camera. Motion sensors on other accessories, and all motion sensors when cameras are off, are unchanged.

### Fixes

- Fix the Google Home app no longer sending commands after the first tap on a device. #121
- Google is now told when an accessory doesn't respond to a command, instead of getting an unspecified error. #121
- Fix "Something went wrong" in the Google Home app for lights with color temperature. #121
- Fan speed percentages are now reported to Google as whole numbers. #121
- Thermostat and heater/cooler modes are now sent to Google as a list, the format Google asks for.
- App switching now works for TVs that list their apps in HomeKit. Other TVs no longer offer it to Google.
- Temperature sensors now tell Google the range they can measure, which Google requires.
- Security systems, doors, garage doors, windows and blinds no longer send Google an "on" state, which isn't valid for them.
- Security systems now always send Google an arm level, which Google requires even when disarmed.
- Thermostats now send Google either one target temperature or a low/high range, never both.
- Heater/coolers now send Google a target temperature even when they are off.
- Thermostats and heater/coolers now tell Google the temperatures they support, so it doesn't offer settings they can't reach.
- Doors, garage doors, windows and blinds no longer tell Google they open in two directions, because HomeKit only has one position for them.
- Heater/coolers now tell Google when a temperature is out of range, instead of reporting success without changing anything.
- Garage doors now tell Google they can only be fully open or fully closed, so it doesn't ask for a percentage.

## v4.2.0 (2026-10-17)

### Breaking Changes

- Devices now only answer to their own name. Before, every part of an accessory also answered to the accessory's name, so a ceiling fan accessory called "West Bedroom" with a light and a fan meant "Turn on West Bedroom" could turn on the fan. Now only the light called "West Bedroom" responds, and the fan answers to "West Bedroom Fan". If you used an accessory's name to control several things at once (e.g. "Turn off Office Power Bar"), put them in a Google Home room or group instead. #104

### Changes

- Doorbell support - doorbell presses are sent to Google Home as notifications (no video streaming). #103
- Fan speed control for fans #92
- Named fan speeds - "Set Bedroom Fan to low / medium / high" works on every fan with Rotation Speed. Fans with 2-10 Rotation Speed steps (from `minStep`) also get one named speed per step ("speed 2"), other fans get low / medium / high presets at 33 / 66 / 100%. Percentage control still works. Say "Hey Google, sync my devices" after updating. See [Fan Voice Commands](README.md#fan-voice-commands). #92

### Fixes

- Fix voice commands controlling the wrong device on multi-service accessories (e.g. "Turn on West Bedroom" turning on the fan instead of the light). #104
- Fix child bridge crash on state reports for TV speakers and input sources #95, tks @jrundquist
- Dependency updates, including fast-uri security fix

## v4.1.0 (2026-08-23)

### Changes

- Motion sensors to be enabled #56, tks @banboobee
- Smoke and Carbon Monoxide sensors #67
- Added enhancedSkip  - #68, tks @banboobee
- Combine sensor services to reduce # of exposed devices to google. #69, tks @banboobee

### Fixes

- Dependency Updates and UI Framework refresh

## v4.0.3 (2025-09-13)

### Changes

- Implement channel/input selection of Television device #22, tks @banboobee
- Implemented regular expression searching for accessoryFilter #23, tks @banboobee

### Fixes

- Dependancy Updates

## v4.0.2 (2025-06-19)

### Changes

- Launch of Subscription Model for existing users

## v4.0.1 (2025-06-06)

### Changes

- Added new Plugin Config help message for the linking status to Google Home App
- Added support for Dark Mode switching in the Plugin Config screens, need Homebridge UI version 5.x
- Added two new config options to support more complex configurations, Discovery Wait and Discovery Timeout #19
- Add activeThermostatMode to thermostat query response #17, tks @rukuh

### Fixes

- Fix for Thermostat changing modes - Error executing command #12

## v4.0.0 (2025-05-12)

### Changes

- Refreshed plugin config screen to include User ID and updated link account images
- Added more documentation for new users of the service
- Migrated cloud server address from older DNS entry to newer DNS entry
- Added new feature to debug mode, logging of the discovered homebridge services to `homebridge-gsh-discovery.json`.  To assist in debugging of issues

### Fixes

- Fix for Thermostat changing modes - Error executing command #12

## v3.1.2 (2025-02-18)

### Changes

- New feature for Heater Cooler devices and the ability to have it be an AC Unit - #13 Tks @noamcohen97 

### Fixes

- Fixed an issue with Security Services, and automations not triggering on Security Mode changes
- Fixed an issue with hap event processing, and not handling concurrent events

### Outstanding Issue

- Changing thermostat modes - not working #12
  
## v3.1.1 (2024-12-05)

### Changes

### Fixes

- Fixed an issue where the plugin restarted when another child bridge restarted.
- Dependency Updates

## v3.1.0 (2024-11-11)

### Changes

- Updated dependent software packages. This included a major overhaul of the plugin to homebridge interface.
- Make homebridge-gsh Homebridge 2.0 Ready
- Updates to Heater/Cooler #4 tks to @noamcohen97
- Added ability to invert accessory name filter, tks @UiharuKazari2008
- Added a significant number of test cases, to support future enhancements
- Added support for beta testing of Cloud Server
- Complete transistion of dependencies to Homebridge organization

## v3.0.0 (2024-10-27)

Recently Oznu annouced that he no longer had the resources or free time required to maintain this plugin. So we worked with him to transfer the operational assets of the service over to us, so that we could continue to offer this service for Google Home users.

So at the present time, we have created a new cloud server to support this offering, and have successfully migrated operations over. We want to thank Oznu for his time and efforts over the last few years in creating and running this great service for the community.

Going forward we will be updating the cloud server and plugin code base, to bring its patch level up to date, and making other enhancements as needed.

Thank You

### Changed

- Updated HapClient initialization to pass individual config properties instead of the entire config object
