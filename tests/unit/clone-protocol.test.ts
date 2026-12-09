import {describe,it,expect} from 'vitest';
import {cloneReadRequest,cloneWriteRequest,parseCloneReadReply,parseCloneWriteAck} from '../../src/lib/cat/clone-protocol';

describe('shared SPR/SPW protocol framing',()=>{
  it('encodes the source-backed seven-byte SPR request and validates its nine-byte reply',()=>{
    const request=cloneReadRequest(0x0125);
    expect([...request]).toEqual([0x53,0x50,0x52,0x01,0x25,0x1b,0x3b]);
    expect(parseCloneReadReply(0x0125,Uint8Array.of(0x53,0x50,0x52,0x01,0x25,0x12,0x32,0x5f,0x3b)))
      .toEqual([0x12,0x32]);
    expect(()=>parseCloneReadReply(0x0125,Uint8Array.of(0x53,0x50,0x52,0x01,0x25,0x12,0x32,0,0x3b))).toThrow('SPR');
  });

  it('encodes exactly one SPW word and accepts only the two-byte ACK',()=>{
    expect([...cloneWriteRequest(0x0125,Uint8Array.of(0x12,0x32))])
      .toEqual([0x53,0x50,0x57,0x01,0x25,0x12,0x32,0x64,0x3b]);
    expect(()=>parseCloneWriteAck(Uint8Array.of(0x41,0x3b))).not.toThrow();
    expect(()=>parseCloneWriteAck(Uint8Array.of(0x41,0x00))).toThrow('SPW');
  });

  it('rejects addresses and payloads outside the SPR/SPW word contract',()=>{
    expect(()=>cloneReadRequest(0x8000)).toThrow('poza obrazem');
    expect(()=>cloneWriteRequest(0x7fff,Uint8Array.of(1,2))).toThrow('poza obrazem');
    expect(()=>cloneWriteRequest(0x100,Uint8Array.of(1))).toThrow('dokładnie dwa bajty');
  });
});
