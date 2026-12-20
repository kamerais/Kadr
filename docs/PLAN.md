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

## Zrobione (0.4)
- Wykrywanie ujęć w gotowym nagraniu i podział klipu na ujęcia (czułość na żywo, znaczniki).
- Mikser: panorama, EQ 4-pasmowy z krzywą i kompresor na ścieżkę, mierniki stereo (szczyt, RMS, przester, redukcja), presety kanału.
- Dopasowanie koloru ujęcia do innego jednym kliknięciem.
- Podgląd przejść na żywo w podglądzie programu + 4 nowe przejścia.
- Archiwum projektu (zebranie plików do folderu) i ponowne łączenie przeniesionych plików.
- Klucze animacji: pozycja, skala, obrót, krycie (Obraz) oraz głośność i panorama (Audio) z ◆ w głowicy; na osi czasu klucze zaznaczonego klipu można przeciągać, zmieniać im dojście (liniowo, łagodnie, rozpędzanie, hamowanie, skok) i usuwać; żółta linia głośności na klipach z kluczami.
- Kolor: wektoroskop (i tryb przebieg + wektoroskop) na stronie Kolor; własne LUT-y .cube (3D/1D) z biblioteką, siłą i wbudowanymi lookami LUT.
- Audio (OPCJONALNE, domyślnie wyłączone): automatyczne ściszanie muzyki pod mową (role ścieżek Mowa/Muzyka, ściszenie, czułość, zejście/powrót, podgląd krzywej) i odszumianie mowy klipu (3 poziomy siły, liczone w tle).
- Prędkość klipu (0,1×–8×, zmiana długości lub zachowanie), płynne rampy prędkości (klucze `speed`, gotowe rampy, połączony dźwięk razem z obrazem) i stabilizacja drgań kamery (analiza ruchu, wygładzenie, auto-przybliżenie).
- Znaczniki: kolory, flaga „rozdział”, panel Znaczniki (Montaż, Cięcie) z nazwą i notatką; rozdziały YouTube ze znaczników (zasady YouTube sprawdzane: 0:00, min. 3, min. 10 s), kopiowanie / .txt i opcja w oknie eksportu (czasy względem zakresu).

## Zrobione (0.4 – montaż, dźwięk, skróty)
- Rytm muzyki: propozycje znaczników na uderzeniach (każde / co drugie / początek taktu, próg akcentów, przesunięcie, ×2/×½ tempa, odsłuch z metronomem) – dodawane dopiero po zatwierdzeniu, służą do przyciągania przy ręcznym cięciu.
- Normalizacja głośności przy eksporcie pod platformę (−14 LUFS YouTube/TikTok/Instagram, −16 podcast, −23 EBU R128) z limiterem true-peak −1 dBTP; pomiar LUFS na stronie Audio.
- Warstwy korekcyjne (kolor i efekty na wszystko pod spodem) i klipy zagnieżdżone (zagnieźdź / rozwiń, z obrazem i dźwiękiem).
- Usuwanie tła bez green screena – OPCJONALNE, domyślnie wyłączone, lokalnie na GPU (MODNet albo BiRefNet lite), bez API.
- Własne skróty klawiszowe + układy jak w Premiere Pro i DaVinci Resolve.
## Zrobione (0.4, cz. 2)
- Śledzenie ruchu: zaznaczasz obiekt na podglądzie, Kadr śledzi go w obie strony; tekst, grafika, maska albo rozmycie obszaru jadą za nim („Rozmyj obiekt”, „Etykieta przy obiekcie”).
- Green screen: pipeta i automatyczne wykrycie koloru tła, podgląd maski, zawężenie krawędzi; maska rysowana punktami (gładka, wtapianie, odwrócenie).
- Multikamera do podcastów i wywiadów: synchronizacja nagrań po dźwięku, siatka kamer, przełączanie 1–9 na żywo, auto-montaż wg mówiącego.
- Pakiet belek i tytułów z edycją tekstu dwuklikiem na podglądzie.
- Kolejka renderowania: kilka eksportów po kolei w tle, z migawką projektu.

## Zrobione (0.4 – udostępnianie)
- Ustawienia aplikacji (Ctrl/Cmd+,): motyw ciemny, jasny i własne kolory; język polski / angielski (rozszerzalny); wybór kodera: automatycznie, karta graficzna (NVENC / AMF / Quick Sync / VideoToolbox) albo procesor (H.264, VP9, AV1), tryb zgodności bez akceleracji GPU; aktualizacje z GitHub Releases; eksport/import presetów do pliku .kadrpreset; samouczek.
- Okno powitalne przy pierwszym uruchomieniu (język + motyw) i wycieczka po interfejsie.
- macOS i Linux: konfiguracja electron-builder (dmg/zip arm64 + x64, AppImage), menu aplikacji na Macu, `Kadr.command`; opis podpisu i Gatekeepera w docs/MAC.md.

## Zrobione (0.4 – nagrywanie, dźwięki, podgląd)
- Lektor z mikrofonu prosto na oś czasu (ścieżka „Lektor”, odliczanie, duble z odsłuchem i wyborem), nagrywanie ekranu + kamerki (osobne pliki, kamerka jako okienko w rogu, dźwięk komputera i mikrofon).
- Biblioteka darmowych dźwięków: wbudowane efekty CC0, Wikimedia Commons, Freesound (własny darmowy klucz); tylko licencje dozwolone w filmach z reklamami, podziękowania do opisu.
- Strefy interfejsu TikTok / Reels / Shorts na podglądzie, podgląd przed/po (podział), efekty retro (8 mm, CRT, drgające RGB, przeciek światła, artefakty kompresji + looki).
- Kosze, tagi i oceny gwiazdkowe w panelu mediów.
- Generator miniatur YouTube – dodatek, domyślnie wyłączony.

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
- Maski rysowane, śledzenie obiektu (np. rozmycie osoby).
- Edycja zawartości zagnieżdżenia bez rozwijania (osobna oś czasu w zakładce).
- LUT-y (.cube).
