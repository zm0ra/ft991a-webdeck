<script lang="ts">
  import { frontParts, frontWidth, frontHeight } from './atlas-front';
  let { highlighted }: { highlighted?: string } = $props();
</script>

<svg viewBox={`0 0 ${frontWidth} ${frontHeight}`} aria-hidden="true">
  <rect x="8" y="12" width="984" height="316" rx="18" fill="#11191d" />
  <rect x="18" y="22" width="964" height="296" rx="12" fill="#34444b" stroke="#859aa2" />
  <rect x="523" y="40" width="365" height="268" rx="12" fill="#233138" />
  <text x="267" y="48" class="brand">YAESU FT-991A</text>
  {#each Object.entries(frontParts) as [id, part] (id)}
    <g transform={`translate(${part.x} ${part.y})`} class:lit={highlighted === id}>
      {#if part.kind === 'screen'}
        <rect x={-part.w/2} y={-part.h/2} width={part.w} height={part.h} rx="8" class="part" />
        <path d="M-151-66h302M-151-45h302m-302 0v118h302V-45M-151 84h302" class="mark" />
        <path d="M-150 19h94l12-10 13 12 23-3 10-19 10 16 21 5 17-11 13 10h87" class="trace" />
        <text x="-120" y="-81">VFO-A</text><text x="98" y="-81">14.195 MHz</text>
        <text y="100">EKRAN DOTYKOWY</text>
      {:else if part.kind === 'led'}
        <rect x={-part.w/2} y={-part.h/2} width={part.w} height={part.h} rx="4" class="part" />
        {#each ['RX', 'TX', 'A', 'B'] as label, index}
          <circle cx={-132 + index * 80} r="3" fill="#78cbbb" />
          <text x={-114 + index * 80} y="4">{label}</text>
        {/each}
      {:else if part.kind === 'knob'}
        <circle r={part.w/2} class="part" />
        <circle r={part.w/2 - 5} class="mark" />
        {#if id === 'FP16'}
          <circle r="63" class="mark" /><circle cx="23" cy="-19" r="13" class="part" />
          <text y="108">STROJENIE</text>
        {:else}
          <path d={`M0 ${6-part.w/2}v9`} class="mark" />
          <text y={part.h/2 + 14}>{part.label}</text>
        {/if}
      {:else if part.kind === 'jack'}
        <rect x={-part.w/2} y={-part.h/2} width={part.w} height={part.h} rx={id === 'FP04' ? 4 : 15} class="part" />
        <circle r="5" class="mark" /><text y={part.h/2 + 15}>{part.label}</text>
      {:else}
        <rect x={-part.w/2} y={-part.h/2} width={part.w} height={part.h} rx="4" class="part" />
        <text y="4">{part.label}</text>
      {/if}
    </g>
  {/each}
</svg>

<style>
  svg { display: block; width: 100%; }
  .part { fill: #19272d; stroke: #adbec5; stroke-width: 1.5; }
  .mark, .trace { fill: none; stroke: #91a7af; }
  .trace { stroke: #8de0d1; stroke-width: 1.5; }
  text { text-anchor: middle; fill: #f0f5f6; font: 600 10px var(--font-ui); }
  .brand { font-size: 15px; letter-spacing: 2px; }
  g.lit > .part { fill: #315a5c; stroke: #79ead7; stroke-width: 4; }
</style>
