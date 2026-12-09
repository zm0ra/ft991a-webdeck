export const propagationFeeds = {
  solar: 'https://services.swpc.noaa.gov/json/f107_cm_flux.json',
  geomagnetic: 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json'
} as const;

export type Observation = { value: number; time: number };
export type GeomagneticObservation = Observation & { a?: number };

// SWPC publishes UTC timestamps without an offset. Never interpret them as local time.
function utc(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?$/.test(value)) return NaN;
  return Date.parse(value.replace(' ', 'T').replace(/Z?$/, 'Z'));
}
const numeric = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

export function solarObservations(payload: unknown, now = Date.now()): Observation[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap(row => {
    if (!row || typeof row !== 'object') return [];
    const time = utc(row.time_tag);
    return numeric(row.flux, 0, 1000) && row.frequency === 2800 && Number.isFinite(time) && time <= now + 300_000
      ? [{ value: row.flux, time }] : [];
  }).sort((a, b) => a.time - b.time);
}

export function geomagneticObservations(payload: unknown, now = Date.now()): GeomagneticObservation[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap(row => {
    if (!row || typeof row !== 'object') return [];
    const time = utc(row.time_tag);
    return numeric(row.Kp, 0, 9) && Number.isFinite(time) && time <= now + 300_000
      ? [{ value: row.Kp, time, a: numeric(row.a_running, 0, 400) ? row.a_running : undefined }] : [];
  }).sort((a, b) => a.time - b.time);
}

export function observationStale(observation: Observation, maxAgeHours: number, now: number): boolean {
  return now - observation.time > maxAgeHours * 3_600_000;
}

export function geomagneticLabel(kp: number): string {
  return kp >= 5 ? 'Burza geomagnetyczna' : kp >= 4 ? 'Pole aktywne' : 'Pole spokojne';
}

export async function fetchPropagationFeed(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(`NOAA HTTP ${response.status}`);
  return response.json();
}
