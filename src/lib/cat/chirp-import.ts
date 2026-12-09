import { parseMemoryMHz, type MemoryFileDraft } from './memory-edit';

/** Analog mode mapping follows GPLv3 WebControl shack/chirp/chirp.go. */
const modes = new Map([
  ['FM', 'FM'], ['NFM', 'FM-N'], ['AM', 'AM'], ['USB', 'USB'], ['LSB', 'LSB'], ['CW', 'CW-U']
]);
const required = ['Location', 'Name', 'Frequency', 'Duplex', 'Offset', 'Mode'];

function parseLine(line: string): string[] {
  const cells: string[] = [];
  const field = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
  let offset = 0;
  while (true) {
    field.lastIndex = offset;
    const match = field.exec(line);
    if (!match) throw new Error('Nieprawidłowe cudzysłowy w CSV.');
    cells.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
    if (!match[3]) return cells;
    offset = field.lastIndex;
  }
}

export function parseChirpProposals(text: string): { drafts: MemoryFileDraft[]; skipped: number } {
  if (text.length > 262144) throw new Error('Plik CHIRP przekracza limit 256 KiB.');
  const lines = text.replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/);
  const header = parseLine(lines.shift() ?? '');
  if (lines.length > 99 || new Set(header).size !== header.length || !required.every(column => header.includes(column))) {
    throw new Error('Oczekiwano nagłówka CHIRP Generic CSV i maksymalnie 99 kanałów.');
  }
  const seen = new Set<number>();
  const drafts = lines.map((line, index): MemoryFileDraft => {
    try {
      const fields = parseLine(line);
      if (fields.length !== header.length) throw new Error('Nieprawidłowa liczba pól.');
      const values = new Map(header.map((column, offset) => [column, fields[offset]]));
      const get = (key: string) => values.get(key) ?? '';
      const location = get('Location');
      const number = Number(location);
      if (!/^\d{1,3}$/.test(location) || number < 1 || number > 99 || seen.has(number)) throw new Error('Nieprawidłowy lub zdublowany kanał 001-099.');
      if (get('Duplex') || !/^(?:0(?:\.0+)?|)$/.test(get('Offset')) || get('Tone') || get('Skip')) {
        throw new Error('Obsługiwane są kanały simplex bez tonów, offsetu i ustawienia Skip.');
      }
      const name = get('Name');
      if (name.length > 12 || /[^\x20-\x3A\x3C-\x7E]/.test(name)) throw new Error('Nazwa: maksymalnie 12 znaków ASCII bez średnika.');
      const mode = modes.get(get('Mode'));
      if (!mode) throw new Error('Nieobsługiwana emisja CHIRP.');
      seen.add(number);
      return { number, patch: { name, mode, frequencyHz: parseMemoryMHz(get('Frequency')) }, source: 'file' };
    } catch (error) {
      throw new Error(`CHIRP wiersz ${index + 2}: ${error instanceof Error ? error.message : 'błąd odczytu'}`);
    }
  });
  return { drafts, skipped: 0 };
}
