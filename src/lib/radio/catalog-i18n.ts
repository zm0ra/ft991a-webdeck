import { t, tCatalogue } from '../i18n/language.svelte';

/** Translates explanatory text; radio labels and values without a translation keep their original spelling. */
export function catalogText(source: string): string {
  const localized = tCatalogue(source);
  return localized === source ? t(source) : localized;
}

export { catalogText as atlasRecordText, catalogText as exLabel };
