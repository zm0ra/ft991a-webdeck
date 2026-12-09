import { describe, it, expect } from 'vitest';
import { CONTROL_KEYS, CONTROL_READ_COMMANDS, encodeControl, controlReadCommand, controlResponseMatches, decodeControlObservation, controlExpectedValue, controlValuesMatch, type ControlKey } from '../../src/lib/cat/control-codec';
describe('canonical operator CAT controls', () => {
  it.each([
    ['frequencyA', 14074000, 'FA014074000;', 'FA;'], ['frequencyB', 145500000, 'FB145500000;', 'FB;'],
    ['mode', 'FM-N', 'MD0B;', 'MD0;'], ['mode', 'DATA-U', 'MD0C;', 'MD0;'],
    ['toneMode', 'OFF', 'CT00;', 'CT0;'], ['toneMode', 'TSQL', 'CT01;', 'CT0;'], ['toneMode', 'DCS-ENC', 'CT04;', 'CT0;'],
    ['ctcssHz', 100.0, 'CN00012;', 'CN00;'], ['ctcssHz', 254.1, 'CN00049;', 'CN00;'],
    ['dcsCode', '023', 'CN01000;', 'CN01;'], ['dcsCode', '754', 'CN01103;', 'CN01;'],
    ['shiftDirection', 'SIMPLEX', 'OS00;', 'OS0;'], ['shiftDirection', '+', 'OS01;', 'OS0;'], ['shiftDirection', '-', 'OS02;', 'OS0;'],
    ['ritEnabled', true, 'RT1;', 'RT;'], ['ritEnabled', false, 'RT0;', 'RT;'], ['xitEnabled', true, 'XT1;', 'XT;'], ['xitEnabled', false, 'XT0;', 'XT;'],
    ['afGain', 255, 'AG0255;', 'AG0;'], ['rfGain', 0, 'RG0000;', 'RG0;'],
    ['squelch', 10, 'SQ0010;', 'SQ0;'], ['micGain', 50, 'MG050;', 'MG;'],
    ['rfPower', 5, 'PC005;', 'PC;'], ['processorLevel', 75, 'PL075;', 'PL;'],
    ['monitorLevel', 20, 'ML1020;', 'ML1;'], ['monitorEnabled', true, 'ML0001;', 'ML0;'],
    ['noiseBlanker', true, 'NB01;', 'NB0;'], ['noiseReduction', false, 'NR00;', 'NR0;'],
    ['noiseReductionLevel', 8, 'RL008;', 'RL0;'], ['autoNotch', true, 'BC01;', 'BC0;'],
    ['manualNotch', true, 'BP00001;', 'BP00;'], ['manualNotch', false, 'BP00000;', 'BP00;'],
    ['notchFrequency', 1000, 'BP01100;', 'BP01;'], ['contour', true, 'CO000001;', 'CO00;'],
    ['contourFrequency', 320, 'CO010320;', 'CO01;'], ['ifShift', -1000, 'IS0-1000;', 'IS0;'],
    ['ifShift', 0, 'IS0+0000;', 'IS0;'], ['attenuator', true, 'RA01;', 'RA0;'],
    ['cwSpeed',20,'KS020;','KS;'], ['cwPitchHz',700,'KP40;','KP;'], ['cwKeyer',false,'KR0;','KR;'],
    ['cwSpot',true,'CS1;','CS;'], ['cwBreakIn',false,'BI0;','BI;'], ['cwApf',true,'CO020001;','CO02;'],
    ['cwApfOffsetHz',-250,'CO030000;','CO03;'], ['cwApfOffsetHz',0,'CO030025;','CO03;'],
    ['cwApfOffsetHz',250,'CO030050;','CO03;'], ['cwWidth',16,'SH016;','SH0;'], ['panelMeter','SWR','MS3;','MS;'], ['preamp','AMP1','PA01;','PA0;'],
    ['preamp', 'IPO', 'PA00;', 'PA0;'], ['preamp', 'AMP2', 'PA02;', 'PA0;'], ['narrow', true, 'NA01;', 'NA0;']
  ] as const)('formats %s exactly and reads its explicit state', (key, value, wire, read) => {
    expect(encodeControl(key, value)).toBe(wire); expect(controlReadCommand(key)).toBe(read);
    expect(controlResponseMatches(key, wire)).toBe(true);
    expect(decodeControlObservation(key, wire)).toEqual({ key, value });
  });
  it.each([30000, 56000000, 118000000, 164000000, 420000000, 470000000])('accepts real RX boundary %s', hz => {
    expect(encodeControl('frequencyA', hz)).toBe(`FA${String(hz).padStart(9, '0')};`);
  });
  it.each([29999, 56000001, 117999999, 164000001, 419999999, 470000001])('rejects unsupported RX gap or limit %s', hz => {
    expect(() => encodeControl('frequencyA', hz)).toThrow();
  });
  it.each([
    ['rfPower', 0], ['rfPower', 101], ['afGain', 256], ['micGain', -1], ['micGain', 1.5],
    ['noiseBlanker', 1], ['monitorEnabled', 'true'], ['mode', 'B'], ['mode', 'USB;TX1;'],
    ['agc', 'AUTO-SLOW'], ['preamp', 'AMP3'], ['noiseReductionLevel', 0], ['noiseReductionLevel', 16], ['toneMode', 'UNKNOWN'], ['shiftDirection', '5'], ['ctcssHz', 100.1], ['ctcssHz', '100.0'], ['dcsCode', '024'], ['dcsCode', 23],
    ['cwApfOffsetHz', -260], ['cwApfOffsetHz', 1], ['cwApfOffsetHz', 260],
    ['notchFrequency', 999], ['ifShift', 1], ['ifShift', -1020], ['contourFrequency', 3201],
    ['frequencyA', NaN], ['frequencyB', Infinity], ['frequencyA', '14074000']
  ])('rejects invalid operator value %s %s before producing bytes', (key, value) => {
    expect(() => encodeControl(key as ControlKey, value)).toThrow();
  });
  it.each([
    ['cwApfOffsetHz', 'CO030051;'], ['cwApfOffsetHz', 'CO03025;'], ['cwApfOffsetHz', 'CO020025;'],
    ['manualNotch', 'BP001;'], ['contour', 'CO001;'], ['manualNotch', 'BP00002;'], ['contour', 'CO000002;'],
    ['noiseReductionLevel', 'RL0008;'], ['noiseReductionLevel', 'RL000;'], ['ifShift', 'IS00000;'],
    ['afGain', 'AG1255;'], ['monitorLevel', 'ML0020;'], ['mode', 'MD0F;'], ['attenuator', 'RA02;'],
    ['mode', 'MD02;\n'], ['frequencyA', 'FA014074000;TX1;'], ['preamp', '?;']
  ])('rejects incorrect control response %s %s', (key, frame) => {
    expect(() => decodeControlObservation(key as ControlKey, frame)).toThrow();
  });
  it('accepts only the read-side AUTO family for an explicit AUTO setter', () => {
    expect(encodeControl('agc', 'AUTO')).toBe('GT04;');
    for (const [wire, value] of [['GT04;', 'AUTO-FAST'], ['GT05;', 'AUTO-MID'], ['GT06;', 'AUTO-SLOW']]) {
      expect(decodeControlObservation('agc', wire).value).toBe(value);
      expect(controlValuesMatch('agc', controlExpectedValue('agc', 'AUTO'), value)).toBe(true);
    }
    expect(controlValuesMatch('agc', 'AUTO', 'SLOW')).toBe(false);
    expect(controlValuesMatch('rfPower', 10, 5)).toBe(false);
  });
  it('exposes no raw, TX-producing, memory, signal-line or arbitrary controls', () => {
    expect(Object.isFrozen(CONTROL_KEYS)).toBe(true); expect(Object.isFrozen(CONTROL_READ_COMMANDS)).toBe(true);
    for (const key of ['tx', 'vox', 'tune', 'keyer', 'raw', 'dtr', 'rts', 'toString', '__proto__']) {
      expect(() => encodeControl(key as ControlKey, true)).toThrow();
      expect(() => controlReadCommand(key as ControlKey)).toThrow();
    }
    for (const command of CONTROL_READ_COMMANDS) expect(command).not.toMatch(/^(?:TX|VX|AC|KY|MX|MT|MC|MR)/);
  });
});
