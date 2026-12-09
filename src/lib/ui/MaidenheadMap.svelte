<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { maidenhead, locatorCenter } from './maidenhead';
  import { untrack } from 'svelte';
  let {value,onpick}:{value:string;onpick:(value:string)=>void}=$props();
  const initial=untrack(()=>locatorCenter(value));
  let lon=$state(initial?.lon??0), lat=$state(initial?.lat??0), zoom=$state(initial?12:2);
  let precision=$state(untrack(()=>initial?value.trim().length:6));
  let opened=$state(false), width=$state(0), height=$state(0);
  const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n));
  const world=$derived(256*2**zoom);
  const cx=$derived((lon+180)/360*world);
  const cy=$derived((1-Math.asinh(Math.tan(clamp(lat,-85.05112878,85.05112878)*Math.PI/180))/Math.PI)/2*world);
  const code=$derived(maidenhead(lon,lat,precision));
  const tiles=$derived.by(()=>{
    const result=[];
    const left=cx-width/2, top=cy-height/2, count=2**zoom;
    for(let y=Math.max(0,Math.floor(top/256)); y<Math.min(count,Math.ceil((top+height)/256)); y++){
      for(let x=Math.floor(left/256); x<Math.ceil((left+width)/256); x++){
        const column=((x%count)+count)%count;
        result.push({url:`https://tile.openstreetmap.org/${zoom}/${column}/${y}.png`,x:x*256-left,y:y*256-top});
      }
    }
    return result;
  });
  function pick(event:MouseEvent) {
    if (!event.detail) return;
    const r=(event.currentTarget as HTMLElement).getBoundingClientRect();
    const x=cx+event.clientX-r.left-r.width/2, y=cy+event.clientY-r.top-r.height/2;
    lon=((x/world*360%360)+360)%360-180;
    lat=Math.atan(Math.sinh(Math.PI*(1-2*clamp(y/world,0,1))))*180/Math.PI;
  }
  function key(e:KeyboardEvent) {
    const step=[0,0,2,1/12,1/120][precision/2];
    if (e.key==='ArrowRight') lon=clamp(lon+step,-180,180);
    else if (e.key==='ArrowLeft') lon=clamp(lon-step,-180,180);
    else if (e.key==='ArrowUp') lat=clamp(lat+step/2,-90,90);
    else if (e.key==='ArrowDown') lat=clamp(lat-step/2,-90,90);
    else return;
    e.preventDefault();
  }
  function coordinate(e:Event,axis:'lat'|'lon') {
    const input=e.currentTarget as HTMLInputElement;
    if(input.validity.valid && Number.isFinite(input.valueAsNumber)) {
      if(axis==='lat') lat=input.valueAsNumber; else lon=input.valueAsNumber;
    } else input.reportValidity();
  }
</script>
<details bind:open={opened}><summary>{t("Wybierz lokator na mapie")}</summary>
  <p id="locator-map-help">{t("Dotknij miejsca, a następnie powiększ mapę. Strzałki przesuwają punkt o jedno pole lokatora. Dokładne współrzędne możesz też wpisać poniżej.")}</p>
  <div class="map-frame">
  <button type="button" class="map" bind:clientWidth={width} bind:clientHeight={height} aria-label="Mapa wyboru lokatora" aria-describedby="locator-map-help" onclick={pick} onkeydown={key}>
    {#if opened}{#each tiles as tile}<img alt="" draggable="false" referrerpolicy="strict-origin-when-cross-origin" src={tile.url} style:left={tile.x+'px'} style:top={tile.y+'px'}/>{/each}{/if}
    <span class="cross" aria-hidden="true">+</span>
  </button>
  <div class="zoom">
    <button type="button" aria-label={t("Powiększ mapę")} disabled={zoom>=19} onclick={()=>zoom++}>+</button>
    <button type="button" aria-label={t("Pomniejsz mapę")} disabled={zoom<=1} onclick={()=>zoom--}>−</button>
  </div>
  </div>
  <small>© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></small>
  <div class="controls">
    <label>{t("Dokładność")} <select bind:value={precision}>{#each [4,6,8] as n}<option value={n}>{n} {t("znaków")}</option>{/each}</select></label></div>
  <div class="controls"><label>{t("Szerokość geograficzna")}<input type="number" step="any" min="-90" max="90" value={+lat.toFixed(7)} onchange={e=>coordinate(e,'lat')}/></label>
    <label>{t("Długość geograficzna")}<input type="number" step="any" min="-180" max="180" value={+lon.toFixed(7)} onchange={e=>coordinate(e,'lon')}/></label></div>
  <button type="button" onclick={()=>onpick(code)}>{t("Wybierz lokator")} {code}</button>
</details>
<style>
  .map-frame{position:relative}.zoom{position:absolute;top:8px;left:8px;display:grid;gap:2px}.zoom button{width:36px;height:36px;background:var(--bg-panel);font-size:20px}
  .map{position:relative}.map img{position:absolute;width:256px;height:256px;max-width:none;pointer-events:none}.cross{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:#bf4500;text-shadow:0 0 2px white;font:32px monospace;pointer-events:none}
  details {margin:.75rem 0}summary {cursor:pointer}.map {display:block;width:100%;aspect-ratio:2/1;padding:0;border:0;background:#172d40;cursor:crosshair;overflow:hidden}.controls {display:flex;align-items:center;flex-wrap:wrap;gap:.45rem;margin:.5rem 0}.controls label {display:grid;min-width:0}.controls input {width:9rem;max-width:100%}small {display:block;margin-top:.4rem}button:focus-visible {outline:2px solid var(--accent,#83c1fa)}
</style>
