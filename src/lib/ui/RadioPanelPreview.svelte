<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { untrack } from 'svelte';
  import { exDescriptors, getExDescriptor, compareExFactoryDefault, type ExDescriptor } from '../cat/ex-profile';
  import FrontPanelDrawing from './FrontPanelDrawing.svelte';
  import ExValueSelect from './ExValueSelect.svelte';
  let { number, values = {}, controls = false }: { number:number; values?: Readonly<Record<number,string>>; controls?:boolean } = $props();
  const visual = [4,5,6,7,8,9,27,34,35,40,59,64,88,89,115,116,117,118,152,153];
  let selectedNumber = $state(untrack(()=>number));
  let local = $state<Record<number,string>>({});
  const active = $derived(controls ? selectedNumber : number);
  const item = $derived(getExDescriptor(active)!);
  const palette = ['#225dfa','#a5b1bf','#24cb6b','#ff9d30','#c271ff','#ff4f44','#65d4ff'];
  function sample(n:number): string {
    return local[n] ?? values[n] ?? getExDescriptor(n)?.factoryDefaultRaw ?? '';
  }
  function label(d:ExDescriptor,raw:string) { return d.choices?.find(c=>c.value===raw)?.label ?? raw; }
  const mainColor = $derived(palette[Number(sample(6))] ?? palette[0]);
  const spectrumColor = $derived(palette[Number(sample(117))] ?? palette[2]);
  const waterfallColor = $derived(palette[Number(sample(118))] ?? '#ffbc49');
  const brightness = $derived(.24 + .76 * Math.min(15,Math.max(0,Number(sample(8)))) / 15);
  const led = $derived(sample(7) === '0' ? .35 : 1);
  let boot = $state(false);
  let replay = $state(0);
  $effect(() => {
    const duration = Number(sample(5));
    void replay;
    const show = active === 5 && duration > 0;
    boot = show;
    if (show) {
      const timer = setTimeout(()=>boot=false, duration * 1000);
      return ()=>clearTimeout(timer);
    }
  });
  const scope = $derived(active >= 115 && active <= 118 || sample(4) !== '1');
  const water = $derived(active === 118 || (active !== 117 && sample(115) === '1'));
  const span = $derived(Number.parseInt(label(getExDescriptor(116)!,sample(116)),10) || 100);
  function exampleClock(offset:string) {
    const sign = offset.startsWith('-') ? -1 : 1;
    const minutes = 720 + sign * (60 * Number(offset.slice(1,3)) + Number(offset.slice(3,5)));
    const day = (minutes + 1440) % 1440;
    return `${String(Math.floor(day/60)).padStart(2,'0')}:${String(day%60).padStart(2,'0')}`;
  }
  function displayExample(n:number,raw:string):string[] | undefined {
    const value = Number(raw);
    switch (n) {
      case 27: return ['LOCAL TIME', exampleClock(raw), 'UTC 12:00'];
      case 34: return raw === '1' ? ['MEMORY GROUP', 'GROUP 1', 'M-001'] : ['MEMORY CHANNEL','M-001','14.19500'];
      case 35: return ['QUICK SPLIT','VFO-A  14.19500',`VFO-B  ${(14.195+value/1000).toFixed(5)}`];
      case 40: return ['CLAR',`${label(getExDescriptor(n)!,raw)} CLAR`,'+120 Hz'];
      case 59: return ['CW FREQ DISPLAY',label(getExDescriptor(n)!,raw),raw === '0' ? 'Częstotliwość nośnej' : 'Przesunięcie o ton CW'];
      case 64: return ['DATA-USB · OTHER',`DISP  ${value >= 0 ? '+' : ''}${value} Hz`,'Korekta wskazania VFO'];
      case 88: case 89: {
        const first = sample(88) === '0';
        const miles = sample(89) === '1';
        const near = `A   ${miles ? '6.2 mi' : '10 km'}   S4`;
        const far = `B   ${miles ? '12.4 mi' : '20 km'}   S8`;
        return ['GROUP MONITOR',first ? near : far,first ? far : near];
      }
      case 152: return ['WIRES-X · FAVORITE',raw === '0' ? 'HISTORY · A, B' : 'ACTIVITY · B, A','A / B · przykładowe węzły'];
      case 153: return ['WIRES-X','DG-ID',label(getExDescriptor(n)!,raw)];
    }
  }
  const example = $derived(displayExample(active,sample(active)));
  const firstPeak = $derived(50 - 1200 / span);
  const secondPeak = $derived(50 + 1600 / span);
  const bars = Array.from({length:64},(_,i) => 4 + ((i*17+2)%8));
  const trace = $derived(bars.map((floor,i) => {
    const hz = span * (i / (bars.length - 1) - .5);
    const width = Math.max(1.4, span / bars.length);
    return Math.min(96, floor + 85*Math.exp(-Math.pow((hz+12)/width,2)) + 48*Math.exp(-Math.pow((hz-16)/width,2)));
  }));
</script>

<section class="panel-preview" aria-label={t("Podgląd nastawy na panelu FT-991A")}>
  <header><h3>{t("Podgląd na radiu")}</h3><span>Symulacja na schemacie</span></header>
  {#if controls}
    <div class="sim-controls">
      <label>{t("Nastawa podglądu")}<select bind:value={selectedNumber}>
        {#each exDescriptors.filter(d=>visual.includes(d.number)) as d}<option value={d.number}>{d.id} {d.label}</option>{/each}
      </select></label>
      <label>{t("Wartość podglądu")}<ExValueSelect ariaLabel={t("Wartość podglądu")} descriptor={item} value={sample(active)} disabled={false}
        comparison={compareExFactoryDefault(active,sample(active))} onchange={val=>local[active]=val} /></label>
    </div>
  {/if}
  <figure>
    <div class="frame" style:--main={mainColor} style:--spectrum={spectrumColor} style:--water={waterfallColor} style:--level={brightness} style:--led={led} style:--first={firstPeak+'%'} style:--second={secondPeak+'%'}>
      <FrontPanelDrawing />
      <div class="screen" aria-hidden="true">
        {#if boot}
          <div class="boot"><b>MY CALL</b><strong>YOUR CALL</strong><small>{sample(5)} s</small></div>
        {:else if example}
          <div class="menu-screen"><b>{example[0]}</b><strong>{example[1]}</strong><span>{example[2]}</span></div>
        {:else if !visual.includes(active)}
          <div class="menu-screen"><b>MENU</b><strong>{item.id.slice(2)} {item.label}</strong><span>{label(item,sample(active)) || ' - '}</span></div>
        {:else}
          <div class="vfo"><small>VFO-A · USB</small><strong>14.195<span>00</span></strong></div>
          <div class="meter"><span>S 1　3　5　7　9　+20</span><i></i>{#if Number(sample(9)) > 0}<b style:--hold={`${[0,.5,1,2][Number(sample(9))]}s`}></b>{/if}</div>
          {#if scope}
            <div class="scope" class:water class:multicolor={sample(118) === '7'}>
              <div class="trace">{#each trace as height}<i style:height={height+'%'}></i>{/each}</div>
              {#if water}<div class="fall"></div>{/if}
              <small>−{span/2}　　kHz　　+{span/2}</small>
            </div>
            <div class="keys"><span>METER</span><span>RF PWR</span><span>MIC GAIN</span><span>SWEEP</span></div>
          {:else}
            <div class="function-keys">{#each ['METER','RF PWR','MIC GAIN','AGC','NB','DNR','NOTCH','WIDTH'] as key}<b>{key}</b>{/each}</div>
          {/if}
        {/if}
      </div>
      <div class="led" aria-hidden="true"></div>
    </div>
    <figcaption>{item.id} {item.label} · <strong>{label(item,sample(active)) || t("Brak wartości")}</strong>{#if active === 117} · widok SPECTRUM{:else if active === 118} · widok WATER FALL{/if}</figcaption>
  </figure>
  {#if active === 5 && Number(sample(5)) > 0}
    <button class="replay" onclick={()=>replay++}>{t("Powtórz ekran startowy")}</button>
  {/if}
  <small class="credit">{t("Przykładowy sygnał i wskazania.")}</small>
</section>
<style>
  .panel-preview {max-width:640px;margin:auto;min-width:0;padding:9px 10px;border:1px solid var(--border-strong);border-radius:4px;background:var(--bg-panel-2);color:var(--text-1);font:12px var(--font-ui);}
  header,.sim-controls {display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
  header {margin-bottom:6px;}h3 {font-size:12px;}header span,.credit {font-size:10px;color:var(--text-3);}
  .replay {display:block;margin:4px 0;}
  .sim-controls {align-items:end;margin:8px 0;}.sim-controls label {flex:1 1 125px;}
  figure {margin:0;}.frame {position:relative;container-type:inline-size;overflow:hidden;border-radius:4px;line-height:1;background:#0c0c0e;}
  .screen {position:absolute;left:9.9%;top:18.3%;width:33.6%;height:66.4%;display:flex;flex-direction:column;overflow:hidden;padding:.45cqw;gap:.22cqw;background:#04070b;color:white;filter:brightness(var(--level));text-align:left;font:700 1.65cqw/1 var(--font-ui);}
  .vfo {background:linear-gradient(0deg,var(--main),#030911 94%);text-shadow:0 1px 2px black;padding:.35cqw .65cqw;}
  .screen small {font-size:1.55cqw;color:white;}.vfo strong {display:block;text-align:right;font:italic 800 6cqw/.94 var(--font-ui);}.vfo strong span {font-size:4.2cqw;}
  .meter {position:relative;display:grid;gap:.35cqw;padding:.4cqw;border:1px solid #728086;}.meter span {font-size:1.35cqw;}
  .meter i {width:55%;height:.65cqw;background:linear-gradient(90deg,#4cdb69,#eada4c);}.meter b {position:absolute;left:72%;bottom:.3cqw;width:.5cqw;height:1.1cqw;background:#fcd64c;animation:hold var(--hold) steps(1) infinite;}
  @keyframes hold {0%,75% {opacity:1;} 90% {opacity:.25;}}
  .scope {position:relative;flex:1;min-height:0;display:flex;flex-direction:column;justify-content:flex-end;background:repeating-linear-gradient(90deg,transparent 0 12%,#354047 12.5%),repeating-linear-gradient(0deg,transparent 0 23%,#354047 24%);}
  .trace {display:flex;align-items:flex-end;flex:1;min-height:0;}.trace i {flex:1;background:var(--spectrum);}
  .fall {height:44%;background:repeating-linear-gradient(0deg,transparent 0 2%,#070a1466 6%),linear-gradient(90deg,#071020 calc(var(--first) - 4%),var(--water) var(--first),#060d18 calc(var(--first) + 4%),#0a1422 calc(var(--second) - 3%),var(--water) var(--second),#071020 calc(var(--second) + 3%));}
  .multicolor .fall {background:repeating-linear-gradient(0deg,transparent 0 2%,#070a1466 6%),linear-gradient(90deg,#15247e calc(var(--first) - 5%),#04c1f1 calc(var(--first) - 2%),#fb4d2e var(--first),#0a2271 calc(var(--first) + 5%),#184b68 calc(var(--second) - 3%),#68d888 var(--second),#1d237b calc(var(--second) + 3%));}
  .scope small {align-self:center;font-size:1.25cqw;}.keys,.function-keys {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.2cqw;}
  .keys span,.function-keys b {padding:.6cqw 0;text-align:center;border:1px solid #aeb8bf;background:linear-gradient(#727b80,#141a1d);font:700 1.17cqw var(--font-ui);}
  .function-keys {flex:1;}.function-keys b {display:grid;place-items:center;}
  .led {position:absolute;left:56.9%;top:15.6%;width:.6%;aspect-ratio:1;background:#19272d;opacity:calc(1 - var(--led));border-radius:50%;}
  .menu-screen,.boot {height:100%;display:flex;flex-direction:column;justify-content:center;gap:1.3cqw;padding:1cqw;}.boot {align-items:center;}.menu-screen b,.boot b {color:#b6c8ce;}
  .boot strong,.menu-screen strong {font-size:2.9cqw;}.menu-screen span {background:var(--main);padding:.7cqw;}
  figcaption {color:var(--text-2);padding:6px 0 3px;}
  @media(prefers-reduced-motion:reduce){.meter b {animation:none;}}
</style>
