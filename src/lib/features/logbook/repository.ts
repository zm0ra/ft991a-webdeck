import { qsoDedupeKey, validateQso, type Qso } from './model';

const DB_NAME = 'ft991a-webdeck-logbook';
const STORE = 'workspace';
const KEY = 'qso-v1';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('Lokalna pamięć przeglądarki jest niedostępna.'));
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Nie można otworzyć lokalnego dziennika.'));
  });
}

function storedRecords(value: unknown): Qso[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(record => record && typeof record.id === 'string' && typeof record.call === 'string' && typeof record.date === 'string' && typeof record.timeOn === 'string' && typeof record.mode === 'string' && typeof record.band === 'string')) {
    throw new Error('Dziennik ma nierozpoznany format. Zachowano dotychczasowe dane.');
  }
  return value;
}

function readAll(db: IDBDatabase): Promise<Qso[]> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
    request.onsuccess = () => {
      try { resolve(storedRecords(request.result)); }
      catch (error) { reject(error); }
    };
    request.onerror = () => reject(request.error ?? new Error('Nie można odczytać dziennika.'));
  });
}

function mutateAll<T>(db: IDBDatabase, update: (records: Qso[]) => { records: Qso[]; result: T }): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const request = store.get(KEY);
    let result: T;
    request.onsuccess = () => {
      try {
        const current = storedRecords(request.result);
        const updateResult = update(current);
        result = updateResult.result;
        store.put(updateResult.records, KEY);
      } catch (error) { tx.abort(); reject(error); }
    };
    request.onerror = () => { tx.abort(); reject(request.error ?? new Error('Nie można odczytać dziennika.')); };
    tx.oncomplete = () => resolve(result!);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Zapis dziennika nie powiódł się.'));
  });
}

export async function loadLogbook(): Promise<Qso[]> {
  const db = await openDb();
  try { return (await readAll(db)).sort((a, b) => `${b.date} ${b.timeOn}`.localeCompare(`${a.date} ${a.timeOn}`)); }
  finally { db.close(); }
}

export async function saveQso(raw: Qso): Promise<{ record: Qso; duplicate: boolean }> {
  const qso = validateQso(raw);
  const db = await openDb();
  try {
    return await mutateAll<{ record: Qso; duplicate: boolean }>(db, records => {
      const existing = records.find(item => qsoDedupeKey(item) === qsoDedupeKey(qso));
      return existing ? { records, result: { record: existing, duplicate: true } } : { records: [...records, qso], result: { record: qso, duplicate: false } };
    });
  } finally { db.close(); }
}

export async function updateQso(raw: Qso): Promise<Qso> {
  const qso = validateQso(raw);
  const db = await openDb();
  try {
    return await mutateAll(db, records => {
      if (!records.some(item => item.id === qso.id)) throw new Error('Wpis nie istnieje. Odśwież dziennik i spróbuj ponownie.');
      if (records.some(item => item.id !== qso.id && qsoDedupeKey(item) === qsoDedupeKey(qso))) throw new Error('Zmiana utworzyłaby duplikat QSO.');
      return { records: records.map(item => item.id === qso.id ? qso : item), result: qso };
    });
  } finally { db.close(); }
}

export async function deleteQso(id: string): Promise<void> {
  const db = await openDb();
  try { await mutateAll(db, records => ({ records: records.filter(item => item.id !== id), result: undefined })); }
  finally { db.close(); }
}

export async function replaceLogbook(batch: Qso[]): Promise<{ imported: number; duplicates: number }> {
  const valid = batch.map(validateQso);
  const incomingIds = new Set<string>();
  for (const record of valid) {
    if (incomingIds.has(record.id)) throw new Error('Import zawiera powtórzony identyfikator wpisu.');
    incomingIds.add(record.id);
  }
  const db = await openDb();
  try {
    return await mutateAll(db, current => {
      const keys = new Set(current.map(qsoDedupeKey));
      const ids = new Set(current.map(item => item.id));
      const merged = [...current];
      let duplicates = 0;
      for (const item of valid) {
        const key = qsoDedupeKey(item);
        if (keys.has(key)) { duplicates++; continue; }
        if (ids.has(item.id)) throw new Error('Import zawiera identyfikator już używany przez inny wpis.');
        keys.add(key);
        ids.add(item.id);
        merged.push(item);
      }
      return { records: merged, result: { imported: merged.length - current.length, duplicates } };
    });
  } finally { db.close(); }
}
