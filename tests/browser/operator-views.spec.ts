import { test, expect } from '@playwright/test';

test('views menu opens each named workspace, including on narrow screens', async ({page}) => {
  test.setTimeout(90000);
  const destinations = [
    ['/dashboard','Praca z radiem'], ['/memory','Odczytaj z radia'], ['/logbook','QSO dzisiaj'],
    ['/swr','Mapa SWR'], ['/cw','Wejście CW'], ['/data','FT8 / FT4'],
    ['/settings','Sekcje ustawień'], ['/audio','Źródło mikrofonu PTT'], ['/atlas','Znajdź funkcję na FT-991A'], ['/system','Stan systemu']
  ];
  for (const width of [1366,390]) {
    await page.setViewportSize({width,height:768});
    for (const [path,text] of destinations) {
      await page.goto('/memory');
      await page.locator('.console-menu summary').click();
      const menu=page.locator('.console-menu');
      for(const heading of ['Obsługa radia','Cyfrowe','Ustawienia','System']){
        await expect(menu.getByRole('heading',{name:heading,exact:true})).toBeVisible();
        await expect(menu.locator('a,button,summary').filter({hasText:new RegExp('^'+heading+'$')})).toHaveCount(0);
      }
      await expect(menu.locator('a[href="/aprs"],a[href="/sstv"],a[href="/digital"],a[href="/scan"],a[href="/measurements"]')).toHaveCount(0);
      await expect(menu.getByRole('link')).toHaveCount(destinations.length);
      const entry=page.locator('.console-menu a[href="'+path+'"]');
      await entry.click();
      await expect(page).toHaveURL(new RegExp(path+'$'));
      if (path === '/settings') await expect(page.getByRole('navigation',{name:text})).toBeVisible();
      else if (path === '/audio') await expect(page.getByLabel(text)).toBeVisible();
      else if (path === '/swr') await expect(page.getByRole('heading',{name:text,exact:true})).toBeVisible();
      else await expect(page.getByText(text,{exact:true}).first()).toBeVisible();

    }
  }
});

test('retired links reach their canonical destinations',async({page})=>{
  for(const [old,target] of [['digital','cw'],['sstv','dashboard'],['aprs','dashboard'],['scan','memory'],['measurements','dashboard']]){
    await page.goto('/'+old);
    await expect(page).toHaveURL(new RegExp('/'+target+'$'));
    await page.reload();
    await expect(page).toHaveURL(new RegExp('/'+target+'$'));
  }
});
test('station input uses uppercase immediately and accepts a point from the map', async ({page})=>{
  await page.goto('/settings');
  const dialog=page.getByRole('dialog',{name:'Ustawienia'});
  const bounds = await dialog.boundingBox();
  await page.route('https://tile.openstreetmap.org/**', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
  await dialog.getByRole('button',{name:'Stanowisko i czas'}).click();
  expect(await dialog.boundingBox()).toEqual(bounds);
  const call=dialog.getByLabel('Znak wywoławczy');
  const locator=dialog.getByLabel('Lokator Maidenhead');
  await call.fill('sp1abc/p');await expect(call).toHaveValue('SP1ABC/P');
  await locator.fill('jo90aa');await expect(locator).toHaveValue('JO90AA');
  await dialog.getByText('Wybierz lokator na mapie',{exact:true}).click();
  const map=dialog.getByRole('button',{name:'Mapa wyboru lokatora'});
  await expect(map.locator('img').first()).toBeVisible();
  await expect.poll(() => map.locator('img').first().evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(256);
  await dialog.getByRole('button',{name:'Powiększ mapę'}).click();
  await expect(map.locator('img').first()).toHaveAttribute('src', /\/13\//);
  expect(await dialog.boundingBox()).toEqual(bounds);
  await map.click({position:{x:120,y:100}});
  await map.press('ArrowUp');
  const choose=dialog.getByRole('button',{name:/^Wybierz lokator [A-R]{2}/});
  const result=(await choose.innerText()).split(' ').pop()!;
  await choose.click();await expect(locator).toHaveValue(result);
  expect(result).not.toBe('JO90AA');
  await dialog.getByRole('button',{name:'Zapisz dane stanowiska'}).click();
  await page.reload();await dialog.getByRole('button',{name:'Stanowisko i czas'}).click();
  await expect(call).toHaveValue('SP1ABC/P');await expect(locator).toHaveValue(result);
});
