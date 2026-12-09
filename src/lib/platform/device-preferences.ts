export function readDevicePreference(key: string): string {
  try { return localStorage.getItem('webdeck.device.' + key) ?? ''; } catch { return ''; }
}

export function saveDevicePreference(key: string, value: string): void {
  try {
    if (value) localStorage.setItem('webdeck.device.' + key, value);
    else localStorage.removeItem('webdeck.device.' + key);
  } catch { /* Device access works even if storage is unavailable. */ }
}
