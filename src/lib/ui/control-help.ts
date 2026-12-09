import {t} from '../i18n/language.svelte';

const descriptions: Record<string, string> = {
  "AF GAIN": "Głośność głośnika radia. Ustaw wygodny poziom odsłuchu.",
  "RF POWER": "Ustala moc wyjściową nadajnika w watach.",
  "RF GAIN": "Reguluje wzmocnienie toru odbiorczego. Zmniejsz je przy silnych sygnałach.",
  "SQUELCH": "Blokada szumów wycisza odbiornik poniżej ustawionego progu.",
  "MIC GAIN": "Czułość mikrofonu wpływa na poziom modulacji podczas nadawania.",
  "PROC LEVEL": "Reguluje kompresję mowy, aby wyrównać głośne i ciche sylaby.",
  "MONITOR": "Głośność odsłuchu własnego sygnału podczas nadawania.",
  "AMC": "Regulator poziomu sygnału mikrofonowego pomaga ograniczyć przesterowanie.",
  "LSB": "Dolna wstęga boczna do łączności fonicznych SSB.",
  "USB": "Górna wstęga boczna do łączności fonicznych SSB.",
  "CW-U": "Odbiór telegrafii z górną wstęgą boczną.",
  "CW-L": "Odbiór telegrafii z dolną wstęgą boczną.",
  "FM": "Modulacja częstotliwości do rozmów bezpośrednich i przez przemienniki.",
  "FM-N": "Wąska modulacja FM do pracy w węższym kanale.",
  "AM": "Modulacja amplitudy do odbioru i nadawania fonii AM.",
  "AM-N": "Wąski wariant AM do pracy w węższym paśmie.",
  "RTTY-L": "Dalekopis radiowy z dolną wstęgą boczną.",
  "RTTY-U": "Dalekopis radiowy z górną wstęgą boczną.",
  "DATA-U": "Górna wstęga dla emisji danych, np. FT8.",
  "DATA-L": "Dolna wstęga dla emisji danych.",
  "DATA-FM": "Przesyłanie danych z modulacją FM.",
  "C4FM": "Cyfrowy tryb Yaesu System Fusion do łączności głosowej i danych.",
  "SIMPLEX": "Odbiór i nadawanie na tej samej częstotliwości.",
  "− DUP": "Nadajnik pracuje poniżej częstotliwości odbioru, zgodnie z przesunięciem przemiennika.",
  "+ DUP": "Nadajnik pracuje powyżej częstotliwości odbioru, zgodnie z przesunięciem przemiennika.",
  "REV": "Zamienia częstotliwości nadawania i odbioru przemiennika, aby sprawdzić jego wejście.",
  "1750": "Ton wywoławczy 1750 Hz służy do otwierania niektórych przemienników.",
  "RIT": "Przesuwa częstotliwość odbioru, aby dostroić rozmówcę bez zmiany własnej częstotliwości nadawania.",
  "XIT": "Przesuwa częstotliwość nadawania względem wskazania VFO.",
  "CLR": "Zeruje odstrojenie clarifiera.",
  "SET": "Ustawia odstrojenie clarifiera w hercach.",
  "TUNE": "Uruchamia strojenie dopasowania anteny przez tuner radia.",
  "WŁ.": "Włącza tuner antenowy radia.",
  "WYŁ.": "Wyłącza tuner antenowy radia.",
  "A/B": "Zamienia ustawienia VFO A i B.",
  "A=B": "Kopiuje nastawy VFO A do VFO B.",
  "SPLIT": "Pozwala nadawać i odbierać na różnych częstotliwościach VFO.",
  "VOX": "Pozwala głosowi uruchamiać nadawanie bez naciskania PTT.",
  "C.S.P.": "Wybiera zaprogramowaną funkcję skrótu radia.",
  "Próg VSQL": "Wybiera czułość programowej blokady szumów w odsłuchu USB.",
  "Filtry radia": "Otwiera regulację filtrów odbiornika i nastaw CW.",
  "DSP audio RX": "Otwiera procesor odsłuchu USB, gdzie można filtrować dźwięk w przeglądarce.",
  "Telegrafia CW": "Otwiera stanowisko do odbioru i przygotowywania wiadomości alfabetem Morse’a.",
  "MEM": "Otwiera pamięci radia z zapisanymi kanałami.",
  "Edytuj A": "Wybiera VFO A jako cel strojenia.",
  "Edytuj B": "Wybiera VFO B jako cel strojenia.",
  "Słupki": "Pokazuje poziomy częstotliwości widma jako słupki.",
  "Linia": "Łączy próbki widma linią, ułatwiając śledzenie szczytów.",
  "TIME": "Zmienia przedział czasu widoczny na oscyloskopie.",
  "GAIN": "Skaluje amplitudę przebiegu na oscyloskopie.",
  "CTCSS": "Wybiera częstotliwość tonu otwierającego blokadę przemiennika.",
  "DCS": "Wybiera kod cyfrowej blokady szumów.",
  "Tryb tonu": "Określa, którego rodzaju sygnalizacji tonowej lub kodowej używa radio.",
  "Klaster DX": "Otwiera widok zgłoszeń o słyszanych stacjach.",
  "Loguj QSO": "Otwiera formularz zapisu łączności w dzienniku.",
  "−": "Obniża częstotliwość o wybrany krok strojenia.",
  "＋": "Podnosi częstotliwość o wybrany krok strojenia.",
  "Krok strojenia": "Określa, o ile herców przesunie się VFO przy jednym kroku strojenia.",
  "VFO": "Włącza strojenie częstotliwości za pomocą VFO.",
  "VSQL ON": "Włącza programową blokadę szumów dla odsłuchu USB.",
  "VSQL OFF": "Wyłącza bramkę odsłuchu i przywraca zapamiętane poziomy AF i SQL.",
  "Przesunięcie przemiennika": "Odstęp między częstotliwością wejścia i wyjścia przemiennika.",
  "Częstotliwość CTCSS": "Wybiera ton podnośny wymagany do otwarcia przemiennika.",
  "CTCSS odbioru": "Otwiera blokadę odbiornika po wykryciu wybranego tonu.",
  "Kod DCS": "Kod używany przez cyfrową blokadę szumów.",
  "Clarifier Hz": "Odstrojenie odbiornika lub nadajnika w hercach.",
  "Czułość widma": "Zmienia skalę amplitudy wykresu, aby uwidocznić słabsze sygnały.",
  "Pasmo RX": "Otwiera regulację pasma odsłuchu USB.",
  "Audio": "Wyświetla widmo sygnału dźwiękowego z odbiornika.",
  "Tory audio": "Otwiera wybór urządzeń do odbioru i nadawania przez USB.",
  "Dziennik QSO": "Otwiera listę zapisanych łączności.",
  "Opcje CW": "Otwiera ustawienia dekodera i klucza telegraficznego.",
  "Ton śladu": "Określa częstotliwość tonu CW śledzonego na wodospadzie.",
  "Dostrój": "Przesuwa VFO tak, aby wybrany ślad CW trafił w ton odniesienia.",
  "CQ": "Wstawia wywołanie ogólne do wiadomości CW.",
  "DE": "Wstawia skrót oznaczający „tu”, używany przed znakiem własnej stacji.",
  "RST": "Wstawia raport o czytelności, sile i tonie sygnału.",
  "TU": "Wstawia podziękowanie do wiadomości CW.",
  "AGN": "Wstawia prośbę o powtórzenie.",
  "73": "Dodaje pozdrowienie kończące łączność.",
  "Skrót": "Wybiera gotowy fragment wiadomości telegraficznej.",
  "Nadaj CW": "Uruchamia nadawanie przygotowanego tekstu kluczem CW.",
  "Zapisz QSO": "Dodaje łączność ze znakiem rozmówcy i raportami do dziennika.",
  "Odśwież": "Pobiera aktualne dane do wykresu propagacji.",
  "Historia": "Otwiera historię wskazań wybranego miernika.",
  "A": "Wybiera VFO A do edycji.",
  "B": "Wybiera VFO B do edycji.",
  "Znak": "Znak wywoławczy rozmówcy zapisany w dzienniku.",
  "RST TX": "Raport przekazany rozmówcy.",
  "RST RX": "Raport otrzymany od rozmówcy.",
  IPO: 'Omija przedwzmacniacz odbiornika. Wybierz przy silnych sygnałach, gdy dodatkowe wzmocnienie przeciąża odbiornik.',
  AMP1: 'Włącza przedwzmacniacz odbiornika o wzmocnieniu około 10 dB. Pomaga usłyszeć słabą stację na cichym paśmie.',
  AMP2: 'Włącza większe wzmocnienie niż AMP1: dwa stopnie dają razem około 20 dB. Przydaje się przy bardzo słabych sygnałach, ale wzmacnia również szum.',
  ATT: 'Tłumik osłabia sygnał z anteny o 12 dB. Użyj go, gdy silna pobliska stacja przeciąża odbiornik.',
  NOTCH: 'Ręczny filtr wycinający. Ustaw jego częstotliwość na stały pisk, aby go stłumić.',
  AN: 'DNF automatycznie wyszukuje i tłumi przeszkadzające tony. Przy odbiorze CW może także wyciąć ton słuchanej stacji.',
  CONTOUR: 'Zmienia poziom wybranego fragmentu pasma audio. Przesuń środek filtra, aby poprawić czytelność sygnału.',
  DNR: 'Cyfrowa redukcja szumu tła. Po włączeniu wybierz suwakiem jeden z 15 algorytmów dopasowanych do różnych rodzajów szumu.',
  NB: 'Tłumi krótkie zakłócenia impulsowe, na przykład powtarzające się trzaski zapłonu.',
  'Algorytm DNR': 'Wybiera algorytm redukcji szumu DNR. Dobierz go na słuch do aktualnego zakłócenia.',
  'NOTCH HZ': 'Ustawia częstotliwość ręcznego filtra NOTCH. Przesuwaj ją, aż pisk będzie najcichszy.',
  'CONTOUR HZ': 'Ustawia środek filtra CONTOUR. Pozwala wybrać fragment widma, którego poziom chcesz zmienić.',
  'IF-SHIFT': 'Przesuwa pasmo filtra odbiornika, aby osłabić zakłócenie z jednej strony słuchanej częstotliwości.',
  'Przesunięcie środka APF': 'Przesuwa środek filtru audio względem tonu CW o maksymalnie 250 Hz w obu kierunkach, co 10 Hz. Włącz APF, aby usłyszeć zmianę.',
  APF: 'Wąski filtr audio wyróżnia ton CW. Pomaga odczytać słabą telegrafię w szumie.',
  SPOT: 'Włącza lokalny ton odniesienia. Porównaj go z tonem odbieranej stacji CW, aby dokładnie się dostroić.',
  KEYER: 'Włącza klucz elektroniczny, który formuje kropki i kreski przy pracy manipulatorem.',
  'BK-IN': 'Pozwala manipulatorowi CW przełączać radio na nadawanie podczas kluczowania i wracać do odbioru po przerwie.',
  SPEED: 'Ustawia tempo klucza elektronicznego w słowach na minutę (WPM). Dobierz je do tempa łączności.',
  PITCH: 'Ustawia wysokość tonu CW w hercach. Wybierz ton wygodny do dłuższego słuchania.',
  WIDTH: 'Ustawia szerokość pasma odbioru. W SSB, CW, RTTY i DATA-L/U dostępne szerokości zależą od emisji i ustawienia NAR/WIDE.',
  NAR: 'Przełącza wąski i szeroki zakres filtra. Wąski pomaga rozdzielić bliskie stacje, szeroki ułatwia ich wyszukiwanie.',
  AGC: 'Automatyczna regulacja wzmocnienia wyrównuje poziom odbioru. Jej tempo określa, jak szybko odbiornik odzyskuje czułość po silnym sygnale.',
  METER: 'Wybiera wskazanie miernika przy nadawaniu: kompresję, ALC, moc wyjściową, SWR, prąd lub napięcie końcówki mocy.',
  SCAN: 'Uruchamia przeszukiwanie częstotliwości w górę lub w dół. OFF zatrzymuje skanowanie.',
  ZIN: 'Automatycznie dostraja VFO do odbieranego tonu CW. Użyj, gdy słyszysz stację i chcesz dokładniej trafić w jej częstotliwość.',
  'Pamięci tekstowe CW': 'Otwiera edytor pamięci tekstowych CW, w których możesz przygotować często używane wiadomości.',
  Kanał: 'Wybiera jedną z pięciu pamięci wiadomości CW do odczytu lub edycji.',
  'Odczytaj kanały': 'Pobiera z radia listę zapisanych kanałów pamięci.',
  'Zapisz częstotliwość w pamięci': 'Służy do zapisania strojonej częstotliwości w kanale pamięci radia. Ta funkcja jest obecnie niedostępna.',
  Odczytaj: 'Pobiera zapisany w radiu tekst wybranego kanału do edytora.',
  Wiadomość: 'Tutaj edytujesz treść wybranej pamięci CW, na przykład wywołanie ogólne.',
  Zapisz: 'Zastępuje tekst w wybranej pamięci CW treścią edytora.',
  'F/M-LIST': 'Pokazuje, gdzie znaleźć pozostałe funkcje fizycznego panelu radia.'
};

let nextId = 0;
export function controlHelp(node: HTMLElement, key: string | undefined) {
  if (!key) return;
  const manualPage: Record<string,number> = {ATT:47,IPO:48,AMP1:48,AMP2:48,NB:49,CONTOUR:50,'CONTOUR HZ':50,'IF-SHIFT':51,DNR:56,'Algorytm DNR':56,'RF GAIN':57,APF:58,AGC:59,'PROC LEVEL':68};
  const page = manualPage[key];
  const resolveDescription = () => t(descriptions[key] ?? key) + (page ? ' (FT-991A, p. '+page+'.)' : '');
  const tip = document.createElement('div');
  tip.id = 'radio-help-' + ++nextId;
  tip.className = 'radio-control-help';
  tip.popover = 'manual';
  tip.setAttribute('role', 'tooltip');
  tip.textContent = resolveDescription();
  node.after(tip);
  const control = node.querySelector('input,select,button') ?? node;
  control.setAttribute('aria-describedby', tip.id);
  function hide() { tip.hidePopover(); }
  function show() {
    tip.textContent = resolveDescription();
    tip.showPopover();
    const rect = node.getBoundingClientRect();
    tip.style.left = Math.max(6, Math.min(rect.left, innerWidth-tip.offsetWidth-6))+'px';
    tip.style.top = (rect.bottom+tip.offsetHeight+6 < innerHeight ? rect.bottom+3 : Math.max(6,rect.top-tip.offsetHeight-3))+'px';
  }
  function escape(event: KeyboardEvent) { if (event.key === 'Escape') hide(); }
  node.addEventListener('pointerenter',show);
  node.addEventListener('pointerleave',hide);
  node.addEventListener('focusin',show);
  node.addEventListener('focusout',hide);
  document.addEventListener('keydown',escape);
  document.addEventListener('scroll',hide,true);
  const refreshLanguage = () => { if (tip.matches(':popover-open')) tip.textContent = resolveDescription(); };
  document.addEventListener('webdeck-languagechange', refreshLanguage);
  return { destroy() {
    node.removeEventListener('pointerenter',show);
    node.removeEventListener('pointerleave',hide);
    node.removeEventListener('focusin',show);
    node.removeEventListener('focusout',hide);
    document.removeEventListener('keydown',escape);
    document.removeEventListener('scroll',hide,true);
    document.removeEventListener('webdeck-languagechange', refreshLanguage);
    control.removeAttribute('aria-describedby');
    tip.remove();
  }};
}

// Resolve controls when visited so that dynamic panels and memory rows get current labels.
export function dashboardHelp(root: HTMLElement) {
  let active: HTMLElement | null = null;
  let tip: HTMLDivElement | undefined;
  let activeDescription = '';
  function clear() {
    if (active && tip && active.getAttribute('aria-describedby') === tip.id)
      active.removeAttribute('aria-describedby');
    tip?.remove();
    tip = undefined;
    active = null;
    activeDescription = '';
  }
  function visit(event: Event) {
    const target = event.target instanceof Element ? event.target : null;
    const node = target?.closest<HTMLElement>('button,input,select,textarea,summary,a[href]');
    if (node === active && tip) return;
    clear();
    if (!node || !root.contains(node) || node.hasAttribute('aria-describedby')) return;
    const name = node.getAttribute('aria-label') || node.closest('label')?.querySelector('span')?.textContent ||
      (node as HTMLInputElement).labels?.[0]?.firstChild?.textContent || node.textContent?.trim() || node.getAttribute('placeholder') || '';
    const title = node.getAttribute('title') || '';
    const usefulTitle = title && !/CAT z odczytem|wymaga bieżącego|Brak obsługi|niedostępn/i.test(title);
    const sourceDescription = (/^M[1-6]$/.test(name) ? 'Przywołuje zapisany kanał pamięci '+name.slice(1)+'.' : '') || descriptions[name] || descriptions[name.replace(/ (?:ON|OFF|\?|599)$/, '')] || (usefulTitle ? title : '');
    const description = t(sourceDescription);
    const section = node.closest('section,nav,fieldset')?.querySelector('h2,h3')?.textContent;
    const action = node.matches('select') ? 'Wybierz ustawienie' : node.matches('input,textarea') ? 'Ustaw wartość' : 'Funkcja';
    active = node;
    activeDescription = sourceDescription;
    tip = document.createElement('div');
    tip.className = 'radio-control-help';
    tip.id = 'radio-help-' + ++nextId;
    tip.popover = 'manual';
    tip.setAttribute('role','tooltip');
    tip.textContent = description || [section, action + ' „' + name.trim() + '”'].filter(Boolean).join(' · ');
    root.append(tip);
    node.setAttribute('aria-describedby',tip.id);
    tip.showPopover();
    const rect = node.getBoundingClientRect();
    tip.style.left = Math.max(6,Math.min(rect.left,innerWidth-tip.offsetWidth-6))+'px';
    tip.style.top = (rect.bottom+tip.offsetHeight+6 < innerHeight ? rect.bottom+3 : Math.max(6,rect.top-tip.offsetHeight-3))+'px';
  }
  function leave(event: MouseEvent | FocusEvent) {
    if (!(event.relatedTarget instanceof Node && active?.contains(event.relatedTarget))) clear();
  }
  function escape(event: KeyboardEvent) { if (event.key === 'Escape') clear(); }
  root.addEventListener('pointerover',visit,true);
  root.addEventListener('focusin',visit);
  root.addEventListener('pointerout',leave,true);
  root.addEventListener('focusout',leave);
  document.addEventListener('keydown',escape);
  document.addEventListener('scroll',clear,true);
  const refreshLanguage = () => { if (tip?.matches(':popover-open')) tip.textContent = t(activeDescription); };
  document.addEventListener('webdeck-languagechange', refreshLanguage);
  return { destroy() {
    clear();
    root.removeEventListener('pointerover',visit,true);
    root.removeEventListener('focusin',visit);
    root.removeEventListener('pointerout',leave,true);
    root.removeEventListener('focusout',leave);
    document.removeEventListener('keydown',escape);
    document.removeEventListener('scroll',clear,true);
    document.removeEventListener('webdeck-languagechange', refreshLanguage);
  }};
}
