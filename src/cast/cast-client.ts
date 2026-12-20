import { Buffer } from 'node:buffer';
import tls from 'node:tls';

/** Google's Default Media Receiver: plays a URL, with no app of our own to register */
export const DEFAULT_MEDIA_RECEIVER = 'CC1AD845';

const NS = {
  connection: 'urn:x-cast:com.google.cast.tp.connection',
  heartbeat: 'urn:x-cast:com.google.cast.tp.heartbeat',
  receiver: 'urn:x-cast:com.google.cast.receiver',
  media: 'urn:x-cast:com.google.cast.media',
};

function varint(n: number): Buffer {
  const bytes: number[] = [];
  do {
    let byte = n & 0x7F;
    n >>>= 7;
    if (n) {
      byte |= 0x80;
    }
    bytes.push(byte);
  } while (n);
  return Buffer.from(bytes);
}

function field(number: number, value: string): Buffer {
  const bytes = Buffer.from(value);
  return Buffer.concat([varint((number << 3) | 2), varint(bytes.length), bytes]);
}

export interface CastMessage {
  source: string;
  destination: string;
  namespace: string;
  payload: Record<string, any>;
}

/**
 * A CastMessage protobuf (cast_channel.proto), with its 4-byte length in front: protocol version 0 (CASTV2_1_0),
 * source, destination, namespace, payload type 0 (string), and the JSON payload.
 * @param message - what to send
 */
export function encodeCastMessage(message: CastMessage): Buffer {
  const body = Buffer.concat([
    varint(1 << 3), varint(0),
    field(2, message.source),
    field(3, message.destination),
    field(4, message.namespace),
    varint(5 << 3), varint(0),
    field(6, JSON.stringify(message.payload)),
  ]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([length, body]);
}

/**
 * Takes the complete messages off the front of the received bytes.
 * @param buffer - what has been received and not yet decoded
 * @returns the messages, and the bytes left over for the next read
 */
export function decodeCastMessages(buffer: Buffer): { messages: CastMessage[]; rest: Buffer } {
  const messages: CastMessage[] = [];
  while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32BE(0)) {
    const body = buffer.subarray(4, 4 + buffer.readUInt32BE(0));
    buffer = buffer.subarray(4 + body.length);
    const fields: Record<number, string | number> = {};
    let i = 0;
    const readVarint = () => {
      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        byte = body[i++];
        result += (byte & 0x7F) * 2 ** shift;
        shift += 7;
      } while (byte & 0x80 && i < body.length);
      return result;
    };
    while (i < body.length) {
      const key = readVarint();
      if ((key & 7) === 0) {
        fields[key >> 3] = readVarint();
      } else if ((key & 7) === 2) {
        const length = readVarint();
        fields[key >> 3] = body.subarray(i, i + length).toString();
        i += length;
      } else {
        break; // a wire type the Cast channel does not use
      }
    }
    let payload: Record<string, any> = {};
    try {
      payload = JSON.parse(String(fields[6] ?? '{}'));
    } catch { /* a binary payload: not used here */ }
    messages.push({ source: String(fields[2] ?? ''), destination: String(fields[3] ?? ''), namespace: String(fields[4] ?? ''), payload });
  }
  return { messages, rest: buffer };
}

/**
 * Plays a stream on a Google Cast device (a Nest Hub, a Chromecast) with the Default Media Receiver.
 * One instance per device; play() then stop().
 */
export class CastClient {
  private socket?: tls.TLSSocket;
  private received: Buffer = Buffer.alloc(0);
  private requestId = 1;
  private heartbeat?: ReturnType<typeof setInterval>;
  private sessionId?: string;
  private transportId?: string;
  private waiters: Array<{ match: (m: CastMessage) => boolean; resolve: (m: CastMessage) => void }> = [];

  constructor(private readonly host: string, private readonly port = 8009, private readonly timeout = 10_000) {}

  private send(destination: string, namespace: string, payload: Record<string, any>) {
    this.socket?.write(encodeCastMessage({ source: 'sender-0', destination, namespace, payload }));
  }

  private waitFor(what: string, match: (m: CastMessage) => boolean): Promise<CastMessage> {
    return new Promise((resolve, reject) => {
      const waiter = { match, resolve };
      this.waiters.push(waiter);
      setTimeout(() => {
        if (this.waiters.includes(waiter)) {
          this.waiters = this.waiters.filter(x => x !== waiter);
          reject(new Error(`${this.host} did not answer: ${what}`));
        }
      }, this.timeout).unref();
    });
  }

  private onMessage(message: CastMessage) {
    if (message.payload.type === 'PING') {
      this.send(message.source, NS.heartbeat, { type: 'PONG' });
      return;
    }
    for (const waiter of [...this.waiters]) {
      if (waiter.match(message)) {
        this.waiters = this.waiters.filter(x => x !== waiter);
        waiter.resolve(message);
      }
    }
  }

  private connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      // Cast devices present a certificate of their own, which no public CA signs
      const socket = tls.connect({ host: this.host, port: this.port, rejectUnauthorized: false });
      this.socket = socket;
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`${this.host} did not accept a Cast connection`));
      }, this.timeout);
      socket.once('secureConnect', () => {
        clearTimeout(timer);
        this.send('receiver-0', NS.connection, { type: 'CONNECT' });
        this.heartbeat = setInterval(() => this.send('receiver-0', NS.heartbeat, { type: 'PING' }), 5000);
        this.heartbeat.unref();
        resolve();
      });
      socket.on('data', (data: Buffer) => {
        const { messages, rest } = decodeCastMessages(Buffer.concat([this.received, data]));
        this.received = rest;
        messages.forEach(m => this.onMessage(m));
      });
      socket.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      socket.on('close', () => clearInterval(this.heartbeat));
    });
  }

  /**
   * Opens the Default Media Receiver and plays a live HLS stream in it.
   * @param url - the playlist; the device fetches it, so it must be reachable from the device
   * @param title - shown while it loads
   */
  async play(url: string, title: string): Promise<void> {
    await this.connect();
    const launch = this.requestId++;
    this.send('receiver-0', NS.receiver, { type: 'LAUNCH', appId: DEFAULT_MEDIA_RECEIVER, requestId: launch });
    const status = await this.waitFor('launch', m => m.payload.type === 'RECEIVER_STATUS'
      && m.payload.status?.applications?.some((a: any) => a.appId === DEFAULT_MEDIA_RECEIVER && a.transportId));
    const app = status.payload.status.applications.find((a: any) => a.appId === DEFAULT_MEDIA_RECEIVER);
    this.sessionId = app.sessionId;
    this.transportId = app.transportId;
    this.send(app.transportId, NS.connection, { type: 'CONNECT' });
    const load = this.requestId++;
    this.send(app.transportId, NS.media, {
      type: 'LOAD',
      requestId: load,
      autoplay: true,
      media: { contentId: url, contentType: 'application/x-mpegURL', streamType: 'LIVE', metadata: { metadataType: 0, title } },
    });
    const answer = await this.waitFor('load', m => m.payload.requestId === load
      || ['LOAD_FAILED', 'LOAD_CANCELLED', 'INVALID_REQUEST'].includes(m.payload.type));
    if (answer.payload.type !== 'MEDIA_STATUS') {
      throw new Error(`${this.host} could not play the stream: ${answer.payload.type}${answer.payload.reason ? ` ${answer.payload.reason}` : ''}`);
    }
  }

  /** Closes the receiver, which returns the display to what it showed before, and disconnects */
  async stop(): Promise<void> {
    if (this.sessionId && this.socket && !this.socket.destroyed) {
      this.send('receiver-0', NS.receiver, { type: 'STOP', sessionId: this.sessionId, requestId: this.requestId++ });
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    clearInterval(this.heartbeat);
    this.waiters = [];
    this.socket?.destroy();
    this.socket = undefined;
  }
}
