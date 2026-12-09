import { describe, expect, it } from 'vitest';
import { pcmToVsqlSpectrum, VsqlDetector } from '../../src/lib/audio/vsql';

function deterministicNoise(seed: number, amplitude: number): Float32Array {
  let state = seed >>> 0;
  return Float32Array.from({ length: 2048 }, () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return ((state >>> 0) / 0x80000000 - 1) * amplitude;
  });
}
function voiceLikePcm(): Float32Array {
  const noise = deterministicNoise(0x991a, 0.02);
  return Float32Array.from(noise, (sample, i) => sample + 0.025 * (
    Math.sin(2 * Math.PI * 530 * i / 48000) +
    0.8 * Math.sin(2 * Math.PI * 1170 * i / 48000) +
    0.6 * Math.sin(2 * Math.PI * 2130 * i / 48000)
  ));
}

describe('VSQL modulation gate', () => {
  const voice = pcmToVsqlSpectrum(voiceLikePcm(), 48000);
  const silence = new Float32Array(256);
  const hiss = pcmToVsqlSpectrum(deterministicNoise(0x991a, 0.02), 48000);
  const tone = pcmToVsqlSpectrum(Float32Array.from({ length: 2048 }, (_, i) =>
    0.08 * Math.sin(2 * Math.PI * 730 * i / 48000)), 48000);

  it.each(['LSB','USB','AM','AM-N','FM','FM-N','RTTY-L','RTTY-U','DATA-U','DATA-L','DATA-FM','C4FM'])(
    'opens on modulated audio in %s, with bounded release on hiss and immediate closure on silence', mode => {
      const detector = new VsqlDetector(), options = {enabled: true, mode};
      expect(detector.update(hiss, options, 1000)).toBe(false);
      expect(detector.update(voice, options, 1050)).toBe(true);
      expect(detector.update(hiss, options, 1100)).toBe(mode === 'LSB' || mode === 'USB');
      expect(detector.update(hiss, options, 1400)).toBe(false);
      expect(detector.update(voice, options, 1450)).toBe(true);
      expect(detector.update(silence, options, 1500)).toBe(false);
    });

  it.each(['LSB','FM','AM','C4FM'])('keeps quiet carriers and single whistles muted on %s', mode => {
    const detector = new VsqlDetector(), options = {enabled: true, mode};
    expect(detector.update(tone, options)).toBe(false);
    expect(detector.update(new Float32Array(256).fill(0.1), options)).toBe(false);
    expect(detector.update(silence, options)).toBe(false);
  });

  it.each(['CW-U','CW-L'])('passes even silence and weak tones in %s', mode => {
    expect(new VsqlDetector().update(silence, {enabled:true, mode})).toBe(true);
    expect(new VsqlDetector().update(tone, {enabled: true, mode})).toBe(true);
  });

  it('bypasses explicitly and keeps the APRS FM channel muted when enabled', () => {
    const detector = new VsqlDetector(), options = {mode: 'FM', frequencyHz: 144800000};
    expect(detector.update(voice, {...options, enabled: true})).toBe(false);
    expect(detector.update(silence, {...options, enabled: false})).toBe(true);
    expect(detector.update(new Float32Array(), {...options, enabled: true})).toBe(false);
    detector.reset();
    expect(detector.isOpen).toBe(false);
  });

  it.each([0.003,0.03,0.06,0.12])('rejects extended broadband hiss at amplitude %s', amplitude => {
    const detector = new VsqlDetector();
    for (let frame = 0; frame < 600; frame++) {
      const noise = pcmToVsqlSpectrum(deterministicNoise(0x991a + frame, amplitude), 48000);
      expect(detector.update(noise, {mode: 'USB', enabled: true}, frame * 50)).toBe(false);
    }
  });

  it('rejects band-limited receiver hiss with a sloping noise floor', () => {
    const detector = new VsqlDetector(), options = {enabled: true, mode: 'FM'};
    for (let frame=0; frame<300; frame++) {
      let low = 0, high = 0;
      const filtered = deterministicNoise(100 + frame, 0.06).map(sample => {
        low += 0.22 * (sample - low);
        high += 0.055 * (low - high);
        return low - high;
      });
      expect(detector.update(pcmToVsqlSpectrum(filtered, 48000), options, frame * 50)).toBe(false);
    }
  });

  it('learns coloured receiver noise after a silent startup', () => {
    const detector = new VsqlDetector(), options = {enabled: true, mode: 'FM'};
    for (let frame=0; frame<20; frame++) expect(detector.update(silence, options, frame * 50)).toBe(false);
    for (let frame=0; frame<240; frame++) {
      let filtered = 0;
      const noise = deterministicNoise(frame+152, 0.1).map(sample => {
        filtered += 0.075 * (sample - filtered);
        return filtered;
      });
      expect(detector.update(pcmToVsqlSpectrum(noise, 48000), options, 1000 + frame * 50)).toBe(false);
    }
  });

  it('opens on speech-band energy rising above a measured noise floor', () => {
    const detector = new VsqlDetector(), options = {enabled: true, mode: 'USB'};
    const idle = new Float32Array(256).fill(0.35);
    const vowel = idle.map((db, i) => {
      const hz = i * 4000 / 255;
      return db + 0.15 * Math.exp(-(((hz - 520) / 190) ** 2)) + 0.12 * Math.exp(-(((hz - 1450) / 280) ** 2));
    });
    for (let i=0; i<10; i++) expect(detector.update(idle, options, i * 50)).toBe(false);
    expect(detector.update(vowel, options, 500)).toBe(true);
    expect(detector.update(idle, options, 550)).toBe(false);
  });

  it('confirms marginal onsets across frames and rejects isolated bursts', () => {
    const detector = new VsqlDetector(), options = {enabled: true, mode: 'USB'};
    const idle = new Float32Array(256).fill(0.35);
    const marginal = idle.map((db, i) => {
      const hz = i * 4000 / 255;
      return hz >= 240 && hz < 450 || hz >= 1100 && hz < 1550 ? db + 0.075 : db;
    });
    for (let i=0; i<10; i++) expect(detector.update(idle, options, i * 50)).toBe(false);
    expect(detector.update(marginal, options, 500)).toBe(false);
    expect(detector.update(idle, options, 550)).toBe(false);
    expect(detector.update(marginal, options, 700)).toBe(false);
    expect(detector.update(marginal, options, 750)).toBe(true);
    expect(detector.update(idle, options, 800)).toBe(false);
  });

  it('detects weak structured voice under louder broadband noise', () => {
    const noise = deterministicNoise(0x13beef, 0.06);
    const detector = new VsqlDetector(), options = {enabled: true, mode: 'USB'};
    expect(detector.update(pcmToVsqlSpectrum(noise, 48000), options, 0)).toBe(false);
    let audible = 0;
    for (let frame=1; frame<=20; frame++) {
      const mixed = Float32Array.from(deterministicNoise(0x13beef + frame, 0.06), (sample, i) =>
        sample + 0.016 * Math.sin(2 * Math.PI * 530 * i / 48000) + 0.014 * Math.sin(2 * Math.PI * 1170 * i / 48000));
      if (detector.update(pcmToVsqlSpectrum(mixed, 48000), options, frame * 50)) audible++;
    }
    expect(audible).toBeGreaterThanOrEqual(15);
  });

  it('keeps sustained modulation open and fails closed on missing audio', () => {
    const detector = new VsqlDetector(), options = {enabled: true, mode: 'USB'};
    for (let i=0; i<600; i++) expect(detector.update(voice, options, i*50)).toBe(true);
    expect(detector.update([], options, 30050)).toBe(false);
  });

  it('preserves FFT normalization', () => {
    expect([...pcmToVsqlSpectrum(new Float32Array(2048), 48000, 4)]).toEqual([0,0,0,0]);
    expect(Math.max(...tone)).toBeGreaterThan(0.6);
  });
});
