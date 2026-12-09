export type Qso = {
  id: string;
  call: string;
  date: string;
  timeOn: string;
  timeOff: string;
  band: string;
  frequencyMHz?: number;
  rxFrequencyMHz?: number;
  mode: string;
  adifMode?: string;
  adifSubmode?: string;
  sentReport: string;
  receivedReport: string;
  comment?: string;
  dateOff?: string;
  txPowerW?: number;
  sMeterRaw?: number;
  audioFilename?: string;
  stationCallsign?: string;
  myGrid?: string;
  stationName?: string;
  qth?: string;
  grid?: string;
  country?: string;
  createdAt: number;
};

export function validateQso(input: Qso): Qso {
  const call = input.call.trim().toUpperCase();
  if (!/^[A-Z0-9/]{1,20}$/.test(call)) throw new Error('Podaj poprawny znak korespondenta.');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? new Date(`${input.date}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== input.date) throw new Error('Niepoprawna data QSO.');
  for (const value of [input.timeOn, input.timeOff]) if (!/^\d{2}:\d{2}$/.test(value) || Number(value.slice(0, 2)) > 23 || Number(value.slice(3)) > 59) throw new Error('Czas musi być w formacie HH:MM UTC.');
  const band = input.band.trim();
  const mode = input.mode.trim().toUpperCase();
  const comment = input.comment?.trim();
  if (band.length > 12 || /[^\x20-\x7e]/.test(band) || mode.length > 16 || /[^\x20-\x7e]/.test(mode)) throw new Error('Niepoprawne pasmo lub emisja.');
  if (input.sentReport.length > 10 || input.receivedReport.length > 10 || /[^\x20-\x7e]/.test(input.sentReport + input.receivedReport) || /[\r\n\u0000-\u001f]/.test(comment ?? '') || (comment?.length ?? 0) > 250) throw new Error('Raport lub komentarz ma niepoprawną długość.');
  for (const mhz of [input.frequencyMHz, input.rxFrequencyMHz]) {
    if (mhz !== undefined && (!Number.isFinite(mhz) || mhz <= 0 || mhz > 1000)) throw new Error('Niepoprawna częstotliwość w MHz.');
  }
  if (input.dateOff) {
    const off = new Date(`${input.dateOff}T00:00:00Z`);
    if (Number.isNaN(off.getTime()) || off.toISOString().slice(0, 10) !== input.dateOff || input.dateOff < input.date)
      throw new Error('Niepoprawna data zakończenia QSO.');
  }
  if (input.txPowerW !== undefined && (!Number.isFinite(input.txPowerW) || input.txPowerW < 0))
    throw new Error('Niepoprawna moc w watach.');
  if (input.sMeterRaw !== undefined && (!Number.isInteger(input.sMeterRaw) || input.sMeterRaw < 0 || input.sMeterRaw > 255))
    throw new Error('Odczyt S-metru musi mieścić się w zakresie 0..255.');
  if (input.stationCallsign && !/^[A-Z0-9/]{1,20}$/i.test(input.stationCallsign))
    throw new Error('Niepoprawny znak własnej stacji.');
  if (input.myGrid && !/^[A-R]{2}\d{2}(?:[A-X]{2}(?:\d{2})?)?$/i.test(input.myGrid))
    throw new Error('Niepoprawny lokator własnej stacji.');
  for (const field of [input.stationName, input.qth, input.country, input.grid, input.audioFilename]) {
    if (field && (field.length > 255 || /[\u0000-\u001f\u007f]/.test(field))) throw new Error('Niepoprawne dane stacji lub nazwa nagrania.');
  }
  return { ...input, id: input.id || crypto.randomUUID(), call, band, mode, sentReport: input.sentReport.trim(), receivedReport: input.receivedReport.trim(), comment };
}

export function qsoDedupeKey(q: Qso): string {
  return [q.call.toUpperCase(), q.date, q.timeOn, q.band.toUpperCase(), q.mode.toUpperCase()].join('|');
}
