<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import { bandScale } from './vfo-band-scale';
  let { hz, vfo, epoch, disabled = true, onchange }: {
    hz?: number; vfo: 'A' | 'B'; epoch: string; disabled?: boolean; onchange: (hz: number) => Promise<boolean>;
  } = $props();
  const scale = $derived(bandScale(hz));
  const mhz = (khz: number) => (khz / 1000).toLocaleString('pl-PL', { maximumFractionDigits: 6 });

  function wheelTuning(node: HTMLElement) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let destroyed = false;
    let pending = 0;
    let origin: number | undefined;
    let connection: string;
    let lastAt = -Infinity;
    let direction = 0;
    let fastTurns = 0;

    function schedule() {
      if (!inFlight && timer === undefined) timer = setTimeout(() => void flush(), 65);
    }

    async function flush() {
      timer = undefined;
      const delta = pending;
      pending = 0;
      if (!delta || destroyed || disabled || !scale || hz === undefined || hz !== origin || epoch !== connection) return;
      const target = Math.min(Math.round(scale.end * 1000), Math.max(Math.round(scale.start * 1000), hz + delta));
      if (target === hz) return;
      inFlight = true;
      try {
        if (await onchange(target)) origin = target;
        else pending = 0;
      } finally {
        inFlight = false;
        if (!destroyed && pending && epoch === connection) {
          schedule();
        }
      }
    }

    function turn(event: WheelEvent) {
      if ((!inFlight && disabled) || !scale || hz === undefined || !event.deltaY ||
        Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      const nextDirection = -Math.sign(event.deltaY);
      if (connection !== epoch || !pending && !inFlight && origin !== hz) {
        pending = 0;
        lastAt = -Infinity;
        connection = epoch;
      }
      if (!pending && !inFlight) origin = hz;
      fastTurns = nextDirection === direction && event.timeStamp - lastAt <= 95 ? fastTurns + 1 : 0;
      lastAt = event.timeStamp;
      direction = nextDirection;
      const step = fastTurns >= 2 ? 1000 : fastTurns === 1 ? 500 : 100;
      pending = Math.max(-10000, Math.min(10000, pending + direction * step));
      schedule();
    }

    node.addEventListener('wheel', turn, { passive: false });
    return { destroy() {
      destroyed = true;
      clearTimeout(timer);
      node.removeEventListener('wheel', turn);
    } };
  }
</script>

{#if scale}
  {@const summary = `VFO ${vfo}, pasmo ${scale.name}, ${mhz(scale.start)} do ${mhz(scale.end)} MHz, pozycja ${Math.round(scale.position)}%`}
  <div class="vfo-scale" title={disabled ? summary : summary + ' · ' + t('Kółko myszy: strojenie z przyspieszeniem')} use:wheelTuning>
    <small class="scale-caption">{t('Strojenie VFO ') + vfo + t(' (pasmo RX)')}</small>
    <input class="scale-control" type="range" aria-label={`Strojenie paskiem VFO ${vfo}`} min={scale.start * 1000} max={scale.end * 1000} step="1" value={hz} {disabled} onchange={(event) => void onchange(Number(event.currentTarget.value))} />
    <div class="segments" aria-hidden="true">
      {#each scale.parts as part}
        <span data-use={part.label} style:flex-grow={part.width}>{part.label}</span>
      {/each}
    </div>
    <div class="ticks" aria-hidden="true"></div>
    <div class="marker" style:left={scale.position + '%'} aria-hidden="true"></div>
    <div class="bounds" aria-hidden="true"><span>{mhz(scale.start)}</span><b>{scale.name}</b><span>{mhz(scale.end)} MHz</span></div>
  </div>
{:else}
  <div class="no-scale">{hz === undefined ? t('Brak odczytu') + ' VFO' : t('Poza zakresem skali pasm')}</div>
{/if}

<style>
  .vfo-scale { position:relative; margin:6px 3px 0; }
  .vfo-scale input.scale-control { position:relative; display:block; width:100%; min-height:28px; height:28px; margin:0; accent-color:var(--rx); cursor:pointer; z-index:1; }
  .scale-control:disabled { cursor:not-allowed; }
  .vfo-scale:focus-within { outline:2px solid var(--rx); outline-offset:3px; }
  .scale-caption {display:block;font:10px var(--font-ui);color:var(--text-2);}
  .segments { display:flex; height:12px; }
  .segments span { flex-basis:0; min-width:0; overflow:hidden; text-align:center; white-space:nowrap; background:#a9b5b8; color:#06110e; font:700 9px/12px var(--font-ui,sans-serif); }
  .segments [data-use^="CW"] { background:#79c794; }
  .segments [data-use="DIGI"] { background:#73bbdd; }
  .segments [data-use^="SSB"], .segments [data-use="USB"] { background:#e9a1a1; }
  .segments [data-use^="FM"] { background:#e9c16e; }
  .segments [data-use="SAT"] {background:#bc9ce4}
  .segments [data-use="BCN"] {background:#97c8bf}
  .segments [data-use="CW/DIGI"] {background:#9cd8c3}
  .ticks { height:4px; background:repeating-linear-gradient(90deg,var(--border-strong) 0 1px,transparent 1px 5%); }
  .marker { position:absolute; top:44px; height:19px; width:2px; transform:translateX(-50%); background:var(--text-1); box-shadow:0 0 0 1px #192018; }
  .marker::before { content:''; position:absolute; top:-2px; left:50%; transform:translateX(-50%); border:4px solid transparent; border-top-color:var(--text-1); }
  .bounds { display:flex; justify-content:space-between; color:var(--text-2); font:10px/13px var(--font-mono,monospace); }
  .no-scale { margin-top:6px; text-align:center; color:var(--text-3); font:10px/29px var(--font-mono,monospace); }
  @media(min-width:1051px){
    .vfo-scale input.scale-control {position:absolute;inset:0;height:20px;min-height:0;opacity:0}
    .scale-caption {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    .vfo-scale .marker {top:0}
  }
</style>
