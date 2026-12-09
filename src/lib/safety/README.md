# Lokalny kontrakt safety

Autorska implementacja TypeScript. Nie ma importów starego Store/Gate, urządzeń, timerów, serial ani media. Tests używają wstrzykniętych effects oraz rzeczywistego CatScheduler z syntetycznym writerem. Nie jest to odbiór USB/RF.

## API

- `new TxMachine({effects, now})`: start disconnected, brak ownera, profilu i intencji. `now` jest monotonicznym zegarem kontrolera.
- `connect(epoch, binding, ownsPort)`: nowy epoch, wyzerowane potwierdzenie profilu i obserwacje. `ownsPort` pochodzi z aktualnej wyłączności brokera, nie z importu. Pełna Web Locks/tab exclusion jest osobną integracją BA08.
- `setProfile(profile, {origin:'operator-confirmed', epoch})`: jawne potwierdzenie właściwego rekordu w bieżącym kontekście. Sam obiekt JSON jest odrzucany jako nadanie uprawnień. Rekord jest kopiowany; nie staje się kryptograficznym potwierdzeniem sprzętu.
- `setAudio(readiness)` i `observeRadio(observation)`: adapter przekazuje aktualne role i obserwacje. Brak mic jest normalny dla silent/CW/tune. Utrata wymaganej aktywnej roli wywołuje fault; poprawne zerowe PCM nie są zdarzeniem fault.
- `requestOn(path)`: jawna nowa intencja. Admission sprawdza profil drogi, no-rekey/cutoff/evidence, RX/VX, efektywną częstotliwość, tryb, moc i właściwe audio. Potem wykonuje nowy query i powtarza guard przy writerze.
- `stop(capturedIntent?)`: bez tokenu jest bieżącą jawną akcją ownera; z tokenem służy cleanup danej intencji. Stary token nie zamyka bramy ani nie wysyła OFF nowej generacji. Nie przejmuje obcego TX.
- `fault(reason, capturedIntent?)`: dla późnych callbacków koniecznie przekazać token przechwycony przy operacji. Jawny null znaczy brak własnej intencji i ma zero skutków dla nowej. Pominięcie argumentu jest akcją dotyczącą aktualnej intencji.
- `disconnect(capturedEpoch?)`: od razu cofa ownera i lokalną intencję, próbuje własnego STOP, a późne zakończenie nie odłącza zastępczego epoch. Stare zdarzenia transportu muszą przekazać swój epoch.
- `setInhibit(true)`: anuluje własną intencję dowolnej obsługiwanej drogi, zamyka lokalną bramę i dopuszcza jej STOP. Clear nie odtwarza żadnego ON, replay ani Arm.
- `snapshot()` i `canRetune(maxAgeMs?)`: niezależne desired/submitted/observed, pending/unknown i gateFailed. Native VOX armed w RX oraz własny pending ON blokują retune. Bez TX profilu RX-only wymaga jawnego budżetu wieku obserwacji.

## Granica effects

`readRadio({epoch,queryId})` ma wykonać rzeczywisty świeży query, bez podmiany cache. queryId jest lokalną korelacją kontrolera, nie identyfikatorem zaimplementowanym w radiu. receivedAtMs to czas odbioru po lokalnym rozpoczęciu query. Odpowiedź innego epoch/query oraz stara/przyszła obserwacja nie kwalifikują ON/STOP.

`submit(command,canSubmit)` otrzymuje typowane kind/path i immutable intent{epoch,generation,path}. Adapter musi dopiero tutaj mapować właściwe CAT/procedurę danej drogi. W szczególności OFF dla VOX ma obejmować rozbrojenie VX, a TX0 nie jest deklarowany jako uniwersalne przerwanie CW/TUNE. Brak takiego adaptera/odbioru nie może otrzymać accepted profilu.

Writer wywołuje `canSubmit()` synchronicznie bezpośrednio przed write, bez await pomiędzy. Wynik jest wyłącznie submitted/cancelled-before-submit/refused-before-submit/unknown. Wyjątek traktowany jest jako unknown. Scheduler zachowuje fizyczny slot po timeout do zakończenia rzeczywistego write. STOP ma priorytet, ale nie wyprzedza już wysłanych bajtów.

`gate(open,target)` jest synchroniczną lokalną bramą próbek, bez storage/diagnostyki. Błąd zamknięcia nie powstrzymuje OFF, ale utrzymuje gateFailed/unknown. Błąd otwarcia po ON powoduje jedną kompensację własnego celu. Callback nie może wykonywać dowolnych reentrant operacji kontrolera.

## STOP i granice gotowości

STOP unieważnia desired i zamyka bramę przed pierwszym await. Przed native admission wystarcza cancellation; po możliwym dispatch zachowuje własny target. Po submitted OFF czeka na drain wcześniejszych wywołań i osobny query wykonany po OFF. RX i VX OFF muszą pochodzić z tej odpowiedzi w tym samym epoch. Zwykły poll nie usuwa stop-unconfirmed.

Niejednoznaczny ON ma jedną własną kompensację, zero retry ON i sticky fence do jawnego STOP. Błąd/fault nie uzbraja ponownie. Cold reconnect kasuje bieżące potwierdzenie profilu; unknown po możliwej starej emisji pozostaje zablokowany. Recovery przez nowy epoch i emergency wobec zastanego TX wymagają osobnej świadomej procedury, nie automatycznego przejęcia.

W tym module nie ma ciągłego obserwatora SWR ani mechanizmu niezależnego od browser crash. `swrPolicy:pending` odmawia admission. Dostarczenie i egzekwowanie zaakceptowanej polityki warmup/age/D15, mapowania native stop, Web Locks i pełnej integracji audio należy do kolejnych adapterów. UI preview nie otrzymuje tutaj żadnego accepted profilu. Każda droga TX wymaga fizycznego go/no-go radia; fresh RX nie oznacza RF-off.
