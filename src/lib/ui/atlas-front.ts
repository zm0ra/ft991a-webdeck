export const frontWidth = 1000;
export const frontHeight = 340;

// Schematic viewBox coordinates, ordered by catalogue reference.
export const frontParts = {
  FP01: { x: 52, y: 82, w: 56, h: 30, kind: 'key', label: 'ON/OFF' },
  FP02: { x: 52, y: 145, w: 29, h: 29, kind: 'jack', label: 'KEY' },
  FP03: { x: 52, y: 205, w: 29, h: 29, kind: 'jack', label: 'PHONES' },
  FP04: { x: 52, y: 270, w: 36, h: 26, kind: 'jack', label: 'MIC' },
  FP05: { x: 480, y: 89, w: 62, h: 32, kind: 'key', label: 'F / M-LIST' },
  FP06: { x: 480, y: 135, w: 62, h: 32, kind: 'key', label: 'MENU / SETUP' },
  FP07: { x: 480, y: 181, w: 62, h: 32, kind: 'key', label: 'BAND' },
  FP08: { x: 480, y: 227, w: 62, h: 32, kind: 'key', label: 'MODE' },
  FP09: { x: 480, y: 287, w: 48, h: 48, kind: 'knob', label: 'MULTI' },
  FP10: { x: 555, y: 94, w: 56, h: 26, kind: 'key', label: 'A=B' },
  FP11: { x: 618, y: 94, w: 56, h: 26, kind: 'key', label: 'A/B' },
  FP12: { x: 555, y: 140, w: 56, h: 26, kind: 'key', label: 'RCL/STO' },
  FP13: { x: 555, y: 182, w: 56, h: 26, kind: 'key', label: 'TUNE' },
  FP14: { x: 555, y: 224, w: 56, h: 26, kind: 'key', label: 'C.S' },
  FP15: { x: 555, y: 266, w: 56, h: 26, kind: 'key', label: 'TXW' },
  FP16: { x: 704, y: 218, w: 172, h: 172, kind: 'knob', label: '' },
  FP17: { x: 791, y: 94, w: 56, h: 26, kind: 'key', label: 'FAST' },
  FP18: { x: 854, y: 94, w: 56, h: 26, kind: 'key', label: 'LOCK' },
  FP19: { x: 854, y: 140, w: 56, h: 26, kind: 'key', label: 'CLAR' },
  FP20: { x: 854, y: 182, w: 56, h: 26, kind: 'key', label: 'V/M' },
  FP21: { x: 854, y: 224, w: 56, h: 26, kind: 'key', label: 'A▶M' },
  FP22: { x: 854, y: 266, w: 56, h: 26, kind: 'key', label: 'SPLIT' },
  FP23: { x: 940, y: 85, w: 52, h: 52, kind: 'knob', label: 'CLAR/VFO-B' },
  FP24: { x: 940, y: 177, w: 52, h: 52, kind: 'knob', label: 'RF GAIN' },
  FP25: { x: 940, y: 269, w: 52, h: 52, kind: 'knob', label: 'AF GAIN' },
  LCD: { x: 267, y: 175, w: 344, h: 230, kind: 'screen', label: '' },
  LED: { x: 704, y: 56, w: 328, h: 24, kind: 'led', label: '' }
} as const;
