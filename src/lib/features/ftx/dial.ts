import { bandFor } from '../logbook/radio-frequency';
import type { FtMode } from './rx';

// Dial frequencies in Hz, using the station's ft8mation Region 1 presets.
const dial: Record<FtMode, Record<string, number>> = {
  FT8: {'160m':1840000,'80m':3573000,'60m':5357000,'40m':7074000,'30m':10136000,'20m':14074000,'17m':18100000,'15m':21074000,'12m':24915000,'10m':28074000,'6m':50313000,'2m':144174000,'70cm':432174000},
  FT4: {'80m':3575000,'40m':7047500,'30m':10140000,'20m':14080000,'17m':18104000,'15m':21140000,'12m':24919000,'10m':28180000,'6m':50318000,'2m':144170000}
};

export function ftDial(mode: FtMode, frequency: number): number | undefined {
  return dial[mode][bandFor(frequency)];
}
