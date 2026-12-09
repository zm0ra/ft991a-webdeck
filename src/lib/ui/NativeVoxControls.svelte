<script lang="ts">
  import {t} from '../i18n/language.svelte';
  import type { RadioSnapshot } from '../radio/session-types';
  import { needsNativeVoxStop, readingIsFresh } from '../radio/session-types';
  let { radio, now, available=false, busy=false, onarm, onstop }:{radio:RadioSnapshot;now:number;available?:boolean;busy?:boolean;onarm:()=>Promise<void>;onstop:()=>Promise<void>}=$props();
  const phase=$derived(radio.status!=='ready'?'unavailable':radio.nativeVoxSession?.epoch===radio.epoch?radio.nativeVoxSession.value:'stop-unconfirmed');
  const stopNeeded=$derived(needsNativeVoxStop(radio, now));
  const armReady=$derived(available&&radio.status==='ready'&&!busy&&radio.manualTx.phase==='idle'&&readingIsFresh(radio,radio.tx,now)&&radio.tx.value===false&&readingIsFresh(radio,radio.vox,now)&&radio.vox.value===false&&radio.pmsScan?.value!=='active'&&radio.pmsScan?.value!=='unknown');
  let error=$state('');
  async function act(run:()=>Promise<void>){error='';try{await run();}catch(cause){error=cause instanceof Error?cause.message:t('Nie potwierdzono operacji VOX.');}}
</script>

<section class="instrument vox-card" aria-label={t('Natywny VOX radia')}>
  <h2>{t('VOX NATYWNY')}</h2>
  <p role="status">{t('Stan')}: {phase==='unavailable'?t('brak bieżącego odczytu'):phase==='disarmed'?t('VX OFF potwierdzony'):phase==='arm-requested'?t('uzbrajanie'):phase==='armed-rx'?t('uzbrojony, RX'):phase==='triggered-tx'?t('wyzwolony, TX'):phase==='disarming'?t('rozbrajanie'):t('niepotwierdzony')}</p>
  <div class="vox-actions">
    {#if available}<button disabled={!armReady||stopNeeded} onclick={()=>void act(onarm)}>Arm VOX</button>{/if}
    {#if stopNeeded}<button disabled={radio.status!=='ready'||(busy&&phase!=='arm-requested')||!stopNeeded} onclick={()=>void act(onstop)}>STOP VOX</button>{/if}
  </div>
  {#if !available}<small>{t('Arm niedostępny: brak zaakceptowanego profilu native VOX dla tego stanowiska.')}</small>{/if}
  {#if error}<small role="alert">{error}</small>{/if}
</section>

<style>
  .vox-card{padding:8px 10px}.vox-card h2{font-size:.75rem;margin:.2rem 0}.vox-card p,.vox-card small{margin:.25rem 0;font-size:.72rem;line-height:1.35}.vox-actions{display:flex;gap:6px}.vox-actions button{flex:1;min-width:0;padding:5px 7px}
</style>
