import { expect, it } from 'vitest';
import { radioFunctions } from '../../src/lib/radio/catalog';
import { frontHeight, frontParts, frontWidth } from '../../src/lib/ui/atlas-front';

it('maps every front-panel control to a hotspot inside the schematic', () => {
  const panel = radioFunctions.filter(row => row.kind === 'physical' && row.location.scope === 'front');
  expect(Object.keys(frontParts).filter(id => id.startsWith('FP')).sort()).toEqual(panel.map(row => row.id).sort());
  expect(panel).toHaveLength(25);
  for (const { x, y, w, h } of Object.values(frontParts)) {
    expect(x - w / 2).toBeGreaterThanOrEqual(0);
    expect(y - h / 2).toBeGreaterThanOrEqual(0);
    expect(x + w / 2).toBeLessThanOrEqual(frontWidth);
    expect(y + h / 2).toBeLessThanOrEqual(frontHeight);
  }
});

it('links every radio menu entry to the schematic MENU control', () => {
  const menu = radioFunctions.filter(row => row.kind === 'menu');
  expect(menu).toHaveLength(153);
  expect(menu.every(row => row.location.hotspot_reference === 'FP06')).toBe(true);
  expect(frontParts.FP06.label).toBe('MENU / SETUP');
});
