<script lang="ts">
  import '../app.css';
  import { onMount } from 'svelte';
  import { restoreTheme } from '../lib/ui/theme.svelte';
  import {restoreLanguage} from '../lib/i18n/language.svelte';
  onMount(restoreTheme);
  onMount(restoreLanguage);
  import Station from '../lib/shell/Station.svelte';
  let { children } = $props();
</script>
<svelte:head>
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="icon" type="image/png" href="/icons/webdeck-192.png" />
</svelte:head>
<Station />
{@render children()}
