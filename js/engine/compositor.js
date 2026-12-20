// Kompozytor WebGL2: źródło → import (odwrócenie Y, premultiply) → COLOR_SHADER → EFFECTS → transform → blend.
// Przejścia: oba klipy osobno do FBO w rozmiarze projektu, łączone shaderem z TRANSITIONS.
// Wszystkie tekstury pośrednie: premultiplied alpha, orientacja GL (v=0 = dół obrazu).
import { valueAt, DEFAULT_COLOR } from '../core/model.js';
import { followOffset, effectShift } from '../track/core.js';
import { stabilizationAt } from './stabilize.js';
import { getLut, lutStrip } from '../fx/lut.js';

// ───────── rejestry (ładowane defensywnie – silnik działa też bez modułu fx) ─────────
let FX = null, TPL = null;
const warned = new Set();
export function warnOnce(key, ...msg) { if (!warned.has(key)) { warned.add(key); console.warn('[engine]', ...msg); } }

export async function loadRegistries(force = false) {
  if (!FX || force) {
    try { FX = await import('../fx/registry.js'); }
    catch (e) { FX = {}; warnOnce('fx', 'brak ../fx/registry.js – używam przejść/efektów wbudowanych (passthrough)', e?.message); }
  }
  if (!TPL || force) {
    try { TPL = await import('../templates/registry.js'); }
    catch (e) { TPL = {}; warnOnce('tpl', 'brak ../templates/registry.js – szablony nie będą rysowane', e?.message); }
  }
  return { FX, TPL };
}
export const templates = () => TPL?.TEMPLATES || {};
/** Podmiana rejestrów (testy / gorące przeładowanie). Brakujące pola zostają bez zmian. */
export function setRegistries({ fx, templates: tpl } = {}) { if (fx) FX = fx; if (tpl) TPL = tpl; }

// ───────── shadery wbudowane ─────────
const VS_FULL = `#version 300 es
in vec2 a_pos; out vec2 v_uv;
void main(){ v_uv = a_pos*0.5+0.5; gl_Position = vec4(a_pos,0.0,1.0); }`;

// Kwadrat umieszczony macierzą (transform klipu) w przestrzeni NDC.
const VS_PLACE = `#version 300 es
in vec2 a_pos; out vec2 v_uv; uniform mat3 u_xform;
void main(){ v_uv = a_pos*0.5+0.5; vec3 p = u_xform*vec3(a_pos,1.0); gl_Position = vec4(p.xy,0.0,1.0); }`;

// Import surowej tekstury (wiersz 0 = góra obrazu, bez premultiply) → orientacja GL + premultiplied.
const FS_IMPORT = `#version 300 es
precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_src; uniform float u_opaque;
void main(){ vec4 c = texture(u_src, vec2(v_uv.x, 1.0-v_uv.y)); if(u_opaque>0.5) c.a = 1.0; outColor = vec4(c.rgb*c.a, c.a); }`;

// Umieszczenie z kadrowaniem (u_crop: lewo, góra, prawo, dół – ułamki źródła), zaokrąglonymi rogami i obramowaniem.
const VS_PLACE_CROP = `#version 300 es
in vec2 a_pos; out vec2 v_uv; out vec2 v_q; uniform mat3 u_xform; uniform vec4 u_crop;
void main(){ vec2 q = a_pos*0.5+0.5; v_q = q;
  v_uv = vec2(mix(u_crop.x, 1.0-u_crop.z, q.x), mix(u_crop.w, 1.0-u_crop.y, q.y));
  vec3 p = u_xform*vec3(a_pos,1.0); gl_Position = vec4(p.xy,0.0,1.0); }`;
const FS_PLACE_SHAPE = `#version 300 es
precision highp float; in vec2 v_uv; in vec2 v_q; out vec4 outColor;
uniform sampler2D u_src; uniform float u_opacity; uniform vec2 u_size; uniform float u_radius; uniform float u_border; uniform vec4 u_bcolor; uniform float u_aa;
void main(){
  vec4 c = texture(u_src, v_uv);
  vec2 hs = u_size*0.5; vec2 p = (v_q-0.5)*u_size;
  float r = min(u_radius, min(hs.x, hs.y));
  vec2 d = abs(p) - (hs - vec2(r));
  float dist = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
  float inside = clamp(0.5 - dist/u_aa, 0.0, 1.0);
  if (u_border > 0.0) { float inner = clamp(0.5 - (dist + u_border)/u_aa, 0.0, 1.0); c = mix(vec4(u_bcolor.rgb*u_bcolor.a, u_bcolor.a), c, inner); }
  outColor = c * inside * u_opacity; }`;
const hexRgb = hx => { const m = /^#?([0-9a-f]{6})$/i.exec(hx || ''); const n = m ? parseInt(m[1], 16) : 0xffffff; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

const FS_COPY = `#version 300 es
precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_src; uniform float u_opacity;
void main(){ outColor = texture(u_src, v_uv) * u_opacity; }`;

const FS_PASSTHROUGH = `#version 300 es
precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_src;
void main(){ outColor = texture(u_src, v_uv); }`;

const FS_CROSSFADE = `#version 300 es
precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_from; uniform sampler2D u_to; uniform float u_progress;
void main(){ outColor = mix(texture(u_from, v_uv), texture(u_to, v_uv), clamp(u_progress,0.0,1.0)); }`;

// Maska z segmentacji (usuwanie tła AI): u_mask – surowy obraz maski w skali szarości (wiersz 0 = góra, jasność = postać).
const FS_MATTE = `#version 300 es
precision highp float; in vec2 v_uv; out vec4 outColor;
uniform sampler2D u_src; uniform sampler2D u_mask; uniform sampler2D u_bg;
uniform float u_thr; uniform float u_soft; uniform float u_mode; uniform vec3 u_color; uniform float u_grow;
uniform vec2 u_res;
float maskAt(vec2 uv){ return texture(u_mask, vec2(uv.x, 1.0-uv.y)).r; }
void main(){
  vec4 c = texture(u_src, v_uv);
  // lekkie rozszerzenie/zwężenie krawędzi: min/max z 4 sąsiadów
  vec2 px = u_grow / max(u_res, vec2(1.0));
  float m0 = maskAt(v_uv);
  float a = maskAt(v_uv + vec2(px.x, 0.0)), b = maskAt(v_uv - vec2(px.x, 0.0)), d = maskAt(v_uv + vec2(0.0, px.y)), e = maskAt(v_uv - vec2(0.0, px.y));
  float m = u_grow >= 0.0 ? max(m0, max(max(a, b), max(d, e))) : min(m0, min(min(a, b), min(d, e)));
  m = smoothstep(u_thr - u_soft, u_thr + u_soft, m);
  if (u_mode < 0.5) outColor = c * m;
  else if (u_mode < 1.5) outColor = c * m + vec4(u_color, 1.0) * (1.0 - m);
  else outColor = c * m + texture(u_bg, v_uv) * (1.0 - m);
}`;
const FS_BLUR9 = `#version 300 es
precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_src; uniform vec2 u_dir; uniform vec2 u_res;
void main(){
  vec2 o = u_dir / u_res;
  vec4 s = texture(u_src, v_uv) * 0.2270270270;
  s += (texture(u_src, v_uv + o * 1.3846153846) + texture(u_src, v_uv - o * 1.3846153846)) * 0.3162162162;
  s += (texture(u_src, v_uv + o * 3.2307692308) + texture(u_src, v_uv - o * 3.2307692308)) * 0.0702702703;
  outColor = s;
}`;

const safeCall = (fn, fb) => { try { return fn(); } catch { return fb; } };
const colorIsDefault = (() => {
  const d = JSON.stringify(DEFAULT_COLOR());
  return c => !c || JSON.stringify({ ...DEFAULT_COLOR(), ...c }) === d;
})();

export class Compositor {
  /** @param {HTMLCanvasElement|OffscreenCanvas} canvas */
  constructor(canvas, { preserveDrawingBuffer = false } = {}) {
    this.canvas = canvas;
    this.opts = { alpha: false, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
      preserveDrawingBuffer, powerPreference: 'high-performance', desynchronized: false };
    this.lost = false;
    if (canvas.addEventListener) {
      canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
      canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this._init(); });
    }
    this._init();
  }

  _init() {
    const gl = this.canvas.getContext('webgl2', this.opts);
    if (!gl) throw new Error('WebGL2 niedostępny');
    this.gl = gl;
    this.programs = new Map();   // klucz: vs+fs -> {prog, uniforms} | null (błąd kompilacji)
    this.rawTex = new Map();     // klucz źródła -> {tex, image, w, h, usedAt}
    this.free = [];              // wolne FBO
    this.frameNo = 0;
    this.halfFloat = !!gl.getExtension('EXT_color_buffer_float');
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.DEPTH_TEST);
  }

  resize(w, h) {
    w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  // ───────── programy ─────────
  program(fs, vs = VS_FULL) {
    const key = vs + '\u0000' + fs;
    if (this.programs.has(key)) return this.programs.get(key);
    const gl = this.gl;
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s); gl.deleteShader(s); throw new Error(log); }
      return s;
    };
    let out = null;
    try {
      const p = gl.createProgram();
      const a = sh(gl.VERTEX_SHADER, vs), b = sh(gl.FRAGMENT_SHADER, fs);
      gl.attachShader(p, a); gl.attachShader(p, b);
      gl.bindAttribLocation(p, 0, 'a_pos');
      gl.linkProgram(p);
      gl.deleteShader(a); gl.deleteShader(b);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const uniforms = new Map();
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const info = gl.getActiveUniform(p, i);
        const name = info.name.replace(/\[0\]$/, '');
        uniforms.set(name, { loc: gl.getUniformLocation(p, info.name), type: info.type, size: info.size });
      }
      out = { prog: p, uniforms };
    } catch (e) {
      warnOnce('sh:' + fs.length + fs.slice(0, 200), 'kompilacja shadera nie powiodła się – passthrough.', e.message, '\n', fs.slice(0, 400));
      out = null;
    }
    this.programs.set(key, out);
    return out;
  }

  setUniform(P, name, v) {
    const u = P.uniforms.get(name); if (!u || v == null) return;
    const gl = this.gl, T = gl;
    const arr = Array.isArray(v) || ArrayBuffer.isView(v);
    switch (u.type) {
      case T.FLOAT: arr ? gl.uniform1fv(u.loc, v) : gl.uniform1f(u.loc, +v); break;
      case T.FLOAT_VEC2: gl.uniform2fv(u.loc, arr ? v : [v, v]); break;
      case T.FLOAT_VEC3: gl.uniform3fv(u.loc, arr ? v : [v, v, v]); break;
      case T.FLOAT_VEC4: gl.uniform4fv(u.loc, arr ? v : [v, v, v, v]); break;
      case T.INT: case T.BOOL: arr ? gl.uniform1iv(u.loc, v.map(x => +x | 0)) : gl.uniform1i(u.loc, typeof v === 'boolean' ? +v : Math.round(+v)); break;
      case T.INT_VEC2: case T.BOOL_VEC2: gl.uniform2iv(u.loc, v); break;
      case T.INT_VEC3: case T.BOOL_VEC3: gl.uniform3iv(u.loc, v); break;
      case T.INT_VEC4: case T.BOOL_VEC4: gl.uniform4iv(u.loc, v); break;
      case T.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, false, v); break;
      case T.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, v); break;
      case T.FLOAT_MAT2: gl.uniformMatrix2fv(u.loc, false, v); break;
      default: break; // samplery ustawiamy osobno
    }
  }

  // ───────── FBO ─────────
  fbo(w, h) {
    const gl = this.gl;
    const i = this.free.findIndex(f => f.w === w && f.h === h);
    if (i >= 0) { const f = this.free.splice(i, 1)[0]; f.usedAt = this.frameNo; return f; }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (this.halfFloat) gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
    else gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    this._texParams();
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (this.halfFloat && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      // awaryjnie RGBA8
      this.halfFloat = false; gl.deleteFramebuffer(fb); gl.deleteTexture(tex); return this.fbo(w, h);
    }
    return { tex, fb, w, h, usedAt: this.frameNo };
  }
  release(f) { if (f) this.free.push(f); }
  _gcFbos() {
    const gl = this.gl;
    this.free = this.free.filter(f => {
      if (this.frameNo - f.usedAt > 120) { gl.deleteFramebuffer(f.fb); gl.deleteTexture(f.tex); return false; }
      return true;
    });
    for (const [k, r] of this.rawTex) if (this.frameNo - r.usedAt > 300) { gl.deleteTexture(r.tex); this.rawTex.delete(k); }
  }
  _texParams() {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // Wgranie źródła (video / VideoFrame / ImageBitmap / OffscreenCanvas) bez kopii przez CPU.
  upload(src) {
    const gl = this.gl;
    let r = this.rawTex.get(src.key);
    if (!r) { r = { tex: gl.createTexture(), image: null, w: 0, h: 0 }; gl.bindTexture(gl.TEXTURE_2D, r.tex); this._texParams(); this.rawTex.set(src.key, r); }
    r.usedAt = this.frameNo;
    gl.bindTexture(gl.TEXTURE_2D, r.tex);
    if (src.image) {
      if (src.static && r.image === src.image) return r;
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src.image);
        r.image = src.static ? src.image : null; r.w = src.width; r.h = src.height;
      } catch (e) { warnOnce('upl' + src.key, 'nie można wgrać tekstury', e.message); }
    }
    return r.w ? r : null;
  }

  // Pusta tekstura 1×1 (sampler u_lut musi wskazywać na coś innego niż wejście u_src).
  dummyLut() {
    if (this._dummyLut) return this._dummyLut;
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t); this._texParams();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    return (this._dummyLut = t);
  }
  // Tekstura LUT (pasek N·N × N) dla id; null, gdy dane LUT-a nie są (jeszcze) dostępne.
  lutTexture(id) {
    const lut = getLut(id);
    if (!lut) return null;
    this.lutTex ||= new Map();
    let r = this.lutTex.get(id);
    if (r && r.lut === lut) return r;
    const gl = this.gl;
    if (!r) { r = { tex: gl.createTexture(), lut: null, size: 0 }; this.lutTex.set(id, r); }
    gl.bindTexture(gl.TEXTURE_2D, r.tex); this._texParams();
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, lut.size * lut.size, lut.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, lutStrip(lut));
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    r.lut = lut; r.size = lut.size;
    return r;
  }

  // ───────── rysowanie ─────────
  bindTarget(f) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f ? f.fb : null);
    gl.viewport(0, 0, f ? f.w : this.canvas.width, f ? f.h : this.canvas.height);
  }
  bindTex(P, name, tex, unit) {
    const gl = this.gl, u = P.uniforms.get(name);
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex);
    if (u) gl.uniform1i(u.loc, unit);
  }
  draw() { this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4); }

  /** Pełnoekranowy przebieg shadera src -> nowe FBO (w×h). Zwraca FBO albo null (shader niedostępny). */
  pass(fs, inputTex, w, h, uniforms, extraTex) {
    const P = this.program(fs);
    if (!P) return null;
    const gl = this.gl;
    const out = this.fbo(w, h);
    this.bindTarget(out);
    gl.disable(gl.BLEND);
    gl.useProgram(P.prog);
    let unit = 0;
    if (inputTex) this.bindTex(P, 'u_src', inputTex, unit++);
    if (extraTex) for (const k in extraTex) this.bindTex(P, k, extraTex[k], unit++);
    this.setUniform(P, 'u_res', [w, h]);
    for (const k in uniforms) this.setUniform(P, k, uniforms[k]);
    this.draw();
    return out;
  }

  /**
   * Przetwarza źródło klipu (import → kolor → efekty). Zwraca FBO (premultiplied) w rozmiarze roboczym.
   */
  processLayer(layer, W, H) {
    const { clip, localT, src } = layer;
    if (!src || src.adjust) return null;
    let cur, w, h;
    if (src.nested) {
      // zagnieżdżenie: jego warstwy składane do przezroczystego bufora w rozmiarze projektu (już w orientacji GL)
      cur = this.fbo(W, H); w = W; h = H;
      this.bindTarget(cur); this.gl.clearColor(0, 0, 0, 0); this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      this.renderLayers(src.nested, cur, W, H);
    } else {
      const raw = this.upload(src);
      if (!raw) return null;
      // Rozmiar roboczy: natywny, ale nie większy niż potrzebny do wypełnienia kadru przy bieżącej skali.
      const scale = Math.max(1, Math.abs(+valueAt(clip, 'transform.scale', localT) || 1));
      const fit = Math.min(W / raw.w, H / raw.h) * scale;
      const k = Math.min(1, fit);
      w = Math.max(2, Math.round(raw.w * k)); h = Math.max(2, Math.round(raw.h * k));
      cur = this.pass(FS_IMPORT, raw.tex, w, h, { u_opaque: src.opaque ? 1 : 0 });
      if (src.matte) { const m = this.applyMatte(cur, src.matte, w, h); if (m) { this.release(cur); cur = m; } }
    }
    return this.fxChain(cur, w, h, clip, localT);
  }

  /**
   * Maska postaci (usuwanie tła): matte = {image, width, height, key, threshold, softness, grow, mode:'transparent'|'color'|'blur', color:[r,g,b]}.
   * Zwraca nowe FBO albo null.
   */
  applyMatte(cur, matte, w, h) {
    const mtex = this.upload({ key: matte.key, image: matte.image, width: matte.width, height: matte.height, static: !!matte.static });
    if (!mtex) return null;
    const mode = matte.mode === 'color' ? 1 : matte.mode === 'blur' ? 2 : 0;
    let bg = null;
    if (mode === 2) {
      const sw = Math.max(2, Math.round(w / 6)), sh = Math.max(2, Math.round(h / 6));
      bg = this.pass(FS_PASSTHROUGH, cur.tex, sw, sh, {});
      for (let i = 0; i < 3 && bg; i++) {
        const a = this.pass(FS_BLUR9, bg.tex, sw, sh, { u_dir: [1 + i, 0] }); if (a) { this.release(bg); bg = a; }
        const b = this.pass(FS_BLUR9, bg.tex, sw, sh, { u_dir: [0, 1 + i] }); if (b) { this.release(bg); bg = b; }
      }
    }
    const out = this.pass(FS_MATTE, cur.tex, w, h, {
      u_thr: matte.threshold ?? 0.5, u_soft: Math.max(0.001, matte.softness ?? 0.08), u_mode: mode,
      u_color: matte.color || [0, 0, 0], u_grow: matte.grow ?? 0,
    }, { u_mask: mtex.tex, ...(bg ? { u_bg: bg.tex } : { u_bg: cur.tex }) });
    this.release(bg);
    return out;
  }

  /** Korekcja kolorów + efekty klipu na buforze (premultiplied). Zwalnia wejście, zwraca wynik. */
  fxChain(cur, w, h, clip, localT) {
    const step = (fs, uniforms, extraTex) => {
      const nxt = this.pass(fs, cur.tex, w, h, uniforms, extraTex);
      if (nxt) { this.release(cur); cur = nxt; }
    };
    // Korekcja kolorów
    if (FX?.COLOR_SHADER && !(FX.isColorDefault ? safeCall(() => FX.isColorDefault(clip.color), false) : colorIsDefault(clip.color))) {
      let u = {};
      try { u = FX.colorUniforms ? FX.colorUniforms({ ...DEFAULT_COLOR(), ...clip.color }) : {}; } catch (e) { warnOnce('cu', 'colorUniforms błąd', e); }
      // LUT: tekstura z biblioteki; bez danych (brak / ładowanie) – sam LUT pomijany, reszta korekcji działa
      let lutTex = null;
      if (u.u_lutEnabled > 0) {
        const L = clip.color?.lut?.id ? this.lutTexture(clip.color.lut.id) : null;
        if (L) { lutTex = { u_lut: L.tex }; u.u_lutSize = L.size; } else u.u_lutEnabled = 0;
      }
      step(FX.COLOR_SHADER, { ...u, u_time: localT }, lutTex || { u_lut: this.dummyLut() });
    }
    // Efekty
    for (const fx of clip.effects || []) {
      if (!fx || fx.enabled === false) continue;
      const def = FX?.EFFECTS?.[fx.type];
      if (!def?.frag) { warnOnce('fx:' + fx.type, 'nieznany efekt', fx.type, '– pomijam'); continue; }
      const u = { u_time: localT };
      for (const p of def.params || []) {
        const path = `effects.${fx.id}.${p.key}`;
        let v = fx.params?.[p.key];
        if (clip.keyframes?.[path]?.length) v = valueAt(clip, path, localT);
        v = v ?? p.default;
        u['u_' + p.key] = typeof v === 'boolean' ? +v : (Number.isFinite(+v) ? +v : +p.default || 0);
      }
      // obszar efektu podążający za śledzonym obiektem (js/track)
      const shift = fx.follow ? safeCall(() => effectShift(this.project, clip, fx, localT), null) : null;
      if (shift && def.region) { u.u_x += shift.x; u.u_y += shift.y; }
      // efekty z danymi poza parametrami liczbowymi (np. punkty maski rysowanej)
      if (def.uniforms) Object.assign(u, safeCall(() => def.uniforms(fx, { clip, localT, shift, w, h }), {}));
      step(def.frag, u);
    }
    return cur;
  }

  /** Warstwa korekcyjna: kolor/efekty na kopii tego, co już złożone w `acc`, z powrotem z kryciem klipu. */
  applyAdjustment(L, acc, W, H) {
    const copy = this.pass(FS_PASSTHROUGH, acc.tex, W, H, {});
    if (!copy) return;
    const out = this.fxChain(copy, W, H, L.clip, L.localT);
    let op = +valueAt(L.clip, 'transform.opacity', L.localT); if (!Number.isFinite(op)) op = 1;
    // krycie = siła korekty: wynik = przetworzone·op + pod spodem·(1−op)
    this._blit(out.tex, acc, Math.max(0, Math.min(1, op)));
    this.release(out);
  }

  /** Macierz 3x3 (kolumnowa) mapująca kwadrat [-1,1]² źródła na NDC celu (W×H) wg transformu klipu. */
  placement(clip, localT, sw, sh, W, H) {
    const g = p => +valueAt(clip, 'transform.' + p, localT);
    const fo = clip.follow ? safeCall(() => followOffset(this.project, clip, localT), null) : null;
    let x = (g('x') || 0) + (fo?.x || 0), y = (g('y') || 0) + (fo?.y || 0), rot = (g('rotation') || 0) * Math.PI / 180;
    let s = g('scale'); if (!Number.isFinite(s)) s = 1;
    // Stabilizacja: treść źródła przesunięta/obrócona o korektę i przybliżona (przed transformem klipu).
    const stab = clip.stabilize?.enabled ? stabilizationAt(clip, localT) : null;
    if (stab) {
      rot += stab.da; s *= stab.zoom;
      const f2 = Math.min(W / sw, H / sh) * s, vx = stab.dx * sw * f2, vy = stab.dy * sh * f2;
      x += Math.cos(rot) * vx - Math.sin(rot) * vy; y += Math.sin(rot) * vx + Math.cos(rot) * vy;
    }
    const fit = Math.min(W / sw, H / sh) * s;
    const hw = sw * fit / 2, hh = sh * fit / 2; // pół-wymiary w px
    const c = Math.cos(rot), si = Math.sin(rot);
    // Piksele (y w dół, środek kadru = 0): P = R * (a.x*hw, -a.y*hh) + (x, y); obrót zgodnie z ruchem wskazówek zegara na ekranie.
    // NDC: X = 2*P.x/W, Y = -2*P.y/H
    const ax = [c * hw, si * hw], ay = [si * hh, -c * hh]; // kolumny dla a.x i a.y (w pikselach, y w dół) – ay = R*(0,-hh)
    // R = [[c,-si],[si,c]] w układzie y-w-dół: R*(hw,0) = (c*hw, si*hw); R*(0,-hh) = (si*hh, -c*hh)
    return new Float32Array([
      2 * ax[0] / W, -2 * ax[1] / H, 0,
      2 * ay[0] / W, -2 * ay[1] / H, 0,
      2 * x / W, -2 * y / H, 1,
    ]);
  }

  /** Kształt klipu: kadrowanie (transform.cropL/T/R/B, ułamki 0..0.95), rogi (radius, px), obramowanie (borderW px, borderColor). */
  shapeOf(clip, localT) {
    const tr = clip.transform || {};
    if (!(tr.cropL || tr.cropT || tr.cropR || tr.cropB || tr.radius || tr.borderW || clip.keyframes?.['transform.cropL'] || clip.keyframes?.['transform.radius'])) return null;
    const g = k => { const v = +valueAt(clip, 'transform.' + k, localT); return Number.isFinite(v) ? v : 0; };
    let l = Math.max(0, g('cropL')), t = Math.max(0, g('cropT')), r = Math.max(0, g('cropR')), b = Math.max(0, g('cropB'));
    if (l + r > 0.98) { const k = 0.98 / (l + r); l *= k; r *= k; }
    if (t + b > 0.98) { const k = 0.98 / (t + b); t *= k; b *= k; }
    return { l, t, r, b, radius: Math.max(0, g('radius')), border: Math.max(0, g('borderW')), color: tr.borderColor || '#ffffff' };
  }

  /** Macierz jak placement(), ale dla wykadrowanego fragmentu (reszta obrazu zostaje na swoim miejscu). */
  placementCrop(clip, localT, sw, sh, W, H, S) {
    const g = p => +valueAt(clip, 'transform.' + p, localT);
    const x = g('x') || 0, y = g('y') || 0, rot = (g('rotation') || 0) * Math.PI / 180;
    let s = g('scale'); if (!Number.isFinite(s)) s = 1;
    const fit = Math.min(W / sw, H / sh) * s;
    const hw = sw * fit / 2, hh = sh * fit / 2;
    const hw2 = hw * (1 - S.l - S.r), hh2 = hh * (1 - S.t - S.b);
    const ox = hw * (S.l - S.r), oy = hh * (S.t - S.b);
    const c = Math.cos(rot), si = Math.sin(rot);
    const ax = [c * hw2, si * hw2], ay = [si * hh2, -c * hh2];
    const tx = c * ox - si * oy + x, ty = si * ox + c * oy + y;
    return { m: new Float32Array([2 * ax[0] / W, -2 * ax[1] / H, 0, 2 * ay[0] / W, -2 * ay[1] / H, 0, 2 * tx / W, -2 * ty / H, 1]), w: hw2 * 2, h: hh2 * 2 };
  }

  /** Umieszcza teksturę (premultiplied) na celu z blendem over. */
  place(tex, sw, sh, clip, localT, target, W, H, opacityMul = 1) {
    const S = this.shapeOf(clip, localT);
    if (S) return this.placeShaped(tex, sw, sh, clip, localT, target, W, H, opacityMul, S);
    const P = this.program(FS_COPY, VS_PLACE);
    const gl = this.gl;
    this.bindTarget(target);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(P.prog);
    this.bindTex(P, 'u_src', tex, 0);
    let op = +valueAt(clip, 'transform.opacity', localT); if (!Number.isFinite(op)) op = 1;
    this.setUniform(P, 'u_opacity', Math.max(0, Math.min(1, op)) * opacityMul);
    gl.uniformMatrix3fv(P.uniforms.get('u_xform').loc, false, this.placement(clip, localT, sw, sh, W, H));
    this.draw();
    gl.disable(gl.BLEND);
  }

  placeShaped(tex, sw, sh, clip, localT, target, W, H, opacityMul, S) {
    const P = this.program(FS_PLACE_SHAPE, VS_PLACE_CROP);
    if (!P) return;
    const gl = this.gl;
    this.bindTarget(target);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(P.prog);
    this.bindTex(P, 'u_src', tex, 0);
    let op = +valueAt(clip, 'transform.opacity', localT); if (!Number.isFinite(op)) op = 1;
    this.setUniform(P, 'u_opacity', Math.max(0, Math.min(1, op)) * opacityMul);
    const pl = this.placementCrop(clip, localT, sw, sh, W, H, S);
    gl.uniformMatrix3fv(P.uniforms.get('u_xform').loc, false, pl.m);
    this.setUniform(P, 'u_crop', [S.l, S.t, S.r, S.b]);
    this.setUniform(P, 'u_size', [Math.abs(pl.w), Math.abs(pl.h)]);
    this.setUniform(P, 'u_radius', S.radius);
    this.setUniform(P, 'u_border', S.border);
    this.setUniform(P, 'u_bcolor', [...hexRgb(S.color), 1]);
    this.setUniform(P, 'u_aa', Math.max(0.75, W / 1920));
    this.draw();
    gl.disable(gl.BLEND);
  }

  /** Warstwa klipu jako osobny przezroczysty obraz w rozmiarze projektu (dla przejść). */
  layerToFrame(layer, W, H) {
    const f = this.fbo(W, H);
    this.bindTarget(f);
    this.gl.clearColor(0, 0, 0, 0); this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    if (layer?.src) {
      const p = this.processLayer(layer, W, H);
      if (p) { this.place(p.tex, layer.src.width, layer.src.height, layer.clip, layer.localT, f, W, H); this.release(p); }
    }
    return f;
  }

  /**
   * Render całej klatki.
   * @param {{width:number,height:number}} project
   * @param {Array<{clip, localT, src, transition?:{type, progress, from:{clip, localT, src}|null}}>} layers – od dołu do góry
   */
  render(project, layers) {
    if (this.lost) return;
    const gl = this.gl;
    const W = project.width, H = project.height;
    this.project = project; // dla podążania za śledzonym obiektem
    this.resize(W, H);
    this.frameNo++;
    // składanie do bufora roboczego (warstwy korekcyjne czytają to, co już złożone), na końcu kopia na ekran
    const acc = this.fbo(W, H);
    this.bindTarget(acc);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    this.renderLayers(layers, acc, W, H);
    this.bindTarget(null);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    this._blit(acc.tex, null);
    this.release(acc);
    if (this.frameNo % 60 === 0) this._gcFbos();
  }

  /** Składa warstwy (od dołu do góry) na celu `target` (FBO W×H). */
  renderLayers(layers, target, W, H) {
    for (const L of layers) {
      if (!L.src && !L.transition) continue;
      try {
        if (L.src?.adjust) { this.applyAdjustment(L, target, W, H); continue; }
        if (L.transition) {
          const T = L.transition;
          const from = this.layerToFrame(T.from, W, H);
          const to = this.layerToFrame(L.src ? L : null, W, H);
          const def = FX?.TRANSITIONS?.[T.type];
          if (!def?.frag && T.type) warnOnce('tr:' + T.type, 'nieznane przejście', T.type, '– przenikanie');
          const u = { u_progress: T.progress, u_time: L.localT, ...(T.params || {}) };
          const texs = { u_from: from.tex, u_to: to.tex };
          let mixed = def?.frag ? this.pass(def.frag, null, W, H, u, texs) : null;
          if (!mixed) mixed = this.pass(FS_CROSSFADE, null, W, H, u, texs);
          this.release(from); this.release(to);
          // wynik jest już w przestrzeni kadru – rysujemy 1:1
          this._blit(mixed.tex, target);
          this.release(mixed);
        } else {
          const p = this.processLayer(L, W, H);
          if (!p) continue;
          this.place(p.tex, L.src.width, L.src.height, L.clip, L.localT, target, W, H);
          this.release(p);
        }
      } catch (e) {
        warnOnce('layer:' + e.message, 'błąd renderu warstwy', e);
      }
    }
  }

  _blit(tex, target, opacity = 1) {
    const gl = this.gl;
    const P = this.program(FS_COPY, VS_FULL);
    this.bindTarget(target);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(P.prog);
    this.bindTex(P, 'u_src', tex, 0);
    this.setUniform(P, 'u_opacity', opacity);
    this.draw();
    gl.disable(gl.BLEND);
  }

  /** Gotowy obraz całej klatki (np. z cache renderu) rozciągnięty na kadr W×H. */
  drawImageFull(image, W, H) {
    if (this.lost) return;
    const gl = this.gl;
    this.resize(W, H);
    this.frameNo++;
    const raw = this.upload({ key: '__full', image, width: image.width, height: image.height, static: false });
    const P = raw && this.program(FS_IMPORT);
    this.bindTarget(null);
    gl.disable(gl.BLEND);
    if (!P) { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
    gl.useProgram(P.prog);
    this.bindTex(P, 'u_src', raw.tex, 0);
    this.setUniform(P, 'u_opaque', 1);
    this.draw();
    if (this.frameNo % 60 === 0) this._gcFbos();
  }

  /** Klatka czarna (np. brak klipów). */
  clear() {
    const gl = this.gl; this.bindTarget(null); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  }

  dispose() {
    const gl = this.gl;
    for (const f of this.free) { gl.deleteFramebuffer(f.fb); gl.deleteTexture(f.tex); }
    for (const r of this.rawTex.values()) gl.deleteTexture(r.tex);
    for (const P of this.programs.values()) if (P) gl.deleteProgram(P.prog);
    this.free = []; this.rawTex.clear(); this.programs.clear();
  }
}

export { FS_PASSTHROUGH };
