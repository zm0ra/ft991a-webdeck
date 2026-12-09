export type VsqlControl = 'afGain' | 'squelch';
export type VsqlLevels = Record<VsqlControl, number>;

type Access = {
  current: () => boolean;
  read: (key: VsqlControl) => number | undefined;
  write: (key: VsqlControl, value: number) => Promise<void>;
};

/** Session-owned settings. Only an explicit OFF may restore a previous value. */
export class VsqlRadioLevels {
  private touched = new Set<VsqlControl>();
  constructor(readonly epoch: string, private previous: VsqlLevels) {}

  private read(key: VsqlControl, access: Access) {
    if (!access.current()) throw new Error('Zakończono sesję VSQL.');
    const value = access.read(key);
    if (value === undefined) throw new Error('Brak aktualnego odczytu AF lub SQL.');
    return value;
  }

  async mute(access: Access) {
    // Mute the physical speaker before opening the physical squelch.
    for (const key of ['afGain', 'squelch'] as const) {
      const current = this.read(key, access);
      if (current === 0) continue;
      this.previous[key] = current;
      this.touched.add(key);
      await access.write(key, 0);
    }
  }

  async restore(access: Access) {
    // Re-establish physical squelch before unmuting the speaker.
    for (const key of ['squelch', 'afGain'] as const) {
      if (!this.touched.has(key)) continue;
      if (this.read(key, access) === 0) await access.write(key, this.previous[key]);
      this.touched.delete(key);
    }
  }
}
