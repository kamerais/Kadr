# Kadr – plan dalszych prac

## Zrobione (zarys 0.1)
Oś czasu (cięcie, przycinanie, przesuwanie, przyciąganie, markery, undo/redo), podgląd WebGL2, korekcja kolorów (koła lift/gamma/gain, ekspozycja, kontrast…), filtry i efekty (GLSL), przejścia, looki, animowane szablony B-roll (dokument z zakreśleniem, licznik, subskrypcja z dzwonkiem, strona wideo 3D, plakietka kanału, tytuły, belki, listy, strzałki…), mikser audio (EQ, fade, kompresor, limiter, mierniki), eksport MP4 H.264/H.265 przez WebCodecs (NVENC na RTX), presety platform (domyślnie YouTube).

## Zrobione (0.2)
- Ekran projektów na starcie: biblioteka projektów w IndexedDB (autozapis każdego projektu osobno), duże karty z miniaturą ostatniej klatki, szukanie, sortowanie, duplikowanie, zmiana nazwy, usuwanie; formularz nowego projektu (nazwa, kategoria, preset, rozdzielczość 720p–4K lub własna, FPS 23,976–60, 44,1/48 kHz).
- Strony pracy między podglądem a osią czasu (Shift+1…6): Montaż, Cięcie, Kolor (wektoroskopy: przebieg, parada RGB, histogram; kopiuj/wklej korekcję), Audio (mikser ścieżek: głośność, wycisz, solo, mierniki), Efekty, Grafika + skrót do eksportu. Każda strona pamięta własne rozmiary paneli.

## Zrobione (0.3)
- Napisy z mowy (opcjonalne, domyślnie wyłączone): Whisper large-v3 turbo lokalnie na GPU albo ElevenLabs Scribe, słowa z czasami, 7 gotowych stylów (także pod shorty), edycja plansz, SRT/VTT.
- Eksport pod platformy: odświeżone presety (YouTube, Shorts, TikTok, Reels, post 4:5, X) z limitami długości i strefami UI; auto-reframe do pionu (śledzenie twarzy/obiektu), wyśrodkowanie, pasy, rozmyte tło; eksport kilku platform naraz.
- Proxy: lżejsze kopie ciężkich plików (540p/720p/1080p) do płynnego podglądu, eksport zawsze z oryginałów.
- Historia wersji: automatyczne migawki co kilka minut, wersje z nazwą, przywracanie (cofalne) i otwieranie wersji jako kopii.

## Zrobione (0.4)
- Śledzenie ruchu: zaznaczasz obiekt na podglądzie, Kadr śledzi go w obie strony; tekst, grafika, maska albo rozmycie obszaru jadą za nim („Rozmyj obiekt”, „Etykieta przy obiekcie”).
- Green screen: pipeta i automatyczne wykrycie koloru tła, podgląd maski, zawężenie krawędzi; maska rysowana punktami (gładka, wtapianie, odwrócenie).
- Multikamera do podcastów i wywiadów: synchronizacja nagrań po dźwięku, siatka kamer, przełączanie 1–9 na żywo, auto-montaż wg mówiącego.
- Pakiet belek i tytułów z edycją tekstu dwuklikiem na podglądzie.
- Kolejka renderowania: kilka eksportów po kolei w tle, z migawką projektu.

## Później
- Reżyser AI (`js/ai/director.js`): transkrypcja + opisy klatek → plan montażu (lista operacji, cofalna Ctrl+Z).
- Dubbing – OPCJONALNY, domyślnie wyłączony (przełącznik w ustawieniach projektu):
  transkrypcja → tłumaczenie → synteza mowy klonem głosu użytkownika (np. ElevenLabs) dopasowana czasowo do oryginału →
  eksport JEDNEGO pliku z wieloma ścieżkami audio (po jednej na język) zamiast osobnych wersji.
  Grafiki na ekranie możliwie neutralne językowo; tekst z dokumentów → przetłumaczone napisy.
- LUT-y (.cube).
