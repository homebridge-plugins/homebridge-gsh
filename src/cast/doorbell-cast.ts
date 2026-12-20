import type { ServiceType } from '@homebridge/hap-client';
import type { HapCameraStream, VideoCodecName } from '@homebridge/camera-utils/webrtc';
import type { ChildProcess } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { reservePorts } from '@homebridge/camera-utils';
import { canConvertVideo, findFfmpeg, findVideoEncoder, localAddressFor, videoFilter } from '@homebridge/camera-utils/webrtc';
import Bonjour from 'bonjour-service';
import { FullIntraRequest, PictureLossIndication, RtcpPayloadSpecificFeedback, RtcpReceiverInfo, RtcpRrPacket, SrtcpSession, SrtpSession } from 'werift';
import { CastClient } from './cast-client.js';

interface Log {
  debug: (message: string) => void;
  info: (message: string) => void;
  warn: (message: string) => void;
}

/** The frame rate asked of the camera and made for the displays */
const FPS = 24;

/** Seconds of video buffered before the display is told to play, and how far behind live it starts */
const BUFFER_SECONDS = 4;

export interface CastDisplay {
  name: string;
  host: string;
  port: number;
}

/** Google Cast devices on the network, by the name the Google Home app shows */
export class DisplayFinder {
  private readonly displays = new Map<string, CastDisplay>();
  private bonjour?: InstanceType<typeof Bonjour>;

  start(): void {
    try {
      this.bonjour = new Bonjour({}, () => undefined);
      this.bonjour.find({ type: 'googlecast' }, (service) => {
        const name = (service.txt as Record<string, string> | undefined)?.fn;
        const host = service.addresses?.find(a => a.includes('.'));
        if (name && host) {
          this.displays.set(name.toLowerCase(), { name, host, port: service.port });
        }
      });
    } catch { /* no mDNS here: find() then says the display was not found */ }
  }

  find(name: string): CastDisplay | undefined {
    return this.displays.get(name.trim().toLowerCase());
  }

  names(): string[] {
    return [...this.displays.values()].map(x => x.name);
  }

  destroy(): void {
    this.bonjour?.destroy();
    this.bonjour = undefined;
  }
}

/** Serves each cast's HLS files from its own folder, under a random path */
class HlsServer {
  private server?: http.Server;
  private readonly folders = new Map<string, string>();
  private listening?: Promise<number>;

  constructor(private readonly port: number) {}

  /** The port, once listening */
  start(): Promise<number> {
    this.listening ??= new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const [, token, file] = (req.url || '').split('?')[0].split('/');
        const folder = this.folders.get(token);
        // Cast receivers fetch the playlist and segments with XHR from their own origin
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (!folder || !file || !/^[\w.-]+\.(?:m3u8|ts)$/.test(file) || !fs.existsSync(path.join(folder, file))) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader('Content-Type', file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t');
        res.setHeader('Cache-Control', 'no-cache');
        if (file.endsWith('.m3u8')) {
          // start this far behind live: at the live edge the display stalls on every segment and shows its controls each time
          res.end(fs.readFileSync(path.join(folder, file), 'utf8').replace('#EXTM3U\n', `#EXTM3U\n#EXT-X-START:TIME-OFFSET=-${BUFFER_SECONDS}\n`));
          return;
        }
        fs.createReadStream(path.join(folder, file)).on('error', () => res.destroy()).pipe(res);
      });
      server.once('error', reject);
      server.listen(this.port, () => {
        this.server = server;
        resolve((server.address() as { port: number }).port);
      });
    });
    return this.listening;
  }

  add(folder: string): string {
    const token = crypto.randomBytes(12).toString('hex');
    this.folders.set(token, folder);
    return token;
  }

  remove(token: string): void {
    this.folders.delete(token);
  }

  close(): void {
    this.server?.close();
    this.server = undefined;
    this.listening = undefined;
  }
}

export interface DoorbellCastOptions {
  /** Names of the displays, as the Google Home app shows them */
  displays: string[];
  /** How long the video stays up after the last press */
  seconds: number;
  /** The port the HLS files are served on; 0 picks a free one */
  port?: number;
}

/**
 * Shows a doorbell's camera on Google displays when it is pressed: the camera's HomeKit stream is converted to
 * HLS with ffmpeg, served here, and played with Google's Default Media Receiver. Google's own automations can't
 * do this for a doorbell that is not a Nest one.
 */
export class DoorbellCaster {
  private readonly sessions = new Map<string, CastSession>();
  private readonly server: HlsServer;

  constructor(
    private readonly log: Log,
    private readonly options: DoorbellCastOptions,
    private readonly openStream: (camera: ServiceType) => HapCameraStream,
    private readonly finder = new DisplayFinder(),
  ) {
    this.server = new HlsServer(options.port ?? 0);
    this.finder.start();
  }

  /**
   * A press: show this doorbell's camera, or keep showing it for longer if it already is
   * @param doorbell - the Doorbell service
   * @param camera - its camera's stream service
   */
  pressed(doorbell: ServiceType, camera: ServiceType): void {
    const running = this.sessions.get(doorbell.uniqueId);
    if (running) {
      running.extend(this.options.seconds);
      return;
    }
    const displays = this.options.displays.map(name => ({ name, display: this.finder.find(name) }));
    const missing = displays.filter(x => !x.display).map(x => x.name);
    if (missing.length) {
      this.log.warn(`[cast] ${missing.join(', ')} not found on the network. Displays found: ${this.finder.names().join(', ') || 'none'}`);
    }
    const found = displays.flatMap(x => x.display ? [x.display] : []);
    if (!found.length) {
      return;
    }
    const session = new CastSession(this.log, doorbell.serviceName, this.openStream(camera), found, this.server);
    this.sessions.set(doorbell.uniqueId, session);
    session.done.finally(() => this.sessions.delete(doorbell.uniqueId));
    session.run(this.options.seconds);
  }

  async destroy(): Promise<void> {
    await Promise.all([...this.sessions.values()].map(x => x.stop()));
    this.finder.destroy();
    this.server.close();
  }
}

/** One doorbell shown on its displays, from a press until the time runs out */
class CastSession {
  private timer?: ReturnType<typeof setTimeout>;
  private ffmpeg: ChildProcess[] = [];
  private sockets: dgram.Socket[] = [];
  private casts: CastClient[] = [];
  private folder?: string;
  private token?: string;
  private rtcpTimer?: ReturnType<typeof setInterval>;
  private stopped = false;
  private finish!: () => void;
  readonly done = new Promise<void>(resolve => this.finish = resolve);

  constructor(
    private readonly log: Log,
    private readonly name: string,
    private readonly stream: HapCameraStream,
    private readonly displays: CastDisplay[],
    private readonly server: HlsServer,
  ) {}

  extend(seconds: number): void {
    this.showFor(seconds);
    this.log.debug(`[cast] ${this.name} pressed again: showing it for ${seconds} s more`);
  }

  private showFor(seconds: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.stop(), seconds * 1000);
  }

  run(seconds: number): void {
    const started = Date.now();
    this.showFor(seconds);
    this.start(started).catch((e) => {
      this.log.warn(`[cast] ${this.name} could not be shown: ${e.message}`);
      void this.stop();
    });
  }

  private async start(started: number): Promise<void> {
    const ffmpeg = await findFfmpeg();
    if (!ffmpeg || !canConvertVideo(ffmpeg)) {
      throw new Error('no ffmpeg with an H.264 encoder was found');
    }
    const encoder = await findVideoEncoder(ffmpeg);
    const address = await localAddressFor(this.stream.host);

    // the camera sends its video here; its audio is taken and dropped, as a refused port ends the stream
    const [video, audio] = await Promise.all([0, 1].map(() => new Promise<dgram.Socket>((resolve, reject) => {
      const socket = dgram.createSocket('udp4');
      socket.once('error', reject);
      socket.bind(0, () => resolve(socket));
    })));
    this.sockets.push(video, audio);
    audio.on('message', () => undefined);
    const key = crypto.randomBytes(16);
    const salt = crypto.randomBytes(14);
    const camera = await this.stream.setup({ address, videoPort: video.address().port, audioPort: audio.address().port, srtpKey: key, srtpSalt: salt });
    this.checkRunning();
    // as the WebRTC bridge: a classic camera encrypts with our key, an iOS 27 camera with its own
    const keys = this.stream.encryptsWithOwnKey
      ? { localMasterKey: key, localMasterSalt: salt, remoteMasterKey: camera.srtpKey, remoteMasterSalt: camera.srtpSalt }
      : { localMasterKey: camera.srtpKey, localMasterSalt: camera.srtpSalt, remoteMasterKey: key, remoteMasterSalt: salt };
    const srtp = new SrtpSession({ keys, profile: 1 });
    const srtcp = new SrtcpSession({ keys, profile: 1 });

    const codecs = await this.stream.videoCodecs();
    const codec: VideoCodecName = codecs.includes('h264') ? 'h264' : codecs[0] ?? 'h264';
    const [inPort] = await reservePorts({ count: 1 });
    this.folder = fs.mkdtempSync(path.join(os.tmpdir(), 'homebridge-gsh-cast-'));
    const payloadType = this.stream.videoPayloadType ?? 99;
    const sdp = [
      'v=0',
      'o=- 0 0 IN IP4 127.0.0.1',
      's=doorbell',
      'c=IN IP4 127.0.0.1',
      't=0 0',
      `m=video ${inPort} RTP/AVP ${payloadType}`,
      `a=rtpmap:${payloadType} ${codec === 'h265' ? 'H265' : 'H264'}/90000`,
      ...(codec === 'h264' ? [`a=fmtp:${payloadType} packetization-mode=1`] : []),
      '',
    ].join('\n');
    // Encode, then a second ffmpeg makes the HLS segments. A hardware encoder (the Raspberry Pi's) sends SPS/PPS with
    // its first keyframe only; reading them from the stream, the second puts them before every keyframe, so each
    // segment plays on its own, as a display that joins the live stream needs.
    const encode = [
      '-hide_banner', '-loglevel', 'error', '-nostats',
      '-protocol_whitelist', 'pipe,udp,rtp', '-fflags', '+genpts', '-analyzeduration', '5000000', '-probesize', '5000000',
      ...encoder.decode,
      '-f', 'sdp', '-i', 'pipe:0',
      '-map', '0:v', '-an', '-pix_fmt', 'yuv420p',
      ...videoFilter({ width: 1280, height: 720 }, encoder.widthMultiple),
      '-c:v', encoder.name, ...encoder.args,
      // a keyframe each second, so each 1-second segment can start playing
      '-r', String(FPS), '-g', String(FPS), '-force_key_frames', 'expr:gte(t,n_forced*1)', '-bf', '0',
      '-b:v', '2000k', '-maxrate', '2000k', '-bufsize', '2000k',
      '-f', 'h264', 'pipe:1',
    ];
    const segment = [
      '-hide_banner', '-loglevel', 'error', '-nostats',
      '-f', 'h264', '-framerate', String(FPS), '-i', 'pipe:0',
      '-c', 'copy',
      '-f', 'hls', '-hls_time', '1', '-hls_list_size', '10', '-hls_flags', 'delete_segments+independent_segments',
      '-hls_segment_filename', path.join(this.folder, 'segment%d.ts'), path.join(this.folder, 'index.m3u8'),
    ];
    const encoderProcess = spawn(ffmpeg.path, encode, { stdio: ['pipe', 'pipe', 'pipe'] });
    const segmenter = spawn(ffmpeg.path, segment, { stdio: ['pipe', 'ignore', 'pipe'] });
    this.ffmpeg.push(encoderProcess, segmenter);
    encoderProcess.stdout?.pipe(segmenter.stdin!);
    encoderProcess.stdin?.on('error', () => undefined);
    segmenter.stdin?.on('error', () => undefined);
    encoderProcess.stdin?.end(sdp);
    for (const [label, child] of [['encoder', encoderProcess], ['segmenter', segmenter]] as const) {
      child.stderr?.on('data', (d: Buffer) => this.log.debug(`[cast] ${this.name} ffmpeg ${label}: ${d.toString().trim()}`));
      child.on('exit', (code) => {
        if (!this.stopped) {
          this.log.warn(`[cast] ${this.name} video ${label} ended (${code})`);
          void this.stop();
        }
      });
    }

    const plain = dgram.createSocket('udp4');
    this.sockets.push(plain);
    let lastSequence = 0;
    video.on('message', (msg: Buffer) => {
      if (msg.length < 12 || (msg[1] >= 200 && msg[1] <= 206)) {
        return; // the camera's RTCP
      }
      try {
        const rtp = srtp.decrypt(msg);
        lastSequence = rtp.readUInt16BE(2);
        plain.send(rtp, inPort, '127.0.0.1');
      } catch { /* not this stream's */ }
    });
    const ours = this.stream.videoSsrcOurs ?? crypto.randomBytes(4).readUInt32BE();
    let fir = 0;
    const toCamera = (packet: Buffer) => video.send(srtcp.encrypt(packet), camera.videoPort, camera.address);
    const keepAlive = () => toCamera(new RtcpRrPacket({
      ssrc: ours,
      reports: [new RtcpReceiverInfo({ ssrc: camera.ssrc, fractionLost: 0, packetsLost: 0, highestSequence: lastSequence, jitter: 0, lsr: 0, dlsr: 0 })],
    }).serialize());
    const askKeyframe = () => {
      for (const feedback of [
        new PictureLossIndication({ senderSsrc: ours, mediaSsrc: camera.ssrc }),
        new FullIntraRequest({ senderSsrc: ours, mediaSsrc: camera.ssrc, fir: [{ ssrc: camera.ssrc, sequenceNumber: fir++ & 0xFF }] }),
      ]) {
        toCamera(new RtcpPayloadSpecificFeedback({ feedback }).serialize());
      }
    };

    await this.stream.start({ codec, width: 1280, height: 720, fps: FPS, bitrate: 2000 });
    this.checkRunning();
    keepAlive();
    askKeyframe();
    // the camera ends a stream it hears nothing from; until ffmpeg has video, keep asking for a keyframe
    this.rtcpTimer = setInterval(() => {
      keepAlive();
      if (!this.segments()) {
        askKeyframe();
      }
    }, 1000);

    // segments buffered, so the display does not wait at the live edge
    while (this.segments() < BUFFER_SECONDS) {
      this.checkRunning();
      if (Date.now() - started > 20_000) {
        throw new Error('the camera sent no video');
      }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    const port = await this.server.start();
    this.token = this.server.add(this.folder);
    await Promise.all(this.displays.map(async (display) => {
      const url = `http://${await localAddressFor(display.host)}:${port}/${this.token}/index.m3u8`;
      const cast = new CastClient(display.host, display.port);
      this.casts.push(cast);
      try {
        await cast.play(url, this.name);
        this.log.info(`[cast] ${this.name} on ${display.name}, ${((Date.now() - started) / 1000).toFixed(1)} s after the press`);
      } catch (e) {
        this.log.warn(`[cast] ${this.name} could not be shown on ${display.name}: ${(e as Error).message}`);
      }
    }));
  }

  private segments(): number {
    try {
      return this.folder ? fs.readdirSync(this.folder).filter(f => f.endsWith('.ts')).length : 0;
    } catch {
      return 0;
    }
  }

  private checkRunning(): void {
    if (this.stopped) {
      throw new Error('stopped');
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.rtcpTimer);
    await Promise.all(this.casts.map(x => x.stop().catch(() => undefined)));
    this.ffmpeg.forEach(x => x.kill('SIGKILL'));
    await this.stream.stop().catch(() => undefined);
    this.sockets.forEach(x => x.close());
    if (this.token) {
      this.server.remove(this.token);
    }
    if (this.folder) {
      fs.rmSync(this.folder, { recursive: true, force: true });
    }
    this.log.debug(`[cast] ${this.name} no longer shown`);
    this.finish();
  }
}
