/** Operator-facing scale for CAT controls, adapted from the read-only legacy panel. */
function usesByteScale(label: string) {
  return ['AF GAIN', 'RF GAIN'].includes(label);
}

export function toSliderValue(label: string, raw: number | undefined) {
  if (raw === undefined) return undefined;
  return usesByteScale(label) ? Math.round(raw * 100 / 255) : raw;
}

export function toCatValue(label: string, value: number) {
  return usesByteScale(label) ? Math.round(value * 255 / 100) : value;
}

export function formatControlValue(label: string, value: number): string {
  if (!Number.isFinite(value)) return '--';
  if (label === 'RF POWER') return `${value} W`;
  if (label === 'RF GAIN') return `${value}%`;
  return String(value);
}
