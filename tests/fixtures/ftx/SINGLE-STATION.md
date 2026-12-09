# Jedna stacja, pełna szczelina

Pliki FT8.s16le.gz i FT4.s16le.gz zawierają syntetyczny sygnał mono 12000 Hz,
signed int16 little-endian. Generator gen_ft8 z ft8_lib (wersja podana
w vendor/ftx/PROVENANCE.md) zakodował tekst CQ SP4UBW JO94 przy 1050 Hz.
Ciszę przed początkiem ramki ustawiono na 6000 próbek. Oba bufory obejmują
pełną szczelinę. Kompresja gzip ma mtime 0.

Tekst, ton i DT 0,0 s potwierdzono niezależnym jt9 z WSJT-X 3.0.2.
Użyto opcji --ft8 i --ft4. WebDeck zwraca przybliżony początek modulacji
względem początku bufora oraz punktację synchronizacji dekodera.
