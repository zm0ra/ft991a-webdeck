import { expect, test } from '@playwright/test';

test('meter calibration validates, persists, and resets without accessing devices', async ({ page }) => {
  await page.addInitScript(() => {
    const blocked = () => { throw new Error('Device access attempted'); };
    Object.defineProperty(navigator, 'serial', { value: { requestPort: blocked, getPorts: blocked } });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: blocked, enumerateDevices: blocked } });
  });
  await page.goto('/settings?section=Calibration');
  const points = page.getByLabel('Punkty kalibracji');
  const save = page.getByRole('button', { name: 'Zapisz punkty' });
  await points.fill('0 8\n255 0');
  await save.click();
  await expect(page.getByText('Sprawdź zakresy', { exact: false })).toBeVisible();
  await points.fill('0 0\n255 9');
  await save.click();
  await expect(page.getByText('Zapisano punkty kalibracji.')).toBeVisible();
  await page.reload();
  await expect(points).toHaveValue('0 0\n255 9');
  await page.getByRole('button', { name: 'Przywróć domyślną' }).click();
  await expect(points).toHaveValue('');
});
