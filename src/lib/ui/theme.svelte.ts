export const themes = [
  { id: 'green', label: 'Zielony', hue: 155, dataHue: 155 },
  { id: 'blue', label: 'Błękitny', hue: 205, dataHue: 205 },
  { id: 'amber', label: 'Bursztynowy', hue: 40, dataHue: 40 },
  { id: 'violet', label: 'Fioletowy', hue: 270, dataHue: 270 },
  { id: 'phosphor', label: 'Zielony luminofor', hue: 102, dataHue: 137 },
  { id: 'copper', label: 'Miedź i bursztyn', hue: 19, dataHue: 45 },
  { id: 'marine', label: 'Morski', hue: 194, dataHue: 167 },
  { id: 'twilight', label: 'Granat i złoto', hue: 221, dataHue: 44 },
  { id: 'heather', label: 'Wrzos i lód', hue: 290, dataHue: 193 },
  { id: 'olive', label: 'Oliwka i piasek', hue: 77, dataHue: 48 },
  { id: 'glacier', label: 'Lodowiec', hue: 217, dataHue: 184 }
];
const key = 'webdeck.console-theme.v1';
export const theme = $state({ id: 'green', hue: 155, dataHue: 44, light: false });

export function themeHue() {
  return themes.find(item => item.id === theme.id)?.hue ?? theme.hue;
}

export function dataHue() {
  return themes.find(item => item.id === theme.id)?.dataHue ?? theme.dataHue;
}

function apply() {
  document.documentElement.dataset.palette = theme.id;
  document.documentElement.dataset.mode = theme.light ? 'light' : 'dark';
  document.documentElement.style.setProperty('--data-hue', String(dataHue()));
  document.documentElement.style.setProperty('--theme-hue', String(themeHue()));
}

export function restoreTheme() {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (saved && (saved.id === 'custom' || themes.some(item => item.id === saved.id)) &&
        Number.isInteger(saved.hue) && saved.hue >= 0 && saved.hue <= 359) {
      Object.assign(theme, { id: saved.id, light: saved.light === true, hue: saved.hue, dataHue: Number.isInteger(saved.dataHue) && saved.dataHue >= 0 && saved.dataHue <= 359 ? saved.dataHue : (saved.hue + 150) % 360 });
    }
  } catch { /* Storage may be unavailable. */ }
  apply();
}

export function selectTheme(id: string, hue = theme.hue, readingHue = theme.dataHue) {
  Object.assign(theme, { id, hue, dataHue: readingHue });
  apply();
  try { localStorage.setItem(key, JSON.stringify(theme)); } catch { /* Session-only preference. */ }
}

export function toggleLight() {
  theme.light = !theme.light;
  selectTheme(theme.id);
}

