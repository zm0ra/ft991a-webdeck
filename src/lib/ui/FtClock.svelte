<script lang="ts">
  import { onMount } from 'svelte';
  let label = $state('NTP · pomiar…');
  let detail = $state('Porównanie zegara komputera z czasem NTP.');
  let warn = $state(false);
  onMount(() => {
    let controller: AbortController | undefined;
    let closed = false;
    async function measure() {
      if (document.hidden || controller || closed) return;
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 4000);
      const start = Date.now(), mono = performance.now();
      try {
        const response = await fetch('/api/clock', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw Error();
        const data = await response.json();
        const end = Date.now(), roundTrip = performance.now() - mono;
        if (closed) return;
        if (!Number.isFinite(data.unixMs) || !Number.isFinite(data.errorMs) || data.errorMs < 0 ||
            Math.abs(end - start - roundTrip) > 25) throw Error();
        const offset = Math.round(start + roundTrip / 2 - data.unixMs);
        const bound = Math.ceil(data.errorMs + roundTrip / 2 + 1);
        label = 'NTP ' + (offset >= 0 ? '+' : '') + offset + ' ±' + bound + ' ms';
        detail = 'Zegar komputera względem ' + data.source + '. Plus oznacza, że komputer się spieszy. Pomiar o ' +
          new Date(end).toISOString().slice(11, 19) + ' UTC. Dokładność uwzględnia drogę przez serwer.';
        warn = Math.abs(offset) + bound > 500;
      } catch {
        if (closed) return;
        label = 'NTP · brak pomiaru';
        detail = 'Brak świeżego pomiaru różnicy czasu. Ponowna próba nastąpi automatycznie.';
        warn = true;
      } finally {
        clearTimeout(timeout);
        controller = undefined;
      }
    }
    void measure();
    const interval = setInterval(measure, 60000);
    document.addEventListener('visibilitychange', measure);
    return () => { closed = true; controller?.abort(); clearInterval(interval); document.removeEventListener('visibilitychange', measure); };
  });
</script>

<span class="ft-clock" class:warn title={detail}>{label}</span>

<style>
  .ft-clock {font-variant-numeric:tabular-nums; white-space:nowrap; font-size:.85em}
  .warn {color:var(--warning, #e6b35c)}
</style>
