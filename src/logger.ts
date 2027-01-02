import { inspect } from 'node:util';

const HIDDEN = '***';

/** Replace every secret in a text, so it can be logged or sent */
export function redact(text: string, secrets: Array<string | undefined>): string {
  return secrets.reduce((result: string, secret) => secret ? result.split(secret).join(HIDDEN) : result, text);
}

/** JSON for the log, without the pin codes people say to Google to open a lock or garage door */
export function stringifyForLog(value: unknown, space?: number): string {
  return JSON.stringify(value, (key, item) => key === 'pin' && item !== undefined ? HIDDEN : item, space);
}

export class Log {
  private logger: any;
  private debugMode: boolean;
  private secrets: string[];

  constructor(logger, debugMode: boolean, secrets: Array<string | undefined> = []) {
    this.logger = logger;
    this.debugMode = debugMode;
    this.secrets = secrets.filter(secret => !!secret);
  }

  /** hap-client and other libraries log here too, and some of their messages contain the Homebridge pin */
  private clean(msg) {
    if (typeof msg === 'string') {
      return redact(msg, this.secrets);
    }
    const text = inspect(msg);
    return this.secrets.some(secret => text.includes(secret)) ? redact(text, this.secrets) : msg;
  }

  debug(msg) {
    if (this.debugMode) {
      this.logger.info(this.clean(msg));
    } else {
      this.logger.debug(this.clean(msg));
    }
  }

  info(msg) {
    this.logger.info(this.clean(msg));
  }

  warn(msg) {
    this.logger.warn(this.clean(msg));
  }

  error(msg) {
    this.logger.error(this.clean(msg));
  }

  log(msg) {
    this.logger.info(this.clean(msg));
  }
}
