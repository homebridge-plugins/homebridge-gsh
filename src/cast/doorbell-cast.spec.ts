import { describe, expect, it, vi } from 'vitest';
import { DoorbellCaster } from './doorbell-cast';

const doorbell: any = { uniqueId: 'bell', serviceName: 'Doorbell' };
const camera: any = { uniqueId: 'camera', serviceName: 'Doorbell' };

function caster(displays: Record<string, { host: string; port: number }>, names = Object.keys(displays)) {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
  const finder: any = {
    start: vi.fn(),
    destroy: vi.fn(),
    find: (name: string) => displays[name] ? { name, ...displays[name] } : undefined,
    names: () => Object.keys(displays),
  };
  // a camera that refuses to stream, so no ffmpeg or display is needed
  const openStream = vi.fn(() => ({ host: '127.0.0.1', setup: async () => {
    throw new Error('camera busy'); 
  }, stop: async () => undefined }) as any);
  const subject = new DoorbellCaster(log, { displays: names, seconds: 60 }, openStream, finder);
  return { subject, log, openStream, finder };
}

describe('doorbell caster', () => {
  it('names the displays it found when a chosen one is not on the network', async () => {
    const { subject, log, openStream } = caster({ 'Kitchen Display': { host: '127.0.0.1', port: 8009 } }, ['Hall Display']);
    subject.pressed(doorbell, camera);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('Hall Display not found on the network. Displays found: Kitchen Display'));
    expect(openStream).not.toHaveBeenCalled();
    await subject.destroy();
  });

  it('opens one stream for presses that come while the doorbell is shown', async () => {
    const { subject, openStream } = caster({ 'Kitchen Display': { host: '127.0.0.1', port: 8009 } });
    subject.pressed(doorbell, camera);
    subject.pressed(doorbell, camera);
    expect(openStream).toHaveBeenCalledTimes(1);
    await subject.destroy();
  });

  it('says why the doorbell could not be shown, and stops', async () => {
    const { subject, log, openStream } = caster({ 'Kitchen Display': { host: '127.0.0.1', port: 8009 } });
    subject.pressed(doorbell, camera);
    await vi.waitFor(() => expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/Doorbell could not be shown: (camera busy|no ffmpeg)/)));
    // stopped, so the next press starts again
    await vi.waitFor(() => {
      subject.pressed(doorbell, camera);
      expect(openStream).toHaveBeenCalledTimes(2);
    });
    await subject.destroy();
  });

  it('stops looking for displays when destroyed', async () => {
    const { subject, finder } = caster({});
    await subject.destroy();
    expect(finder.destroy).toHaveBeenCalled();
  });
});
