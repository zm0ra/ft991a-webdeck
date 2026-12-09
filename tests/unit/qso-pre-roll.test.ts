import { describe, expect, it } from 'vitest';
import { PcmHistory, packHistory } from '../../src/lib/features/recording/pre-roll';
import { qsoWavDownload } from '../../src/lib/features/recording/qso-wav';
import { createPcmWavHeader } from '../../src/lib/features/recording/wav-writer';
import type { Qso } from '../../src/lib/features/logbook/model';

const block = (frame: number, rate = 4) => ({ pcm: Int16Array.of(frame, frame + 1), frame, rate });
const values = (blocks: ReturnType<PcmHistory['before']>) => [...packHistory(blocks)].flatMap(b => [...b.pcm]);

describe('QSO RX pre-roll', () => {
  it('joins the window captured on opening to live input without duplicate samples', () => {
    const ring = new PcmHistory(1);
    ring.push(block(0)); ring.push(block(2));
    const atOpen = ring.pin();
    ring.push(block(4));
    expect(values(ring.before(block(6), atOpen))).toEqual([0,1,2,3,4,5]);
    ring.push(block(6));
    expect(values(ring.before(block(6), atOpen))).toEqual([0,1,2,3,4,5]);
  });
  it('trims partial blocks and drops previous device history on discontinuity or disable', () => {
    const ring = new PcmHistory(1);
    ring.push(block(0, 3)); ring.push(block(2, 3));
    const snapshot = ring.pin();
    expect(values(ring.before(block(4, 3)))).toEqual([1,2,3]);
    ring.push(block(12, 3));
    expect(values(ring.before(block(14, 3), snapshot))).toEqual([12,13]);
    ring.configure(0); ring.push(block(14, 3));
    expect(ring.before(block(16, 3), snapshot)).toEqual([]);
  });
  it('exports the linked callsign, UTC and QSO data in a valid RIFF list', async () => {
    const qso = { call: 'SP0XYZ/P', date: '2026-12-02', timeOn: '10:00', frequencyMHz: 7.1, mode: 'LSB' } as Qso;
    const wav = new Blob([new Uint8Array(createPcmWavHeader(48000, 2)), new Uint8Array(2)]);
    const { filename, blob } = await qsoWavDownload(wav, qso, 'rec', 'rx');
    expect(filename).toContain('SP0XYZ-P-2026-12-02-10-00');
    const data = await blob.arrayBuffer();
    expect(new DataView(data).getUint32(4, true)).toBe(data.byteLength - 8);
    expect(new TextDecoder().decode(data.slice(46))).toContain('INFOICMT');
    expect(await blob.text()).toContain('"call":"SP0XYZ/P"');
  });
});
