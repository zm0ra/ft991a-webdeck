import { repeaterMenu, repeaterOffset } from '../../cat/memory-details';
import { readingIsFresh, type RadioSnapshot } from '../../radio/session-types';

/** IF describes the main receiver. An FB reading alone cannot reveal sub-VFO XIT or shift. */
export function contactFrequencies(radio: RadioSnapshot, now: number): { rxHz?: number; txHz?: number } {
  if (!readingIsFresh(radio, radio.position, now)) return {};
  const position = radio.position.value;
  const rxHz = position.frequencyHz + (position.rit ? position.offsetHz : 0);
  if (!readingIsFresh(radio, radio.txVfo, now) || radio.txVfo.value !== 'A') return { rxHz };
  let txHz = position.frequencyHz + (position.xit ? position.offsetHz : 0);
  if (position.shift !== 0) {
    const menu = repeaterMenu(position.frequencyHz);
    const ex = menu === undefined ? undefined : radio.ex[menu];
    if (!ex || !['read','confirmed'].includes(ex.status) || !readingIsFresh(radio, { ...ex, value: ex.raw }, now)) return { rxHz };
    const offset = repeaterOffset(ex.number, ex.raw);
    if (offset === undefined) return { rxHz };
    txHz += position.shift === 1 ? offset : -offset;
  }
  return { rxHz, txHz };
}

export function receivedContactKey(radio: RadioSnapshot, now: number): string | null {
  if (radio.settingBusy || !readingIsFresh(radio, radio.position, now) ||
      !readingIsFresh(radio, radio.tx, now) || radio.tx.value) return null;
  const position = radio.position.value;
  return JSON.stringify([radio.epoch,position.mode,position.frequencyHz,position.memoryMode,
    position.memoryMode === 0 ? 0 : position.memoryChannel,position.rit ? position.offsetHz : 0]);
}

export function bandFor(hz: number): string {
  const mhz = hz / 1e6;
  if (mhz >= 1.8 && mhz < 2) return '160m'; if (mhz >= 3.5 && mhz < 4) return '80m';
  if (mhz >= 5.06 && mhz <= 5.45) return '60m';
  if (mhz >= 7 && mhz < 7.3) return '40m'; if (mhz >= 10.1 && mhz < 10.15) return '30m';
  if (mhz >= 14 && mhz < 14.35) return '20m'; if (mhz >= 18.068 && mhz < 18.17) return '17m';
  if (mhz >= 21 && mhz < 21.45) return '15m'; if (mhz >= 24.89 && mhz < 24.99) return '12m';
  if (mhz >= 28 && mhz < 29.7) return '10m'; if (mhz >= 50 && mhz < 54) return '6m';
  if (mhz >= 144 && mhz < 148) return '2m'; if (mhz >= 420 && mhz < 450) return '70cm'; return '';
}
