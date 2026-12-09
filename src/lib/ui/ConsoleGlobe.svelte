<script lang="ts">
  import { t } from '../i18n/language.svelte';
  // Orthographic rendering of the public-domain Natural Earth 1:50m country polygons.
  import earth from './console-earth.webp';
</script>
<div class="sky" aria-label={t("Globus z granicami państw")} role="img">
  <img src={earth} alt="" draggable="false" />
</div>
<style>
  .sky{position:relative;width:100%;height:100%;overflow:hidden;isolation:isolate;display:grid;place-items:center;min-height:0;background:radial-gradient(ellipse at 48% 49%,#09212a 0%,#060e15 47%,#03080c 80%)}
  .sky::before{content:'';position:absolute;inset:0;background-image:radial-gradient(circle at 16px 21px,#bfdadfa6 .65px,transparent 1px),radial-gradient(circle at 42px 71px,#82b9c68c .55px,transparent 1px),radial-gradient(circle at 61px 44px,#6a989c7a .7px,transparent 1px);background-size:113px 139px,157px 163px,191px 181px}
  img{position:absolute;width:91%;height:91%;object-fit:contain;filter:drop-shadow(0 0 8px #2ce3cb5c);user-select:none;pointer-events:none}
</style>
