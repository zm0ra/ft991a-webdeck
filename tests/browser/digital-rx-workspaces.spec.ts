import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { createPcmWavHeader } from '../../src/lib/features/recording/wav-writer';

for (const mode of ['aprs', 'sstv'] as const) {
  test(mode + ' receives its own WAV through the operator workspace', async ({page}) => {
    test.setTimeout(90000);
    await page.addInitScript(() => {
      const deny = () => { throw new Error('Offline decoder requested a device'); };
      Object.defineProperty(navigator, 'serial', {value: {getPorts: deny, requestPort: deny}});
      Object.defineProperty(navigator, 'mediaDevices', {value: {getUserMedia: deny, enumerateDevices: deny}});
    });
    await page.goto('/data');
    await page.getByRole('navigation', {name:'Wybór emisji cyfrowej'}).getByRole('link', {name:mode.toUpperCase()}).click();
    const txButton = page.getByRole('button', {name:mode === 'aprs' ? 'Nadaj APRS' : 'Nadaj SSTV', exact:true});
    await expect(txButton).toHaveCount(0);
    
    const frame = 'N0CALL>APRS:!4903.50N/07201.75W-WEBDECK TEST';
    if (mode === 'aprs') {
      await page.getByLabel('Ramka APRS w formacie TNC2').fill(frame);
      await page.getByRole('button', {name:'Przygotuj sygnał lokalnie'}).click();
    } else {
      await page.getByLabel('Plik obrazu', {exact:true}).setInputFiles('core/testdata/red-1x1.png');
      await page.getByRole('button', {name:'Przygotuj plik WAV'}).click();
    }
    await expect(txButton).toHaveCount(0);
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', {name:'Zapisz WAV', exact:true}).click();
    await expect(page.getByRole('button', {name:'Nadaj ' + mode.toUpperCase(), exact:true})).toHaveCount(0);
    const path = await (await downloading).path();
    expect(path).toBeTruthy();
    await page.getByLabel(mode === 'aprs' ? 'Plik WAV APRS' : 'SSTV WAV file').setInputFiles(path!);
    await page.getByRole('button', {name:mode === 'aprs' ? 'Dekoduj APRS lokalnie' : 'Dekoduj WAV', exact:true}).click();
    if (mode === 'aprs') {
      await expect(page.getByRole('list', {name:'Historia ramek APRS'})).toContainText(frame);
    } else {
      await expect(page.getByRole('img', {name:'Zdekodowany obraz SSTV'})).toBeVisible({timeout:30000});
    }

    const noSignal = Buffer.alloc(2 * 48000);
    const silence = Buffer.concat([createPcmWavHeader(48000, noSignal.length), noSignal]);
    await page.getByLabel(mode === 'aprs' ? 'Plik WAV APRS' : 'SSTV WAV file').setInputFiles({
      name:'cisza.wav', mimeType:'audio/wav', buffer:silence
    });
    await page.getByRole('button', {name:mode === 'aprs' ? 'Dekoduj APRS lokalnie' : 'Dekoduj WAV', exact:true}).click();
    if (mode === 'aprs') {
      await expect(page.getByText('Nie znaleziono poprawnych ramek APRS w 48000 próbkach.')).toBeVisible();
      await expect(page.getByRole('list', {name:'Historia ramek APRS'}).getByRole('listitem')).toHaveCount(1);
      await expect(page.getByRole('button', {name:'Rozpocznij odbiór APRS', exact:true})).toHaveCount(0);
    } else {
      await expect(page.getByText(/Brak poprawnego VIS\/obrazu SSTV/)).toBeVisible();
      await expect(page.getByRole('img', {name:'Zdekodowany obraz SSTV'})).toHaveCount(0);
      await expect(page.getByRole('button', {name:'Rozpocznij odbiór na żywo', exact:true})).toHaveCount(0);
    }
  });
}

async function installSyntheticCat(page: import('@playwright/test').Page) {
  const fixtures = await readFile(new URL('./cat-configuration.spec.ts', import.meta.url), 'utf8');
  const spec = fixtures.slice(fixtures.indexOf('async function installRadio('), fixtures.indexOf("test('header connects"));
  const installRadio = new Function(ts.transpileModule(spec, {
    compilerOptions:{target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.None}
  }).outputText + ';return installRadio;')();
  await installRadio(page);
}

test('SSTV stops explicitly and when the synthetic RX track ends', async ({page}) => {
  await installSyntheticCat(page);
  await page.goto('/data?mode=sstv');
  await page.evaluate(() => {
    const NativeContext = window.AudioContext;
    const silentContext = (options?: AudioContextOptions) =>
      new NativeContext({...options, sinkId:{type:'none'}} as AudioContextOptions);
    Object.defineProperty(window, 'AudioContext', {configurable:true, value:function(options:AudioContextOptions) {
      const context = silentContext(options);
      let sink = '';
      Object.defineProperties(context, {
        setSinkId: {value:async (id:string) => {if (id !== 'test-sink') throw new Error('Unexpected sink'); sink = id;}},
        sinkId: {get:() => sink}
      });
      return context;
    }});
    const media = Object.assign(new EventTarget(), {
      enumerateDevices:async () => [
        {kind:'audioinput', deviceId:'test-rx', groupId:'rx', label:'Synthetic RX'},
        {kind:'audiooutput', deviceId:'test-sink', groupId:'output', label:'Silent sink'}
      ],
      async getUserMedia(request:MediaStreamConstraints) {
        if (JSON.stringify((request.audio as MediaTrackConstraints).deviceId) !== '{"exact":"test-rx"}') throw new Error('Unexpected capture');
        const context = silentContext({sampleRate:48000});
        const destination = context.createMediaStreamDestination();
        const oscillator = context.createOscillator();
        oscillator.connect(destination);
        oscillator.start();
        await context.resume();
        const track = destination.stream.getAudioTracks()[0];
        const stop = track.stop.bind(track);
        track.getSettings = () => ({deviceId:'test-rx'});
        track.stop = () => {stop(); void context.close();};
        Reflect.set(window, 'testRxTrack', track);
        return destination.stream;
      }
    });
    Object.defineProperty(navigator, 'mediaDevices', {configurable:true, value:media});
  });
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.console-footer .link-state')).toContainText('CAT · RX');
  await page.getByRole('link', {name:'Ustawienia',exact:true}).click();
  await page.getByRole('navigation', {name:'Sekcje ustawień'}).getByRole('button', {name:'Audio',exact:true}).click();
  await page.getByRole('button', {name:'Odśwież urządzenia audio',exact:true}).click();
  await page.getByLabel('Wejście USB RX radia', {exact:true}).selectOption('test-rx');
  await page.getByLabel('Wyjście odsłuchu operatora', {exact:true}).selectOption('test-sink');
  await page.getByRole('button', {name:'Uruchom odbiór RX',exact:true}).click();
  await expect(page.locator('.audio-badge.running')).toBeVisible();
  await page.getByRole('dialog', {name:'Ustawienia',exact:true}).getByRole('button',{name:'Zamknij',exact:true}).click();
  await page.getByRole('navigation', {name:'Wybór emisji cyfrowej'}).getByRole('link', {name:'SSTV', exact:true}).click();
  await expect(page).toHaveURL(/\/data\?mode=sstv$/);
  await expect(page.locator('.console-footer .link-state')).toContainText('CAT · RX');
  const start = page.getByRole('button',{name:'Rozpocznij odbiór na żywo',exact:true});
  await start.click();
  const liveStatus = page.getByText(/Odbiór SSTV na żywo(?:: \d+ s \/ 150 s|\. Zatrzymaj)/);
  await expect(liveStatus).toBeVisible();
  await page.locator('.sstv-rx-actions').getByRole('button',{name:'Anuluj',exact:true}).click();
  await expect(page.getByText('Odbiór SSTV anulowano.')).toBeVisible();
  await start.click();
  await expect(liveStatus).toBeVisible();
  await page.evaluate(() => Reflect.get(window, 'testRxTrack').dispatchEvent(new Event('ended')));
  await expect(page.getByText('Wspólny odbiór PCM zakończył się: Odbiór USB RX zakończony.')).toBeVisible();
  await expect(start).toBeDisabled();
  expect(await page.evaluate(() => window.__catWire.filter(command => /^(TX[12]|VX1|KY|MX)/.test(command)))).toEqual([]);
});

test('connected APRS and SSTV keep prepared modem TX disabled without an accepted station profile', async ({page}) => {
  await installSyntheticCat(page);
  await page.goto('/data?mode=aprs');
  await page.getByRole('button', {name:'Połącz radio',exact:true}).click();
  await expect(page.locator('.console-footer .link-state')).toContainText('CAT · RX');
  await page.getByLabel('Ramka APRS w formacie TNC2').fill('N0CALL>APRS:>WEBDECK TEST');
  await page.getByRole('button', {name:'Przygotuj sygnał lokalnie'}).click();
  await expect(page.getByRole('button', {name:'Zapisz WAV',exact:true})).toBeEnabled();
  await expect(page.getByRole('button', {name:'Nadaj APRS',exact:true})).toHaveCount(0);
  await page.getByRole('link', {name:'SSTV',exact:true}).click();
  await expect(page.locator('.console-footer .link-state')).toContainText('CAT · RX');
  await page.getByLabel('Plik obrazu', {exact:true}).setInputFiles('core/testdata/red-1x1.png');
  await page.getByRole('button', {name:'Przygotuj plik WAV'}).click();
  await expect(page.getByRole('button', {name:'Zapisz WAV',exact:true})).toBeEnabled();
  await expect(page.getByRole('button', {name:'Nadaj SSTV',exact:true})).toBeDisabled();
  expect(await page.evaluate(() => window.__catWire.filter(command => /^(TX[12]|VX1|KY|MX)/.test(command)))).toEqual([]);
});
