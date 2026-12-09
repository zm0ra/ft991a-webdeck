<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { swrColor, type SwrPoint } from '../features/measurements/swr-map';
  let { points, tuneHz, actualTuneHz, plannedOff, tunePoint }: { points: SwrPoint[]; tuneHz: number; actualTuneHz?: number; plannedOff?: number | null; tunePoint?: { off: number | null; on: number | null } } = $props();
  const id = $props.id();
  const traces = [{ key: 'off', color: '#67b9ff', label: 'ATU OFF' }, { key: 'on', color: '#c4a4ff', label: 'ATU ON' }] as const;
  const has50W = $derived(points.some(point => point.on50 != null));
  const left = 60, right = 858, top = 36, bottom = 290;
  const lo = $derived(points[0]?.hz ?? 0);
  const hi = $derived(points.at(-1)?.hz ?? 1);
  const max = $derived(Math.ceil(points.reduce((highest, point) => Math.max(highest, point.on ?? 1, point.off ?? 1, point.on50 ?? 1), Math.max(3, tunePoint?.off ?? 1, tunePoint?.on ?? 1, plannedOff ?? 1)) * 2) / 2);
  const plottedTuneHz = $derived(actualTuneHz ?? tuneHz);
  const x = (hz: number) => left + (hz - lo) / (hi - lo) * (right - left);
  const y = (swr: number) => bottom - (swr - 1) / (max - 1) * (bottom - top);
  const valueY = (key: 'off' | 'on', index: number) => {
    const value = points[index]?.[key];
    return value == null ? null : y(value);
  };
  const slope = (key: 'off' | 'on', index: number) => {
    const left = index > 0 ? valueY(key, index - 1) : null;
    const here = valueY(key, index);
    const right = index + 1 < points.length ? valueY(key, index + 1) : null;
    if (here == null) return 0;
    const prevDx = index > 0 ? x(points[index]!.hz) - x(points[index - 1]!.hz) : 0;
    const nextDx = index + 1 < points.length ? x(points[index + 1]!.hz) - x(points[index]!.hz) : 0;
    const before = left == null || prevDx <= 0 ? null : (here - left) / prevDx;
    const after = right == null || nextDx <= 0 ? null : (right - here) / nextDx;
    if (before == null) return after ?? 0;
    if (after == null) return before;
    if (before * after <= 0) return 0;
    const w1 = 2 * nextDx + prevDx, w2 = nextDx + 2 * prevDx;
    return (w1 + w2) / (w1 / before + w2 / after);
  };
  const controls = (key: 'off' | 'on', index: number) => {
    const next = points[index + 1];
    const startY = valueY(key, index), endY = valueY(key, index + 1);
    if (!next || startY == null || endY == null) return null;
    const startX = x(points[index]!.hz), endX = x(next.hz), dx = endX - startX;
    const delta = (endY - startY) / dx;
    let m0 = slope(key, index), m1 = slope(key, index + 1);
    if (delta === 0) { m0 = 0; m1 = 0; }
    else {
      let a = m0 / delta, b = m1 / delta;
      if (a < 0 || b < 0) { m0 = 0; m1 = 0; a = 0; b = 0; }
      const norm = a * a + b * b;
      if (norm > 9) { const scale = 3 / Math.sqrt(norm); m0 = scale * a * delta; m1 = scale * b * delta; }
    }
    return { startX, startY, endX, endY, c1x: startX + dx / 3, c1y: startY + m0 * dx / 3,
      c2x: endX - dx / 3, c2y: endY - m1 * dx / 3 };
  };
  const segmentPath = (key: 'off' | 'on', index: number) => {
    const c = controls(key, index);
    return c ? `M ${c.startX} ${c.startY} C ${c.c1x} ${c.c1y}, ${c.c2x} ${c.c2y}, ${c.endX} ${c.endY}` : '';
  };
  const segmentLength = (key: 'off' | 'on', index: number) => {
    const c = controls(key, index);
    if (!c) return 0;
    let length = 0, px = c.startX, py = c.startY;
    for (let step = 1; step <= 12; step++) {
      const t = step / 12, u = 1 - t;
      const cx = u ** 3 * c.startX + 3 * u ** 2 * t * c.c1x + 3 * u * t ** 2 * c.c2x + t ** 3 * c.endX;
      const cy = u ** 3 * c.startY + 3 * u ** 2 * t * c.c1y + 3 * u * t ** 2 * c.c2y + t ** 3 * c.endY;
      length += Math.hypot(cx - px, cy - py); px = cx; py = cy;
    }
    return length;
  };
  const dashOffset = (key: 'off' | 'on', index: number) => {
    let length = 0;
    for (let cursor = index - 1; cursor >= 0; cursor--) {
      if (valueY(key, cursor) == null || valueY(key, cursor + 1) == null) break;
      length += segmentLength(key, cursor);
    }
    return length;
  };
  const mhz = (hz: number, precision = 3) => (hz / 1e6).toFixed(precision);
  const format = (value: number | null) => value === null ? 'brak' : value.toFixed(2);
  let selected = $state(0);
  const point = $derived(points[Math.min(selected, points.length - 1)]);
  const ticks = $derived([...new Set([1, 1.5, 2, 3, max])].sort((a, b) => a - b));
  function gradientStops(a: number, b: number) {
    const stops = [0, 1];
    if (a !== b) {
      for (const threshold of [1.5, 2, 3]) {
        const offset = (threshold - a) / (b - a);
        if (offset > 0 && offset < 1) stops.push(offset);
      }
    }
    return stops.sort((first, second) => first - second).map(offset => ({ offset, color: swrColor(a + (b - a) * offset) }));
  }
</script>

<div class="legend">
  {#each traces as trace}
    <span><i class:matched={trace.key === 'on'}></i>{trace.label} · 5 W</span>
  {/each}
  {#if plannedOff != null}<span><i class="planned-marker"></i>Planowany punkt OFF</span>{/if}
  {#if tunePoint?.off != null}<span><i class="tune-off-marker"></i>Rzeczywisty TUNE OFF</span>{/if}
  {#if tunePoint?.on != null}<span><i class="tune-on-marker"></i>Rzeczywisty TUNE ON</span>{/if}
  {#if has50W}<span><i class="power-marker"></i>ATU ON · 50 W</span>{/if}
  <span class="quality">SWR <i></i> 1,5 / 2 / 3+</span>
</div>

<svg viewBox="0 0 900 329" role="img" aria-label={t("Wykres SWR według częstotliwości. Dane punktowe dostępne pod wykresem.")}>
  <title>Mapa SWR</title>
  {#each ticks as tick}
    <line class="grid" x1={left} x2={right} y1={y(tick)} y2={y(tick)} />
    <text x={left - 10} y={y(tick) + 4} text-anchor="end">{tick.toFixed(1)}</text>
  {/each}
  {#each [0, 1, 2, 3, 4] as index}
    {@const hz = lo + (hi - lo) * index / 4}
    <line class="grid" x1={x(hz)} x2={x(hz)} y1={top} y2={bottom} />
    <text x={x(hz)} y={bottom + 25} text-anchor="middle">{mhz(hz)}</text>
  {/each}
  <text x={left} y={top - 14}>SWR</text>
  <text x={right + 12} y={bottom + 25}>MHz</text>
  {#if actualTuneHz !== undefined && actualTuneHz !== tuneHz}<line class="plan-tune" x1={x(tuneHz)} x2={x(tuneHz)} y1={top} y2={bottom} /><text class="plan-label" x={x(tuneHz)} y={top - 14} text-anchor="middle">Plan {mhz(tuneHz)}</text>{/if}
  <line class="tune" x1={x(plottedTuneHz)} x2={x(plottedTuneHz)} y1={top} y2={bottom} />
  <text x={x(plottedTuneHz)} y={top - 14} text-anchor="middle">{actualTuneHz !== undefined ? 'TUNE' : 'Plan TUNE'} {mhz(plottedTuneHz)}</text>
  {#if point}
    <line class="cursor" x1={x(point.hz)} x2={x(point.hz)} y1={top} y2={bottom} />
  {/if}
  {#each traces as trace}
    {#each points as sample, index (sample.hz)}
      {@const value = sample[trace.key]}
      {@const next = points[index + 1]}
      {@const end = next?.[trace.key]}
      {#if value != null && next && end != null}
        {@const gradient = `${id}-${trace.key}-${index}`}
        <defs>
          <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1={x(sample.hz)} x2={x(next.hz)} y1="0" y2="0">
            {#each gradientStops(value, end) as stop}
              <stop offset={stop.offset} stop-color={stop.color} />
            {/each}
          </linearGradient>
        </defs>
        <path class="result-outline" d={segmentPath(trace.key, index)} stroke={trace.key === 'on' ? '#e7dcff' : '#08121a'} stroke-width={trace.key === 'on' ? 5 : 6} stroke-linecap="round" stroke-dasharray={trace.key === 'on' ? '12 10' : undefined} stroke-dashoffset={trace.key === 'on' ? -dashOffset(trace.key, index) : undefined} />
        <path class="result-line" d={segmentPath(trace.key, index)} stroke={`url(#${gradient})`} stroke-width={trace.key === 'on' ? 2.8 : 3.5} stroke-linecap="round" stroke-dasharray={trace.key === 'on' ? '12 10' : undefined} stroke-dashoffset={trace.key === 'on' ? -dashOffset(trace.key, index) : undefined} />
      {/if}
      {#if value != null}
        <circle cx={x(sample.hz)} cy={y(value)} r={point?.hz === sample.hz ? 4.5 : 2.5} fill={swrColor(value)} />
      {/if}
    {/each}
  {/each}
  {#if plannedOff != null}
    <path class="planned-point" d={`M ${x(tuneHz)} ${y(plannedOff) - 5} L ${x(tuneHz) + 5} ${y(plannedOff) + 4} L ${x(tuneHz) - 5} ${y(plannedOff) + 4} Z`} fill={swrColor(plannedOff)} stroke="#e8f1f8" stroke-width="1.5">
      <title>{mhz(tuneHz, 6)} {t("MHz · Planowany środek · ATU OFF · 5 W · SWR")} {format(plannedOff)}</title>
    </path>
  {/if}
  {#each points as sample (sample.hz)}
    {#if sample.on50 != null}
      <rect class="power-result" x={x(sample.hz) - 4} y={y(sample.on50) - 4} width="8" height="8"
        transform={`rotate(45 ${x(sample.hz)} ${y(sample.on50)})`} fill="#ffca70" stroke="#432500" stroke-width="1">
        <title>{mhz(sample.hz, 6)} MHz · ATU ON · 50 W · SWR {format(sample.on50)}</title>
      </rect>
    {/if}
  {/each}
  {#if tunePoint?.off != null}
    <rect class="tune-point-off" x={x(actualTuneHz ?? tuneHz) - 4} y={y(tunePoint.off) - 4} width="8" height="8" fill={swrColor(tunePoint.off)} stroke="#67b9ff" stroke-width="2">
      <title>{mhz(actualTuneHz ?? tuneHz, 6)} MHz · Punkt TUNE · ATU OFF · 5 W · SWR {format(tunePoint.off)}</title>
    </rect>
  {/if}
  {#if tunePoint?.on != null}
    <path class="tune-point-on" d={`M ${x(actualTuneHz ?? tuneHz)} ${y(tunePoint.on) - 5} L ${x(actualTuneHz ?? tuneHz) + 5} ${y(tunePoint.on)} L ${x(actualTuneHz ?? tuneHz)} ${y(tunePoint.on) + 5} L ${x(actualTuneHz ?? tuneHz) - 5} ${y(tunePoint.on)} Z`} fill={swrColor(tunePoint.on)} stroke="#c4a4ff" stroke-width="2">
      <title>{mhz(actualTuneHz ?? tuneHz, 6)} MHz · Punkt TUNE · ATU ON · 5 W · SWR {format(tunePoint.on)}</title>
    </path>
  {/if}
</svg>

{#if point}
  <label class="point">Punkt pomiarowy
    <input type="range" min="0" max={points.length - 1} bind:value={selected}
      aria-valuetext={`${mhz(point.hz, 6)} MHz, ATU OFF ${format(point.off)}, ATU ON ${format(point.on)}${has50W ? ', 50 W ' + format(point.on50 ?? null) : ''}`} />
    <output>{mhz(point.hz, 6)} MHz · OFF {format(point.off)} · ON {format(point.on)}{#if has50W} · 50 W {format(point.on50 ?? null)}{/if}</output>
  </label>
{/if}

<style>
  svg{display:block;width:100%;height:auto;background:var(--bg-base,#0c131a);border:1px solid var(--border,#263747);border-radius:4px}
  text{fill:var(--text-secondary,#a4b9cc);font-size:13px;font-variant-numeric:tabular-nums}
  .grid,.cursor,.tune{stroke:#3a4c5c;stroke-dasharray:3 4}
  .cursor{stroke:#96aabc}.tune{stroke:#5f829b}
  .legend,.point{display:flex;flex-wrap:wrap;align-items:center;gap:12px;font-size:.85rem}
  .legend{margin-bottom:8px}.point{margin-top:8px}
  .legend span{display:inline-flex;align-items:center;gap:6px}
  .legend i{width:24px;border-top:3px solid #d6e0e8}
  .legend .matched{border-top:3px dashed #d6e0e8}
  .legend .power-marker{width:7px;height:7px;margin:0 6px;border:0;background:#ffca70;transform:rotate(45deg)}
  .legend .planned-marker,.legend .tune-off-marker,.legend .tune-on-marker{width:8px;height:8px;margin:0 6px;border:1.5px solid #e8f1f8;border-top:0;transform:none}
  .legend .planned-marker{background:#ffca51;clip-path:polygon(50% 0,100% 100%,0 100%)}
  .legend .tune-off-marker{background:#41de9d}
  .legend .tune-on-marker{background:#41de9d;transform:rotate(45deg)}
  .quality i{width:50px;height:4px;border:0;background:linear-gradient(90deg,#41de9d,#ffca51,#ff5564)}
  output{font-variant-numeric:tabular-nums}
</style>
