<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { atlasRecordText } from '../radio/catalog-i18n';
  type Entry = { id: string; label: string; record: string };
  let { entries, selected, onselect }: {
    entries: readonly Entry[];
    selected?: string;
    onselect: (id: string) => void;
  } = $props();

  // Coordinates use the drawing's 920 × 334 viewBox.
  const stations: Record<string, { x: number; y: number; label: string }> = {
    FP26: { x: 62, y: 145, label: 'GND' },
    FP27: { x: 149, y: 102, label: '144/430 MHz' },
    FP28: { x: 76, y: 247, label: 'RTTY/DATA' },
    FP29: { x: 162, y: 247, label: 'TUN/LIN' },
    FP30: { x: 269, y: 247, label: 'GPS/CAT' },
    FP31: { x: 388, y: 105, label: 'DC IN' },
    FP32: { x: 386, y: 247, label: 'USB' },
    FP33: { x: 467, y: 247, label: 'EXT SPKR' },
    FP34: { x: 550, y: 247, label: 'REM/ALC' },
    FP35: { x: 545, y: 102, label: 'HF/50 MHz' },
    FP36: { x: 747, y: 155, label: 'WENTYLATOR' }
  };
  const numberedEntries = $derived(entries.flatMap((entry, index) => {
    const station = stations[entry.record];
    return station ? [{ ...entry, ...station, shortLabel: station.label, label: entry.label, number: index + 1,
      markerY: station.y > 200 ? 313 : station.y < 120 ? 25 : station.y }] : [];
  }));
  let focused = $state<string>();
  let pointed = $state<string>();
  const highlighted = $derived(focused ?? pointed ?? selected);
</script>

<figure>
  <div class="drawing">
    <svg viewBox="0 0 920 334" aria-hidden="true">
      <defs>
        <pattern id="rear-vents" width="17" height="30" patternUnits="userSpaceOnUse">
          <rect x="4" y="3" width="7" height="24" rx="3.5" fill="#19262c" />
        </pattern>
      </defs>
      <rect x="14" y="16" width="892" height="288" rx="16" class="shell" />
      <rect x="26" y="28" width="868" height="264" rx="9" class="plate" />
      <path d="M37 181h559v30H37z M209 114h127v30H209z" fill="url(#rear-vents)" />
      <path d="M610 43v234" class="line" />
      {#each [[42, 44], [878, 44], [42, 276], [878, 276]] as [x, y]}
        <circle cx={x} cy={y} r="5" class="line" />
        <path d={`M${x - 3} ${y}h6`} class="line" />
      {/each}
      {#each numberedEntries as item (item.record)}
        <g transform={`translate(${item.x} ${item.y})`} class:lit={highlighted === item.id}>
          {#if item.record === 'FP36'}
            <rect x="-112" y="-112" width="224" height="224" rx="10" class="socket" />
            <circle r="99" class="insert" />
            {#each [26, 45, 64, 83, 98] as radius}
              <circle r={radius} class="line" />
            {/each}
            <path d="M-91-91 91 91M-91 91 91-91" class="line" />
            {#each [[-91, -91], [91, -91], [-91, 91], [91, 91]] as [x, y]}
              <circle cx={x} cy={y} r="6" class="socket" />
            {/each}
          {:else if item.record === 'FP31'}
            <rect x="-47" y="-30" width="94" height="60" rx="6" class="socket" />
            <path d="M-37-15h74v30h-74z" class="insert" />
            {#each [-27, -9, 9, 27] as x}
              <rect {x} y="-5" width="8" height="10" rx="1" class="line" />
            {/each}
          {:else if item.record === 'FP30'}
            <rect x="-48" y="-22" width="96" height="44" rx="7" class="socket" />
            <path d="M-32-12h64l-7 24h-50z" class="insert" />
            {#each [-20, -10, 0, 10, 20] as x}
              <circle cx={x} cy="-4" r="2" class="pin" />
            {/each}
            {#each [-15, -5, 5, 15] as x}
              <circle cx={x} cy="5" r="2" class="pin" />
            {/each}
          {:else if item.record === 'FP32'}
            <rect x="-22" y="-23" width="44" height="46" rx="4" class="socket" />
            <path d="M-12 12v-19l5-6H7l5 6v19z" class="insert" />
            <rect x="-6" y="0" width="12" height="5" rx="1" class="pin" />
          {:else}
            {@const antenna = item.record === 'FP27' || item.record === 'FP35'}
            {@const radius = antenna ? 28 : item.record === 'FP26' ? 13 : 20}
            <circle r={radius} class="socket" />
            <circle r={radius - 6} class="insert" />
            {#if item.record === 'FP28' || item.record === 'FP29'}
              <path d="M-4-10h8M-5-3h.1m9.9 0h.1M-7 4h.1m6.9 2h.1m6.9-2h.1" class="line" stroke-linecap="round" />
            {:else}
              <circle r={antenna ? 6 : 4} class="pin" />
            {/if}
          {/if}
          <text y={item.record === 'FP36' ? 134 : item.y > 200 ? -31 : -40}>{t(item.shortLabel)}</text>
        </g>
      {/each}
      {#each numberedEntries as item (item.record)}
        {#if item.markerY !== item.y}
          <path d={item.y > 200
            ? `M${item.x} ${item.y + 24}v${item.markerY - item.y - 24}`
            : `M${item.x} ${item.markerY}v22`} class="line" />
        {/if}
      {/each}
    </svg>
    {#each numberedEntries as item (item.record)}
      <button type="button" class="marker" aria-label={`${t('Pokaż opis')}: ${atlasRecordText(item.label)}`}
        aria-pressed={selected === item.id} class:lit={highlighted === item.id}
        style:left={`${item.x / 9.2}%`} style:top={`${item.markerY / 3.34}%`}
        onpointerenter={() => { pointed = item.id; }} onpointerleave={() => { pointed = undefined; }}
        onfocus={() => { focused = item.id; }} onblur={() => { focused = undefined; }}
        onclick={() => onselect(item.id)}>{item.number}</button>
    {/each}
  </div>
  <ol aria-label={t("Elementy tylnego panelu")}>
    {#each numberedEntries as item (item.record)}
      <li><button type="button" class="legend" class:lit={highlighted === item.id}
        aria-pressed={selected === item.id}
        onpointerenter={() => { pointed = item.id; }} onpointerleave={() => { pointed = undefined; }}
        onfocus={() => { focused = item.id; }} onblur={() => { focused = undefined; }}
        onclick={() => onselect(item.id)}><span>{item.number}</span>{atlasRecordText(item.label)}</button></li>
    {/each}
  </ol>
  <figcaption>{t('Tylny panel FT-991A · schemat orientacyjny')}</figcaption>
</figure>

<style>
  figure { margin: 0; min-width: 0; }
  .drawing { position: relative; }
  svg { display: block; width: 100%; }
  .shell { fill: #11191d; }
  .plate { fill: #34444b; stroke: #859aa2; }
  .socket { fill: #26363d; stroke: #a7bac1; stroke-width: 2; }
  .insert { fill: #131e22; stroke: #879fa9; stroke-width: 1.5; }
  .line { fill: none; stroke: #a1b5bc; stroke-width: 2; }
  .pin { fill: #bfced3; }
  text { fill: #f0f5f6; font: 600 13px var(--font-ui); text-anchor: middle; }
  g.lit .socket { fill: #315a5c; stroke: #79ead7; stroke-width: 4; }
  .marker { position: absolute; transform: translate(-50%, -50%); border: 1px solid #a7bac1; border-radius: 50%; width: 23px; height: 23px; min-height: 0; min-width: 0; padding: 0; background: #19272c; color: #fff; font: 700 11px var(--font-ui); }
  .marker.lit { background: #85ecda; color: #10191c; }
  figcaption { margin-top: 4px; color: var(--text-3); font-size: 11px; }
  ol { list-style: none; padding: 0; margin: 8px 0 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr)); gap: 5px; }
  .legend { width: 100%; text-align: left; min-height: 32px; border: 1px solid var(--border-strong); border-radius: 4px; color: var(--text-1); background: var(--bg-elevated); font: inherit; }
  .legend.lit { border-color: var(--rx); box-shadow: inset 0 0 0 1px var(--rx); }
  .legend span { display: inline-block; min-width: 2em; font-weight: 700; }
  button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
  @media (pointer: coarse) { .legend { min-height: 44px; } }
</style>
