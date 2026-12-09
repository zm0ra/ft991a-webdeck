import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function fakeRadio(page: import('@playwright/test').Page, followVfoMode=false) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:()=>{throw Error('Real media forbidden');},enumerateDevices:async()=>[],addEventListener(){},removeEventListener(){}}});
  });
  const source = await readFile(new URL('./cat-configuration.spec.ts', import.meta.url), 'utf8');
  const fixture = source.slice(source.indexOf('async function installRadio('),source.indexOf("test('header connects"));
  const install = new Function(ts.transpileModule(fixture,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText+';return installRadio;')();
  await install(page, {grantPort:true,followVfoMode});
}

test('ordinary controls keep Space while deliberate PTT still starts and stops',async({page})=>{
  await fakeRadio(page);
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(page.getByRole('button',{name:'Rozłącz',exact:true})).toBeEnabled();
  await page.getByRole('link',{name:'Ustawienia',exact:true}).click();
  await page.getByRole('dialog',{name:'Ustawienia',exact:true}).waitFor();
  await page.getByRole('navigation',{name:'Sekcje ustawień'}).getByRole('button',{name:'Audio',exact:true}).click();
  await page.getByLabel('Źródło mikrofonu PTT',{exact:true}).selectOption('mic');
  await page.getByRole('button',{name:'Zamknij',exact:true}).click();
  const edit = page.getByRole('button',{name:'Edytuj B',exact:true});
  await edit.focus();await page.keyboard.press('Space');
  await expect(edit).toHaveClass(/chosen/);
  expect(await page.evaluate(()=>Reflect.get(window,'__catWire').includes('TX1;'))).toBe(false);
  for(const key of ['Control+Space','Alt+Space','Shift+Space','Meta+Space']) {
    await page.locator('#main-content').focus();await page.keyboard.press(key);
  }
  expect(await page.evaluate(()=>Reflect.get(window,'__catWire').includes('TX1;'))).toBe(false);
  await expect(page.getByText('Mikrofon: radio',{exact:true})).toBeVisible();
  await page.locator('#main-content').focus();await page.keyboard.press('Space');
  await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'__catWire').includes('TX1;'))).toBe(true);
  await page.getByRole('button',{name:'STOP TX',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'__catWire').includes('TX0;'))).toBe(true);
  await expect(page.locator('button.ptt')).toHaveText('PTT');
  await expect(page.locator('button.ptt')).toBeEnabled();
  await page.setViewportSize({width:375,height:844});
  const readyPtt=await page.locator('button.ptt').boundingBox();
  expect(readyPtt!.y+readyPtt!.height).toBeLessThanOrEqual((await page.locator('.console-footer').boundingBox())!.y);
  await page.screenshot({path:'output/playwright/repair-2026-12-04/full-connected-375.png'});
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button',{name:'Filtry radia',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Filtry odbiornika FT-991A'});
  await expect(dialog.getByRole('button',{name:'STOP TX',exact:true})).toBeVisible();
  const before=await page.evaluate(()=>Reflect.get(window,'__catWire').filter((s:string)=>s==='TX0;').length);
  await dialog.getByRole('button',{name:'STOP TX',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'__catWire').filter((s:string)=>s==='TX0;').length)).toBeGreaterThan(before);
});

test('phone and tablet separate VFO, PTT and meters without shrinking controls',async({page})=>{
  await fakeRadio(page);
  for(const width of [768,375]) {
    await page.setViewportSize({width,height:width===375?844:900});await page.goto('/dashboard');
    const vfo=await page.locator('.vfo-card').boundingBox();
    const ptt=await page.locator('button.ptt').boundingBox();
    const meter=await page.locator('.meter-panel').boundingBox();
    const bank=await page.locator('.meter-bank').boundingBox();
    expect(vfo!.y+vfo!.height).toBeLessThanOrEqual(ptt!.y);
    if(width===375) expect(ptt!.y+ptt!.height).toBeLessThanOrEqual(meter!.y);
    expect(bank!.y+bank!.height).toBeLessThanOrEqual(meter!.y+meter!.height+1);
    expect(await page.locator('.desk-right').evaluate(e=>getComputedStyle(e).zoom)).toBe('1');
    if(width===375) {
      expect(ptt!.y+ptt!.height).toBeLessThan(844);
      expect(await page.getByRole('button',{name:'Filtry radia',exact:true}).evaluate(e=>e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.getByRole('button',{name:'STOP TX',exact:true})).toHaveText('STOP TX');
    await expect(page.getByRole('button',{name:'60m',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'12m',exact:true})).toBeVisible();
  }
});

test('desktop operators see the entire USB and CW desks above the footer', async ({page}, testInfo) => {
  await fakeRadio(page, true);
  await page.setViewportSize({width:1470,height:830});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.vfo-dials').first()).toBeVisible();
  await expect(page.getByRole('button',{name:'CW-U',exact:true})).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  async function checkLayout(selectors:string) {
    const failures = await page.locator(selectors).evaluateAll(elements => {
      const top = document.querySelector('.console-bar')!.getBoundingClientRect().bottom;
      const bottom = document.querySelector('.console-footer')!.getBoundingClientRect().top;
      return elements.flatMap(element => {
        const rect = element.getBoundingClientRect();
        if (!element.checkVisibility() || !rect.width || !rect.height) return [];
        const clipped = rect.top < top - 1 || rect.bottom > bottom + 1 ||
          rect.left < -1 || rect.right > innerWidth + 1;
        let obscured = false;
        if(element.matches('button,input,textarea,select,canvas')) {
          for(let parent=element.parentElement;parent;parent=parent.parentElement) {
            const style=getComputedStyle(parent), frame=parent.getBoundingClientRect();
            if(/hidden|auto|scroll|clip/.test(style.overflowY) && (rect.top<frame.top-2 || rect.bottom>frame.bottom+2)) obscured=true;
          }
        }
        return clipped || obscured ? [element.tagName+' '+element.className+' '+Math.round(rect.top)+'..'+Math.round(rect.bottom)] : [];
      });
    });
    expect.soft(failures).toEqual([]);
    const documentFits = await page.evaluate(() => {
      const root=document.scrollingElement!;
      const footer=document.querySelector('.console-footer')!.getBoundingClientRect();
      return root.scrollHeight <= innerHeight+1 && root.scrollWidth <= innerWidth+1 &&
        root.scrollTop === 0 && footer.bottom <= innerHeight+1;
    });
    expect.soft(documentFits).toBe(true);
    const scrollable = await page.locator('#main-content,.console-desk,.desk-center,.desk-rail,.cw-workspace').evaluateAll(elements =>
      elements.filter(e => e.checkVisibility() && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight+1)
        .map(e => e.className+' '+e.scrollHeight+'/'+e.clientHeight));
    expect.soft(scrollable).toEqual([]);
  }
  async function tuneVfo(fraction: number) {
    const slider = page.getByRole('slider', {name:'Strojenie paskiem VFO A', exact:true});
    await expect(slider).toBeEnabled();
    const before = await slider.inputValue();
    const box = (await slider.boundingBox())!;
    await slider.click({position:{x:box.width*fraction,y:box.height/2}});
    await expect(slider).not.toHaveValue(before);
    await expect(slider).toBeEnabled();
    const hz = await slider.inputValue();
    await expect(page.getByRole('button',{name:`VFO A: ${hz} Hz, edytuj`})).toBeVisible();
  }
  async function checkMeterHistory() {
    const history = page.getByRole('button', {name:'Historia S-metru RX'});
    const separated = await history.evaluate(button => {
      const reading = button.parentElement!.querySelector('output')!.getBoundingClientRect();
      return button.getBoundingClientRect().left >= reading.right;
    });
    expect.soft(separated).toBe(true);
    await history.click();
    const dialog = page.getByRole('dialog',{name:'Historia S-metru RX'});
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button',{name:'Zamknij historię S-metru'}).click();
    await expect(dialog).not.toBeVisible();
  }
  async function checkDigits() {
    const errors = await page.locator('.vfo-dials').evaluateAll(dials => dials.flatMap(dial => {
      const trigger = dial.querySelector('button.frequency-trigger')!;
      const walker = document.createTreeWalker(trigger, NodeFilter.SHOW_TEXT);
      const centers:number[] = [];
      while(walker.nextNode()){
        const node = walker.currentNode;
        for (const [i,c] of [...(node.textContent || '')].entries()) {
          if (!/\d/.test(c)) continue;
          const range = document.createRange();
          range.setStart(node,i); range.setEnd(node,i+1);
          const rect = range.getBoundingClientRect();
          centers.push(rect.left+rect.width/2);
        }
      }
      const arrows = [...dial.querySelectorAll('.digit-arrow')];
      if(centers.length!==9 || arrows.length!==18) return [Infinity];
      return arrows.map((el,i) => {
        const rect=el.getBoundingClientRect();
        return Math.abs(rect.left+rect.width/2-centers[i%9]);
      });
    }));
    expect(errors).toHaveLength(36);
    expect(Math.max(...errors)).toBeLessThan(2);
  }
  for(const size of [{width:1470,height:830},{width:1366,height:768}]){
    await page.setViewportSize(size);
    await expect(page.locator('.desk-right button.ptt')).toBeVisible();
    await expect(page.locator('.operator-state')).toHaveCount(0);
    await expect(page.locator('.console-bar button[aria-label*="odsłuch" i]')).toHaveCount(1);
    await checkDigits();
    await tuneVfo(size.width === 1366 ? .42 : .60);
    await checkMeterHistory();
    const scales = await page.locator('.dash-vfo-readout .vfo-scale').evaluateAll(elements => elements.map(scale => {
      const strip = scale.querySelector('.segments')!.getBoundingClientRect();
      const marker = scale.querySelector('.marker')!.getBoundingClientRect();
      const input = scale.querySelector('input')!.getBoundingClientRect();
      const middle = strip.top + strip.height/2;
      return marker.top <= middle && marker.bottom >= middle && input.top <= middle && input.bottom >= middle;
    }));
    expect.soft(scales).toEqual([true,true]);
    await page.mouse.move(1,1);
    await page.screenshot({path:testInfo.outputPath('usb-'+size.width+'.png')});
    await checkLayout('.desk-rail > section,.desk-center > section,.scope-quads > *, .desk-rail button, .desk-center .plot-card');
  }
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  await expect(page.getByRole('region',{name:'Stanowisko CW'})).toBeVisible();
  for (const size of [{width:1366,height:768},{width:1470,height:830}]) {
    await page.setViewportSize(size);
    await tuneVfo(size.width === 1366 ? .28 : .52);
    await checkMeterHistory();
    const trace = await page.locator('.cw-desk .cw-trace .screen').boundingBox();
    expect.soft(trace?.height).toBeGreaterThanOrEqual(90);
    await page.mouse.move(1,1);
    await page.screenshot({path:testInfo.outputPath('dashboard-cwu-'+size.width+'.png')});
    await checkLayout('.desk-rail > section,.desk-center > section,.cw-desk > *, .mode-workspace input,.mode-workspace textarea,.mode-workspace button');
  }
  await page.locator('.console-menu summary').click();
  await page.locator('.console-menu a[href="/cw"]').click();
  await expect(page.locator('.cw-workspace')).toBeVisible();
  for (const size of [{width:1470,height:830},{width:1366,height:768}]) {
    await page.setViewportSize(size);
    await page.mouse.move(1,1);
    await page.screenshot({path:testInfo.outputPath('cw-'+size.width+'.png')});
    await checkLayout('.cw-workspace, .cw-workspace button,.cw-workspace textarea,.cw-workspace input,.cw-workspace canvas,.cw-workspace select');
  }
  expect(await page.evaluate(()=>window.__catWire.filter(command=>/^TX[12];$/.test(command)))).toEqual([]);
});

test('dashboard and filter tools follow every confirmed radio mode', async ({page}) => {
  test.setTimeout(90000);
  await fakeRadio(page,true);
  await page.goto('/dashboard');
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  await expect(page.getByRole('slider',{name:'PROC LEVEL'})).toHaveCount(0);
  await button('Połącz radio').click();
  for (const mode of ['USB','AM','FM','CW-U','DATA-FM','FM-N','RTTY-U','C4FM','LSB','AM-N','CW-L','RTTY-L','DATA-L','DATA-U']) {
    await button(mode).click();
    await expect(button(mode)).toHaveAttribute('aria-pressed','true');
    const ssb = ['USB','LSB'].includes(mode);
    const adjustable = ssb || /^(CW|RTTY|DATA)-[UL]$/.test(mode);
    const notch = adjustable || ['AM','AM-N'].includes(mode);
    await expect(page.getByRole('slider',{name:'PROC LEVEL',exact:true})).toHaveCount(Number(ssb));
    await expect(page.getByRole('slider',{name:'IF-SHIFT',exact:true})).toHaveCount(Number(adjustable));
    await expect(page.getByRole('slider',{name:'NOTCH HZ',exact:true})).toHaveCount(Number(notch));
    await expect(button('SIMPLEX')).toHaveCount(Number(mode==='FM'));
    await expect(page.getByLabel('Tryb tonu',{exact:true})).toHaveCount(Number(['FM','FM-N'].includes(mode)));
    for (const control of [/^RIT /,/^XIT /]) await expect(page.getByRole('button',{name:control})).toBeVisible();
    await button('Filtry radia').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('WIDTH',{exact:true})).toHaveCount(Number(adjustable));
    await expect(dialog.getByRole('button',{name:/^IF SHIFT /})).toHaveCount(Number(adjustable));
    await expect(dialog.getByRole('button',{name:/^NOTCH /})).toHaveCount(Number(notch));
    if (adjustable) await dialog.getByRole('button',{name:/^IF SHIFT /}).click();
    await expect(dialog.getByRole('slider',{name:'Przesunięcie IF'})).toHaveCount(Number(adjustable));
    await button('Zamknij').click();
  }
});

test('dashboard retains receiver settings across CW and USB',async({page})=>{
  await fakeRadio(page,true);
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  for (const mode of ['CW-U','USB','CW-L','DATA-U']) {
    await page.getByRole('button',{name:mode,exact:true}).click();
    await expect(page.getByRole('button',{name:mode,exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(page.getByLabel('Próg VSQL')).toBeVisible();
    const cw = mode.startsWith('CW-');
    await expect(page.getByRole('slider',{name:'SPEED',exact:true})).toHaveCount(cw ? 1 : 0);
    await expect(page.getByRole('region',{name:'Stanowisko CW'})).toHaveCount(cw ? 1 : 0);
    const dnr = page.getByRole('slider',{name:'Algorytm DNR'});
    await dnr.hover();
    await expect(page.getByRole('tooltip')).toContainText('algorytm redukcji szumu');
    await page.getByRole('button',{name:'Filtry radia',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Funkcje CW'})).toHaveCount(cw ? 1 : 0);
    await expect(page.getByRole('button',{name:'ZIN',exact:true})).toHaveCount(cw ? 1 : 0);
    await page.getByRole('button',{name:'Zamknij',exact:true}).click();
  }
});

test('amber CW panels and activity table use console surfaces', async ({ page }) => {
  await fakeRadio(page, true);
  await page.goto('/settings?section=Theme');
  await page.getByRole('button', { name: 'Bursztynowy', exact: true }).click();
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  for (const selector of ['.cw-mini', '.activity']) {
    const panel = page.locator(selector).first();
    await expect(panel).toBeVisible();
    expect(await panel.evaluate(el => {
      const probe = document.createElement('span');
      probe.style.backgroundColor = 'var(--bg-panel)';
      el.append(probe);
      const matches = getComputedStyle(el).backgroundColor === getComputedStyle(probe).backgroundColor;
      probe.remove();
      return matches;
    })).toBe(true);
  }
});

test('disconnected dashboard fits above the footer', async ({page}) => {
  await page.goto('/dashboard');
  for (const [width,height] of [[1366,768],[1470,830]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.locator('.desk-center,.desk-rail,.console-desk,#main-content').evaluateAll(nodes =>
      nodes.filter(node => node.scrollHeight > node.clientHeight + 1).map(node => node.className));
    expect(overflow).toEqual([]);
    const panels = page.locator('.desk-rail > section,.desk-center > section,.scope-quads > section');
    const footer = await page.locator('.console-footer').boundingBox();
    expect(await panels.evaluateAll((nodes,bottom) => nodes.every(node =>
      node.getBoundingClientRect().bottom <= bottom+1),footer!.y)).toBe(true);
  }
});

test('theme controls preserve instrument zones and band colors', async ({page}) => {
  await fakeRadio(page, true);
  await page.goto('/settings?section=Theme');
  await page.getByRole('button', {name:'Błękitny', exact:true}).click();
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  const frequency = page.locator('.frequency.reading-live').first();
  await expect(frequency).toBeVisible();
  const ink = await frequency.evaluate(el => getComputedStyle(el).color);
  const bands = page.locator('.vfo-scale [data-use]');
  await expect(page.locator('.vfo-scale')).toHaveCount(2);
  await expect(bands).toHaveCount(14);
  const colors = () => bands.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundColor));
  const baseline = await colors();
  expect(new Set(baseline).size).toBeGreaterThan(1);
  const ramp = page.locator('.meter-bars .segments i').first();
  await expect(ramp).toHaveCSS('background-image', /242, 244, 246.*255, 210, 87.*255, 86, 93/);
  await page.getByRole('button',{name:'Zmień motyw'}).click();
  await page.getByRole('button',{name:'Bursztynowy',exact:true}).click();
  await page.getByRole('button',{name:'Tryb jasny'}).click();
  await expect(page.locator('html')).toHaveAttribute('data-mode','light');
  expect(await colors()).toEqual(baseline);
  await expect(ramp).toHaveCSS('background-image', /242, 244, 246.*255, 210, 87.*255, 86, 93/);
  await page.reload();
  await expect(page.getByRole('button',{name:'Tryb jasny'})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.console-brand span')).not.toHaveCSS('color', ink);
});

test('both VFO readouts keep their geometry across USB CW and FM', async ({page}) => {
  await fakeRadio(page,true);
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  for (const [width,height] of [[1366,768],[1470,830]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(()=>document.fonts.ready);
    let baseline: number[][] | undefined;
    for (const mode of ['USB','CW-U','FM']) {
      const button=page.getByRole('button',{name:mode,exact:true});
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed','true');
      const geometry=await page.locator('.dash-vfo-readout,.vfo-dials').evaluateAll(nodes=>nodes.map(node=>{
        const {width,height}=node.getBoundingClientRect();
        return [width,height,parseFloat(getComputedStyle(node).fontSize)];
      }));
      expect(geometry.length).toBe(4);
      baseline ??= geometry;
      expect(geometry).toEqual(baseline);
      await expect(page.getByRole('button',{name:'DNR',exact:true})).toBeVisible();
      await expect(page.getByRole('button',{name:'NB',exact:true})).toBeVisible();
    }
  }
  const dnr = page.getByRole('button',{name:'DNR',exact:true});
  const algorithm = page.getByRole('slider',{name:'Algorytm DNR'});
  await expect(algorithm).toBeDisabled();
  await dnr.click();
  await expect(algorithm).toBeEnabled();
  await dnr.click();
  await expect(algorithm).toBeDisabled();
  await page.getByRole('button',{name:'F/M-LIST',exact:true}).click();
  await expect(page.locator('.desk-left').getByText('Funkcje CW',{exact:true})).toHaveCount(0);
});

test('operator sees distinct memory help, unknown filter state and confirmed meter outside CW', async ({page}) => {
  await fakeRadio(page,true);
  await page.goto('/dashboard');
  for (const label of ['DNR','NB']) {
    const button = page.getByRole('button',{name:label+' (brak odczytu)',exact:true});
    await expect(button).toBeDisabled();
    expect(await button.getAttribute('aria-pressed')).toBeNull();
  }
  await page.getByLabel('Zapisz częstotliwość w pamięci').hover({force:true});
  await expect(page.getByRole('tooltip')).toContainText('częstotliwości w kanale pamięci');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await page.getByRole('button',{name:'F/M-LIST',exact:true}).click();
  const panel = page.locator('.desk-left');
  const meter = panel.getByLabel('METER',{exact:true});
  await expect(meter).toHaveValue('PO');
  await meter.selectOption('SWR');
  await expect(meter).toHaveValue('SWR');
  const apfOffset = panel.getByLabel('Przesunięcie środka APF',{exact:true});
  await expect(apfOffset).toHaveCount(0);
  const width = panel.getByLabel('WIDTH',{exact:true});
  await expect(width).toBeEnabled();
  await width.selectOption({label:'3200 Hz'});
  await expect(width).toHaveValue('21');
  expect(await page.evaluate(()=>Reflect.get(window,'__catWire').includes('SH021;'))).toBe(true);
  await panel.getByRole('button',{name:'BACK',exact:true}).click();
  await page.getByRole('button',{name:'CW-U',exact:true}).click();
  await page.getByRole('button',{name:'F/M-LIST',exact:true}).click();
  await expect(apfOffset).toBeEnabled();
  await apfOffset.focus();
  await apfOffset.press('ArrowRight');
  await expect(apfOffset.locator('..').locator('output')).toHaveText('+10 Hz');
  await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'__catWire').includes('CO030026;'))).toBe(true);
  await panel.locator('summary').filter({hasText:/^MEM$/}).click();
  await panel.getByRole('button',{name:'Odczytaj tekst CH1'}).click();
  await expect(panel.getByRole('status',{name:'',exact:true})).toHaveText('Odczytano');
  await expect(panel.getByRole('textbox')).toHaveValue('TEST');
});

test('one STOP TX stays at the header position through modal navigation', async ({page}) => {
  await fakeRadio(page);
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  const stop = page.getByRole('button',{name:'STOP TX',exact:true});
  await expect(stop).toBeEnabled();
  const header = await stop.boundingBox();
  for (const open of [
    page.getByRole('link',{name:'Ustawienia',exact:true}),
    page.getByRole('button',{name:'Filtry radia',exact:true})
  ]) {
    await open.click();
    await expect(page.locator('dialog:modal')).toBeVisible();
    await expect(page.getByRole('button',{name:'STOP TX',exact:true,includeHidden:true})).toHaveCount(1);
    const box = await stop.boundingBox();
    expect(box!.x).toBeCloseTo(header!.x, 0);
    expect(box!.y).toBeCloseTo(header!.y, 0);
    const count = () => page.evaluate(() => Reflect.get(window,'__catWire').filter((s:string)=>s==='TX0;').length);
    const before = await count();
    await stop.click();
    await expect.poll(count).toBeGreaterThan(before);
    await page.keyboard.press('Escape');
    await expect(page.locator('.console-bar .stop-lamp')).toBeVisible();
  }
});

test('analog meter faces share the live reading and retain the operator choice', async ({page}) => {
  await fakeRadio(page);
  await page.setViewportSize({width:1366,height:768});
  await page.goto('/dashboard');
  const face = page.getByRole('switch',{name:'Podświetlenie S-metra'});
  const needle = page.locator('.analog .needle');
  await expect(needle).toHaveCount(0);
  for (const [width,height] of [[1470,830],[1366,768]]) {
    await page.setViewportSize({width,height});
    expect(await face.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.top >= document.querySelector('.console-bar')!.getBoundingClientRect().bottom &&
        r.bottom <= document.querySelector('.console-footer')!.getBoundingClientRect().top;
    })).toBe(true);
  }
  await page.getByRole('button',{name:'Połącz radio',exact:true}).click();
  await expect(needle).toBeVisible();
  await page.evaluate(()=>window.__setSmeter('100'));
  const readout=page.locator('.analog strong');
  await expect(readout).toHaveText('S7',{timeout:12000});
  const geometry=await needle.getAttribute('d');
  const bounds=await page.locator('.meter-panel').boundingBox();
  for(const name of ['ciemna','retro']){
    if(name==='retro') await face.click();
    expect(await page.locator('.meter-panel').boundingBox()).toEqual(bounds);
    await expect(face).toHaveAttribute('aria-checked',String(name==='retro'));
    await expect(face).toHaveText('');
    await expect(needle).toHaveAttribute('d',geometry!);
    await expect(readout).toHaveText('S7');
    await page.mouse.move(0,0);
    await page.screenshot({path:'output/playwright/s-meter/'+name+'.png'});
    await page.locator('.analog').screenshot({path:'output/playwright/s-meter/tarcza-'+name+'.png'});
  }
  await page.reload();
  await expect(face).toHaveAttribute('aria-checked','true');
});
