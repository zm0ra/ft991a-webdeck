import { test, expect } from '@playwright/test';

// All device routes are inert; this suite only exercises help and settings navigation.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.set(window, '__auditDeviceCalls', []);
    const block = (name: string) => () => {
      (Reflect.get(window, '__auditDeviceCalls') as string[]).push(name);
      throw new Error('Device call during settings navigation: ' + name);
    };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {
      getPorts: async () => [], requestPort: block('serial.requestPort')
    }});
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: block('media.getUserMedia'), enumerateDevices: async () => [],
      addEventListener() {}, removeEventListener() {}
    }});
  });
});

test('atlas is read-only and its menu target survives route changes', async ({ page }) => {
  await page.goto('/atlas');
  const dialog = page.getByRole('dialog', { name: 'Ustawienia', exact: true });
  await expect(dialog.getByRole('heading', { name: 'Poznaj FT-991A', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Zapisz EX', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Odczytaj z radia', exact: true })).toHaveCount(0);
  await dialog.getByRole('link', { name: 'Otwórz EX001 w Menu radia' }).click();
  await expect(page).toHaveURL(/settings\?section=Radio%20Menu&ex=EX001/);
  await expect(page.getByRole('searchbox', { name: 'Szukaj w menu radia' })).toHaveValue('EX001');
  await page.goto('/atlas');
  await dialog.getByRole('button', { name: 'Koder tonów', exact: true }).click();
  await expect(page).toHaveURL(/settings\?section=Encoder/);
  await expect(dialog.getByText('Zapis od razu:', { exact: false })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Koder tonów', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => Reflect.get(window, '__auditDeviceCalls'))).toEqual([]);
});

test('system tools open the implemented backup and diagnostics state their scope', async ({ page }) => {
  await page.goto('/system');
  await expect(page.getByRole('button', { name: 'Uruchom ponownie agenta' })).toHaveCount(0);
  await expect(page.getByText('To liczniki ramek, nie historia poleceń.', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: 'Kopia i przywracanie ustawień' }).click();
  await expect(page.getByRole('button', { name: 'Pobierz kopię menu EX' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Ustawienia' }).getByRole('button', { name: 'Kopia zapasowa', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => Reflect.get(window, '__auditDeviceCalls'))).toEqual([]);
});

test('phone settings keep section and CAT controls usable', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 844 });
  await page.goto('/settings');
  for (const locator of [page.getByLabel('Sekcja ustawień'), page.getByLabel('Prędkość CAT', { exact: true }), page.getByRole('button', { name: 'Wybierz port CAT i połącz' })]) {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await page.getByLabel('Sekcja ustawień').selectOption('Date/Time');
  await expect(page.locator('.ds-card-title').filter({ hasText: /^Stanowisko i czas$/ })).toBeVisible();
  const field = page.getByLabel('Znak wywoławczy');
  expect(await field.evaluate(e => Number.parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
});
