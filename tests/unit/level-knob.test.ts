import { describe, expect, it } from 'vitest';
import { clampLevel, dragLevel, finishLevelDrag, parseLevelValue } from '../../src/lib/ui/level-knob';

describe('level knob input', () => {
  it('accepts only whole values within the radio control range', () => {
    expect(parseLevelValue('42', 0, 100)).toBe(42);
    expect(parseLevelValue('-20', -100, 100)).toBe(-20);
    expect(parseLevelValue('101', 0, 100)).toBeUndefined();
    expect(parseLevelValue('2.5', 0, 100)).toBeUndefined();
    expect(parseLevelValue('', 0, 100)).toBeUndefined();
  });

  it('maps vertical pointer travel to one-unit adjustments and clamps at bounds', () => {
    expect(dragLevel(50, 200, 170, 0, 100)).toBe(60);
    expect(dragLevel(50, 200, 230, 0, 100)).toBe(40);
    expect(dragLevel(99, 200, 100, 0, 100)).toBe(100);
    expect(clampLevel(-2, 0, 100)).toBe(0);
  });

  it('discards a canceled pointer drag and leaves unchanged values alone', () => {
    expect(finishLevelDrag(50, 60, true)).toBeUndefined();
    expect(finishLevelDrag(50, 50, false)).toBeUndefined();
    expect(finishLevelDrag(50, 60, false)).toBe(60);
  });
});
