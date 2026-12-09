import { expect,test } from '@playwright/test';

test('EQ renders one speech sample with selectable filters to an isolated sink and fits both screens', async ({page}) => {
  await page.addInitScript(() => {
    const devices = [
      {kind:'audiooutput',deviceId:'operator',label:'Headphones',groupId:'local'},
      {kind:'audiooutput',deviceId:'radio',label:'USB Audio CODEC',groupId:'radio'}
    ];
    Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>devices});
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{throw new Error('Unexpected capture');}});
    const samples:number[] = [];
    Object.assign(window,{ renderedEq:samples });
    class SilentContext extends OfflineAudioContext {
      sinkId = '';
      constructor() {super(1,32000,8000);}
      async setSinkId(id:string) { if(id !== 'operator') throw new Error('Unexpected sink'); this.sinkId=id; }
      async resume() {}
      async close() {}
      override createBufferSource() {
        const node=super.createBufferSource(), start=node.start.bind(node);
        node.start=()=>{ start(); void this.startRendering().then(b=>{
          const pcm = b.getChannelData(0);
          samples.push(pcm.reduce((sum,v)=>sum+v*v,0));
        }); };
        return node;
      }
    }
    Object.defineProperty(window,'AudioContext',{value:SilentContext});
  });
  for (const [width,height] of [[1366,768],[390,844],[320,640]]) {
    await page.setViewportSize({width,height});
    await page.goto('/settings');
    await expect(page.getByRole('navigation',{name:'Sekcje ustawień'})).toBeVisible();
    const mobile = page.getByLabel('Sekcja ustawień');
    if (await mobile.isVisible()) await mobile.selectOption('TX EQ');
    else await page.getByRole('button',{name:'Korektor TX',exact:true}).click();
    const button=page.getByRole('button',{name:'▶ Razem'});
    await expect(button).toBeVisible();
    const box = await page.locator('.tools:has(.eq-panel)').boundingBox();
    expect(box!.y+box!.height).toBeLessThanOrEqual(height);
    const pane = await page.locator('.settings .content:has(.eq-panel)').evaluate(el => ({width:el.clientWidth,scrollWidth:el.scrollWidth,height:el.clientHeight,scrollHeight:el.scrollHeight}));
    expect(pane.scrollWidth).toBeLessThanOrEqual(pane.width);
    expect(pane.scrollHeight).toBeLessThanOrEqual(pane.height);
  }
  await expect(page.getByLabel('Wyjście próbki mowy').locator('option')).toHaveCount(2);
  await page.getByLabel('Wyjście próbki mowy').selectOption('operator');
  const results=()=>page.evaluate(()=>(window as unknown as {renderedEq:number[]}).renderedEq);
  const audition=async(label:string,count:number)=>{
    await page.getByRole('button',{name:'▶ '+label,exact:true}).click();
    await expect.poll(async()=>(await results()).length).toBe(count);
  };
  for (const [i,label] of ['Bez EQ','Niskie','Średnie','Wysokie','Razem'].entries()) await audition(label,i+1);
  await page.getByRole('button',{name:'Pasma korektora',exact:true}).click();
  await page.locator('.eq-panel').getByLabel('EX119 PRMTRC EQ1 FREQ').selectOption('02'); await audition('Niskie',6);
  await page.locator('.eq-panel').getByLabel('EX120 PRMTRC EQ1 LEVEL').selectOption('+10'); await audition('Niskie',7);
  await page.locator('.eq-panel').getByLabel('EX121 PRMTRC EQ1 BWTH').selectOption('09'); await audition('Niskie',8);
  const energies=await results();
  expect(Math.min(...energies)).toBeGreaterThan(1);
  expect(new Set(energies.map(v=>v.toFixed(5))).size).toBe(8);
});
