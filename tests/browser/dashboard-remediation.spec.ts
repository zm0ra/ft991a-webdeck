import { test, expect } from '@playwright/test';

test('dashboard hierarchy and status labels are clear without opening devices', async ({ page }) => {
  const attempts: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const calls: string[] = [];
    Reflect.set(window, '__deviceAttempts', calls);
    const blocked = () => { calls.push('device'); throw new Error('Real device access attempted'); };
    Object.defineProperty(navigator, 'serial', { value: { requestPort: blocked, getPorts: blocked }, configurable: true });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: blocked, enumerateDevices: blocked }, configurable: true });
  });
  await page.setViewportSize({ width: 1470, height: 780 });
  await page.goto('/dashboard');
  await page.locator('.content').evaluate(element => { element.scrollTop = 0; });

  const ptt = page.getByRole('button', { name: /PTT, kliknij aby nadać lub przytrzymaj/ });
  await expect(ptt).toBeVisible();
  await expect(ptt).toBeDisabled();
  await expect(page.getByText(/Przytrzymaj podczas nadawania/)).toHaveCount(0);
  const pttBounds = await ptt.boundingBox();
  expect(pttBounds).not.toBeNull();
  expect(pttBounds!.y).toBeGreaterThanOrEqual(56);
  expect(pttBounds!.y + pttBounds!.height).toBeLessThanOrEqual(780);

  await expect(page.locator('.tx-details')).toHaveCount(0);
  await expect(page.getByText('Radio zgłasza RX')).toHaveCount(0);
  await expect(page.getByText('TX OPTIONS')).toHaveCount(0);
  const af = page.getByRole('slider', { name: 'AF GAIN', exact: true });
  await expect(af).toBeVisible();
  await expect(af).toBeDisabled();
  await expect(af).toHaveAttribute('min', '0');
  await expect(af).toHaveAttribute('max', '100');
  await expect(page.getByRole('link', { name: 'Ustawienia', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'DSP audio RX', exact: true }).first().click();
  await expect(page.getByText(/0-4 kHz · RX audio WYŁĄCZONE/)).toBeVisible();

  attempts.push(...await page.evaluate(() => Reflect.get(window, '__deviceAttempts') as string[]));
  expect(attempts).toEqual([]);
  expect(errors).toEqual([]);
});

test('VSQL requires explicit CAT activation and speech presets can be selected before RX starts', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('ft991a.vsql', '{"enabled":true}'));
  await page.goto('/dashboard');
  await expect(page.getByRole('button', {name:'VSQL ON'})).toBeDisabled();
  await expect(page.getByRole('button', {name:'VSQL ON'})).toHaveAttribute('aria-pressed', 'false');
  await page.getByLabel('Próg VSQL').selectOption({label:'1 · Słabe sygnały'});
  await page.getByRole('button', {name:'DSP audio RX',exact:true}).first().click();
  await page.getByLabel('Automatyczne usuwanie pisku').check();
  await page.getByLabel('Ręczny notch').check();
  await expect(page.getByLabel('Częstotliwość notch RX')).toBeEnabled();
  const mode = page.getByLabel('Odszumianie mowy', {exact:true});
  await mode.selectOption('strong');
  await expect(mode).toHaveValue('strong');
  await page.getByRole('button', {name:'Słaby sygnał',exact:true}).click();
  await expect(mode).toHaveValue('normal');
  await expect(page.getByLabel('Wzmocnienie audio RX')).toHaveValue('150');
});

test('RX band boundaries stay aligned, reachable, and within the panel', async ({ page }) => {
  await page.addInitScript(() => {
    const blocked = () => { throw new Error('Real device access attempted'); };
    Object.defineProperty(navigator, 'serial', { value: { requestPort: blocked, getPorts: blocked }, configurable: true });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: blocked, enumerateDevices: blocked }, configurable: true });
  });
  await page.goto('/dashboard');

  await page.getByRole('button', { name: 'DSP audio RX', exact: true }).first().click();
  const card = page.locator('.scope-card');
  const plot = page.locator('.spectrum');
  const controls = page.locator('.band-controls');
  for (const width of [1440, 768, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const cardBox = await card.boundingBox();
    const controlsBox = await controls.boundingBox();
    const plotBox = await plot.boundingBox();
    const lowBox = await page.getByRole('slider', { name: 'Lewa granica pasma RX' }).boundingBox();
    const highBox = await page.getByRole('slider', { name: 'Prawa granica pasma RX' }).boundingBox();
    const endTick = await page.locator('.hz .axis-end').boundingBox();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(controlsBox!.x).toBeGreaterThanOrEqual(cardBox!.x);
    expect(controlsBox!.x + controlsBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
    expect(lowBox!.width).toBeGreaterThanOrEqual(44);
    expect(highBox!.width).toBeGreaterThanOrEqual(44);
    expect(Math.abs(lowBox!.x + lowBox!.width / 2 - (plotBox!.x + plotBox!.width * 0.075))).toBeLessThan(1);
    expect(endTick!.x + endTick!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
    expect(await page.locator('.high-handle').evaluate(element => getComputedStyle(element, '::before').borderLeftColor)).toBe('rgb(45, 212, 191)');
  }

  await page.setViewportSize({ width: 768, height: 900 });
  const low = page.getByLabel('Dolna granica pasma RX');
  const high = page.getByLabel('Górna granica pasma RX');
  await low.fill('1000');
  await high.fill('2000');
  await high.press('Enter');
  await expect(page.getByRole('slider', { name: 'Prawa granica pasma RX' })).toHaveAttribute('aria-valuenow', '2000');
  const plotBox = await plot.boundingBox();
  const lowX = plotBox!.x + plotBox!.width * 0.25;
  const middleY = plotBox!.y + plotBox!.height / 2;
  await page.mouse.move(lowX + 20, middleY);
  await page.mouse.down();
  await page.mouse.move(lowX + 21, middleY);
  await page.mouse.up();
  const edgeDragLow = Number(await low.inputValue());
  expect(edgeDragLow).toBeGreaterThan(1000);
  expect(edgeDragLow).toBeLessThan(1010);
  await expect(high).toHaveValue('2000');

  await low.fill('300');
  await high.fill('3980');
  await high.press('Enter');
  await expect(page.getByRole('slider', { name: 'Prawa granica pasma RX' })).toHaveAttribute('aria-valuenow', '3980');
  const edgePlotBox = await plot.boundingBox();
  const edgeHandleBox = await page.locator('.high-handle').boundingBox();
  const edgeMiddleY = edgePlotBox!.y + edgePlotBox!.height / 2;
  const edgeStartX = edgeHandleBox!.x + edgeHandleBox!.width - 2;
  const edgeTarget = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className, { x: edgeStartX, y: edgeMiddleY });
  expect(String(edgeTarget)).toContain('high-handle');
  await page.mouse.move(edgeStartX, edgeMiddleY);
  await page.mouse.down();
  await page.mouse.move(edgePlotBox!.x + edgePlotBox!.width + 22, edgeMiddleY, { steps: 4 });
  await page.mouse.up();
  await expect(high).toHaveValue('4000');

  await low.fill('1000');
  await high.fill('1080');
  await high.press('Enter');
  await expect(page.getByRole('slider', { name: 'Lewa granica pasma RX' })).toHaveAttribute('aria-valuenow', '1000');
  await expect(page.getByRole('slider', { name: 'Prawa granica pasma RX' })).toHaveAttribute('aria-valuenow', '1080');
  const narrowPlotBox = await plot.boundingBox();
  const narrowLowX = narrowPlotBox!.x + narrowPlotBox!.width * 0.25;
  await page.mouse.move(narrowLowX, middleY);
  await page.mouse.down();
  await page.mouse.move(narrowLowX - 20, middleY, { steps: 4 });
  await page.mouse.up();
  await expect(low).not.toHaveValue('1000');
  await expect(high).toHaveValue('1080');

  await high.fill('');
  await high.pressSequentially('2400');
  await high.press('Enter');
  await expect(high).toHaveValue('2400');
  await expect(page.getByRole('slider', { name: 'Prawa granica pasma RX' })).toHaveAttribute('aria-valuenow', '2400');

  const lowHandle = page.getByRole('slider', { name: 'Lewa granica pasma RX' });
  const lowBeforeKey = Number(await lowHandle.getAttribute('aria-valuenow'));
  await lowHandle.press('ArrowRight');
  await expect(lowHandle).toHaveAttribute('aria-valuenow', String(lowBeforeKey + 10));
  await expect(page.getByText('WŁASNE PASMO')).toBeVisible();
  await page.getByRole('button', { name: 'WATERFALL', exact: true }).click();
  await expect(page.locator('.band-handle')).toHaveCount(0);
  await expect(page.locator('.selection-hint')).toContainText('Ustaw zakres w polach');
});

test('radio help explains a disabled preamp on hover and a filter on focus', async ({page}) => {
  await page.goto('/dashboard');
  const amp = page.getByRole('button', {name:/^AMP2(?: |$)/});
  await expect(amp).toBeDisabled();
  await amp.hover();
  await expect(page.getByRole('tooltip')).toContainText('większe wzmocnienie');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await page.getByRole('button',{name:'Filtry radia',exact:true}).click();
  await page.getByRole('button',{name:/CONTOUR Barwa mowy/}).focus();
  await expect(page.getByRole('tooltip')).toContainText('przesuwaj środek');
});
