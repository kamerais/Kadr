# Kadr – plan dalszych prac

## Zrobione (zarys 0.1)
Oś czasu (cięcie, przycinanie, przesuwanie, przyciąganie, markery, undo/redo), podgląd WebGL2, korekcja kolorów (koła lift/gamma/gain, ekspozycja, kontrast…), filtry i efekty (GLSL), przejścia, looki, animowane szablony B-roll (dokument z zakreśleniem, licznik, subskrypcja z dzwonkiem, strona wideo 3D, plakietka kanału, tytuły, belki, listy, strzałki…), mikser audio (EQ, fade, kompresor, limiter, mierniki), eksport MP4 H.264/H.265 przez WebCodecs (NVENC na RTX), presety platform (domyślnie YouTube).

## Zrobione (0.2)
- Ekran projektów na starcie: biblioteka projektów w IndexedDB (autozapis każdego projektu osobno), duże karty z miniaturą ostatniej klatki, szukanie, sortowanie, duplikowanie, zmiana nazwy, usuwanie; formularz nowego projektu (nazwa, kategoria, preset, rozdzielczość 720p–4K lub własna, FPS 23,976–60, 44,1/48 kHz).
- Strony pracy między podglądem a osią czasu (Shift+1…6): Montaż, Cięcie, Kolor (wektoroskopy: przebieg, parada RGB, histogram; kopiuj/wklej korekcję), Audio (mikser ścieżek: głośność, wycisz, solo, mierniki), Efekty, Grafika + skrót do eksportu. Każda strona pamięta własne rozmiary paneli.

## Później
- Reżyser AI (`js/ai/director.js`): transkrypcja + opisy klatek → plan montażu (lista operacji, cofalna Ctrl+Z).
- Dubbing – OPCJONALNY, domyślnie wyłączony (przełącznik w ustawieniach projektu):
  transkrypcja → tłumaczenie → synteza mowy klonem głosu użytkownika (np. ElevenLabs) dopasowana czasowo do oryginału →
  eksport JEDNEGO pliku z wieloma ścieżkami audio (po jednej na język) zamiast osobnych wersji.
  Grafiki na ekranie możliwie neutralne językowo; tekst z dokumentów → przetłumaczone napisy.
- LUT-y (.cube), maski rysowane, śledzenie obiektu (np. rozmycie osoby), napisy z transkrypcji.
