import { bandFor } from './radio-frequency';
import type { Qso } from './model';

export type CwQsoField = 'call' | 'sentReport' | 'receivedReport';
export type CwQsoDraft = {
  id: string;
  trackId: string;
  call: string;
  frequencyHz?: number;
  mode: string;
  startedAt: number;
  lastExchangeAt: number;
  sentReport: string;
  receivedReport: string;
  locked: Partial<Record<CwQsoField, boolean>>;
};

export function createCwQso(trackId: string, call: string, frequencyHz: number | undefined, mode: string, at: number): CwQsoDraft {
  return { id:crypto.randomUUID(), trackId, call:call.trim().toUpperCase(), frequencyHz, mode, startedAt:at, lastExchangeAt:at, sentReport:'', receivedReport:'', locked:{} };
}

export function restoreCwQso(raw: string | null, kind: 'CW' | 'RTTY' = 'CW'): CwQsoDraft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw);
    if (!d || typeof d.id !== 'string' || typeof d.trackId !== 'string' || typeof d.call !== 'string' ||
      !(kind === 'RTTY' ? d.mode === 'RTTY' && d.trackId === '' : ['CW','CW-U','CW-L'].includes(d.mode)) || !Number.isSafeInteger(d.startedAt) || d.startedAt <= 0 ||
      !Number.isSafeInteger(d.lastExchangeAt) || d.lastExchangeAt < d.startedAt || d.lastExchangeAt >= 8.64e15 ||
      (d.frequencyHz !== undefined && (!Number.isSafeInteger(d.frequencyHz) || d.frequencyHz <= 0)) ||
      typeof d.sentReport !== 'string' || typeof d.receivedReport !== 'string' || !d.locked || typeof d.locked !== 'object') return null;
    return d;
  } catch { return null; }
}

export function editCwQso(draft: CwQsoDraft, field: CwQsoField, value: string): CwQsoDraft {
  return { ...draft, [field]:field === 'call' ? value.toUpperCase() : value, locked:{ ...draft.locked,[field]:true } };
}

export function reportEvidence(text: string) {
  const tokens = text.toUpperCase().split(/[^A-Z0-9/]+/);
  const reports = new Map<string,string>();
  for (let i=0; i<tokens.length; i++) {
    if (['NR','SER','SERIAL','WPM'].includes(tokens[i-1])) continue;
    const token=tokens[i].replaceAll('N','9');
    if (/^[1-5][1-9]{2}$/.test(token)) reports.set(token,tokens[i]);
  }
  if (reports.size !== 1) return null;
  const [value, raw] = [...reports][0];
  return {value, raw};
}

export function cwExchange(draft: CwQsoDraft, direction: 'sentReport' | 'receivedReport', text: string, at: number): CwQsoDraft {
  if (!Number.isFinite(at) || at < draft.startedAt) return draft;
  if (direction === 'sentReport') {
    const words = text.trim().toUpperCase().split(/\s+/);
    const de = words.indexOf('DE');
    const addressed = de > 0 ? words[de-1] : words[0];
    if (words.includes('CQ') || (/^(?=[A-Z0-9/]*[A-Z])(?=[A-Z0-9/]*[0-9])[A-Z0-9/]+$/.test(addressed) &&
      !/^[1-5][1-9N]{2}$/.test(addressed) && addressed !== draft.call.trim().toUpperCase())) return draft;
  }
  const report = draft.locked[direction] ? '' : reportEvidence(text)?.value;
  return { ...draft, [direction]:report || draft[direction], lastExchangeAt:Math.max(at,draft.lastExchangeAt) };
}

export function directedToUs(draft: CwQsoDraft, trackId: string, sender: string, addressee: string, ourCall: string, frequencyHz?: number): boolean {
  const identity = sender.trim().toUpperCase();
  const destination = addressee.trim().toUpperCase();
  if (!draft.trackId || !identity || !destination || identity !== draft.call.trim().toUpperCase() || destination !== ourCall.trim().toUpperCase()) return false;
  if (frequencyHz !== undefined && draft.frequencyHz !== undefined) return Math.abs(frequencyHz - draft.frequencyHz) <= 50;
  return trackId === draft.trackId;
}

export function cwQsoRecord(draft: CwQsoDraft, at: number): Qso {
  const start = new Date(draft.startedAt).toISOString();
  const end = new Date(draft.trackId ? draft.lastExchangeAt : Math.max(draft.startedAt,at)).toISOString();
  return {
    id:draft.id, call:draft.call, date:start.slice(0,10), dateOff:end.slice(0,10),
    timeOn:start.slice(11,16), timeOff:end.slice(11,16), band:draft.frequencyHz ? bandFor(draft.frequencyHz) : '',
    frequencyMHz:draft.frequencyHz ? draft.frequencyHz/1e6 : undefined, mode:draft.mode, adifMode:draft.mode === 'RTTY' ? 'RTTY' : 'CW',
    sentReport:draft.sentReport, receivedReport:draft.receivedReport, createdAt:at
  };
}
