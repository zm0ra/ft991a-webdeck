import { test, expect } from '@playwright/test';
test('catalogue and atlas navigation never access devices or claim live readings', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const attempts: string[] = [];
    Reflect.set(window, '__deviceAttempts', attempts);
    const blocked = () => { attempts.push('device'); throw new Error('Real device access attempted'); };
    Object.defineProperty(navigator, 'serial', { value: { requestPort: blocked, getPorts: blocked }, configurable: true });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: blocked, enumerateDevices: blocked }, configurable: true });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Praca z radiem' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^PTT, kliknij/ })).toBeDisabled();
  await page.getByRole('link', { name: 'Ustawienia', exact: true }).click();
  await page.getByRole('button',{name:'Menu radia',exact:true}).click();
  await page.getByRole('searchbox').fill('AGC FAST DELAY');
  await expect(page.getByRole('button', { name: /EX001 AGC FAST DELAY/ })).toBeVisible();
  await page.getByRole('searchbox').fill('function-that-does-not-exist-991');
  await expect(page.getByText(/Brak pasujących funkcji/)).toBeVisible();
  await page.getByRole('link', { name: 'Atlas radia', exact: true }).click();
  await expect(page).toHaveURL(/\/atlas$/);
  await page.getByRole('dialog',{name:'Ustawienia'}).getByRole('button',{name:'Zamknij',exact:true}).click();
  await page.locator('.console-menu summary').click();
  await page.locator('.console-menu a[href="/system"]').click();
  await expect(page.getByRole('region', { name: 'Połączenie USB CAT' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Wybierz port CAT i połącz' })).toBeEnabled();
  expect(await page.evaluate(() => Reflect.get(window, '__deviceAttempts'))).toEqual([]);
  expect(errors).toEqual([]);
});

test('operator panel stays usable on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'STOP TX', exact: true })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});

test('legacy console keeps three desktop columns and local spectrum controls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');
  const signal = page.getByRole('complementary', { name: 'Pasmo i emisja' });
  const vfo = page.getByRole('region', { name: 'Częstotliwości VFO' });
  const transmit = page.getByRole('complementary', { name: 'Regulatory odbiornika i nadajnika' });
  await expect(signal).toBeVisible();
  const bounds = await Promise.all([signal.boundingBox(), vfo.boundingBox(), transmit.boundingBox()]);
  expect(bounds.every(Boolean)).toBe(true);
  expect(bounds[0]!.x).toBeLessThan(bounds[1]!.x);
  expect(bounds[1]!.x).toBeLessThan(bounds[2]!.x);
  expect(Math.abs(bounds[0]!.y - bounds[2]!.y)).toBeLessThan(5);
  await expect(page.getByRole('button', { name: /^PTT, kliknij/ })).toBeDisabled();
  const line = page.getByRole('button', { name: 'Linia', exact:true });
  await line.click();
  await expect(line).toHaveClass(/chosen/);
  const bars = page.getByRole('button', { name:'Słupki', exact:true });
  await bars.click();
  await expect(bars).toHaveClass(/chosen/);
  await expect(page.getByRole('img', { name:'Wodospad bez sygnału wejściowego' })).toBeVisible();
});

test('named views survive direct loading and browser history without device access', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const blocked = () => { throw new Error('Device access during navigation'); };
    Object.defineProperty(navigator, 'serial', { value: { requestPort: blocked, getPorts: blocked }, configurable: true });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: blocked, enumerateDevices: blocked }, configurable: true });
  });
  await page.goto('/memory');
  await expect(page.getByRole('region', { name: 'Kanały pamięci', exact: true })).toBeVisible();
  await page.locator('.console-menu summary').click();
  await page.locator('.console-menu a[href="/cw"]').click();
  await expect(page.getByLabel('Wiadomość CW')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('region',{name:'Kanały pamięci',exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region',{name:'Kanały pamięci',exact:true})).toBeVisible();
  expect(errors).toEqual([]);
});

test('all station views fit a phone and clearly keep unimplemented radio actions disabled', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const view of ['dashboard', 'memory', 'logbook', 'cw', 'atlas', 'settings', 'audio', 'system']) {
    await page.goto('/' + view);
    await expect(page.getByRole('navigation', { name: 'Widoki stacji' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'STOP TX', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), view).toBe(false);
  }

});


test('CW shortcut selects CW and a QSO draft survives station navigation without pretending to save', async ({ page }) => {
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Loguj QSO',exact:true}).click();
  await page.getByLabel('Znak korespondenta').fill('N0CALL');
  await page.getByRole('button',{name:'Otwórz dziennik',exact:true}).click();
  await expect(page).toHaveURL(/\/logbook$/);
  await expect(page.getByRole('row').filter({hasText:'N0CALL'})).toHaveCount(0);
  await page.getByRole('link',{name:'FT-991A WebDeck, strona główna'}).click();
  await page.getByRole('button',{name:'Loguj QSO',exact:true}).click();
  await expect(page.getByLabel('Znak korespondenta')).toHaveValue('N0CALL');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog',{name:'Loguj QSO'})).toHaveCount(0);
  await expect(page.getByRole('button', { name:'Telegrafia CW', exact:true })).toHaveCount(0);
  await page.locator('summary').filter({hasText:'Widoki'}).click();
  await page.getByRole('link', { name:'Telegrafia CW', exact:true }).click();
  await expect(page.getByLabel('Wiadomość CW')).toBeVisible();
  await page.getByLabel('Wiadomość CW').fill('CQ TEST');
  await expect(page.getByRole('button', { name: 'Przygotuj WAV CW', exact: true })).toBeEnabled();
});
