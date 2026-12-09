<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import Card from './SettingsCard.svelte';
  import { meterCalibration, meterCurve, meterKeys, meterRange, parseMeterCurve, saveMeterCalibration, type MeterKey } from '../radio/meter-calibration';
  import { rawAlcToPercent, rawPowerToWatts, rawSMeterToUnits, rawSwrToRatio } from '../radio/meters';
  import { readingIsFresh, type RadioSnapshot } from '../radio/session-types';
  let { radio, now }: { radio: RadioSnapshot; now: number } = $props();
  const meters = {
    S: { label: 'S-metr (S0 do S9)', reading: 'sMeter', convert: rawSMeterToUnits },
    PO: { label: 'Moc wyjściowa (W)', reading: 'powerOutputRaw', convert: rawPowerToWatts },
    SWR: { label: 'SWR', reading: 'swrRaw', convert: rawSwrToRatio },
    ALC: { label: 'ALC (%)', reading: 'alcRaw', convert: rawAlcToPercent }
  } as const;
  let key = $state<MeterKey>('S');
  let draft = $state('');
  let message = $state('');
  const txState = $derived(readingIsFresh(radio, radio.tx, now) ? radio.tx.value : undefined);
  const reading = $derived(key === 'SWR' && txState === false ? radio.lastSwrRaw : radio[meters[key].reading]);
  const raw = $derived((key === 'S' || txState !== undefined) && readingIsFresh(radio, reading, now) ? reading.value : undefined);
  const historical = $derived(key !== 'S' && txState === false && raw !== undefined);
  const curve = $derived($meterCalibration[key]);
  const value = $derived(raw === undefined ? undefined : curve ? meterCurve(raw, curve) : meters[key].convert(raw));
  $effect(() => { draft = curve?.map(point => point.join(' ')).join('\n') ?? ''; });
  function save() {
    const points = parseMeterCurve(draft, key);
    if (!points) {
      message = 'Sprawdź zakresy i kolejność punktów. RAW musi rosnąć, a wartość nie może maleć.';
      return;
    }
    saveMeterCalibration(key, points);
    message = 'Zapisano punkty kalibracji.';
  }
</script>

<Card title={t("Kalibracja mierników")}>
  <form onsubmit={event => { event.preventDefault(); save(); }}>
    <label>Miernik <select bind:value={key} onchange={() => { message = ''; }}>
      {#each meterKeys as meter}<option value={meter}>{meters[meter].label}</option>{/each}
    </select></label>
    <p>{historical ? t("Ostatni pomiar · ") : ''}RAW CAT: {raw ?? t("brak świeżego odczytu")} · Wskazanie: {value?.toLocaleString('pl-PL', { maximumFractionDigits: 2 }) ?? t("brak")} · {curve ? t("Krzywa użytkownika") : t("Skala domyślna")}</p>
    <label for="meter-points">Punkty kalibracji</label>
    <textarea id="meter-points" aria-describedby="meter-hint" rows="5" maxlength="800" bind:value={draft}></textarea>
    <p id="meter-hint">{t("W każdym wierszu wpisz RAW (0 do 255), spację i wartość wzorcową (")}{meterRange[key].join(' do ')}{t("). Podaj od 2 do 32 punktów. Kalibracja dotyczy wskazań głównych mierników panelu.")}</p>
    <div><button type="submit">{t("Zapisz punkty")}</button>
    <button type="button" disabled={!curve} onclick={() => { saveMeterCalibration(key, null); message = 'Przywrócono skalę domyślną.'; }}>{t("Przywróć domyślną")}</button></div>
    <p role="status">{t(message)}</p>
  </form>
</Card>

<style>
  form { display: grid; gap: 8px; max-width: 40rem; }
  p { margin: 0; }
  textarea { font-family: var(--font-mono, monospace); }
</style>
