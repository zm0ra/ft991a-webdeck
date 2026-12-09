import { describe, expect, it } from 'vitest';
import { decodeManualIf, validateManualPreflight } from '../../src/lib/radio/manual-ptt';

const modes = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B', 'C', 'D', 'E'];
function info(frequency = 14250000, mode = '2', memory = '0', channel = 0, rit = '0', xit = '0', shift = '0') {
  return `IF${String(channel).padStart(3, '0')}${String(frequency).padStart(9, '0')}+0000${rit}${xit}${mode}${memory}000${shift};`;
}
function proof(frequency = 14250000, mode = '2', memory = '0', channel = 0) {
  return { 'ID;': 'ID0670;', 'TX;': 'TX0;', 'VX;': 'VX0;', 'IF;': info(frequency, mode, memory, channel) };
}

describe('manual CAT PTT admission', () => {
  it('decodes the live mode, frequency, memory and radio offset state', () => {
    expect(decodeManualIf(info(439000000, 'E', '1', 8, '1', '1', '2'))).toMatchObject({
      frequencyHz: 439000000, mode: 'C4FM', memoryMode: 1, memoryChannel: 8, rit: true, xit: true, shift: 2
    });
    for (const frame of [info() + '\n', info().slice(0, -1), info().replace('IF', 'OI'), info().replace('+0000', ' 0000')]) {
      expect(() => decodeManualIf(frame)).toThrow();
    }
  });

  it.each(modes)('allows manual PTT in radio mode %s on a recalled channel', mode => {
    const result = validateManualPreflight(proof(999999999, mode, '1', 8));
    expect(result).toMatchObject({ frequencyHz: 999999999, receiveFrequencyHz: 999999999, memoryMode: 1, memoryChannel: 8 });
  });

  it('uses the active VFO frequency and accepts current split, XIT and repeater settings without changing them', () => {
    const replies = { ...proof(439000000, 'B'), 'IF;': info(439000000, 'B', '0', 0, '1', '1', '2') };
    expect(validateManualPreflight(replies)).toMatchObject({ mode: 'FM-N', frequencyHz: 439000000, memoryMode: 0 });
  });

  it('accepts a ready USB audio path in every mode without requiring mode-specific menu routing', () => {
    for (const mode of modes) expect(validateManualPreflight(proof(145550000, mode, '2', 4), 'rx', 'usb').source).toBe('usb');
  });

  it.each([
    [{ 'ID;': 'ID0570;' }, 'Nie potwierdzono FT-991A'],
    [{ 'TX;': 'TX1;' }, 'własnej intencji'],
    [{ 'VX;': 'VX1;' }, 'wyłączonego VOX'],
    [{ 'IF;': info(0) }, 'bieżącej częstotliwości'],
    [{ 'IF;': info(145000000, '2', '1', 0) }, 'aktywnego kanału']
  ])('still requires a valid live radio state', (replacement, error) => {
    expect(() => validateManualPreflight({ ...proof(), ...replacement })).toThrow(error);
  });
  it('requires all current radio-state replies', () => {
    const replies: Record<string, string> = { 'ID;': 'ID0670;', 'VX;': 'VX0;', 'IF;': info() };
    expect(() => validateManualPreflight(replies)).toThrow('Brak świeżej odpowiedzi TX;');
  });

  it('accepts CAT-origin state after keying while refusing external TX', () => {
    expect(validateManualPreflight({ ...proof(), 'TX;': 'TX1;' }, 'cat').mode).toBe('USB');
    expect(() => validateManualPreflight({ ...proof(), 'TX;': 'TX2;' }, 'cat')).toThrow();
  });
});

it('requires DATA-U on the actual FT transmitter and preserves the receive frequency', () => {
  const b = (mode:string) => info(14080000,mode).replace('IF','OI');
  const route = {'FT;':'FT1;', 'OI;':b('C'), 'EX070;':'EX0701;', 'EX072;':'EX0721;'};
  expect(validateManualPreflight({...proof(), ...route}, 'rx','ft')).toMatchObject({
    receiveMode:'USB', mode:'DATA-U', receiveFrequencyHz:14250000, frequencyHz:14080000
  });
  for (const invalid of [{'OI;':b('2')},{'OI;':'?;'},{'FT;':'FT2;'},{'EX072;':'EX0720;'}]) {
    expect(()=>validateManualPreflight({...proof(14074000,'C'), ...route,...invalid}, 'rx','ft')).toThrow();
  }
});

it('requires a valid USB DATA transmitter for RTTY at preflight and after keying',()=>{
  const b=(mode:string)=>info(7070000,mode).replace('IF','OI');
  const route={'FT;':'FT1;','OI;':b('C'),'EX070;':'EX0701;','EX072;':'EX0721;'};
  for(const [origin,tx] of [['rx','TX0;'],['cat','TX1;']] as const){
    const base={...proof(),...route,'TX;':tx};
    expect(validateManualPreflight(base,origin,'rtty')).toMatchObject({frequencyHz:7070000,mode:'DATA-U'});
    for(const invalid of [{'OI;':b('6')},{'OI;':b('2')},{'EX070;':'EX0700;'},{'EX072;':'EX0720;'}]){
      expect(()=>validateManualPreflight({...base,...invalid},origin,'rtty')).toThrow();
    }
  }
});
