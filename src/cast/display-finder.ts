import Bonjour from 'bonjour-service';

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

/**
 * The Google Cast devices that answer within a few seconds, by name, for the settings page
 * @param ms - how long to listen
 * @param finder - the finder to use
 */
export async function findDisplays(ms = 3000, finder = new DisplayFinder()): Promise<CastDisplay[]> {
  finder.start();
  await new Promise(resolve => setTimeout(resolve, ms));
  const found = finder.names().map(name => finder.find(name)!);
  finder.destroy();
  return found.sort((a, b) => a.name.localeCompare(b.name));
}
