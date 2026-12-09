export interface TxFileEntry {
  id: string;
  name: string;
  duration: number;
}

const databaseName = 'ft991a-webdeck-tx-files';
const entries = 'entries';
const contents = 'contents';

function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(entries, { keyPath: 'id' });
      request.result.createObjectStore(contents);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listTxFiles(): Promise<TxFileEntry[]> {
  const db = await openLibrary();
  try {
    const rows: TxFileEntry[] = await result(db.transaction(entries).objectStore(entries).getAll());
    return rows.sort((a, b) => a.name.localeCompare(b.name, 'pl') || a.id.localeCompare(b.id));
  } finally { db.close(); }
}

export async function saveTxFile(file: File, duration: number): Promise<TxFileEntry> {
  if (!file.size || !Number.isFinite(duration) || duration <= 0) throw new Error('Zapis wymaga pliku audio o dodatnim czasie trwania.');
  const entry = { id: crypto.randomUUID(), name: file.name, duration };
  const db = await openLibrary();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([entries, contents], 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error('Przerwano zapis pliku audio.'));
      try {
        transaction.objectStore(entries).add(entry);
        transaction.objectStore(contents).add(file, entry.id);
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
    return entry;
  } finally { db.close(); }
}

export async function readTxFile(id: string): Promise<Blob | null> {
  const db = await openLibrary();
  try {
    const file: Blob | undefined = await result(db.transaction(contents).objectStore(contents).get(id));
    return file ?? null;
  } finally { db.close(); }
}
