<script lang="ts">
  import {t} from '../i18n/language.svelte';
  import { controlHelp } from "./control-help";
  import RadioSlider from './RadioSlider.svelte';
  import type { ControlKey, ControlValue } from '../cat/control-codec';

  let { adjustableIf, manualNotchSupported, read, write, ready, status, reason }: {
    adjustableIf: boolean; manualNotchSupported: boolean;
    read: (key: ControlKey) => ControlValue | undefined;
    write: (key: ControlKey, value: ControlValue) => Promise<void>;
    ready: boolean; status: string; reason: string;
  } = $props();

  type Dial = { key: ControlKey; min: number; max: number; step: number; nudge: number; caption: string; unit: string };
  type Filter = { name: string; problem: string; hint: string; toggle?: ControlKey; dial?: Dial };
  const filters: Filter[] = [
    { name: 'CONTOUR', problem: t('Barwa mowy'), toggle: 'contour',
      hint: 'Włącz filtr i przesuwaj środek po 100 Hz podczas rozmowy. Zatrzymaj się tam, gdzie najłatwiej rozróżnić słowa. Wyłącz i włącz filtr, żeby porównać. W menu radia 112 CONTOUR LEVEL określa tłumienie lub podbicie, a 113 CONTOUR WIDTH szerokość.',
      dial: {key:'contourFrequency', min:10, max:3200, step:1, nudge:100, caption:t('Środek CONTOUR'), unit:' Hz'} },
    { name: 'NOTCH', problem: t('Stały pisk'), toggle: 'manualNotch',
      hint: t('Włącz NOTCH. Przesuń częstotliwość w okolice pisku, a potem dostrój po 10 Hz do najcichszego punktu.'),
      dial: {key:'notchFrequency', min:10, max:3200, step:10, nudge:10, caption:t('Częstotliwość NOTCH'), unit:' Hz'} },
    { name: 'DNF', problem: t('Wędrujący pisk'), toggle: 'autoNotch',
      hint: t('Włącz automatyczne śledzenie tonu. Gdy pisk zniknie, porównaj mowę z wyłączonym filtrem.') },
    { name: 'IF SHIFT', problem: t('Sąsiednia stacja'),
      hint: t('Przesuwaj pasmo w lewo i w prawo. Wybierz stronę, po której sąsiednia stacja słabnie, a głos rozmówcy pozostaje czytelny. Do porównania wróć do 0 Hz.'),
      dial: {key:'ifShift', min:-1000, max:1000, step:20, nudge:100, caption:t('Przesunięcie IF'), unit:' Hz'} },
    { name: 'DNR', problem: t('Szum tła'), toggle: 'noiseReduction',
      hint: t('Włącz DNR i porównuj kolejne algorytmy na tej samej wypowiedzi. Wybierz ten, przy którym najlepiej słyszysz końcówki słów.'),
      dial: {key:'noiseReductionLevel', min:1, max:15, step:1, nudge:1, caption:'Algorytm DNR', unit:''} },
    { name: 'NB', problem: 'Trzaski impulsowe', toggle: 'noiseBlanker',
      hint: t('Włącz NB przy powtarzających się krótkich trzaskach. Porównaj głos i trzaski z filtrem włączonym i wyłączonym.') }
  ];
  let selected = $state('CONTOUR');
  const visibleFilters = $derived(filters.filter(item =>
    (item.name !== 'IF SHIFT' || adjustableIf) && (item.name !== 'NOTCH' || manualNotchSupported)));
  const filter = $derived(visibleFilters.find(item => item.name === selected) ?? visibleFilters[0]);
  const dial = $derived(filter.dial);
  const toggle = $derived(filter.toggle ? read(filter.toggle) : undefined);
  const reading = $derived(dial ? read(dial.key) : undefined);
  const value = $derived(typeof reading === 'number' ? reading : undefined);
  function nudge(direction: number) {
    if (ready && dial && value !== undefined)
      void write(dial.key, Math.max(dial.min, Math.min(dial.max, value + direction * dial.nudge)));
  }
</script>

<nav aria-label={t('Wybór filtra radia')}>
  {#each visibleFilters as item (item.name)}
    <button use:controlHelp={item.hint} aria-pressed={filter === item} onclick={() => selected = item.name}><strong>{item.name}</strong><small>{item.problem}</small></button>
  {/each}
</nav>
<section aria-label={t("Strojenie filtra")}>
  <header><h3>{filter.name}</h3>
    {#if filter.toggle}
      <button disabled={!ready || typeof toggle !== 'boolean'} title={reason}
        aria-label={t('Przełącz')+' '+filter.name} aria-pressed={typeof toggle === 'boolean' ? toggle : undefined}
        onclick={() => { if (filter.toggle && typeof toggle === 'boolean') void write(filter.toggle, !toggle); }}>
        {toggle === undefined ? t('Brak odczytu') : toggle ? t('Włączony') : t('Wyłączony')}
      </button>
    {/if}
  </header>
  <p>{filter.hint}</p>
  {#if dial}
    {#key dial.key}
      <RadioSlider label={dial.caption} caption={dial.caption} min={dial.min} max={dial.max} step={dial.step}
        reading={value} disabled={!ready} format={n => n + (dial?.unit ?? '')} commit={async n => { if (dial) await write(dial.key, n); }}/>
    {/key}
    <div class="steps">
      <button disabled={!ready || value === undefined || value <= dial.min} onclick={() => nudge(-1)}>−{dial.nudge}{dial.unit}</button>
      <button disabled={!ready || value === undefined || value >= dial.max} onclick={() => nudge(1)}>+{dial.nudge}{dial.unit}</button>
      {#if dial.key === 'ifShift'}<button disabled={!ready || value === undefined || value === 0} onclick={() => write('ifShift',0)}>{t('Wróć do 0 Hz')}</button>{/if}
    </div>
  {/if}
  <small role="status">{status || (!ready ? reason : '')}</small>
</section>
<style>
  nav {display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:5px}
  nav button {display:grid;gap:3px;text-align:left;padding:8px}
  small {color:var(--text-2)}
  button[aria-pressed=true] {border-color:#37bc99;box-shadow:inset 0 -2px #37bc99}
  section {margin-top:10px;padding:12px;border:1px solid #2c403b;border-radius:4px}
  header,.steps {display:flex;align-items:center;gap:8px}
  h3 {margin:0 auto 0 0}
  p {max-width:70ch;line-height:1.5}
  .steps {margin:8px 0}
  section :global(.rail-level) {display:grid;gap:6px}
  section :global(.rail-level span) {display:flex;justify-content:space-between}
  section :global(input[type=range]) {width:100%}
</style>
