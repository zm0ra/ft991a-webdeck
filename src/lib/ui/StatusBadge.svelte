<script lang="ts">
  interface Props {
    status: string;
    label: string;
  }

  let { status, label }: Props = $props();
  const statuses: Record<string, { text: string; mark: string; tone: string }> = {
    connected: { text: 'Połączono', mark: '+', tone: 'positive' },
    ready: { text: 'Gotowe', mark: '+', tone: 'positive' },
    fresh: { text: 'Bieżąca obserwacja', mark: '+', tone: 'positive' },
    confirmed: { text: 'Potwierdzono odczytem', mark: '+', tone: 'positive' },
    readback: { text: 'Odczyt radia', mark: '+', tone: 'positive' },
    rx: { text: 'Raport RX', mark: 'RX', tone: 'positive' },
    tx: { text: 'Raport TX', mark: 'TX', tone: 'danger' },
    pending: { text: 'Oczekuje', mark: '...', tone: 'warning' },
    requested: { text: 'Żądanie', mark: '>', tone: 'warning' },
    locked: { text: 'Zablokowano', mark: '!', tone: 'warning' },
    inhibited: { text: 'Inhibit', mark: '!', tone: 'danger' },
    error: { text: 'Błąd', mark: '!', tone: 'danger' },
    mismatch: { text: 'Niezgodny odczyt', mark: '!', tone: 'danger' },
    unsupported: { text: 'Nieobsługiwane', mark: '-', tone: 'neutral' },
    'manual-only': { text: 'Obsługa na radiu', mark: 'R', tone: 'neutral' },
    disconnected: { text: 'Odłączono', mark: '-', tone: 'neutral' },
    stale: { text: 'Nieaktualne', mark: '?', tone: 'warning' },
    historical: { text: 'Historyczne', mark: 'H', tone: 'neutral' },
    unavailable: { text: 'Niedostępne', mark: '?', tone: 'neutral' },
    unknown: { text: 'Nieustalone', mark: '?', tone: 'neutral' }
  };
  const presentation = $derived(Object.prototype.hasOwnProperty.call(statuses, status) ? statuses[status] : statuses.unknown);
</script>

<span class="status-badge" data-tone={presentation.tone}>
  <span class="status-mark" aria-hidden="true">{presentation.mark}</span>
  <span class="status-label">{label}</span>
  <span class="status-text">{presentation.text}</span>
</span>

<style>
  .status-badge { display:inline-flex; align-items:center; gap:5px; max-width:100%; padding:3px 6px; border:1px solid var(--border); border-radius:3px; background:var(--bg-panel-2); color:var(--text-2); font-size:10px; line-height:1.4; }
  .status-mark { font:600 9px var(--font-mono); }
  .status-label { font-weight:600; }
  .status-text { color:var(--text-3); }
  .status-badge[data-tone='positive'] { border-color:var(--ok-dim); color:var(--ok); }
  .status-badge[data-tone='warning'] { border-color:var(--warn-dim); color:var(--warn); }
  .status-badge[data-tone='danger'] { border-color:var(--danger-dim); color:var(--danger); }
</style>
