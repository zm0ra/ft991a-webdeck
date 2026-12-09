import { describe, it, expect } from 'vitest';
import { radioFunctions, searchFunctions, selectFunction } from '../../src/lib/radio/catalog';
describe('source-backed catalogue', () => {
  it('searches actual data and returns no invented result', () => {
    expect(searchFunctions('AGC FAST DELAY').some(row => row.id === 'EX001')).toBe(true);
    expect(searchFunctions('function-that-does-not-exist-991')).toHaveLength(0);
  });
  it('resolves semantic identity without numeric EX offsets', () => {
    expect(selectFunction('vox.enable')?.functionId).toBe('vox.enable');
    expect(radioFunctions.filter(row => row.kind === 'menu')).toHaveLength(153);
  });
  it('preserves an unresolved factory default as unknown', () => {
    expect(selectFunction('EX151')?.factoryDefault).toBeNull();
  });
  it('does not publish legacy locators or private working paths', () => {
    const bytes = JSON.stringify(radioFunctions);
    expect(bytes).not.toContain('/Users/');
    expect(bytes).not.toContain('current_code');
    expect(bytes).not.toContain('sha256');
  });
});
