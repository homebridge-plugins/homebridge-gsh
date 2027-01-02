import { Config, HapClient, ServiceType } from '@homebridge/hap-client';
import type { SmartHomeV1ExecuteRequestCommands, SmartHomeV1ExecuteResponseCommands, SmartHomeV1SyncDevices } from 'actions-on-google';
import * as fs from 'fs';
import { Subject } from 'rxjs';
import { debounceTime, map } from 'rxjs/operators';
import { Characteristic } from './hap-types.js';

import { PluginConfig } from './interfaces.js';
import { Log, redact, stringifyForLog } from './logger.js';

import type { API } from 'homebridge';
import { createHash } from 'node:crypto';
import { Battery } from './types/battery-status.js';
import { CarbonMonoxideSensor } from './types/carbon-monoxide-sensor.js';
import { ContactSensor } from './types/contact-sensor.js';
import { AirPurifier } from './types/air-purifier.js';
import { Door } from './types/door.js';
import { Doorbell } from './types/doorbell.js';
import { Fan, Fanv2 } from './types/fan.js';
import { GarageDoorOpener } from './types/garage-door-opener.js';
import { HeaterCooler } from './types/heater-cooler.js';
import { HumiditySensor } from './types/humidity-sensor.js';
import { HumidifierDehumidifier } from './types/humidifier-dehumidifier.js';
import { LeakSensor } from './types/leak-sensor.js';
import { Lightbulb } from './types/lightbulb.js';
import { LockMechanism } from './types/lock-mechanism.js';
import { MotionSensor } from './types/motion-sensor.js';
import { OccupancySensor } from './types/occupancy-sensor.js';
import { SecuritySystem } from './types/security-system.js';
import { Sensor } from './types/sensors.js';
import { SmokeSensor } from './types/smoke-sensor.js';
import { Speaker } from './types/speaker.js';
import { Switch } from './types/switch.js';
import { Television } from './types/television.js';
import { TemperatureSensor } from './types/temperature-sensor.js';
import { Thermostat } from './types/thermostat.js';
import { WindowCovering } from './types/window-covering.js';
import { Valve } from './types/valve.js';
import { Window } from './types/window.js';
import { Camera, CAMERA_STREAM_TYPE, CAMERA_TIER_STREAM_TYPE } from './types/camera.js';
import { HapCameraStream, TierCameraStream, WebRTCBridge } from '@homebridge/camera-utils/webrtc';

/** A view whose connection never comes up is closed after this long */
const CAMERA_CONNECT_TIMEOUT = 20_000;
/** A connection that stays disconnected this long is gone */
const CAMERA_DISCONNECT_GRACE = 10_000;

/** One viewer of a camera */
interface CameraSession {
  stream: HapCameraStream;
  bridge: WebRTCBridge;
  /** The WebRTC connection's state */
  state?: string;
  timer?: ReturnType<typeof setTimeout>;
}

/* When to search again for bridges that were not found yet, in minutes. The last one repeats. */
const SEARCH_AGAIN_MINUTES = [1, 2, 5, 10, 30];

export class Hap {
  socket;
  log: Log;
  pin: string;
  config: PluginConfig;
  hapClient: HapClient;
  services: ServiceType[] = [];
  // eslint-disable-next-line no-undef
  private startTimeout: NodeJS.Timeout;
  // eslint-disable-next-line no-undef
  private discoveryTimeout: NodeJS.Timeout;
  // eslint-disable-next-line no-undef
  private syncTimeout: NodeJS.Timeout;
  // eslint-disable-next-line no-undef
  private reloadTimeout: NodeJS.Timeout;
  // eslint-disable-next-line no-undef
  private searchTimeout: NodeJS.Timeout;
  private api: API;
  private configDiscoveryTimeout: number;
  private configDiscoveryWait: number;

  public ready: boolean;

  /* offline report for every device, prepared in advance because shutdown has to be quick */
  private offlineReport: string;
  private shuttingDown = false;

  /*
   * Services that are part of another service's Google device, such as a TV's speaker or a combined sensor, by the
   * unique id of the service. The types fill these in during SYNC.
   */
  primaryServices: Record<string, ServiceType> = {};
  secondaryServices: Record<string, ServiceType[]> = {};

  /* GSH Supported types */
  types = {
    AirPurifier: new AirPurifier(),
    Door: new Door(this),
    Doorbell: new Doorbell(this),
    CameraRTPStreamManagement: new Camera(this),
    CameraMultiTierRTPStreamManagement: new Camera(this),
    Fan: new Fan(),
    Fanv2: new Fanv2(),
    GarageDoorOpener: new GarageDoorOpener(this),
    HeaterCooler: new HeaterCooler(this),
    HumiditySensor: new HumiditySensor(),
    HumidifierDehumidifier: new HumidifierDehumidifier(),
    LeakSensor: new LeakSensor(),
    Lightbulb: new Lightbulb(),
    LockMechanism: new LockMechanism(),
    Outlet: new Switch(),
    SecuritySystem: new SecuritySystem(),
    Switch: new Switch(),
    Television: new Television(this),
    TemperatureSensor: new TemperatureSensor(this),
    Thermostat: new Thermostat(this),
    Valve: new Valve(),
    Window: new Window(this),
    WindowCovering: new WindowCovering(),
    SmartSpeaker: new Speaker(this),
    Speaker: new Speaker(this),
    InputSource: undefined, // part of a TV
    ContactSensor: new ContactSensor(),
    CarbonMonoxideSensor: new CarbonMonoxideSensor(),
    SmokeSensor: new SmokeSensor(),
    OccupancySensor: new OccupancySensor(),
    MotionSensor: new MotionSensor(),
    Battery: new Battery(),
  };

  sensorServices = [
    'TemperatureSensor',
    'HumiditySensor',
    'OccupancySensor',
    'ContactSensor',
    'MotionSensor',
    'Battery',
  ];

  sensors = new Sensor(this) as any;
  sensorTypes: Record<string, any> = {};

  /* event tracking */
  // evInstances: Instance[] = [];
  // evServices: ServiceType[] = [];
  reportStateSubject = new Subject();
  pendingStateReport = [];

  /* types of characteristics to track */
  evTypes = [
    Characteristic.Active,
    Characteristic.On,
    Characteristic.CurrentPosition,
    Characteristic.TargetPosition,
    Characteristic.CurrentDoorState,
    Characteristic.TargetDoorState,
    Characteristic.Brightness,
    Characteristic.HeatingThresholdTemperature,
    Characteristic.Hue,
    Characteristic.Saturation,
    Characteristic.LockCurrentState,
    Characteristic.LockTargetState,
    Characteristic.TargetHeatingCoolingState,
    Characteristic.TargetTemperature,
    Characteristic.CoolingThresholdTemperature,
    Characteristic.CurrentTemperature,
    Characteristic.CurrentRelativeHumidity,
    Characteristic.SecuritySystemTargetState,
    Characteristic.SecuritySystemCurrentState,
    Characteristic.ActiveIdentifier,
    Characteristic.Volume,
    Characteristic.Mute,
    Characteristic.ContactSensorState,
    Characteristic.CarbonMonoxideDetected,
    Characteristic.OccupancyDetected,
    Characteristic.CurrentMediaState,
    Characteristic.MotionDetected,
    Characteristic.SmokeDetected,
    Characteristic.LeakDetected,
    Characteristic.StatusLowBattery,
    Characteristic.BatteryLevel,
    Characteristic.ProgrammableSwitchEvent,
  ];

  instanceBlacklist: Array<string> = [];
  accessoryFilter: Array<string> = [];
  accessoryFilterInverse: boolean;
  accessorySerialFilter: Array<string> = [];
  // deviceNameMap: Array<{ replace: string; with: string }> = [];

  constructor(socket, log, pin: string, config: PluginConfig, api) {
    this.config = config;
    this.socket = socket;
    this.log = log;
    this.pin = pin;
    this.api = api;

    this.configDiscoveryTimeout = (config.discoveryTimeout ? config.discoveryTimeout : 5);
    this.configDiscoveryWait = (config.discoveryWait ? config.discoveryWait : 15);

    this.accessoryFilter = config.accessoryFilter || [];
    this.accessoryFilterInverse = config.accessoryFilterInverse || false;
    this.accessorySerialFilter = config.accessorySerialFilter || [];
    this.instanceBlacklist = config.instanceDenylist || [];

    if (config.requirePinForOpenClose && !config.twoFactorAuthPin) {
      this.log.warn('Doors, windows and garage doors are set to require a pin code, but no pin code has been set. They will work without one.');
    }

    if (!config.enableCameras) {
      // cameras are opt-in; without their types, loadAccessories leaves their services out
      for (const type of [CAMERA_STREAM_TYPE, CAMERA_TIER_STREAM_TYPE]) {
        delete (this.types as Record<string, unknown>)[type];
      }
    }

    // Let every type answer for the secondary services of its device too
    Object.keys(this.types).filter(type => this.types[type]).forEach(type => {
      this.types[type] = new class extends this.types[type].constructor {
        private root: Hap;

        constructor(hap: Hap) {
          super(hap);
          this.root = hap;
        }

        sync(service, primaryResponse) {
          const response = super.sync(service, primaryResponse); // a speaker finds its TV here
          if (!response) {
            return undefined;
          }
          const primary = this.root.primaryServices[service.uniqueId];
          if (primary && !primaryResponse) {
            return this.root.types[primary.type].sync(primary); // responds as the device it is part of
          }
          this.root.secondaryServices[service.uniqueId]?.forEach(secondary => {
            const update = this.root.types[secondary.type].sync(secondary, response);
            if (!update) {
              return;
            }
            const attributes = { ...response.attributes, ...update.attributes };
            response.traits = [...new Set([...response.traits, ...update.traits])];
            if (Object.keys(attributes).length > 0) {
              response.attributes = attributes;
            }
          });
          return response;
        }

        query(service, primaryResponse) {
          const primary = this.root.primaryServices[service.uniqueId];
          if (primary && !primaryResponse) {
            const response = this.root.types[primary.type].query(primary); // responds as the device it is part of
            return response && { ...response, id: response.id ?? primary.uniqueId };
          }

          const response = super.query(service, primaryResponse);
          const secondaries = this.root.secondaryServices[service.uniqueId];
          if (!response || !secondaries?.length) {
            return response;
          }
          const offline = response.online === false;
          if (offline && !this.root.sensorTypes[service.type]) {
            return response;
          }
          // a sensor without a value is left out, so it doesn't make the others offline
          const known = secondaries
            .map(secondary => this.root.types[secondary.type].query(secondary, response))
            .filter(update => update && update.online !== false);
          if (offline && !known.length) {
            return response;
          }
          return Object.assign({}, offline ? {} : response, ...known);
        }

        async execute(service, command) {
          let response = await super.execute(service, command);
          if (response) {
            return response;
          }
          // the type leaves this command to a secondary service, such as a TV's speaker
          for (const secondary of this.root.secondaryServices[service.uniqueId] ?? []) {
            const result = await this.root.types[secondary.type].execute(secondary, command);
            if (result?.status === 'SUCCESS') {
              return { ...result, ids: [service.uniqueId] };
            }
            if (!response || result?.errorCode) {
              response = { ...result, ids: [service.uniqueId] };
            }
          }
          return response
            ?? { ids: [service.uniqueId], status: 'ERROR', debugString: `unknown command ${command.execution[0]?.command}` };
        }
      }(this);
    });

    if (config.combineSensors) {
      for (const service of this.sensorServices) {
        this.sensorTypes[service] = this.types[service];
        this.types[service] = this.sensors;
      }
    }

    // eslint-disable-next-line max-len
    this.log.debug(`Waiting ${this.configDiscoveryWait} seconds before starting instance discovery, and ${this.configDiscoveryTimeout} seconds after last device is discovered to publish to Google.`);
    this.startTimeout = setTimeout(() => {
      this.discover();
    }, this.configDiscoveryWait * 1000);

    this.reportStateSubject
      .pipe(
        map((i) => {
          if (!this.pendingStateReport.includes(i)) {
            this.pendingStateReport.push(i);
          }
        }),
        debounceTime(1000),
      )
      .subscribe((data) => {
        const pendingStateReport = this.pendingStateReport;
        this.pendingStateReport = [];
        this.processPendingStateReports(pendingStateReport)
          .catch(e => this.log.error(`Failed to send a state report: ${e.message}`));
      });
  }

  /**
   * Homebridge Instance Discovery
   */

  async discover() {
    const hapConfig: Config = {
      debug: this.config.debug,
      instanceBlacklist: this.instanceBlacklist,
      discoveryTimeout: this.configDiscoveryTimeout * 1000,
    };

    this.hapClient = new HapClient({
      config: hapConfig,
      pin: this.pin,
      logger: this.log,
    });

    this.waitForNoMoreDiscoveries();
    this.hapClient.on('instance-discovered', this.waitForNoMoreDiscoveries);

    this.hapClient.on('hapEvent', (event) => {
      this.handleHapEvent(event);
    });
  }

  waitForNoMoreDiscoveries = () => {
    // Clear any existing timeout
    if (this.discoveryTimeout) {
      clearTimeout(this.discoveryTimeout);
    }

    // Set up the timeout
    this.discoveryTimeout = setTimeout(() => {
      this.log.debug('No more instances discovered, publishing services');
      this.hapClient.removeListener('instance-discovered', this.waitForNoMoreDiscoveries);
      this.startAndSync();
      // a bridge that is new, moved or has other accessories
      this.hapClient.on('instance-discovered', this.reloadSoon);
      this.searchAgain();
    }, this.configDiscoveryTimeout * 1000);
  };

  private startAndSync() {
    this.start()
      .then(() => this.requestSync())
      .catch(e => this.log.error(`Failed to load the accessories: ${e.message}`));
  }

  private reloadSoon = () => {
    clearTimeout(this.reloadTimeout);
    this.reloadTimeout = setTimeout(() => this.startAndSync(), this.configDiscoveryTimeout * 1000);
  };

  /**
   * hap-client stops searching after the discovery timeout, so a bridge that starts later is only found by
   * searching again. Bridges that are already known and didn't change are not reported again.
   */
  private searchAgain(attempt = 0) {
    const minutes = SEARCH_AGAIN_MINUTES[Math.min(attempt, SEARCH_AGAIN_MINUTES.length - 1)];
    this.searchTimeout = setTimeout(() => {
      this.hapClient.refreshInstances();
      this.searchAgain(attempt + 1);
    }, minutes * 60 * 1000);
  }

  /**
   * Start processing
   */
  async start() {
    const loaded = await this.loadAccessories();
    // A bridge that doesn't answer right now still has its devices. Without them in the next SYNC, Google would
    // remove them from their rooms and routines.
    const missing = (this.services || []).filter(x => !loaded.some(y => y.instance?.username === x.instance?.username)
      && !this.isBridgeAnswering(x.instance?.username));
    this.services = [...loaded, ...missing];
    this.log.info(`Discovered ${this.services.length} accessories`);
    this.ready = true;
    await this.buildSyncResponse();
    const evServices: ServiceType[] = this.services.filter(x => this.evTypes.some(uuid => x.serviceCharacteristics.find(c => c.uuid === uuid)));
    this.log.debug(`Monitoring ${evServices.length} services for changes`);

    const monitor = await this.hapClient.monitorCharacteristics(evServices);
    monitor.on('service-update', (services) => {
      // this.log.debug(`Service Update ${services}`);
      this.handleServiceUpdate(services);
      // this.reportStateSubject.next(services[0].uniqueId);
    });
  }

  /** Whether the last read from a bridge worked */
  private isBridgeAnswering(username: string): boolean {
    const instance = (this.hapClient as any).instances?.find(x => x.username === username);
    return !!instance && !instance.connectionFailedCount;
  }

  /**
   * Handle characteristic events from the HAP monitor
   * @param services
   */
  handleServiceUpdate(services: ServiceType[]) {
    for (const service of services) {
      // doorbell presses are sent immediately as notifications, not as state
      if (service.type === 'Doorbell') {
        if (this.types.Doorbell.isPress(service)) {
          this.sendNotification(this.types.Doorbell.notification(service));
        }
        continue;
      }
      this.reportStateSubject.next(service.uniqueId);
    }
  }

  /**
   * Build Google SYNC intent payload
   */
  async buildSyncResponse(): Promise<SmartHomeV1SyncDevices[]> {
    this.primaryServices = {};
    this.secondaryServices = {};
    const devices = this.services.filter((service) =>
      this.types?.[service.type]?.sync,
    ).reduce((response, service) => {
      const update = this.types[service.type].sync(service);
      if (!update) {
        return response;
      }
      const ix = response.findIndex(x => x.id === update.id);
      if (ix > -1) {
        // sensors service might rebuild primary non-sensor service response.
        // console.log('updated sync response.', service.serviceName, update);
        response[ix] = update;
        return response;
      }
      return [...response, update];
    }, []);
    // console.log(devices);
    // console.log(devices.length);

    this.prepareOfflineReport(devices);
    return devices;
  }

  /**
   * Prepare the message that tells Google every device is offline
   */
  private prepareOfflineReport(devices: SmartHomeV1SyncDevices[]) {
    this.offlineReport = devices.length ? JSON.stringify({
      type: 'report-state',
      body: Object.fromEntries(devices.map(device => [device.id, { online: false }])),
    }) : undefined;
  }

  /**
   * Homebridge is shutting down: tell Google every device is offline, then disconnect,
   * so nothing sent later can mark a device online again.
   */
  shutdown() {
    if (this.shuttingDown) {
      return;
    }
    this.shuttingDown = true;
    clearTimeout(this.syncTimeout);
    clearTimeout(this.reloadTimeout);
    clearTimeout(this.searchTimeout);
    void this.closeAllCameraSessions();

    if (this.offlineReport && this.socket.isConnected()) {
      this.log.info('Reporting all devices offline to Google');
      this.socket.send(this.offlineReport, () => this.socket.close());
    } else {
      this.socket.close();
    }
  }

  /**
   * Ask google to send a sync request
   */
  async requestSync() {
    if (this.syncTimeout) {
      clearTimeout(this.syncTimeout);
    }
    this.syncTimeout = setTimeout(() => {
      this.log.info('Sending Sync Request');
      this.socket.sendJson({
        type: 'request-sync',
      });
    }, 15000);
  }

  /**
   * Process the QUERY intent
   * @param devices
   */
  async query(devices) {
    // console.log('query', devices);
    const response = {};

    for (const device of devices) {
      const service = this.services.find(x => x.uniqueId === device.id);
      response[device.id] = {};
      if (service) {
        try {
          // hap-client answers undefined when it can't reach the bridge
          if (!await this.getStatus(service)) {
            throw new Error('its bridge can\'t be reached');
          }
        } catch (e) {
          // hap-client 5.5+ throws when the accessory answers a read with a HAP error (e.g. -70402, not responding)
          this.log.warn(`QUERY: ${service.serviceName} did not respond: ${e.message}`);
          response[device.id] = { online: false, status: 'OFFLINE', errorCode: 'deviceOffline' };
          continue;
        }
        const result = this.types[service.type]?.query(service);
        if (!result) {
          // not a Google device (any more), e.g. a camera's secondary stream that Google still has from an earlier sync
          response[device.id] = { online: false, status: 'ERROR', errorCode: 'deviceNotFound' };
          continue;
        }
        const { id, ...update } = result;
        if (id) {
          const target = this.services.find(x => x.uniqueId === id);
          this.log.error(`Unexpected query response ${target.serviceName} instead of ${service.serviceName}. ${update}`);
          continue;
        }
        response[device.id] = update.online === false ? { ...update, status: 'OFFLINE', errorCode: 'deviceOffline' } : update;
      }
    }

    return response;
  }

  /**
   * Process the EXECUTE intent
   * @param commands
   */
  async execute(commands: SmartHomeV1ExecuteRequestCommands[]): Promise<SmartHomeV1ExecuteResponseCommands[]> {
    const response: SmartHomeV1ExecuteResponseCommands[] = [];

    for (const command of commands) {
      for (const device of command.devices) {
        const service = this.services.find(x => x.uniqueId === device.id);

        if (service) {
          this.log.debug(`Processing command ${command.execution[0].command} for ${device.id} and ${service.serviceName}`);
          // check if two factor auth is required, and if we have it
          if (this.config.twoFactorAuthPin && this.types[service.type]?.is2faRequired?.(command)
            && !(command.execution.length && command.execution[0].challenge
              && command.execution[0].challenge.pin === this.config.twoFactorAuthPin.toString()
            )
          ) {
            this.log.info('Requesting Two Factor Authentication Pin');
            response.push({
              ids: [device.id],
              status: 'ERROR',
              errorCode: 'challengeNeeded',
              challengeNeeded: {
                type: 'pinNeeded',
              },
            });
          } else {
            // process the request
            try {
              response.push(this.withExecuteStates(service, await this.types[service.type].execute(service, command)));
            } catch (error) {
              if (this.config.debug) {
                this.log.debug(`Error executing service: ${JSON.stringify(service)}`);
                this.log.debug(`Error executing command: ${stringifyForLog(command)}`);
                this.log.debug(error);
              }
              // hap-client puts the Homebridge pin in the message when a bridge refuses it
              const message = redact(error.message, [this.pin]);
              this.log.error(`Error executing command: ${message}`);
              response.push({
                ids: [device.id],
                status: 'ERROR',
                // errorCode is required with ERROR: https://developers.home.google.com/cloud-to-cloud/intents/errors-exceptions
                errorCode: error?.name === 'HapCharacteristicError' ? 'deviceOffline' : 'transientError',
                debugString: message,
              });
            }
          }
        } else {
          this.log.error(`Device not found: ${device.id}`);
          // this.log.debug(`Device not found in services list: ${JSON.stringify(this.services)}`);
          response.push({
            ids: [device.id],
            status: 'OFFLINE',
            errorCode: 'deviceNotFound',
          });
        }
      }
    }
    return response;
  }

  /**
   * Google asks a SUCCESS EXECUTE response for the device's new state:
   * https://developers.home.google.com/cloud-to-cloud/intents/execute
   * The device types answer SUCCESS without it, so it is filled from the type's QUERY state. hap-client reads each
   * written characteristic back after the write, so that state is already the new one.
   */
  withExecuteStates(service: ServiceType, result: SmartHomeV1ExecuteResponseCommands): SmartHomeV1ExecuteResponseCommands {
    if (result?.status !== 'SUCCESS' || result.states) {
      return result;
    }
    try {
      const { id, ...states } = (this.types[service.type].query(service) || {}) as any;
      if (id || !Object.keys(states).length || states.online === false) {
        return result;
      }
      return { ...result, states: { online: true, ...states } };
    } catch (e) {
      this.log.debug(`No states for the EXECUTE response of ${service.serviceName}: ${e.message}`);
      return result;
    }
  }

  /**
   * Request a status update from an accessory
   * @param service
   */
  async getStatus(service: ServiceType) {
    return await service.refreshCharacteristics();
  }

  /**
   * Load all the accessories from Homebridge
   */
  public async loadAccessories(): Promise<ServiceType[]> {
    return this.hapClient.getAllServices().then((services) => {
      if (this.config.debug && process.uptime() < 600) {
        try {
          // write the discovery response to a file for debugging
          const storagePath = this.api.user.storagePath() + '/homebridge-gsh-discovery.json';
          this.log.warn(`Writing Discovery Response to ${storagePath}`);
          fs.writeFileSync(storagePath, JSON.stringify(services, null, 2));
        } catch (e) {
          this.log.error(`Failed to write discovery response to file: ${e.message}`);
        }
      }
      // The speaker of a camera or doorbell is for two-way audio, and isn't a Google device
      const twoWayAudio = ['Microphone', 'Doorbell', CAMERA_STREAM_TYPE, CAMERA_TIER_STREAM_TYPE];
      const sameAccessory = (x: ServiceType, y: ServiceType) => x.aid === y.aid && x.instance?.username === y.instance?.username;
      const all = services;
      services = services.filter(x => x.type !== 'Speaker' || !all.some(y => twoWayAudio.includes(y.type) && sameAccessory(x, y)));
      services = services.filter(x => x.type in this.types);
      // With cameras on, a camera's own motion sensor is left out: Google won't show an accessory that has one as a
      // camera. With cameras off there are no camera services here, and motion sensors are sent as before.
      const isCamera = (x: ServiceType) => x.type === CAMERA_STREAM_TYPE || x.type === CAMERA_TIER_STREAM_TYPE;
      services = services.filter(x => x.type !== 'MotionSensor'
        || !services.some(y => isCamera(y) && sameAccessory(x, y)));
      this.log.debug(`Loaded ${services.length} accessories from Homebridge - pre filter`);
      services = services.filter(x => !this.instanceBlacklist.find(y => y === x?.instance?.username));
      // Pre-compile accessoryFilter strings into RegExp objects
      const compiledAccessoryFilter = this.accessoryFilter.map(filter => new RegExp(filter));
      const searchList = (target: string, regexList: RegExp[]): boolean => {
        if (target) {
          for (const regex of regexList) {
            if (regex.test(target)) {
              this.log.debug(`${this.accessoryFilterInverse ? 'Including' : 'Skipping'} service '${target}' - matches accessoryFilter '${regex}'`);
              return true;
            }
          }
        }
        return false;
      };
      if (this.accessoryFilterInverse) {
        services = services.filter(x => searchList(x.serviceName, compiledAccessoryFilter));
      } else {
        services = services.filter(x => !searchList(x.serviceName, compiledAccessoryFilter));
      }
      services = services.filter(x => !this.accessorySerialFilter.includes(x.accessoryInformation['Serial Number']));
      // if 2fa is forced for this service type, but a pin has not been set ignore the service
      services = services.filter(x => {
        if (this.types[x.type]?.twoFactorRequired && !this.config.twoFactorAuthPin && !this.config.disablePinCodeRequirement) {
          this.log.warn(`Not registering ${x.serviceName} - Pin code has not been set and is required for secure ` +
            `${x.type} accessory types. See https://git.io/JUQWX`);
          return false;
        } else {
          return true;
        }
      });

      services = services.map(service => {
        return {
          ...service,
          uniqueId: this.uniqueIdOf(service),
        };
      });      // The embeded uniqueId formula is different with Hap Client
      this.log.debug(`Returned ${services.length} accessories from Homebridge - post filter`);
      return services;
    }).catch((e) => {
      if (e.response?.status === 401) {
        this.log.warn('Homebridge must be running in insecure mode to view and control accessories from this plugin.');
      } else {
        this.log.error(`Failed load accessories from Homebridge: ${e.message}`);
      }
      return [];
    });
  }

  private uniqueIdOf(service: ServiceType): string {
    return createHash('sha256')
      .update(`${service.instance.username}${service.aid}${service.iid}${service.uuid}`)
      .digest('hex');
  }

  /**
   * Read the current values of all services, with one request per bridge
   * @returns the unique ids of the services that answered
   */
  private async refreshAllValues(): Promise<Set<string>> {
    const current = new Map((await this.hapClient.getAllServices()).map(x => [this.uniqueIdOf(x), x]));
    for (const service of this.services) {
      for (const characteristic of service.serviceCharacteristics) {
        const read = current.get(service.uniqueId)?.serviceCharacteristics.find(x => x.iid === characteristic.iid);
        if (read) {
          characteristic.value = read.value;
        }
      }
    }
    return new Set(current.keys());
  }

  /**
   * Handle events from HAP
   * @param event
   */
  async handleHapEvent(events) {
    for (const event of events) {
      const index = this.services.findIndex(item => item.uniqueId === event.uniqueId);
      if (index === -1) {
        this.log.debug(`[handleHapEvent] Service not found in services list ${event}`);
        return;
      } else {
        this.services[index] = event;
        this.reportStateSubject.next(event.uniqueId);
      }
    }
  }

  /**
   * Generate a state report from the list pending
   * @param pendingStateReport
   */
  async processPendingStateReports(pendingStateReport) {
    const states = {};

    for (const uniqueId of pendingStateReport) {
      const service = this.services.find(x => x.uniqueId === uniqueId);
      if (!service || !this.types?.[service.type]?.query) {
        continue;
      }
      // services that are not a Google device (e.g. a speaker without volume or mute) return undefined from query()
      const result = this.types[service.type].query(service);
      if (!result) {
        continue;
      }
      // sensors service might respond as a non-sensor primary service.
      const { id = service.uniqueId, ...response } = result;
      // response['target'] = this.services.find(x => x.uniqueId === id).serviceName;
      // response['origin'] = service.serviceName;
      // console.log(response);
      states[id] = response;
    }

    return await this.sendStateReport(states);
  }

  async sendFullStateReport() {
    const states = {};

    // don't report state if there are no services
    if (!this.services.length) {
      return;
    }

    const answered = await this.refreshAllValues();

    this.services
      .filter((service) => this.types?.[service.type]?.query)
      .map((service) => {
        const result = this.types[service.type].query(service);

        if (!result) {
          // this.log.debug(`Query returned no result for ${service.type}: ${service.serviceName}`);
          return;
        }

        const { id = service.uniqueId, ...update } = result;
        states[id] = answered.has(service.uniqueId) ? update : { online: false };
      });

    return await this.sendStateReport(states);
  }

  /**
   * Send the state report back to Google
   * @param states
   * @param requestId
   */
  async sendStateReport(states, requestId?) {
    if (this.shuttingDown) {
      return;
    }
    const payload = {
      requestId,
      type: 'report-state',
      body: states,
    };
    this.log.debug('Sending State Report');
    this.log.debug(JSON.stringify(payload, null, 2));
    this.socket.sendJson(payload);
  }

  /**
   * Send a notification (e.g. a doorbell press) back to Google
   * @param notifications
   */
  async sendNotification(notifications) {
    const payload = {
      type: 'report-notification',
      body: notifications,
    };
    this.log.debug('Sending Notification');
    this.log.debug(JSON.stringify(payload, null, 2));
    this.socket.sendJson(payload);
  }

  /**
   * Close the HAP connection, used for testing
   */
  public async destroy() {
    await this.closeAllCameraSessions();
    if (this.startTimeout) {
      clearTimeout(this.startTimeout);
    }
    if (this.discoveryTimeout) {
      clearTimeout(this.discoveryTimeout);
    }
    if (this.syncTimeout) {
      clearTimeout(this.syncTimeout);
    }
    clearTimeout(this.reloadTimeout);
    clearTimeout(this.searchTimeout);
    if (this.hapClient) {
      this.hapClient.destroy();
    }
  }

  /* SPIKE: camera WebRTC sessions; Google may open several per device (it re-offers), so keep them all */
  private cameraSessions = new Map<string, Set<CameraSession>>();

  private async closeCameraSession(deviceId: string, session: CameraSession) {
    clearTimeout(session.timer);
    if (!this.cameraSessions.get(deviceId)?.delete(session)) {
      return;
    }
    await session.bridge.close().catch(() => undefined);
    await session.stream.stop().catch(() => undefined);
  }

  private closeCameraSessionAfter(ms: number, deviceId: string, session: CameraSession) {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => {
      this.log.debug(`[camera] closing a view that is ${session.state}`);
      void this.closeCameraSession(deviceId, session);
    }, ms);
    session.timer.unref();
  }

  /** Close a camera's answered views that nobody is connected to; whether there were any */
  private async closeUnusedCameraSessions(deviceId: string): Promise<boolean> {
    const unused = [...(this.cameraSessions.get(deviceId) || [])].filter(session => ['connecting', 'disconnected'].includes(session.state));
    await Promise.all(unused.map(session => this.closeCameraSession(deviceId, session)));
    return unused.length > 0;
  }

  private async closeAllCameraSessions() {
    await Promise.all([...this.cameraSessions].flatMap(([deviceId, sessions]) =>
      [...sessions].map(session => this.closeCameraSession(deviceId, session))));
  }

  /**
   * Google CameraStream WebRTC signaling, relayed by the cloud server from /gsh.
   * body: { action: 'offer' | 'answer' | 'end', deviceId, sdp }
   */
  async cameraSignal(body: { action: string; deviceId: string; sdp?: string }) {
    this.log.info(`[camera] ${body.action} for ${body.deviceId}`);
    if (body.action !== 'offer') {
      if (body.action === 'end') {
        for (const session of [...(this.cameraSessions.get(body.deviceId) || [])]) {
          await this.closeCameraSession(body.deviceId, session);
        }
      }
      return {};
    }
    if (this.shuttingDown) {
      throw new Error('Homebridge is shutting down');
    }
    const sdp = body.sdp;
    if (typeof sdp !== 'string' || sdp.length > 100_000 || !sdp.startsWith('v=0') || !sdp.includes('m=video')) {
      throw new Error('A WebRTC offer with a video section is required');
    }
    // a doorbell with a camera is one Google device: its video is its camera's
    const device = this.services.find(x => x.uniqueId === body.deviceId);
    const service = device?.type === 'Doorbell'
      ? (this.types.CameraRTPStreamManagement as Camera | undefined)?.streamForDoorbell(device)
      : (device?.type === CAMERA_STREAM_TYPE || device?.type === CAMERA_TIER_STREAM_TYPE ? device : undefined);
    if (!service?.instance?.ipAddress) {
      throw new Error(`Camera ${body.deviceId} not found`);
    }
    const answer = await this.openFreeCameraStream(body.deviceId, service, sdp);
    // spec: {"action":"answer","sdp":...}; `type` kept as well since the iPhone app accepted it
    return { action: 'answer', type: 'answer', sdp: answer };
  }

  /**
   * Start a view on the first of a camera's streams that is free. A camera can have several, one viewer each, and
   * one can stay in use after its viewer is gone.
   */
  private async openFreeCameraStream(deviceId: string, camera: ServiceType, sdp: string): Promise<string> {
    const others = this.services.filter(x => x !== camera && x.type === camera.type && x.aid === camera.aid
      && x.instance?.username === camera.instance.username);
    for (let retried = false; ; retried = true) {
      let busy: Error;
      for (const service of [camera, ...others]) {
        try {
          return await this.openCameraSession(deviceId, service, sdp);
        } catch (e) {
          if (e?.type !== 'ENDPOINT_BUSY') {
            throw e;
          }
          busy = e;
        }
      }
      // Google asks again without ending the view it gave up on, and those can use up all of a camera's streams
      if (retried || !await this.closeUnusedCameraSessions(deviceId)) {
        throw busy;
      }
    }
  }

  /** Start one of a camera's streams for one viewer; resolves with the SDP answer */
  private async openCameraSession(deviceId: string, service: ServiceType, sdp: string): Promise<string> {
    const iidOf = (type: string) => service.serviceCharacteristics.find(c => c.type === type)?.iid;
    const target = {
      host: service.instance.ipAddress,
      port: service.instance.port,
      pin: this.pin,
      name: service.serviceName,
    };
    let stream: HapCameraStream;
    if (service.type === CAMERA_TIER_STREAM_TYPE) {
      // iOS 27 camera: tiers in place of a selected RTP stream configuration
      const [setup, control, videoTiers, audioTiers] = [
        'SetupEndpoints',
        'RTPStreamingControl',
        'SupportedVideoStreamTiers',
        'SupportedAudioStreamTiers',
      ].map(iidOf);
      if (setup === undefined || control === undefined || videoTiers === undefined || audioTiers === undefined) {
        throw new Error(`Camera ${service.serviceName} does not offer a live stream`);
      }
      stream = new TierCameraStream({
        ...target,
        camera: { aid: service.aid, form: 'tiers', setup, control, videoTiers, audioTiers, active: iidOf('StreamingEnabled') },
      });
    } else {
      stream = new HapCameraStream({
        ...target,
        camera: {
          aid: service.aid,
          setup: iidOf('SetupEndpoints'),
          selected: iidOf('SelectedRTPStreamConfiguration'),
          active: iidOf('Active'),
          audio: iidOf('SupportedAudioStreamConfiguration'),
          video: iidOf('SupportedVideoStreamConfiguration'),
        },
      });
    }
    const bridge = new WebRTCBridge({
      sessionId: crypto.randomUUID(),
      stream,
      // offer candidates on the default-route interface only, not Docker bridges, VPNs or other virtual interfaces.
      // No STUN or TURN servers: video is for the home network only (see the README)
      iceInterface: 'default-route',
      debug: m => this.log.debug(`[camera] ${service.serviceName} ${m}`),
      warn: m => this.log.warn(`[camera] ${service.serviceName} ${m}`),
    });
    const session: CameraSession = { stream, bridge, state: 'new' };
    if (!this.cameraSessions.has(deviceId)) {
      this.cameraSessions.set(deviceId, new Set());
    }
    this.cameraSessions.get(deviceId).add(session);
    bridge.onConnectionState((state) => {
      this.log.info(`[camera] ${service.serviceName} ${state} (${this.cameraSessions.get(deviceId)?.size} open)`);
      session.state = state;
      clearTimeout(session.timer);
      if (['failed', 'closed', 'stalled'].includes(state)) {
        void this.closeCameraSession(deviceId, session);
      } else if (state === 'disconnected') {
        // Google does not say when a view ends
        this.closeCameraSessionAfter(CAMERA_DISCONNECT_GRACE, deviceId, session);
      }
    });
    const started = Date.now();
    let answer: string;
    try {
      answer = await bridge.answer(sdp);
    } catch (e) {
      // a refused offer (e.g. the camera is already streaming) must not stay counted as open
      await this.closeCameraSession(deviceId, session);
      throw e;
    }
    if (session.state !== 'connected') {
      this.closeCameraSessionAfter(CAMERA_CONNECT_TIMEOUT, deviceId, session);
    }
    this.log.info(`[camera] ${service.serviceName} answer in ${Date.now() - started} ms`);
    return answer;
  }
}
