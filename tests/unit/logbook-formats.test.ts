import { describe, expect, it } from 'vitest';
import { exportAdif, importAdif } from '../../src/lib/features/logbook/formats';
import type { Qso } from '../../src/lib/features/logbook/model';

const qso: Qso = {
  id: 'q1', call: 'K1ABC', date: '2026-11-30', timeOn: '14:08', timeOff: '14:12', band: '20m', frequencyMHz: 14.074,
  mode: 'USB', sentReport: '59', receivedReport: '57', comment: 'Łączność Żółć', createdAt: 1
};

describe('offline logbook formats', () => {
  it('exports valid ASCII ADI and reports omitted international comments without changing local data', () => {
    const result = exportAdif([qso]);
    expect(result.content).not.toMatch(/[^\x00-\x7f]/);
    expect(result.content).not.toContain('COMMENT');
    expect(result.omittedIntlComments).toBe(1);
    expect(qso.comment).toBe('Łączność Żółć');
    expect(result.content).toContain('<MODE:3>SSB');
    expect(result.content).toContain('<SUBMODE:3>USB');
    expect(result.content).toContain('<FREQ:9>14.074000');
    const [restored] = importAdif(result.content, 2);
    expect(restored).toMatchObject({ call: qso.call, date: qso.date, timeOn: qso.timeOn, timeOff: qso.timeOff, band: qso.band, mode: qso.mode, frequencyMHz: qso.frequencyMHz, adifMode: 'SSB', adifSubmode: 'USB' });
    expect(restored.comment).toBeUndefined();
  });

  it.each(['FT8','FT4'])('round-trips both station identities and reports for %s',mode=>{
    const record = {...qso, mode, stationCallsign:'W9XYZ', myGrid:'EN37', grid:'FN42',
      sentReport:'+03', receivedReport:'-12'};
    const adi = exportAdif([record]).content;
    expect(adi).toContain(mode==='FT4'?'<MODE:4>MFSK':'<MODE:3>FT8');
    expect(importAdif(adi)[0]).toMatchObject({call:'K1ABC', stationCallsign:'W9XYZ', myGrid:'EN37',
      grid:'FN42', mode, sentReport:'+03', receivedReport:'-12'});
  });

  it('exports printable ASCII comments in ADI', () => {
    const result = exportAdif([{ ...qso, comment: 'Portable test' }]);
    expect(result.omittedIntlComments).toBe(0);
    expect(result.content).toContain('<COMMENT:13>Portable test');
  });

  it.each([
    ['C4FM', 'DIGITALVOICE', 'C4FM'], ['FM-N', 'FM', undefined], ['CW-U', 'CW', undefined], ['CW-L', 'CW', undefined]
  ])('maps radio mode %s to ADIF %s', (radioMode, base, submode) => {
    const record = { ...qso, mode: radioMode, comment: undefined };
    const adi = exportAdif([record]).content;
    expect(adi).toContain(`<MODE:${base.length}>${base}`);
    if (submode) expect(adi).toContain(`<SUBMODE:${submode.length}>${submode}`);
  });

  it('preserves imported ADIF base mode and submode when exporting', () => {
    const imported = importAdif('<EOH><CALL:5>K1ABC<QSO_DATE:8>20261130<TIME_ON:4>1408<BAND:3>20m<MODE:12>DIGITALVOICE<SUBMODE:4>C4FM<EOR>')[0];
    expect(imported.mode).toBe('C4FM');
    const exported = exportAdif([imported]).content;
    expect(exported).toContain('<MODE:12>DIGITALVOICE');
    expect(exported).toContain('<SUBMODE:4>C4FM');
  });

  it('imports valid headerless ADIF records', () => {
    expect(importAdif('<CALL:5>K1ABC<QSO_DATE:8>20261130<TIME_ON:4>1408<BAND:3>20m<MODE:3>USB<EOR>')[0].call).toBe('K1ABC');
  });

  it('rejects a malformed or truncated whole ADIF batch', () => {
    expect(() => importAdif('<EOH><CALL:5>K1ABC<QSO_DATE:8>20261130<TIME_ON:4>1408<BAND:3>20m<MODE:3>USB<EOR><CALL:5>K1ABC'))
      .toThrow(/EOR|pozycji/);
  });
});

it('preserves zero meter, power, midnight end date, station details and an attached WAV', () => {
  const values = { sMeterRaw: 0, txPowerW: 5, timeOff: '00:01', dateOff: '2026-12-01', stationName: 'Maria', qth: 'Gdynia', grid: 'JO94', country: 'Poland', audioFilename: 'QSO_rx.wav' };
  const out = exportAdif([{ ...qso, ...values }]).content;
  expect(out).toContain('<TX_PWR:1>5');
  expect(out).toContain('<APP_WEBDECK_SMETER_RAW:1>0');
  expect(importAdif(out)[0]).toMatchObject(values);
});

it('round trips partial offline entries without inventing a mode or band', () => {
  const out = exportAdif([{ ...qso, mode: '', band: '', frequencyMHz: undefined }]).content;
  expect(out).not.toMatch(/<(BAND|MODE|FREQ|TX_PWR):/);
  expect(importAdif(out)[0]).toMatchObject({ band: '', mode: '' });
});

it('preserves the CAT data setting without claiming a particular digital modulation', () => {
  const out = exportAdif([{ ...qso, mode: 'DATA-U' }]).content;
  expect(out).not.toContain('<MODE:');
  expect(importAdif(out)[0].mode).toBe('DATA-U');
});
