<script lang="ts">
  import {languages, language, setLanguage, t} from '../i18n/language.svelte';
  const current = $derived(languages.find(([code]) => code === language.code) ?? languages[0]);
</script>
<label class="picker">
  <span aria-hidden="true">{current[1]} ▾</span>
  <select aria-label={t('Język')} title={t('Język')} value={language.code}
    onchange={event => {
      const select = event.currentTarget;
      const match = languages.find(([code]) => code === select.value);
      if (match) void setLanguage(match[0]).then(applied => {
        if (applied === false) select.value = language.code;
      });
    }}>
    {#each languages as [code, flag, name]}<option value={code} lang={code}>{flag} {name}</option>{/each}
  </select>
</label>
<style>
  .picker {display:inline-flex;position:relative;align-items:center;justify-content:center;min-height:30px;padding:0 6px;border:1px solid var(--border);border-radius:5px;background:var(--bg-panel-2);white-space:nowrap;cursor:pointer}
  select {position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
  .picker:focus-within {outline:2px solid var(--rx)}
</style>
