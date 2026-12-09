import { describe, expect, it } from 'vitest';
import type { AudioDeviceChoice } from '../../src/lib/audio/browser-audio';
import { isRadioCodec, selectRadioOutput, suggestedAudioRoutes } from '../../src/lib/audio/radio-codec';

const rx: AudioDeviceChoice = { kind: 'audioinput', deviceId: 'rx', label: 'PCM2903B Audio CODEC Analog Stereo', groupId: 'radio' };
const tx: AudioDeviceChoice = { ...rx, kind: 'audiooutput', deviceId: 'tx' };
const arbitrary: AudioDeviceChoice = { ...tx, deviceId: 'localized', label: 'Line Out (USB PnP Sound Device)' };
const other: AudioDeviceChoice = { ...tx, deviceId: 'other', label: 'USB Audio CODEC', groupId: 'other' };

describe('radio USB audio', () => {
  it('recognizes Linux and legacy names but excludes default aliases and generic speakers', () => {
    expect([rx, tx, other].every(isRadioCodec)).toBe(true);
    expect(isRadioCodec({ ...tx, deviceId: 'default' })).toBe(false);
    expect(isRadioCodec({ ...tx, label: 'USB speakers' })).toBe(false);
  });

  it('prefers an explicit choice, then a unique RX pair', () => {
    expect(selectRadioOutput([arbitrary, other], 'localized', '')).toBe('localized');
    expect(selectRadioOutput([rx, other, arbitrary], '', 'rx')).toBe('localized');
    expect(selectRadioOutput([arbitrary], '', '')).toBe('');
    expect(selectRadioOutput([rx, other, tx], 'missing', 'rx')).toBe('');
    expect(selectRadioOutput([rx, other, tx], 'other', 'rx')).toBe('other');
    expect(selectRadioOutput([rx, other, tx], '', 'rx')).toBe('tx');
    expect(selectRadioOutput([rx, other, tx], '', '')).toBe('');
    expect(selectRadioOutput([tx], '', '')).toBe('');
    expect(selectRadioOutput([rx, other], '', 'rx')).toBe('');
    expect(selectRadioOutput([rx, tx, { ...tx, deviceId: 'second-profile' }], '', 'rx')).toBe('');
  });
  it('suggests a single radio pair and distinct monitor but leaves ambiguous choices open', () => {
    const headphones = {...tx, deviceId:'headphones', label:'Headphones', groupId:'local'};
    expect(suggestedAudioRoutes([rx,tx,headphones])).toEqual({radioInput:'rx',radioOutput:'tx',monitor:'headphones'});
    expect(suggestedAudioRoutes([rx,{...tx,groupId:''},headphones]).radioOutput).toBe('tx');
    expect(suggestedAudioRoutes([rx,{...rx,deviceId:'second'},tx,other,headphones]).radioInput).toBe('');
    expect(suggestedAudioRoutes([rx,tx,{...tx,deviceId:'other-output'},headphones]).radioOutput).toBe('');
  });

});
