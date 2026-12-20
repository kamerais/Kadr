// Przykładowa wtyczka Kadru – skopiuj ten plik, zmień meta i zawartość, a potem wczytaj w Narzędzia → Wtyczki.
// Wtyczka to zwykły moduł ES: eksportuje `meta` i domyślną funkcję, która dostaje obiekt `kadr` (API wersja 1).
// Kod umieszczaj wewnątrz funkcji – przy instalacji plik jest wczytywany dwa razy (odczyt meta + uruchomienie).

export const meta = {
  id: 'przyklad',                 // krótki identyfikator (litery, cyfry, myślniki) – prefiks dla efektów/szablonów
  name: 'Przykładowa wtyczka',
  version: '1.0',
  author: 'Kadr',
  description: 'Efekty „Duotone” i „Linie VHS”, przejście „Kurtyna”, look „Miętowy”, szablon „Odliczanie 3-2-1” i narzędzie „Znacznik co 10 s”.',
  apiVersion: 1,
};

export default function (kadr) {
  // ── Efekt GLSL. Piszesz tylko main(). Dostępne: u_src (tekstura, premultiplied alpha), v_uv (0..1, y=0 to dół),
  //    u_res (rozmiar w px), u_time (s od początku klipu), u_<klucz> dla parametrów, oraz funkcje: pxs(), unpremul(),
  //    premul(), hash12(), vnoise(), blurDisk(uv, promieńPx) i stała LUMA.
  kadr.registerEffect({
    type: 'duotone', label: 'Duotone', category: 'stylizacja',
    desc: 'Dwa kolory zamiast pełnej palety – cienie i światła.',
    params: [
      { key: 'shR', label: 'Cienie – R', min: 0, max: 1, step: 0.01, default: 0.12 },
      { key: 'shG', label: 'Cienie – G', min: 0, max: 1, step: 0.01, default: 0.05 },
      { key: 'shB', label: 'Cienie – B', min: 0, max: 1, step: 0.01, default: 0.35 },
      { key: 'hiR', label: 'Światła – R', min: 0, max: 1, step: 0.01, default: 1.0 },
      { key: 'hiG', label: 'Światła – G', min: 0, max: 1, step: 0.01, default: 0.62 },
      { key: 'hiB', label: 'Światła – B', min: 0, max: 1, step: 0.01, default: 0.36 },
      { key: 'amount', label: 'Siła', min: 0, max: 1, step: 0.01, default: 1 },
    ],
    body: `
void main() {
  vec4 c = unpremul(texture(u_src, v_uv));
  float l = dot(c.rgb, LUMA);
  vec3 d = mix(vec3(u_shR, u_shG, u_shB), vec3(u_hiR, u_hiG, u_hiB), smoothstep(0.05, 0.95, l));
  outColor = premul(vec4(mix(c.rgb, d, u_amount), c.a));
}`,
  });

  kadr.registerEffect({
    type: 'vhs', label: 'Linie VHS', category: 'efekt', animated: true,
    params: [
      { key: 'lines', label: 'Linie', min: 0, max: 1, step: 0.01, default: 0.35 },
      { key: 'shift', label: 'Rozjechanie kolorów', min: 0, max: 8, step: 0.1, default: 2.5, unit: 'px' },
    ],
    body: `
void main() {
  float o = u_shift * pxs() / u_res.x * (0.6 + 0.4 * sin(u_time * 3.0 + v_uv.y * 40.0));
  vec4 c = texture(u_src, v_uv);
  float r = texture(u_src, v_uv + vec2(o, 0.0)).r, b = texture(u_src, v_uv - vec2(o, 0.0)).b;
  float sl = 1.0 - u_lines * 0.5 * (0.5 + 0.5 * sin(v_uv.y * u_res.y * 1.6));
  outColor = vec4(vec3(r, c.g, b) * sl, c.a);
}`,
  });

  // ── Przejście: dostępne fromC(uv), toC(uv), u_progress (0..1), easeIO(x).
  kadr.registerTransition({
    type: 'kurtyna', label: 'Kurtyna',
    body: `
void main() {
  float p = easeIO(u_progress);
  float edge = abs(v_uv.x - 0.5) * 2.0;           // 0 w środku, 1 przy krawędziach
  outColor = edge < p ? toC(v_uv) : fromC(v_uv);  // nowy obraz otwiera się od środka
}`,
  });

  // ── Look: zestaw korekcji koloru (+ ewentualnie efektów).
  kadr.registerLook({ id: 'mietowy', label: 'Miętowy', color: { temperature: -0.15, tint: -0.12, saturation: -0.1, contrast: 0.1, lift: [0, 0.03, 0.02] } });

  // ── Szablon Canvas 2D: draw() rysuje na przezroczystym tle w rozdzielczości projektu, tylko na podstawie t.
  kadr.registerTemplate({
    id: 'odliczanie', name: 'Odliczanie 3-2-1', category: 'Wtyczki', defaultDuration: 3,
    params: [
      { key: 'from', label: 'Od', type: 'number', default: 3, min: 1, max: 10 },
      { key: 'color', label: 'Kolor', type: 'color', default: '#ff7a45' },
    ],
    draw(ctx, { t, duration, w, h, params }) {
      const n = Math.max(1, Math.round(params.from));
      const step = duration / n, i = Math.min(n - 1, Math.floor(t / step)), k = (t - i * step) / step;
      const r = Math.min(w, h) * 0.22;
      ctx.lineWidth = r * 0.12; ctx.strokeStyle = params.color; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(w / 2, h / 2, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - k)); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const s = 1 + 0.25 * Math.max(0, 1 - k * 4);
      ctx.font = `800 ${r * 1.1 * s}px Inter, system-ui, sans-serif`;
      ctx.fillText(String(n - i), w / 2, h / 2 + r * 0.05);
    },
  });

  // ── Narzędzie w menu Narzędzia → Wtyczki. Zmiany projektu zawsze przez kadr.store.update (cofalne Ctrl+Z).
  kadr.addMenuItem({
    label: 'Znacznik co 10 s', icon: 'marker',
    run() {
      kadr.store.update(p => {
        let end = 0; for (const tr of p.tracks) for (const c of tr.clips) end = Math.max(end, c.start + c.duration);
        p.markers ||= [];
        for (let t = 10; t < end; t += 10) if (!p.markers.some(m => Math.abs(m.t - t) < 0.01)) p.markers.push({ id: 'mk' + Math.random().toString(36).slice(2, 9), t, label: `Znacznik ${Math.round(t)} s`, note: '' });
        p.markers.sort((a, b) => a.t - b.t);
      }, 'plugin');
      kadr.ui.toast('Dodano znaczniki co 10 sekund');
    },
  });

  // Opcjonalnie: zwróć funkcję sprzątającą (wołaną przy wyłączeniu wtyczki).
  return () => {};
}
