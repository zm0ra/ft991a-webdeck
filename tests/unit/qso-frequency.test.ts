import { describe, expect, it } from 'vitest';
import { contactFrequencies } from '../../src/lib/features/logbook/radio-frequency';
import { emptySnapshot } from '../../src/lib/radio/session-types';
import { exportAdif, importAdif } from '../../src/lib/features/logbook/formats';

const now = 10000;
const reading = <T>(value: T) => ({ value, epoch: 'session', at: now - 100 });
function receiver() {
  const radio = emptySnapshot();
  radio.status = 'ready';
  radio.epoch = 'session';
  radio.txVfo = reading('A');
  radio.frequencyB = reading(145500000);
  radio.position = reading({ frequencyHz: 439000000, mode: 'FM', offsetHz: -500, rit: true, xit: true, memoryMode: 0, memoryChannel: 0, toneMode: 0, shift: 2 });
  return radio;
}
describe('QSO RX and TX frequencies', () => {
  it('keeps RX alone when split has only an FB read, and round-trips that in ADIF', () => {
    const radio = receiver(); radio.txVfo = reading('B');
    const {rxHz, txHz} = contactFrequencies(radio, now);
    expect(rxHz).toBe(438999500); expect(txHz).toBeUndefined();
    const [qso] = importAdif('<CALL:5>K1ABC<QSO_DATE:8>20261202<TIME_ON:4>1100<FREQ_RX:10>438.999500<EOR>');
    expect(qso.rxFrequencyMHz).toBe(rxHz! / 1e6);
    expect(exportAdif([qso]).content).toContain('<FREQ_RX:10>438.999500');
    expect(exportAdif([qso]).content).not.toContain('<FREQ:');
  });
  it('uses the verified repeater offset plus signed XIT, excluding missing or stale offsets', () => {
    const radio = receiver();
    expect(contactFrequencies(radio, now)).toEqual({ rxHz: 438999500 });
    radio.ex[83] = {number:83, raw:'07600', display:'', epoch:radio.epoch, at:now, status:'read'};
    expect(contactFrequencies(radio, now)).toEqual({ rxHz:438999500, txHz:431399500 });
    radio.ex[83].at -= 6000;
    expect(contactFrequencies(radio, now)).toEqual({rxHz:438999500});
  });
  it('adds XIT without changing the RX frequency when the receive clarifier is off', () => {
    const radio = receiver(); radio.position!.value.shift = 0; radio.position!.value.rit = false;
    expect(contactFrequencies(radio, now)).toEqual({ rxHz:439000000, txHz:438999500 });
  });
});
