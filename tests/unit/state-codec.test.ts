import { describe, expect, it } from 'vitest';
import { READ_COMMANDS, OPTIONAL_READ_COMMANDS, decodeObservation, responseMatches, parseTxOrigin } from '../../src/lib/cat/state-codec';

describe('FT-991A read-only observations', () => {
  it.each([
    ['ID;', 'ID0670;', 'identity', '0670'],
    ['ID;', 'ID0570;', 'identity', '0570'],
    ['TX;', 'TX0;', 'tx', false], ['TX;', 'TX1;', 'tx', true], ['TX;', 'TX2;', 'tx', true],
    ['VX;', 'VX0;', 'vox', false], ['VX;', 'VX1;', 'vox', true],
    ['FA;', 'FA014250000;', 'frequencyA', 14250000],
    ['FB;', 'FB145550000;', 'frequencyB', 145550000],
    ['MD0;', 'MD02;', 'mode', 'USB'], ['MD0;', 'MD0B;', 'mode', 'FM-N'],
    ['MD0;', 'MD0A;', 'mode', 'DATA-FM'], ['MD0;', 'MD0C;', 'mode', 'DATA-U'],
    ['MD0;', 'MD0E;', 'mode', 'C4FM'],
    ['FT;', 'FT0;', 'txVfo', 'A'], ['FT;', 'FT1;', 'txVfo', 'B'],
    ['SM0;', 'SM0255;', 'sMeter', 255], ['SM0;', 'SM0000;', 'sMeter', 0],
    ['PC;', 'PC050;', 'rfPower', 50],
    ['AG0;', 'AG0128;', 'afGain', 128], ['RG0;', 'RG0255;', 'rfGain', 255],
    ['SQ0;', 'SQ0030;', 'squelch', 30], ['MG;', 'MG100;', 'micGain', 100],
    ['GT0;', 'GT00;', 'agc', 'OFF'], ['GT0;', 'GT01;', 'agc', 'FAST'],
    ['GT0;', 'GT04;', 'agc', 'AUTO-FAST'], ['GT0;', 'GT05;', 'agc', 'AUTO-MID'],
    ['GT0;', 'GT06;', 'agc', 'AUTO-SLOW']
  ] as const)('decodes %s / %s without changing its meaning', (command, frame, key, value) => {
    expect(responseMatches(command, frame)).toBe(true);
    expect(decodeObservation(command, frame)).toEqual({ key, value });
  });

  it('exposes only exact read commands, including the GT receiver selector', () => {
    expect(READ_COMMANDS).toContain('GT0;');
    expect(READ_COMMANDS as readonly string[]).not.toContain('GT;');
    expect(Object.isFrozen(READ_COMMANDS)).toBe(true);
    for (const command of ['TX1;', 'VX1;', 'FA014250000;', 'MD02;', 'AI1;', 'FR;', 'EX0061;', 'toString']) {
      expect(responseMatches(command, command)).toBe(false);
      expect(() => decodeObservation(command, command)).toThrow();
    }
  });

  it.each([
    ['FA;', 'FB014250000;'], ['MD0;', 'MD1B;'], ['SM0;', 'SM1255;'],
    ['AG0;', 'AG1128;'], ['RG0;', 'RG1255;'], ['SQ0;', 'SQ1030;'],
    ['GT0;', 'GT16;'], ['TX;', '?;'], ['ID;', 'id0670;']
  ])('does not route a different family or selector to %s', (command, frame) => {
    expect(responseMatches(command, frame)).toBe(false);
    expect(() => decodeObservation(command, frame)).toThrow();
  });

  it.each([
    ['ID;', 'ID670;'], ['ID;', 'ID06700;'], ['ID;', 'ID06A0;'],
    ['TX;', 'TX3;'], ['TX;', 'TX9;'], ['VX;', 'VX2;'],
    ['FA;', 'FA14250000;'], ['FA;', 'FA0014250000;'], ['FA;', 'FA+14250000;'],
    ['MD0;', 'MD00;'], ['MD0;', 'MD0F;'], ['MD0;', 'MD0b;'],
    ['FR;', 'FR1;'], ['FT;', 'FT2;'], ['FT;', 'FT3;'],
    ['SM0;', 'SM0256;'], ['SM0;', 'SM0999;'], ['SM0;', 'SM01;'],
    ['PC;', 'PC101;'], ['PC;', 'PC999;'], ['PC;', 'PC50;'],
    ['AG0;', 'AG0256;'], ['RG0;', 'RG0999;'], ['SQ0;', 'SQ0-01;'],
    ['MG;', 'MG101;'], ['GT0;', 'GT07;'], ['GT0;', 'GT006;'],
    ['ID;', 'ID0670;\n'], ['TX;', ' TX0;'], ['TX;', 'TX0;TX1;'],
    ['FA;', 'FA014250000;\r'], ['PC;', 'PC0 1;'], ['SM0;', 'SM0NaN;'],
    ['ID;', 'ID;'], ['TX;', 'TX;'], ['FA;', 'FA;']
  ])('rejects malformed or out-of-range %s / %s', (command, frame) => {
    expect(() => decodeObservation(command, frame)).toThrow();
  });

  it('routes matching malformed replies so the caller can report an error instead of timing out', () => {
    expect(responseMatches('SM0;', 'SM0999;')).toBe(true);
    expect(() => decodeObservation('SM0;', 'SM0999;')).toThrow();
  });

  it('does not turn missing or non-string frames into default values', () => {
    for (const frame of [null, undefined, 0, false, {}, []]) {
      expect(responseMatches('TX;', frame as unknown as string)).toBe(false);
      expect(() => decodeObservation('TX;', frame as unknown as string)).toThrow();
    }
  });
  it('distinguishes CAT and external TX without assigning control authority', () => {
    expect(parseTxOrigin('TX0;')).toBe('rx');
    expect(parseTxOrigin('TX1;')).toBe('cat');
    expect(parseTxOrigin('TX2;')).toBe('external');
    expect(decodeObservation('TX;', 'TX1;').value).toBe(true);
    expect(decodeObservation('TX;', 'TX2;').value).toBe(true);
    for (const frame of ['TX;', 'TX3;', 'TX00;', 'TX0;\n', 'TX1;TX0;', ' VX0;']) {
      expect(() => parseTxOrigin(frame)).toThrow();
    }
  });

});


describe('dashboard CAT observations', () => {
  it('keeps mode-sensitive tone and shift queries separate from normal polling', () => {
    expect(OPTIONAL_READ_COMMANDS).toEqual(['CT0;', 'CN00;', 'CN01;', 'OS0;']);
    expect(Object.isFrozen(OPTIONAL_READ_COMMANDS)).toBe(true);
    for (const command of OPTIONAL_READ_COMMANDS) expect(READ_COMMANDS as readonly string[]).not.toContain(command);
    for (const command of ['RM6;', 'RM5;', 'RM4;', 'RM8;', 'PL;', 'ML1;', 'ML0;']) expect(READ_COMMANDS as readonly string[]).toContain(command);
  });

  it.each([
    ['RM6;', 'RM6000;', 'swrRaw', 0], ['RM6;', 'RM6255;', 'swrRaw', 255],
    ['RM5;', 'RM5145;', 'powerOutputRaw', 145], ['RM4;', 'RM4080;', 'alcRaw', 80],
    ['RM8;', 'RM8123;', 'vddRaw', 123], ['PL;', 'PL100;', 'processorLevel', 100],
    ['ML1;', 'ML1050;', 'monitorLevel', 50], ['ML0;', 'ML0000;', 'monitorEnabled', false],
    ['ML0;', 'ML0001;', 'monitorEnabled', true],
    ['CT0;', 'CT00;', 'toneMode', 'OFF'], ['CT0;', 'CT01;', 'toneMode', 'TSQL'],
    ['CT0;', 'CT02;', 'toneMode', 'TONE'], ['CT0;', 'CT03;', 'toneMode', 'DCS'],
    ['CT0;', 'CT04;', 'toneMode', 'DCS-ENC'],
    ['CN00;', 'CN00000;', 'ctcssHz', 67], ['CN00;', 'CN00008;', 'ctcssHz', 88.5],
    ['CN00;', 'CN00049;', 'ctcssHz', 254.1],
    ['CN01;', 'CN01000;', 'dcsCode', '023'], ['CN01;', 'CN01103;', 'dcsCode', '754'],
    ['OS0;', 'OS00;', 'shiftDirection', 'SIMPLEX'], ['OS0;', 'OS01;', 'shiftDirection', '+'],
    ['OS0;', 'OS02;', 'shiftDirection', '-']
  ] as const)('decodes dashboard read %s / %s without invented calibration', (command, frame, key, value) => {
    expect(responseMatches(command, frame)).toBe(true);
    expect(decodeObservation(command, frame)).toEqual({ key, value });
  });

  it.each([
    ['RM6;', 'RM6256;'], ['RM5;', 'RM5999;'], ['RM4;', 'RM408;'], ['RM8;', 'RM8-01;'],
    ['PL;', 'PL101;'], ['ML1;', 'ML1101;'], ['ML0;', 'ML0002;'], ['ML0;', 'ML01;'],
    ['CT0;', 'CT05;'], ['CN00;', 'CN00050;'], ['CN01;', 'CN01104;'],
    ['OS0;', 'OS03;'], ['RM6;', 'RM6000;\n'], ['CN00;', 'CN00008;CT02;'],
    ['ML0;', '?;'], ['CT0;', '?;'], ['CN01;', 'CN01999;']
  ])('rejects invalid dashboard reply %s / %s', (command, frame) => {
    expect(() => decodeObservation(command, frame)).toThrow();
  });

  it.each([
    ['RM6;', 'RM5000;'], ['RM5;', 'RM6000;'], ['ML0;', 'ML1000;'], ['ML1;', 'ML0000;'],
    ['CN00;', 'CN01008;'], ['CN01;', 'CN00008;'], ['CT0;', 'CT10;'], ['OS0;', 'OS10;']
  ])('does not correlate another dashboard selector with %s', (command, frame) => {
    expect(responseMatches(command, frame)).toBe(false);
    expect(() => decodeObservation(command, frame)).toThrow();
  });
});
