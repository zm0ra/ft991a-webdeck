/**
 * Operator-initiated CAT PTT. The radio owns mode, VFO/memory routing, split,
 * repeater offsets, RF power and band limits. This module verifies the live
 * radio session before keying and never changes operating settings.
 */
import { decodeObservation, parseTxOrigin } from '../cat/state-codec';

export const MANUAL_TX_PROOF_MAX_AGE_MS = 6000;
export const MANUAL_TX_QUERIES = Object.freeze(['ID;', 'TX;', 'VX;', 'IF;'] as const);

export interface ManualIf {
  frequencyHz: number;
  mode: string;
  offsetHz: number;
  rit: boolean;
  xit: boolean;
  memoryMode: number;
  memoryChannel: number;
  toneMode: number;
  shift: number;
}
export type ManualTxSource = 'mic' | 'usb' | 'file' | 'ft' | 'fsk' | 'rtty' | 'sweep';
export interface ManualTxConfiguration {
  mode: string;
  source: ManualTxSource;
  fskSettings?:string;
  receiveMode: string;
  receiveFrequencyHz: number;
  frequencyHz: number;
  memoryMode: number;
  memoryChannel: number;
  fingerprint: string;
}

export function decodeManualIf(frame: string, prefix: 'IF' | 'OI' = 'IF'): ManualIf {
  if (typeof frame !== 'string' || frame.length !== 28 || !frame.startsWith(prefix)) throw new Error('Nieprawidłowa odpowiedź IF.');
  const m = /^(?:IF|OI)(\d{3})(\d{9})([+-]\d{4})([01])([01])([1-9A-E])([0-6])([0-4])00([012]);$/.exec(frame);
  if (!m) throw new Error('Nieprawidłowa odpowiedź IF.');
  return {
    frequencyHz: Number(m[2]), offsetHz: Number(m[3]), rit: m[4] === '1', xit: m[5] === '1',
    mode: String(decodeObservation('MD0;', `MD0${m[6]};`).value), memoryMode: Number(m[7]),
    memoryChannel: Number(m[1]), toneMode: Number(m[8]), shift: Number(m[9])
  };
}

export function isSsb(mode: string): boolean {
  return mode === 'LSB' || mode === 'USB';
}

export function validateManualPreflight(
  replies: Readonly<Record<string, string>>,
  expectedOrigin: 'rx' | 'cat' = 'rx',
  source: ManualTxSource = 'mic'
): ManualTxConfiguration {
  const need = (command: string) => {
    const frame = replies[command];
    if (typeof frame !== 'string') throw new Error(`Brak świeżej odpowiedzi ${command}`);
    return frame;
  };
  if (decodeObservation('ID;', need('ID;')).value !== '0670') throw new Error('Nie potwierdzono FT-991A.');
  if (parseTxOrigin(need('TX;')) !== expectedOrigin) throw new Error('Stan TX nie odpowiada własnej intencji. Zwolnij PTT i sprawdź radio.');
  if (decodeObservation('VX;', need('VX;')).value !== false) throw new Error('Ręczny PTT wymaga wyłączonego VOX.');

  const state = decodeManualIf(need('IF;'));
  if (!Number.isSafeInteger(state.frequencyHz) || state.frequencyHz <= 0) throw new Error('Radio nie podało bieżącej częstotliwości.');
  if (state.memoryMode !== 0 && state.memoryChannel === 0) throw new Error('Radio nie podało aktywnego kanału pamięci.');
  let filePosition: string | undefined;
  let txState = state;
  if (source === 'file' || source === 'rtty' || source === 'fsk') {
    const txVfo = decodeObservation('FT;', need('FT;')).value;
    filePosition = txVfo === 'B' ? need('OI;') : need('IF;');
    txState = txVfo === 'B' ? decodeManualIf(filePosition, 'OI') : state;
    if (source === 'fsk' && (['047','060','071','076','108'].some(number=>need('EX'+number+';')!=='EX'+number+'0;') || state.memoryMode!==0 || !['RTTY-L','RTTY-U'].includes(txState.mode) ||
        !['EX0961;','EX0962;'].includes(need('EX096;')) ||
        !['EX0980;','EX0981;'].includes(need('EX098;')) ||
        !['EX0600;','EX0601;','EX0602;','EX0603;'].includes(need('EX060;')) ||
        need('EX060;')=== (need('EX096;')==='EX0961;'?'EX0603;':'EX0602;'))) {
      throw new Error('Niepotwierdzony tryb FSK lub przypisanie SHIFT/PTT.');
    }
    if (source === 'rtty' && (state.memoryMode !== 0 || txState.memoryMode !== 0 ||
        !['DATA-L','DATA-U'].includes(txState.mode) || state.xit || txState.xit || txState.shift !== 0 ||
        need('EX070;') !== 'EX0701;' || need('EX072;') !== 'EX0721;')) {
      throw new Error('RTTY AFSK wymaga DATA-L/U na VFO TX, wejścia REAR i portu USB (EX070/072), bez XIT i przesunięcia.');
    }
    if (isSsb(txState.mode) && (need('EX106;') !== 'EX1061;' || need('EX109;') !== 'EX1091;')) {
      throw new Error('Plik audio w SSB wymaga SSB MIC SELECT = REAR (EX106) i SSB PORT SELECT = USB (EX109). Sprawdź Menu radia.');
    }
  }
  if (source === 'ft') {
    const split = decodeObservation('FT;', need('FT;')).value === 'B';
    if (split) {
      filePosition = need('OI;');
      txState = decodeManualIf(filePosition, 'OI');
    }
    if (txState.mode !== 'DATA-U' || state.memoryMode !== 0 || state.rit || state.xit || state.shift !== 0 ||
        txState.memoryMode !== 0 || txState.rit || txState.xit || txState.shift !== 0 || txState.frequencyHz <= 0) throw new Error('FT wymaga DATA-U na VFO TX bez CLAR i przesunięcia.');
    if (need('EX070;') !== 'EX0701;' || need('EX072;') !== 'EX0721;') {
      throw new Error('Brak potwierdzenia wejścia REAR i portu USB według profilu CAT radia (EX070/EX072).');
    }
  }
  const memoryMode = state.memoryMode;
  const memoryChannel = memoryMode === 0 ? 0 : state.memoryChannel;

  return {
    mode: txState.mode,
    source,
    fskSettings:source==='fsk'?JSON.stringify([need('EX060;'),need('EX096;'),need('EX098;'),need('EX100;'),need('EX101;')]):undefined,
    receiveMode: state.mode,
    receiveFrequencyHz: state.frequencyHz,
    frequencyHz: txState.frequencyHz,
    memoryMode,
    memoryChannel,
    fingerprint: JSON.stringify([state.frequencyHz, state.mode, memoryMode, memoryChannel, source, filePosition, source==='fsk'?[need('EX060;'),need('EX096;'),need('EX098;'),need('EX100;'),need('EX101;')]:undefined])
  };
}
