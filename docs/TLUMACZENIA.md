# Tłumaczenia interfejsu

Kod pisze teksty **po polsku** – tak jak dotąd. Dla innych języków `js/i18n/i18n.js` podmienia teksty w DOM
(węzły tekstowe oraz atrybuty `title`, `placeholder`, `aria-label`, `alt`) według słownika `js/i18n/<kod>.js`.
Nowe moduły nie muszą niczego importować.

## Dodanie tłumaczenia nowego tekstu

1. `npm run i18n` (= `node dev/i18n-extract.mjs en`) – lista tekstów z kodu, których brakuje w słowniku, pogrupowana po plikach.
2. Dopisz je do `js/i18n/en.js`: klucz = tekst polski **dokładnie** jak w kodzie, wartość = tłumaczenie.
   - Teksty z wstawkami (`` `Klatka ${i} / ${n}` ``) zapisuj jako wzorzec: `"Klatka {0} / {1}": "Frame {0} / {1}"`.
     Kolejność wstawek w tłumaczeniu może być inna (`"{1} of {0}"`). Wstawki, które same są polskim tekstem, też zostaną przetłumaczone.
   - `null` = celowo bez tłumaczenia (nazwy własne, kod, przykładowa treść szablonów rysowana na filmie).
3. W działającej aplikacji (konsola, F12): `kadrI18n.missing()` pokazuje polskie teksty, które pojawiły się na ekranie bez tłumaczenia.

Fragment, którego nie wolno tłumaczyć (np. treść wpisana przez użytkownika): atrybut `data-no-i18n` na elemencie.
Tekst składany w kodzie poza DOM (menu Electron, canvas): `import { t } from '../i18n/i18n.js'; t('Tekst')`.

## Nowy język

1. Skopiuj `js/i18n/en.js` jako `js/i18n/<kod>.js` (np. `de.js`) i przetłumacz wartości.
2. Dopisz język do `LANGS` w `js/i18n/i18n.js`.
3. Menu aplikacji desktopowej: dopisz teksty do `T` w `electron/main.cjs` (brakujący język = angielski).

Treść szablonów (napisy na filmie) i nazwy plików nie są tłumaczone – to treść użytkownika.
