import source from './catalog.generated.json';

export const radioFunctions = source;
export type RadioFunction = (typeof radioFunctions)[number];

function normalized(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pl');
}

export function searchFunctions(query: string, localize?: (text: string) => string): RadioFunction[] {
  const tokens = normalized(query).trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return radioFunctions;
  return radioFunctions.filter(row => {
    const copy = [row.name, row.description, row.tradeoffs];
    const translations = localize ? copy.map(localize) : [];
    const text = normalized([row.id, row.functionId, ...copy, ...translations, ...row.location.path].join(' '));
    return tokens.every(token => text.includes(token));
  });
}

export function selectFunction(id: string): RadioFunction | undefined {
  return radioFunctions.find(row => row.id === id) ?? radioFunctions.find(row => row.functionId === id);
}
