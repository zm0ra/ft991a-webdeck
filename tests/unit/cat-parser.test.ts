import { describe, it, expect } from 'vitest';
import { CatByteParser } from '../../src/lib/cat/parser';
const ascii = (s: string) => new TextEncoder().encode(s);
const parser = () => new CatByteParser({ maxAsciiBytes: 64, maxCloneBytes: 128 });

describe('CAT byte parser', () => {
  it('accepts fragmented and coalesced ASCII without inventing an ACK', () => {
    const p = parser();
    expect(p.push(ascii('FA00007'))).toHaveLength(0);
    const frames = p.push(ascii('100000;MD02;'));
    expect(frames).toHaveLength(2);
    expect(frames[0]).toEqual({ kind: 'ascii', frame: 'FA00007100000;' });
    expect(frames[1]).toEqual({ kind: 'ascii', frame: 'MD02;' });
    expect(p.finish()).toBeUndefined();
  });
  it('retains semicolons and non-ASCII bytes inside explicit clone length', () => {
    const p = parser(); p.beginClone(4);
    expect(p.push(Uint8Array.of(59, 0))).toHaveLength(0);
    const frames = p.push(Uint8Array.of(255, 59, 70, 65, 59));
    expect(frames).toHaveLength(2);
    if (frames[0].kind !== 'clone') throw new Error('Missing clone frame');
    expect([...frames[0].bytes]).toEqual([59, 0, 255, 59]);
    expect(frames[1]).toEqual({ kind: 'ascii', frame: 'FA;' });
  });
  it('faults on overlong ASCII and requires explicit recovery', () => {
    const p = parser();
    expect(() => p.push(ascii('A'.repeat(65)))).toThrow();
    expect(() => p.push(ascii('TX0;'))).toThrow('explicit reset');
    p.reset(); expect(p.push(ascii('RX;'))).toHaveLength(1);
  });
  it('never guesses clone mode from raw binary or a partial ASCII prefix', () => {
    expect(() => parser().push(Uint8Array.of(0, 59))).toThrow();
    const p = parser(); p.push(ascii('FA'));
    expect(() => p.beginClone(3)).toThrow();
  });
  it('rejects truncated clone and invalid lengths', () => {
    const p = parser(); p.beginClone(4); p.push(Uint8Array.of(1, 2));
    expect(() => p.finish()).toThrow();
    expect(() => parser().beginClone(129)).toThrow();
    expect(() => parser().beginClone(0)).toThrow();
  });
});
