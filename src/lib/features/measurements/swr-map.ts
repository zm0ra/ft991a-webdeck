
// Display spans for the operator's band. The RF profile separately authorizes individual points.
const bands = [
  ['160 m', 1810000, 2000000], ['80 m', 3500000, 3800000], ['60 m', 5351500, 5366500],
  ['40 m', 7000000, 7200000], ['30 m', 10100000, 10150000], ['20 m', 14000000, 14350000],
  ['17 m', 18068000, 18168000], ['15 m', 21000000, 21450000], ['12 m', 24890000, 24990000],
  ['10 m', 28000000, 29700000], ['6 m', 50000000, 52000000],
  ['2 m', 144000000, 146000000], ['70 cm', 430000000, 440000000]
] as const;

export type SwrDensity = 'coarse' | 'fine';
export const SWR_50W_ADMISSION = 1.5;
export const SWR_50W_STOP = 2;
export type SwrTrace = 'off' | 'on' | 'on50';
export type SwrPoint = { hz: number; off: number | null; on: number | null; on50?: number | null };
export type SwrTunePoint = { off: number | null; on: number | null };
export type SwrMap = { id: string; createdAt: number; band: string; density: SwrDensity; tuneHz: number; points: SwrPoint[]; tunePoint?: SwrTunePoint; actualTuneHz?: number; plannedOff?: number | null; tuneFallback?: boolean };

export function swrOperatingRange(hz: number | undefined): readonly [number, number] | null {
  const band = bands.find(([, low, high]) => hz !== undefined && low <= hz && hz <= high);
  // The internal FT-991A tuner is limited to HF and 6 m.
  return band && band[2] <= 52_000_000 ? [band[1], band[2]] : null;
}

export function swr50WAvailable(hz: number | undefined): boolean {
  const range = swrOperatingRange(hz);
  // 60 m is outside the operator's 50 W measurement options.
  return range !== null && range[0] !== 5351500;
}

export function planSwrMap(hz: number | undefined, density: SwrDensity) {
  const band = bands.find(([, low, high]) => hz !== undefined && low <= hz && hz <= high);
  if (!band) return null;
  const [name, low, high] = band;
  const edgeMargin = high <= 52_000_000 ? 1000 : 0;
  const count = density === 'fine' ? 30 : 10;
  return {
    band: name,
    tuneHz: Math.round((low + high) / 2),
    points: Array.from({ length: count }, (_, index): SwrPoint => ({
      hz: Math.round(low + edgeMargin + (high - low - 2 * edgeMargin) * index / (count - 1)), off: null, on: null
    }))
  };
}

function validReading(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 1);
}

export function parseSwrMap(raw: unknown): SwrMap {
  if (!raw || typeof raw !== 'object') throw new Error('Plik nie zawiera mapy SWR.');
  const value = raw as Partial<SwrMap>;
  const band = bands.find(([name]) => name === value.band);
  if (!band || (value.density !== 'coarse' && value.density !== 'fine') ||
      typeof value.createdAt !== 'number' || !Number.isFinite(new Date(value.createdAt).getTime()) ||
      !Number.isSafeInteger(value.tuneHz) || value.tuneHz! < band[1] || value.tuneHz! > band[2] ||
      !Array.isArray(value.points) || value.points.length < 2 || value.points.length > 30 ||
      !value.points.every((point, index, points) => point && Number.isSafeInteger(point.hz) &&
        point.hz >= band[1] && point.hz <= band[2] && (!index || point.hz > points[index - 1]!.hz) &&
        validReading(point.off) && validReading(point.on) && (point.on50 === undefined || validReading(point.on50))) ||
      !value.points.some(point => point.off !== null || point.on !== null) ||
      (value.tunePoint !== undefined && (!value.tunePoint || !validReading(value.tunePoint.off) || !validReading(value.tunePoint.on))) ||
      (value.actualTuneHz !== undefined && (!Number.isSafeInteger(value.actualTuneHz) || value.actualTuneHz < band[1] || value.actualTuneHz > band[2])) ||
      (value.plannedOff !== undefined && !validReading(value.plannedOff)) ||
      (value.tuneFallback !== undefined && typeof value.tuneFallback !== 'boolean')) {
    throw new Error('Mapa zawiera nieprawidłowe pasmo, częstotliwości lub wartości SWR.');
  }
  return {
    id: typeof value.id === 'string' && value.id.length && value.id.length <= 100 ? value.id : crypto.randomUUID(),
    createdAt: value.createdAt, band: band[0], density: value.density, tuneHz: value.tuneHz!,
    points: value.points.map(({ hz, off, on, on50 }) => ({ hz, off, on, ...(on50 == null ? {} : { on50 }) })),
    ...(value.tunePoint ? { tunePoint: { off: value.tunePoint.off, on: value.tunePoint.on } } : {}),
    ...(value.actualTuneHz !== undefined ? { actualTuneHz: value.actualTuneHz } : {}),
    ...(value.plannedOff !== undefined ? { plannedOff: value.plannedOff } : {}),
    ...(value.tuneFallback !== undefined ? { tuneFallback: value.tuneFallback } : {})
  };
}

async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('ft991a-webdeck-swr-maps', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('maps', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Nie można otworzyć historii SWR.'));
  });
}

export async function loadSwrMaps(): Promise<SwrMap[]> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('maps').objectStore('maps').getAll();
      request.onsuccess = () => {
        try { resolve(request.result.map(parseSwrMap).sort((a, b) => b.createdAt - a.createdAt)); }
        catch (error) { reject(error); }
      };
      request.onerror = () => reject(new Error('Nie można odczytać historii SWR.'));
    });
  } finally { db.close(); }
}

export async function saveSwrMap(map: SwrMap): Promise<void> {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('maps', 'readwrite');
      transaction.objectStore('maps').add(parseSwrMap(map));
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(new Error('Nie zapisano mapy SWR. Sprawdź, czy nie ma jej już w historii.'));
    });
  } finally { db.close(); }
}

export function swrColor(swr: number): string {
  const stops = [[1.5, 65, 222, 157], [2, 255, 202, 81], [3, 255, 85, 100]] as const;
  const value = Math.max(1.5, Math.min(3, swr));
  const [low, high] = value <= 2 ? [stops[0], stops[1]] : [stops[1], stops[2]];
  const fraction = (value - low[0]) / (high[0] - low[0]);
  const channels = [1, 2, 3].map(index => Math.round(low[index]! + (high[index]! - low[index]!) * fraction));
  return `rgb(${channels.join(',')})`;
}
