import type { Qso } from './model';

export type StationDetails = Pick<Qso, 'stationName' | 'qth' | 'grid' | 'country'>;
export type StationSource = 'QRZ' | 'HamDB';

export const stationDirectories = [
  {name:'QRZ', url:'https://www.qrz.com/db/'},
  {name:'QRZCQ', url:'https://www.qrzcq.com/call/'},
  {name:'HamQTH', url:'https://www.hamqth.com/'}
] as const;

export function stationProfileCall(rawCall:string):string {
  const call=rawCall.trim().toUpperCase();
  return call.length<=20 && /^[A-Z0-9]+(?:\/[A-Z0-9]+)*$/.test(call) && /[A-Z]/.test(call) && /[0-9]/.test(call) ? call : '';
}

export async function lookupStation(source: StationSource, rawCall: string, sessionKey: string): Promise<StationDetails> {
  const call = rawCall.trim().toUpperCase();
  if (!/^[A-Z0-9/]{1,20}$/.test(call)) throw new Error('Najpierw wpisz znak stacji.');
  const options: RequestInit = { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(12000) };
  const clean = (s: unknown) => typeof s === 'string' ? s.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 255) || undefined : undefined;
  if (source === 'HamDB') {
    if (call.includes('/')) throw new Error('HamDB wymaga podstawowego znaku bez łamania.');
    const response = await fetch('/lookup/hamdb/' + call, options);
    if (!response.ok) throw new Error('HamDB jest niedostępny.');
    const data = (await response.json()).hamdb;
    const record = data?.callsign;
    if (record?.call?.toUpperCase() !== call || data.messages?.status !== 'OK') throw new Error('HamDB nie zwrócił danych tego znaku.');
    return { stationName: clean([clean(record.fname), clean(record.name)].filter(Boolean).join(' ')), qth: clean(record.addr2), grid: clean(record.grid), country: clean(record.country) };
  }
  if (!/^[A-Za-z0-9]{1,128}$/.test(sessionKey.trim())) throw new Error('Podaj klucz sesji abonamentu QRZ XML.');
  const response = await fetch('/lookup/qrz', { ...options, method: 'POST', headers: { 'X-QRZ-Session': sessionKey.trim(), 'X-Station-Call': call } });
  if (!response.ok) throw new Error('Serwis QRZ XML jest niedostępny.');
  const xml = new DOMParser().parseFromString(await response.text(), 'application/xml');
  const record = xml.querySelector('QRZDatabase > Callsign');
  const get = (field: string) => clean(record?.querySelector(field)?.textContent);
  if (get('call')?.toUpperCase() !== call && get('xref')?.toUpperCase() !== call) throw new Error('QRZ nie zwrócił danych znaku. Sprawdź znak, abonament XML i ważność sesji.');
  return { stationName: get('name_fmt') || clean([get('fname'), get('name')].filter(Boolean).join(' ')), qth: get('addr2'), grid: get('grid'), country: get('land') || get('country') };
}
