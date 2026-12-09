import { CTCSS_TONES_HZ, DCS_CODES } from './state-codec';
import type { MemoryChannel } from './memory-codec';

export function repeaterMenu(hz: number): number | undefined {
  if (hz >= 28_000_000 && hz <= 29_700_000) return 80;
  if (hz >= 50_000_000 && hz <= 54_000_000) return 81;
  if (hz >= 144_000_000 && hz <= 148_000_000) return 82;
  if (hz >= 430_000_000 && hz <= 450_000_000) return 83;
}

export function repeaterOffset(number: number, raw: string): number | undefined {
  const max = [1000, 4000, 4000, 10000][number - 80];
  const value = Number(raw);
  if (max !== undefined && (number === 83 ? /^\d{5}$/ : /^\d{4}$/).test(raw) &&
      value <= max && value % 10 === 0) return value * 1000;
}

// FT-991A WebControl (GPLv3), shack/cat/clone.go and shack/radio/serial.go.
// Only the two words used by ReadMemoryTonesClone are addressable here.
export const MEMORY_TONE_REPLY_BYTES = 9;
const checksum = (bytes: Uint8Array) => bytes.reduce((sum, byte) => (sum + byte) & 255, 0);

export function memoryToneRequest(channel: number, word: 'mode' | 'numbers'): Uint8Array {
  if (!Number.isInteger(channel) || channel < 1 || channel > 99) throw new Error('Invalid memory channel');
  const address = 0x3249 + (channel - 1) * 96 + (word === 'mode' ? 2 : 70);
  const request = Uint8Array.of(0x53, 0x50, 0x52, address >> 8, address & 255, 0, 59);
  request[5] = checksum(request.subarray(0, 5));
  return request;
}

export function decodeMemoryToneWord(request: Uint8Array, reply: Uint8Array): readonly [number, number] {
  if (reply.length !== MEMORY_TONE_REPLY_BYTES || reply[8] !== 59 ||
      reply[7] !== checksum(reply.subarray(0, 7)) ||
      !request.subarray(0, 5).every((byte, index) => byte === reply[index])) {
    throw new Error('Nieprawidłowa odpowiedź binarna SPR pamięci.');
  }
  return [reply[5], reply[6]];
}

export function memoryToneDetails(modeByte: number, [ctcss, dcs]: readonly [number, number]): Partial<MemoryChannel> {
  const toneMode = [0, 2, 1, 4, 3][(modeByte >>> 3) & 7];
  if (toneMode === undefined) return {};
  return { toneMode, ctcssHz: toneMode === 1 || toneMode === 2 ? CTCSS_TONES_HZ[ctcss] : undefined,
    dcsCode: toneMode === 3 || toneMode === 4 ? DCS_CODES[dcs] : undefined };
}

export function memoryTxFrequency(channel: MemoryChannel): number | undefined {
  const { frequencyHz, shift, repeaterOffsetHz, txClarifier, clarifierOffsetHz } = channel;
  if (frequencyHz === undefined || shift === undefined) return undefined;
  // A simplex memory has no repeater split: show TX at the same frequency as RX.
  if (shift === 'simplex') return frequencyHz;
  if (txClarifier === undefined ||
      repeaterOffsetHz === undefined ||
      (txClarifier && clarifierOffsetHz === undefined)) return undefined;
  return frequencyHz + (shift === '+' ? repeaterOffsetHz! : shift === '-' ? -repeaterOffsetHz! : 0) +
    (txClarifier ? clarifierOffsetHz! : 0);
}
