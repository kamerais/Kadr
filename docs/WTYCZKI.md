# Wtyczki Kadru (API 1)

Wtyczka to **jeden plik JavaScript** (moduł ES). Instaluje się go w **Narzędzia → Wtyczki → Wczytaj wtyczkę (.js)**
albo z adresu (np. surowy plik z GitHuba). Kadr zapisuje wtyczkę u siebie (IndexedDB) i ładuje ją przy każdym starcie.
Gotowy, skomentowany przykład: [`plugins/przyklad-wtyczki.js`](../plugins/przyklad-wtyczki.js).

```js
export const meta = { id: 'moja', name: 'Moja wtyczka', version: '1.0', author: 'Ja', description: '…', apiVersion: 1 };
export default function (kadr) {
  kadr.registerEffect({ type: 'negatyw', label: 'Negatyw', category: 'efekt', params: [],
    body: `void main(){ vec4 c = texture(u_src, v_uv); outColor = vec4(c.a - c.rgb, c.a); }` });
  return () => { /* sprzątanie przy wyłączeniu (opcjonalne) */ };
}
```

## API (`kadr`)

| Funkcja | Co robi |
|---|---|
| `registerEffect({type, label, category, params, body \| frag, desc, animated})` | Efekt GLSL ES 3.00. `body` = sama funkcja `main()`; dostępne `u_src`, `v_uv`, `u_res`, `u_time`, `u_<klucz>` parametrów oraz `pxs()`, `unpremul()`, `premul()`, `hash12()`, `vnoise()`, `blurDisk(uv, px)`, `LUMA`. Tekstury są w *premultiplied alpha*. `category`: `filtr`, `efekt`, `stylizacja`. Parametr: `{key, label, min, max, step, default, unit?}`. |
| `registerTransition({type, label, body \| frag})` | Przejście. W `body`: `fromC(uv)`, `toC(uv)`, `u_progress` (0..1), `easeIO(x)`. |
| `registerLook({id, label, color, effects})` | Look (korekcja koloru jak w `DEFAULT_COLOR` + lista efektów). |
| `registerTemplate({id, name, category, defaultDuration, params, draw})` | Animowany szablon Canvas 2D. `draw(ctx, {t, duration, w, h, params, getImage})` musi zależeć tylko od `t` (przewijanie, eksport). Typy parametrów jak w szablonach Kadru: `text`, `textarea`, `number`, `color`, `select`, `bool`, `media`. |
| `addMenuItem({label, icon, run})` | Pozycja w **Narzędzia → Wtyczki**. |
| `store`, `bus` | Model projektu i zdarzenia (zob. `docs/KONTRAKTY.md`). Zmieniaj projekt tylko przez `store.update(fn, 'powód')` – wtedy działa Ctrl+Z. |
| `renderAt(t, {exact})` | Klatka projektu jako canvas. |
| `ui.h / modal / toast / button / confirm / prompt` | Elementy interfejsu Kadru. |
| `settings.get(klucz, domyślna) / set(klucz, wartość)` | Trwałe ustawienia wtyczki. |

Typy (`type`/`id`) bez dwukropka dostają prefiks wtyczki (`moja:negatyw`) – tak są zapisywane w projekcie.
Projekt otwarty bez wtyczki zachowuje te klipy; efekt jest wtedy pomijany, a po instalacji wtyczki wraca.

## Bezpieczeństwo

Wtyczka działa z pełnym dostępem do Kadru i projektów (jak każdy program). Instaluj tylko od zaufanych osób.
Jeśli wtyczka zawiesi start, Kadr przy następnym uruchomieniu wystartuje bez niej i ją wyłączy.
Start bez żadnych wtyczek: dopisz `?bezWtyczek` do adresu (wersja przeglądarkowa).
