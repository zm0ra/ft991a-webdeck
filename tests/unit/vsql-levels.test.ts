import { describe, expect, it } from 'vitest';
import { VsqlRadioLevels, type VsqlControl, type VsqlLevels } from '../../src/lib/radio/vsql-levels';

function setup() {
  const values: VsqlLevels = { afGain: 72, squelch: 48 };
  const writes: [VsqlControl, number][] = [];
  const levels = new VsqlRadioLevels('radio-a', { ...values });
  const access = {
    current: () => true,
    read: (key: VsqlControl) => values[key],
    write: async (key: VsqlControl, value: number) => {
      writes.push([key, value]);
      values[key] = value;
    }
  };
  return { values, levels, writes, access };
}

describe('VSQL radio levels', () => {
  it('mutes AF before opening SQL, handles a knob change, then restores SQL before AF', async () => {
    const { values, levels, writes, access } = setup();
    await levels.mute(access);
    values.afGain = 60;
    await levels.mute(access);
    await levels.mute(access);
    await levels.restore(access);
    expect(writes).toEqual([['afGain',0], ['squelch',0], ['afGain',0], ['squelch',48], ['afGain',60]]);
  });
  it('does not replace a newer physical setting or replay after reconnect', async () => {
    const { values, levels, writes, access } = setup();
    await levels.mute(access);
    values.squelch = 22;
    await expect(levels.restore({ ...access, current: () => false })).rejects.toThrow('sesję');
    await levels.restore(access);
    expect(writes).toEqual([['afGain',0], ['squelch',0], ['afGain',72]]);
    expect(values.squelch).toBe(22);
  });
  it('preserves restoration state across a partial change with an uncertain readback', async () => {
    const { levels, access, values } = setup();
    await expect(levels.mute({ ...access, write: async (key, value) => {
      await access.write(key, value);
      if (key === 'squelch') throw new Error('Brak potwierdzenia');
    } })).rejects.toThrow();
    await levels.restore(access);
    expect(values).toEqual({ afGain: 72, squelch: 48 });
  });
});
