// Operator vocabulary shared by received text and the keyer's insertion menu.
export const cwGroups = [
  {kind:'call', label:'Wywołanie i identyfikacja', words:'CQ DE DX QRZ QRL TEST'},
  {kind:'turn', label:'Przekazanie nadawania', words:'K KN BK AR AS <KN> <BK> <AR> <AS>'},
  {kind:'report', label:'Raport i potwierdzenie', words:'RST R RRR QSL CFM FB 599 5NN'},
  {kind:'station', label:'Stacja i warunki', words:'QTH NAME OP RIG ANT PWR WX TEMP QSB QRM QRN QRP'},
  {kind:'request', label:'Prośba i uzgodnienie', words:'PSE AGN RPT QRS QRQ QSY QSO QRG QRT QRL? QRZ?'},
  {kind:'social', label:'Powitanie i zakończenie', words:'GM GA GE GN TNX TKS TU HPE CU CUL 73 88 SK CL <SK>'}
] as const;

const vocabulary = new Map(cwGroups.flatMap(group => group.words.split(' ').map(word => [word,group] as const)));

export function cwMeaning(token:string) {
  const match = /^([A-Z0-9]+|<[A-Z]+>)([?,.!:]?)$/i.exec(token);
  if (!match) return;
  const word = match[1].toUpperCase();
  return vocabulary.get(word+match[2]) ?? vocabulary.get(word) ??
    (/^[1-5][1-9N][1-9N]$/.test(word) ? cwGroups[2] : undefined);
}
