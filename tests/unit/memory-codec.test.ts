import { describe, expect, it } from 'vitest';
import { decodeMemoryReply, encodeMemoryRead } from '../../src/lib/cat/memory-codec';
import { encodeMemoryPatch } from '../../src/lib/cat/memory-edit';
import { memoryTxFrequency } from '../../src/lib/cat/memory-details';

// Literal fields from the original SerialRadio.ReadMemory regression fixture.
const full = 'MT007145500000+1234114010020VHF RPT     ;';

describe('read-only FT-991A memory codec', () => {
  it('emits short MT queries for user and PMS edge channels', () => {
    for (let number = 1; number <= 99; number++) {
      expect(encodeMemoryRead(number)).toBe(`MT${String(number).padStart(3, '0')};`);
      expect(encodeMemoryRead(number)).toMatch(/^MT[0-9]{3};$/);
    }
    expect(encodeMemoryRead(1)).toBe('MT001;');
    expect(encodeMemoryRead(99)).toBe('MT099;');
    expect(encodeMemoryRead(100)).toBe('MT100;');
    expect(encodeMemoryRead(117)).toBe('MT117;');
  });

  it.each([0, 118, -1, 1.5, NaN, Infinity, '1', '001;TX1;'])('rejects unsafe or noncanonical channel input %s', number => {
    expect(() => encodeMemoryRead(number as number)).toThrow();
    expect(() => decodeMemoryReply(full, number as number)).toThrow();
  });

  it('uses the requested channel despite the documented current-MC echo', () => {
    expect(decodeMemoryReply(full, 99)).toEqual({
      number: 99, echoedNumber: 7, status: 'read', raw: full,
      frequencyHz: 145500000, mode: 'FM', name: 'VHF RPT', toneMode: 1,
      shift: '-', clarifierOffsetHz: 1234, rxClarifier: true, txClarifier: true
    });
  });

  it('does not invent CTCSS, DCS numbers or repeater offset magnitude', () => {
    const channel = decodeMemoryReply(full, 77);
    expect(channel).not.toHaveProperty('toneHz');
    expect(channel).not.toHaveProperty('dcsCode');
    expect(channel).not.toHaveProperty('txOffsetHz');
  });

  it('uses the RX frequency as TX for a simplex memory without repeater offset data', () => {
    const channel = decodeMemoryReply(full.slice(0, 26) + '0' + full.slice(27), 1);
    expect(channel.shift).toBe('simplex');
    expect(memoryTxFrequency(channel)).toBe(channel.frequencyHz);
  });

  it('keeps unnamed programmed channels distinct from complete zero-Hz blocks', () => {
    const unnamed = full.slice(0, 28) + '            ;';
    expect(decodeMemoryReply(unnamed, 1)).toMatchObject({ status: 'read', name: '', frequencyHz: 145500000 });
    const empty = 'MT000000000000+0000000000000            ;';
    expect(decodeMemoryReply(empty, 2)).toMatchObject({ status: 'empty', number: 2, frequencyHz: 0, name: '' });
    expect(decodeMemoryReply(empty, 2).mode).toBeUndefined();
  });

  it.each(['1','2','3','4','5','6','7','8','9','A','B','C','D','E'])('decodes the actual mode code %s', mode => {
    const expected = ['LSB','USB','CW-U','FM','AM','RTTY-L','CW-L','DATA-L','RTTY-U','DATA-FM','FM-N','DATA-U','AM-N','C4FM'];
    const index = '123456789ABCDE'.indexOf(mode);
    expect(decodeMemoryReply(full.slice(0, 21) + mode + full.slice(22), 1).mode).toBe(expected[index]);
  });

  it('decodes negative clarifier, VFO context, DCS encoder and positive shift', () => {
    const frame = 'MT117439100000-025001E140010TAG 12 CHARS;';
    expect(decodeMemoryReply(frame, 9)).toMatchObject({
      number: 9, echoedNumber: 117, frequencyHz: 439100000, mode: 'C4FM',
      clarifierOffsetHz: -250, rxClarifier: false, txClarifier: true,
      toneMode: 4, shift: '+', name: 'TAG 12 CHARS'
    });
  });

  it('decodes the complete PMS edge channel range without treating it as a user memory', () => {
    const low='MT100145000000+0000004000000P-1L        ;';
    const high='MT117148000000+0000004000000P-9U        ;';
    expect(decodeMemoryReply(low,100)).toMatchObject({number:100,status:'read',frequencyHz:145000000,name:'P-1L'});
    expect(decodeMemoryReply(high,117)).toMatchObject({number:117,status:'read',frequencyHz:148000000,name:'P-9U'});
    expect(()=>encodeMemoryPatch(decodeMemoryReply(low,100),{name:'PMS'})).toThrow('user memory');
  });

  it.each([
    '?;', 'MT007;', '', full.slice(0, -1), full + 'TX1;', full.replace('MT', 'MR'),
    full.replace('MT', 'MW'), full.replace('MT007', 'MT118'),
    full.slice(0, 14) + '0' + full.slice(15),
    full.slice(0, 19) + '2' + full.slice(20),
    full.slice(0, 20) + '2' + full.slice(21),
    full.slice(0, 21) + '0' + full.slice(22),
    full.slice(0, 22) + '2' + full.slice(23),
    full.slice(0, 23) + '5' + full.slice(24),
    full.slice(0, 24) + '01' + full.slice(26),
    full.slice(0, 26) + '3' + full.slice(27),
    full.slice(0, 27) + '1' + full.slice(28),
    full.slice(0, 28) + 'BAD;TAG     ;',
    full.slice(0, 28) + 'NONASCII Ł  ;',
    full.slice(0, 28) + 'CONTROL\nTAG ;',
    full.slice(0, 28) + 'SHORT;',
    full.slice(0, 28) + 'TOO LONG NAME;'
  ])('does not turn malformed, rejected or injected replies into channel data (%s)', frame => {
    expect(() => decodeMemoryReply(frame, 1)).toThrow();
  });
});
