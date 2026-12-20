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

## Zrobione (0.4 – szablony profili)
- Profil ze zdjęciami (układ w stylu Instagrama): awatar z pierścieniem, nick ze znaczkiem, liczniki postów/obserwujących, opis, siatka 9 własnych zdjęć, animowane kliknięcie „Obserwuj” i najazd na najnowsze zdjęcie z serduszkiem; motyw jasny/ciemny.
- Karta streamera (styl Twitch i styl Kick): awatar, nick, plakietka „NA ŻYWO”, tytuł, kategoria, widzowie, rosnąca liczba obserwujących i wyskakujące „+1 … obserwuje”.
- Bez logo i nazw platform; zdjęcia i liczby podaje użytkownik (import z profilu nie jest możliwy bez logowania i łamałby regulamin serwisów).

## Zrobione (narzędzia twórcy)
- Cache renderu: ciężkie fragmenty liczone w tle do płynnego podglądu, pasek gotowości na linijce osi czasu.
- Podzielony ekran (2/3/4 okna) i obraz w obrazie; kadrowanie, zaokrąglone rogi i obramowanie klipów.
- Animowana mapa podróży (linia z A do B przez przystanki, pojazd, licznik km, 3 style) – offline, bez kafelków.
- Przeglądarka Google Fonts z pobieraniem jednym kliknięciem; wybór czcionki w każdym szablonie.
- Wysyłka na YouTube: przygotowanie metadanych + YouTube Studio, opcjonalnie bezpośrednio (własny klient OAuth).
- System wtyczek (efekty, przejścia, looki, szablony, narzędzia) z przykładem i opisem API.

## Później
- Reżyser AI (`js/ai/director.js`): transkrypcja + opisy klatek → plan montażu (lista operacji, cofalna Ctrl+Z).
- Dubbing – OPCJONALNY, domyślnie wyłączony (przełącznik w ustawieniach projektu):
  transkrypcja → tłumaczenie → synteza mowy klonem głosu użytkownika (np. ElevenLabs) dopasowana czasowo do oryginału →
  eksport JEDNEGO pliku z wieloma ścieżkami audio (po jednej na język) zamiast osobnych wersji.
  Grafiki na ekranie możliwie neutralne językowo; tekst z dokumentów → przetłumaczone napisy.
- LUT-y (.cube), maski rysowane, śledzenie obiektu (np. rozmycie osoby).
