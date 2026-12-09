import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.set(window, '__cwDeviceCalls', []);
    const forbidden = () => { Reflect.get(window, '__cwDeviceCalls').push('device'); throw new Error('Real devices forbidden'); };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: { getPorts: async () => [], requestPort: forbidden } });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: forbidden, enumerateDevices: async () => [] } });
  });
});

test('CW uses the station identity, reacts to its update and never substitutes a default', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('webdeck.device.station.callsign', 'SP9TEST/P'));
  await page.goto('/cw');
  await page.getByRole('button', { name: 'Wstaw wywołanie SP9TEST/P', exact: true }).click();
  await expect(page.getByLabel('Wiadomość CW')).toHaveValue('CQ CQ CQ DE SP9TEST/P SP9TEST/P K');
  await page.getByLabel('Wiadomość CW').fill('');
  await page.evaluate(() => {
    localStorage.setItem('webdeck.device.station.callsign', 'N0CALL');
    window.dispatchEvent(new Event('webdeck:station-profile'));
  });
  await page.getByRole('button', { name: 'Wstaw wywołanie N0CALL', exact: true }).click();
  await expect(page.getByLabel('Wiadomość CW')).toHaveValue('CQ CQ CQ DE N0CALL N0CALL K');
  await page.getByLabel('Wiadomość CW').fill('');
  await page.evaluate(() => {
    localStorage.removeItem('webdeck.device.station.callsign');
    window.dispatchEvent(new Event('webdeck:station-profile'));
  });
  await expect(page.getByRole('button', { name: 'Wstaw wywołanie', exact: true })).toBeDisabled();
  await expect(page.getByText('Mój znak: nieustalony', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, '__cwDeviceCalls'))).toEqual([]);
});

test('CW reception controls precede empty plots on desktop and phone without opening an input', async ({ page }) => {
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/cw');
    const start = page.getByRole('button', { name: 'Rozpocznij odbiór CW', exact: true });
    await expect(start).toBeVisible();
    const startBox = await start.boundingBox();
    const waterfall = await page.getByText('Wodospad CW', { exact: true }).boundingBox();
    expect(startBox!.y).toBeGreaterThanOrEqual(0);
    expect(startBox!.y + startBox!.height).toBeLessThan(450);
    expect(startBox!.y).toBeLessThan(waterfall!.y);
    if (width === 375) expect(startBox!.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByRole('button', { name: 'Zatrzymaj odbiór CW', exact: true })).toBeDisabled();
    expect(await page.evaluate(() => Reflect.get(window, '__cwDeviceCalls'))).toEqual([]);
  }
});
