// Yaesu FT-991A CAT1711-D, p.6: DT0 date, DT1 UTC, DT2 signed local offset.
export type ClockValues = { date: string; time: string; zone: string };
export const clockFields = ['date', 'time', 'zone'] as const;

export function decodeClockField(index: number, frame: string): string {
  const match = /^DT([012])([^;]+);$/.exec(frame);
  if (!match || Number(match[1]) !== index) throw new Error('Nieprawidłowa odpowiedź zegara CAT.');
  const raw = match[2];
  if (index === 0 && /^[0-9]{8}$/.test(raw)) {
    const date = raw.slice(0, 4) + '-' + raw.slice(4, 6) + '-' + raw.slice(6);
    const parsed = new Date(date + 'T00:00:00Z');
    if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date) return date;
  }
  if (index === 1 && /^(?:[01][0-9]|2[0-3])[0-5][0-9][0-5][0-9]$/.test(raw)) {
    return raw.slice(0, 2) + ':' + raw.slice(2, 4) + ':' + raw.slice(4);
  }
  if (index === 2 && /^[+-][0-9]{2}(?:00|30)$/.test(raw)) {
    const minutes = (raw[0] === '-' ? -1 : 1) * (Number(raw.slice(1, 3)) * 60 + Number(raw.slice(3)));
    if (minutes >= -720 && minutes <= 840) return raw.slice(0, 3) + ':' + raw.slice(3);
  }
  throw new Error('Data, czas lub strefa zwrócone przez radio są poza zakresem.');
}

export function clockTarget(moment: Date): ClockValues {
  const iso = moment.toISOString();
  const offset = -moment.getTimezoneOffset();
  if (offset % 30 || offset < -720 || offset > 840) throw new Error('Radio obsługuje przesunięcia strefy co 30 minut od UTC-12 do UTC+14.');
  const abs = Math.abs(offset);
  return {date: iso.slice(0, 10), time: iso.slice(11, 19), zone: (offset < 0 ? '-' : '+') +
    String(Math.floor(abs / 60)).padStart(2, '0') + ':' + String(abs % 60).padStart(2, '0')};
}
