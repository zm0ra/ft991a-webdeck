// CW uses the same browser station identity as Settings, never a radio setter.
export function operatorCallsign(value: string): string {
  const call = value.trim().toUpperCase();
  return call.length >= 3 && call.length <= 20 && /^(?=.*[A-Z])(?=.*[0-9])[A-Z0-9]+(?:\/[A-Z0-9]+)*$/.test(call) ? call : '';
}

export function cwCallingText(value: string): string {
  const call = operatorCallsign(value);
  if (!call) throw new Error('Najpierw zapisz poprawny znak w danych stanowiska.');
  return `CQ CQ CQ DE ${call} ${call} K`;
}
