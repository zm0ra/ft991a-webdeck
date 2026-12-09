import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const calls: string[] = [];
    Reflect.set(window, '__atlasDeviceCalls', calls);
    const block = (name: string) => () => { calls.push(name); throw new Error('Atlas must stay read-only: ' + name); };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: { getPorts: block('serial.getPorts'), requestPort: block('serial.requestPort') } });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: block('media.getUserMedia'), enumerateDevices: block('media.enumerateDevices'), addEventListener() {}, removeEventListener() {} } });
  });
});

test('schematic hotspot selects its semantic function and links to the matching menu entry without device I/O', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/atlas');
  const dialog = page.getByRole('dialog', { name: 'Ustawienia', exact: true });
  await expect(dialog.getByRole('heading', { name: 'Poznaj FT-991A', exact: true })).toBeVisible();

  const atlas = dialog.getByRole('region', { name: 'Atlas fizycznego FT-991A' });
  await expect(atlas.getByText('Przedni panel FT-991A · schemat orientacyjny')).toBeVisible();
  await expect(atlas.getByRole('list', { name: 'Elementy przedniego panelu' }).getByRole('button')).toHaveCount(27);
  await dialog.getByText('Symulator ekranu i diod', { exact: true }).click();
  await expect(dialog.getByText('Symulacja na schemacie', { exact: true })).toBeVisible();
  await expect(dialog.locator('img[src*="/radio-atlas/"]')).toHaveCount(0);

  const menuHotspot = dialog.getByRole('button', { name: 'Pokaż opis: MENU(SETUP)' });
  await expect(menuHotspot).toHaveClass(/selected/);
  await menuHotspot.click();
  await expect(dialog.getByRole('region', { name: 'Atlas fizycznego FT-991A' }).getByRole('heading', { name: 'MENU(SETUP)', exact: true })).toBeVisible();
  await expect(dialog.locator('.function-panel').getByRole('heading', { name: 'MENU(SETUP)', exact: true })).toBeVisible();
  await expect(dialog.locator('.function-panel').getByText('FP06', { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Atlas jest pomocą tylko do odczytu/)).toBeVisible();

  await dialog.getByRole('searchbox', { name: 'Wyszukaj' }).fill('EX001');
  await dialog.getByRole('button', { name: /EX001 AGC FAST DELAY/ }).click();
  await expect(dialog.getByRole('heading', { name: 'AGC FAST DELAY', exact: true })).toBeVisible();
  await dialog.getByRole('link', { name: 'Otwórz EX001 w Menu radia' }).click();
  await expect(page).toHaveURL(/settings\?section=Radio%20Menu&ex=EX001/);
  await expect(page.getByRole('searchbox', { name: 'Szukaj w menu radia' })).toHaveValue('EX001');

  expect(await page.evaluate(() => Reflect.get(window, '__atlasDeviceCalls'))).toEqual([]);
  expect(errors).toEqual([]);
});

test('all 58 physical entries select their own catalogue record without opening devices', async ({ page }) => {
  await page.goto('/atlas');
  const dialog = page.getByRole('dialog', { name: 'Ustawienia', exact: true });
  const atlas = dialog.getByRole('region', { name: 'Atlas fizycznego FT-991A' });
  const picker = atlas.getByRole('combobox');
  const entries = await picker.evaluate(select =>
    Array.from((select as HTMLSelectElement).options)
      .filter(option => !option.disabled && option.value)
      .map(option => ({ value: option.value, label: option.textContent ?? '' }))
  );
  expect(entries).toHaveLength(58);
  for (const entry of entries) {
    const record = entry.label.match(/\((FP\d+)\)$/)?.[1];
    expect(record, entry.label).toBeTruthy();
    await picker.selectOption(entry.value);
    await expect(atlas.locator('.selection')).toContainText(record!);
    await expect(dialog.locator('.function-panel')).toContainText(record!);
  }
  expect(await page.evaluate(() => Reflect.get(window, '__atlasDeviceCalls'))).toEqual([]);
});

test('rear schematic markers and legend select the same catalogue records', async ({ page }) => {
  await page.goto('/atlas');
  const atlas = page.getByRole('region', { name: 'Atlas fizycznego FT-991A' });
  await atlas.getByRole('button', { name: 'Tył', exact: true }).click();
  const legend = atlas.getByRole('list', { name: 'Elementy tylnego panelu' });
  await expect(legend.getByRole('button')).toHaveCount(11);
  const marker = atlas.getByRole('button', { name: 'Pokaż opis: USB', exact: true });
  const usb = legend.getByRole('button', { name: /USB/ });
  await usb.focus();
  await expect(marker).toHaveClass(/lit/);
  await usb.press('Enter');
  await expect(marker).toHaveAttribute('aria-pressed', 'true');
  await expect(atlas.locator('.selection')).toContainText('FP32');
  await atlas.getByRole('button', { name: 'Pokaż opis: GPS/CAT', exact: true }).click();
  await expect(legend.getByRole('button', { name: /GPS\/CAT/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(atlas.locator('.selection')).toContainText('FP30');
  expect(await page.evaluate(() => Reflect.get(window, '__atlasDeviceCalls'))).toEqual([]);
});
