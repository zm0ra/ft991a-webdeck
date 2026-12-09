<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '../i18n/language.svelte';

  let { version, canReload }: { version: string; canReload: boolean } = $props();
  let checking = $state(false);
  let available = $state('');
  let message = $state('');

  async function check(manual = false) {
    if (checking) return;
    checking = true;
    if (manual) message = '';
    try {
      const response = await fetch('/version.json', {
        cache: 'no-store',
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) throw new Error('Version request failed');
      const release = await response.json();
      if (typeof release.version !== 'string' || !/^\d+\.\d+\.\d+(?:-dev\.\d+|-[a-f0-9]{12})?$/.test(release.version)) {
        throw new Error('Invalid release version');
      }
      available = release.version === version ? '' : release.version;
      message = !available && manual ? 'Masz aktualną wersję.' : '';
    } catch {
      if (manual) message = 'Nie udało się sprawdzić aktualizacji.';
    } finally {
      checking = false;
    }
  }

  onMount(() => {
    const checkVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    void check();
    const timer = window.setInterval(checkVisible, 5 * 60_000);
    document.addEventListener('visibilitychange', checkVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkVisible);
    };
  });

  function applyUpdate() {
    if (available && canReload) window.location.reload();
  }
</script>

{#if available}
  <button type="button" disabled={!canReload} onclick={applyUpdate}>
    {t('Aktualizuj do')} {available}
  </button>
  {#if !canReload}
    <span role="status">{t("Rozłącz CAT i zakończ odbiór lub nagrywanie przed aktualizacją.")}</span>
  {/if}
{:else}
  <button type="button" disabled={checking} onclick={() => void check(true)}>
    {checking ? t("Sprawdzam wersję…") : t("Sprawdź aktualizacje")}
  </button>
  {#if message}<span role="status">{t(message)}</span>{/if}
{/if}
