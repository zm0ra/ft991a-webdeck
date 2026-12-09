import { describe, expect, it } from 'vitest';
import { qsoDedupeKey, validateQso } from '../../src/lib/features/logbook/model';
import { importAdif } from '../../src/lib/features/logbook/formats';

describe('local QSO contract', () => {
  it('normalizes callsigns and computes a stable duplicate key', () => {
    const qso = validateQso({ id: '', call: 'k1abc', date: '2026-11-30', timeOn: '12:00', timeOff: '12:01', band: '20m', mode: 'usb', sentReport: '59', receivedReport: '59', createdAt: 1 });
    expect(qso.call).toBe('K1ABC');
    expect(qsoDedupeKey(qso)).toBe('K1ABC|2026-11-30|12:00|20M|USB');
  });

  it('does not produce a partial batch when a later imported record is malformed', () => {
    expect(() => importAdif('<EOH>' + '<CALL:6>SP1ZMO<QSO_DATE:8>20261130<TIME_ON:4>1200<BAND:3>20m<MODE:3>USB<EOR>' + '<CALL:6>SP1ZMO<QSO_DATE:8>20261130<TIME_ON:4>1200<BAND:3>20m<MODE:3>USB'))
      .toThrow();
  });
});
