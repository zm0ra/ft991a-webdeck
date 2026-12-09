<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { readingIsFresh, type RadioSnapshot, type Reading } from '../radio/session-types';
  import type { ControlKey, ControlValue } from '../cat/control-codec';
  let {radio,now,write}:{radio:RadioSnapshot;now:number;write?:(key:ControlKey,value:ControlValue)=>Promise<void>}=$props();
  function read<T>(r:Reading<T>|undefined){return readingIsFresh(radio,r,now)?r.value:undefined}
  let busy=$state(false), message=$state(''), khz=$state<number>();
  const freq=$derived(read(radio.frequencyA));
  const ready=$derived(write && radio.status==='ready' && read(radio.tx)===false && read(radio.vox)===false && read(radio.vfoMode)===0 && radio.manualTx.phase==='idle' && !busy);
  async function set(key:ControlKey,value:ControlValue){
    if(!ready || !write)return;
    busy=true;message='';
    try{await write(key,value);message='Potwierdzono odczytem CAT.'}
    catch(e){message=e instanceof Error?e.message:'Błąd CAT.'}finally{busy=false}
  }
</script>
<div class="rig" aria-label={t("Sterowanie radiem CW")}>
  <strong>VFO A · {freq===undefined?'--':(freq/1000).toFixed(3)} kHz · {read(radio.mode)??'--'}</strong>
  <select aria-label="Pasmo CW" disabled={!ready} onchange={e=>{const hz=Number(e.currentTarget.value);e.currentTarget.value='';if(hz)void set('frequencyA',hz)}}>
    <option value="">{t("Zmień pasmo")}</option>
    {#each [[160,1835],[80,3540],[40,7040],[30,10115],[20,14040],[17,18080],[15,21040],[12,24900],[10,28040],[6,50090],[2,144050]] as [band,f]}
      <option value={f*1000}>{band} m · {f} kHz</option>
    {/each}
  </select>
  <form onsubmit={e=>{e.preventDefault();if(khz)void set('frequencyA',Math.round(khz*1000))}}>
    <input aria-label={t("Częstotliwość VFO A w kHz")} placeholder="kHz" type="number" step="0.001" min="1" bind:value={khz}/>
    <button disabled={!ready || !khz}>{t("Ustaw kHz")}</button>
  </form>
  {#each ['CW-U','CW-L'] as mode}<button disabled={!ready} aria-pressed={read(radio.mode)===mode} onclick={()=>set('mode',mode)}>{mode}</button>{/each}
  <small role="status">{message || (!ready && !busy ? t("Sterowanie wymaga VFO, połączenia CAT, RX i VOX OFF.") : '')}</small>
</div>
<style>.rig,.rig form{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.rig{padding:9px;border:1px solid var(--border);border-radius:5px}.rig input{max-width:9em}.rig button[aria-pressed=true]{border-color:var(--rx)}</style>
