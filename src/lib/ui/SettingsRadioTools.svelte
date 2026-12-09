<script lang="ts">
  import RadioToolSection from './RadioToolSection.svelte';
  import type { RadioSession } from '../radio/session';
  import type { RadioSnapshot } from '../radio/session-types';
  let { section, radio, session }: { section: string; radio: RadioSnapshot; session: RadioSession | null } = $props();
</script>

{#key section + ':' + radio.epoch}
  <RadioToolSection {section} {radio} {session} />
{/key}
