import { expect, test } from '@playwright/test';

test('SWR chart imports paired measurements and retains separate densities after reload', async ({ page }) => {
  await page.goto('/swr');
  await expect(page.getByRole('heading', { name: 'Mapa SWR', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zmierz pasmo' })).toBeDisabled();
  for (const density of ['coarse', 'fine']) {
    await page.getByLabel('Importuj mapę JSON').setInputFiles({
      name: `${density}.json`,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        band: '20 m', density, tuneHz: 14175000, createdAt: Date.now(),
        points: [
          { hz: 14000000, off: 1.5, on: 1.2 }, { hz: 14175000, off: 3, on: 1.5 },
          { hz: 14350000, off: null, on: 2.5 }
        ]
      }))
    });
    await expect(page.getByText('Zapisano mapę w historii.', { exact: true })).toBeVisible();
  }
  await expect(page.locator('svg linearGradient stop')).not.toHaveCount(0);
  await expect(page.locator('svg .result-line')).toHaveCount(3);
  await expect(page.locator('svg .result-line[stroke-dasharray="12 10"]')).toHaveCount(2);
  await expect(page.locator('svg .result-line[stroke-dasharray="12 10"]').nth(0)).toHaveAttribute('stroke-dashoffset', /^(?:0|-0)$/);
  await expect(page.locator('svg .result-line[stroke-dasharray="12 10"]').nth(1)).not.toHaveAttribute('stroke-dashoffset', '0');
  await expect(page.locator('svg .result-line').first()).toHaveAttribute('d', /^M 60 226\.5 C /);
  await expect(page.locator('svg .power-result')).toHaveCount(0);
  await expect(page.getByRole('slider', { name: 'Punkt pomiarowy' })).toHaveAttribute('aria-valuetext', /ATU OFF 1.50, ATU ON 1.20/);
  await page.reload();
  await expect(page.getByRole('button', { name: '20 m · Zgrubny', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '20 m · Dokładny', exact: true })).toBeVisible();
});
