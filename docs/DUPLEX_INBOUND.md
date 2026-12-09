# Duplex Inbound Sync (Google Home -> HomeKit) & HAP AID Self-Healing — Maintainer Notes

## Overview
`GshInboundManager` (`src/gshInbound.ts`) adds optional inbound synchronization of **Google-only** Smart Home devices (Google Nest SDM Thermostats, third-party Works-with-Google RGB/CCT Lights, multi-speed Fans, Switches, and Outlets) directly into Apple HomeKit alongside `homebridge-gsh`'s existing outbound Homebridge -> Google Smart Home WebSocket relay.

This PR also adds **HAP `aid`/`iid` Drift Self-Healing** (`Hap.resolveService` in `src/hap.ts`) so outbound Google `QUERY` and `EXECUTE` intents automatically recover when dynamic Homebridge plugins reassign `aid` numbers across restarts.

- **100% Opt-In & Non-Breaking:** Disabled by default (`"inbound": false`). When `false` or omitted, `homebridge-gsh` behaves identically to `v4.2.0`.
- **Zero Added Dependencies:** Built exclusively on Node 22+ built-ins (`fetch`, `node:http`, `node:crypto`) and `fs-extra` — `package.json` and `package-lock.json` remain untouched.
- **Untouched `gsh.homebridge.ca` Cloud Relay:** All `action.devices.SYNC`, `QUERY`, `EXECUTE`, and `DISCONNECT` cloud flows remain untouched.

---

## Bidirectional Zero-Loop Protection
Running separate outbound and inbound bridges normally risks infinite discovery loops (`Homebridge -> Google Home -> Homebridge`). Handling both directions inside `homebridge-gsh` prevents loops automatically:

1. **Inbound -> Outbound Block (`src/hap.ts`):**
   - Imported HomeKit accessories are stamped with `Manufacturer: "homebridge-gsh-inbound"` and `SerialNumber: "GSH-IN-<id>"`.
   - `Hap.loadAccessories()` filters out `homebridge-gsh-inbound` / `GSH-IN-*` services so they are never exported back to Google Home.
2. **Outbound -> Inbound Block (`src/gshInbound.ts`):**
   - `Hap.buildSyncResponse()` records every exported Google device ID, serial number, and normalized display name into `exportedOutboundIds` / `exportedOutboundNames`.
   - `GshInboundManager.shouldImportDevice()` skips any matching outbound Homebridge export, Homebridge manufacturer signature, Cast/Display/Speaker media device, or synthetic room group.

---

## Cloud Auth Hook (`duplex-auth`) + Inbound Sources

1. **`gsh.homebridge.ca` Cloud-Managed Auth Hook (`req.type === 'duplex-auth'`):**
   - Allows `gsh.homebridge.ca` to optionally deliver/rotate OAuth bundles over the existing authenticated WebSocket session (`<storagePath>/persist/gsh-inbound-auth.json`), matching the `Alexa.DuplexAuth` architecture in `NorthernMan54/homebridge-alexa#849`.
2. **Google Smart Device Management (SDM) REST API (`smartdevicemanagement.googleapis.com/v1`):**
   - Discovers and two-way syncs Nest Thermostats (`Service.Thermostat`) via standard Google OAuth2 credentials (`sdmProjectId`, `googleClientId`, `googleClientSecret`, `googleRefreshToken`).
3. **Local Inbound Webhook & Declarative Device Bridge (`inboundWebhookPort` / `inboundDevices`):**
   - Maps `LIGHT` (`Service.Lightbulb`), `THERMOSTAT` (`Service.Thermostat`), `FAN` / `AIRPURIFIER` (`Service.Fanv2` with discrete `minStep` speed detents), `SWITCH` (`Service.Switch`), and `OUTLET` (`Service.Outlet`) with optional `POST /gsh-inbound/sync` and `inboundExecuteWebhookUrl` integration.


## Supported Inbound HomeKit Device Categories (21 Services)
- **Lighting & Power:** `Lightbulb` (On/Bri/HSV/CCT + `AdaptiveLightingController`), `Switch`, `Outlet`, `Valve` (Irrigation/Sprinkler)
- **Climate & Air:** `Thermostat` (Nest SDM & Works-with-Google), `AirPurifier` (native tile), `Fanv2` (discrete speed detents + `SwingMode`)
- **Cameras & Entry:** `Doorbell` (HomePod chime + linked Motion/Presence + live Snapshot delegate), `CameraController` (Security Camera snapshots + Motion/Presence), `LockMechanism`, `WindowCovering` (Blinds/Shades), `GarageDoorOpener`, `SecuritySystem`
- **Sensors & Safety:** `OccupancySensor` (Human Presence / Person / mmWave), `MotionSensor`, `ContactSensor`, `LeakSensor`, `SmokeSensor`, `CarbonMonoxideSensor`, `HumiditySensor`, `LightSensor` (Lux), `TemperatureSensor`, plus auto-attached `Battery` status.
