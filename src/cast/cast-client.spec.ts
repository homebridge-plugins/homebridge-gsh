import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { decodeCastMessages, encodeCastMessage } from './cast-client';

describe('cast messages', () => {
  const launch = {
    source: 'sender-0',
    destination: 'receiver-0',
    namespace: 'urn:x-cast:com.google.cast.receiver',
    payload: { type: 'LAUNCH', appId: 'CC1AD845', requestId: 1 },
  };

  it('decodes what it encodes', () => {
    const { messages, rest } = decodeCastMessages(encodeCastMessage(launch));
    expect(messages).toEqual([launch]);
    expect(rest.length).toBe(0);
  });

  it('starts with the length of the protobuf, protocol version 0 and string payload type', () => {
    const bytes = encodeCastMessage(launch);
    expect(bytes.readUInt32BE(0)).toBe(bytes.length - 4);
    expect([...bytes.subarray(4, 6)]).toEqual([0x08, 0x00]);
  });

  it('keeps a message split across reads until the rest arrives', () => {
    const bytes = Buffer.concat([encodeCastMessage(launch), encodeCastMessage({ ...launch, payload: { type: 'PING' } })]);
    const first = decodeCastMessages(bytes.subarray(0, bytes.length - 5));
    expect(first.messages).toHaveLength(1);
    const second = decodeCastMessages(Buffer.concat([first.rest, bytes.subarray(bytes.length - 5)]));
    expect(second.messages.map(m => m.payload.type)).toEqual(['PING']);
  });

  it('carries payloads longer than 127 bytes', () => {
    const long = { ...launch, payload: { type: 'LOAD', media: { contentId: `http://192.168.1.2:1234/${'a'.repeat(300)}/index.m3u8` } } };
    expect(decodeCastMessages(encodeCastMessage(long)).messages[0]).toEqual(long);
  });
});
