export function clampLevel(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function dragLevel(startValue: number, startY: number, currentY: number, min: number, max: number): number {
  return clampLevel(startValue + Math.round((startY - currentY) / 3), min, max);
}

export function finishLevelDrag(startValue: number, finalValue: number, canceled: boolean): number | undefined {
  return canceled || finalValue === startValue ? undefined : finalValue;
}

export function parseLevelValue(raw: string, min: number, max: number): number | undefined {
  if (!/^-?[0-9]+$/.test(raw)) return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}
