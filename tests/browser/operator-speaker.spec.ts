import { test, expect } from '@playwright/test';

test('speaker starts the selected RX route and mutes only the monitor', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('webdeck.device.rx.input','synthetic-rx');
    localStorage.setItem('webdeck.device.rx.output','synthetic-out');
    let captures = 0;
    Object.defineProperty(window,'__monitorCaptures',{get:()=>captures});
    class Devices extends EventTarget {
      async enumerateDevices() {
        return [
          {kind:'audioinput',label:'Synthetic RX',deviceId:'synthetic-rx',groupId:'source'},
          {kind:'audiooutput',label:'Synthetic monitor',deviceId:'synthetic-out',groupId:'sink'}
        ];
      }
      async getUserMedia(options:MediaStreamConstraints) {
        if (JSON.stringify((options.audio as MediaTrackConstraints).deviceId)!==JSON.stringify({exact:'synthetic-rx'})) throw Error('Unexpected input');
        captures++;
        const stream = new AudioContext().createMediaStreamDestination().stream;
        Object.defineProperty(stream.getAudioTracks()[0],'getSettings',{value:()=>({deviceId:'synthetic-rx'})});
        return stream;
      }
    }
    Object.defineProperty(navigator,'mediaDevices',{value:new Devices(),configurable:true});
    Object.defineProperty(AudioContext.prototype,'setSinkId',{value:async function(id:string) {
      Object.defineProperty(this,'sinkId',{value:id,configurable:true});
    }});
  });
  await page.goto('/dashboard');
  const speaker = page.locator('header .volume button');
  await expect(speaker).toHaveAccessibleName('Włącz odsłuch');
  await speaker.click();
  await expect(speaker).toHaveAccessibleName('Wycisz odsłuch');
  await speaker.click();
  await expect(speaker).toHaveAttribute('aria-pressed','false');
  await expect(page.getByRole('slider',{name:'Głośność odsłuchu'})).toHaveValue('0');
  await speaker.click();
  await expect(speaker).toHaveAttribute('aria-pressed','true');
  expect(await page.evaluate(()=>Reflect.get(window,'__monitorCaptures'))).toBe(1);
});
