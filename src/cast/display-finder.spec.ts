import { describe, expect, it, vi } from 'vitest';
import { displayChoices, toggleDisplay } from './display-choices';
import { findDisplays } from './display-finder';

describe('display picker', () => {
  it('offers the displays found, ticking those already chosen whatever their case', () => {
    expect(displayChoices(['Kitchen Display', 'Living Room TV'], ['kitchen display'])).toEqual([
      { name: 'Kitchen Display', chosen: true, found: true },
      { name: 'Living Room TV', chosen: false, found: true },
    ]);
  });

  it('keeps a chosen display that was not found, marked as not found', () => {
    expect(displayChoices(['Kitchen Display'], ['Hall Display'])).toEqual([
      { name: 'Kitchen Display', chosen: false, found: true },
      { name: 'Hall Display', chosen: true, found: false },
    ]);
  });

  it('offers nothing when no display is found and none is chosen', () => {
    expect(displayChoices([], undefined)).toEqual([]);
  });

  it('adds a ticked display once, and removes an unticked one whatever its case', () => {
    expect(toggleDisplay(['Hall Display'], 'Kitchen Display', true)).toEqual(['Hall Display', 'Kitchen Display']);
    expect(toggleDisplay(['kitchen display', 'Hall Display'], 'Kitchen Display', true)).toEqual(['Hall Display', 'Kitchen Display']);
    expect(toggleDisplay(['kitchen display', 'Hall Display'], 'Kitchen Display', false)).toEqual(['Hall Display']);
    expect(toggleDisplay(undefined, 'Kitchen Display', false)).toEqual([]);
  });

  it('lists the displays heard in that time, by name, and stops listening', async () => {
    const finder: any = {
      start: vi.fn(),
      destroy: vi.fn(),
      names: () => ['Living Room TV', 'Kitchen Display'],
      find: (name: string) => ({ name, host: '192.168.1.5', port: 8009 }),
    };
    expect((await findDisplays(1, finder)).map(x => x.name)).toEqual(['Kitchen Display', 'Living Room TV']);
    expect(finder.start).toHaveBeenCalled();
    expect(finder.destroy).toHaveBeenCalled();
  });
});
