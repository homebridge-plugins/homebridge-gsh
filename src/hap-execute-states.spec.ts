import { describe, expect, it } from 'vitest';
import { Hap } from './hap';

// withExecuteStates only uses this.types and this.log, so it is called on a minimal stand-in rather than a Hap
// that would start discovery.
function fill(query: () => any, result: any) {
  const self = { types: { Lightbulb: { query } }, log: { debug: () => {} } };
  return Hap.prototype.withExecuteStates.call(self, { type: 'Lightbulb', serviceName: 'Guest' } as any, result);
}

describe('withExecuteStates', () => {
  it('adds the new state, with online, to a SUCCESS response', () => {
    expect(fill(() => ({ on: false, brightness: 40 }), { ids: ['a'], status: 'SUCCESS' }))
      .toEqual({ ids: ['a'], status: 'SUCCESS', states: { online: true, on: false, brightness: 40 } });
  });

  it('keeps states a device type already returned', () => {
    const result = { ids: ['a'], status: 'SUCCESS', states: { online: true, currentInput: 'hdmi1' } };
    expect(fill(() => ({ on: true }), result)).toBe(result);
  });

  it('leaves an ERROR response alone', () => {
    const result = { ids: ['a'], status: 'ERROR', errorCode: 'transientError' };
    expect(fill(() => ({ on: true }), result)).toBe(result);
  });

  it('leaves the response alone when QUERY gives nothing or fails', () => {
    const result = { ids: ['a'], status: 'SUCCESS' };
    expect(fill(() => undefined, result)).toBe(result);
    expect(fill(() => {
      throw new Error('no value');
    }, result)).toBe(result);
  });
});
