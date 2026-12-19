// Kadr – moduł C: mały, samodzielny "runner" WebGL2 dla shaderów z registry.js.
// Używany do miniatur w bibliotece/panelach oraz w deweloperskim harnessie (dev/fx.html).
// To NIE jest silnik podglądu (ten jest w js/engine) – tylko ten sam kontrakt shaderów.
import { FX_VERTEX, COLOR_SHADER, colorUniforms, EFFECTS, effectUniforms, TRANSITIONS, isColorDefault } from './registry.js';

const COPY = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 outColor; uniform sampler2D u_src;
void main() { outColor = texture(u_src, v_uv); }`;

export function createFxRunner(width = 320, height = 180, canvas = null) {
  const cv = canvas || document.createElement('canvas');
  cv.width = width; cv.height = height;
  const gl = cv.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, alpha: true, antialias: false });
  if (!gl) throw new Error('Brak WebGL2');

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const vs = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(vs, FX_VERTEX); gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) throw new Error('VS: ' + gl.getShaderInfoLog(vs));

  const programs = new Map(); // frag -> {prog, uniforms:[{name,type,loc}], error}
  function compile(frag) {
    if (programs.has(frag)) return programs.get(frag);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, frag); gl.compileShader(fs);
    let entry;
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      entry = { error: 'Kompilacja: ' + gl.getShaderInfoLog(fs) };
    } else {
      const prog = gl.createProgram();
      gl.attachShader(prog, vs); gl.attachShader(prog, fs);
      gl.bindAttribLocation(prog, 0, 'a_pos');
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) entry = { error: 'Linkowanie: ' + gl.getProgramInfoLog(prog) };
      else {
        const uniforms = [];
        const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) {
          const info = gl.getActiveUniform(prog, i);
          uniforms.push({ name: info.name, type: info.type, loc: gl.getUniformLocation(prog, info.name) });
        }
        entry = { prog, uniforms };
      }
    }
    gl.deleteShader(fs);
    programs.set(frag, entry);
    return entry;
  }

  function makeTex(w, h) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (w) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return t;
  }
  const dummy = makeTex(1, 1);
  const sources = new Map();
  function setSource(name, img) {
    let t = sources.get(name);
    if (!t) { t = makeTex(); sources.set(name, t); }
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  const fbos = [0, 1].map(() => {
    const tex = makeTex(width, height);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb };
  });
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // Jeden przebieg: textures = {u_src|u_from|u_to: WebGLTexture}, target = framebuffer lub null.
  function draw(frag, uniforms, textures, target, time = 0) {
    const p = compile(frag);
    if (p.error) throw new Error(p.error);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.useProgram(p.prog);
    let unit = 0;
    const all = { u_res: [width, height], u_time: time, ...uniforms };
    for (const u of p.uniforms) {
      if (u.type === gl.SAMPLER_2D) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, textures[u.name] || dummy);
        gl.uniform1i(u.loc, unit++);
        continue;
      }
      const v = all[u.name];
      if (u.type === gl.FLOAT) gl.uniform1f(u.loc, typeof v === 'number' ? v : 0);
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.loc, v || [0, 0]);
      else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.loc, v || [0, 0, 0]);
      else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.loc, v || [0, 0, 0, 0]);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  // passes: [{frag, uniforms}] – kolejno; wynik na canvasie.
  function renderChain(srcName, passes, { time = 0 } = {}) {
    let input = sources.get(srcName);
    if (!passes.length) passes = [{ frag: COPY, uniforms: {} }];
    passes.forEach((ps, i) => {
      const last = i === passes.length - 1;
      const out = fbos[i % 2];
      draw(ps.frag, ps.uniforms, { u_src: input }, last ? null : out.fb, time);
      input = out.tex;
    });
    return cv;
  }
  // Klip: korekcja kolorów + włączone efekty (jak w kontrakcie silnika).
  function renderClip(srcName, { color, effects = [] } = {}, opts = {}) {
    const passes = [];
    if (color && !isColorDefault(color)) passes.push({ frag: COLOR_SHADER, uniforms: colorUniforms(color) });
    for (const e of effects) if (e.enabled !== false && EFFECTS[e.type]) passes.push({ frag: EFFECTS[e.type].frag, uniforms: effectUniforms(e) });
    return renderChain(srcName, passes, opts);
  }
  function renderTransition(type, fromName, toName, progress, { time = 0 } = {}) {
    const t = TRANSITIONS[type]; if (!t) throw new Error('Nieznane przejście: ' + type);
    draw(t.frag, { u_progress: progress }, { u_from: sources.get(fromName), u_to: sources.get(toName) }, null, time);
    return cv;
  }
  return { canvas: cv, gl, width, height, compile, setSource, renderChain, renderClip, renderTransition };
}

// ------------------------------------------------------------- sceny testowe (oryginalne, proceduralne)
export function makeScene(kind = 'a', w = 320, h = 180) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  const S = h / 180;
  if (kind === 'a') { // zachód słońca nad jeziorem + siedząca postać
    const sky = x.createLinearGradient(0, 0, 0, h * 0.62);
    sky.addColorStop(0, '#2b3f7a'); sky.addColorStop(0.5, '#c8637a'); sky.addColorStop(1, '#ffb36b');
    x.fillStyle = sky; x.fillRect(0, 0, w, h);
    const sun = x.createRadialGradient(w * 0.68, h * 0.5, 0, w * 0.68, h * 0.5, 34 * S);
    sun.addColorStop(0, '#fff6d8'); sun.addColorStop(0.45, '#ffd27a'); sun.addColorStop(1, 'rgba(255,190,110,0)');
    x.fillStyle = sun; x.beginPath(); x.arc(w * 0.68, h * 0.5, 34 * S, 0, 7); x.fill();
    const hills = [['#5a3d6b', 0.52, 0.9], ['#3a2a52', 0.58, 1.6], ['#241b38', 0.63, 2.3]];
    for (const [col, base, f] of hills) {
      x.fillStyle = col; x.beginPath(); x.moveTo(0, h);
      for (let i = 0; i <= 40; i++) { const px = i / 40 * w; x.lineTo(px, h * base - Math.sin(i * 0.37 * f + f) * 10 * S - Math.sin(i * 0.11 * f) * 14 * S); }
      x.lineTo(w, h); x.fill();
    }
    const lake = x.createLinearGradient(0, h * 0.66, 0, h);
    lake.addColorStop(0, '#e98a6a'); lake.addColorStop(1, '#1d2a4d');
    x.fillStyle = lake; x.fillRect(0, h * 0.66, w, h * 0.34);
    x.strokeStyle = 'rgba(255,230,180,.55)'; x.lineWidth = 1.2 * S;
    for (let i = 0; i < 9; i++) { const yy = h * (0.7 + i * 0.033); x.beginPath(); x.moveTo(w * 0.6 - i * 3 * S, yy); x.lineTo(w * 0.76 + i * 3 * S, yy); x.stroke(); }
    // pomost + siedząca postać (do testu rozmycia obszaru)
    x.fillStyle = '#5b3a2a'; x.fillRect(w * 0.12, h * 0.72, w * 0.32, 6 * S);
    x.fillStyle = '#3a2418'; for (let i = 0; i < 4; i++) x.fillRect(w * (0.14 + i * 0.09), h * 0.72, 3 * S, h * 0.2);
    const px = w * 0.27, py = h * 0.72;
    x.fillStyle = '#d99b7a'; x.beginPath(); x.arc(px, py - 33 * S, 7 * S, 0, 7); x.fill(); // głowa
    x.fillStyle = '#2f8f86'; x.beginPath(); x.moveTo(px - 8 * S, py - 25 * S); x.lineTo(px + 8 * S, py - 25 * S); x.lineTo(px + 10 * S, py); x.lineTo(px - 9 * S, py); x.fill(); // tułów
    x.fillStyle = '#e0c048'; x.fillRect(px - 2 * S, py - 3 * S, 22 * S, 6 * S); x.fillRect(px + 16 * S, py, 5 * S, 16 * S); // nogi
    // paski kolorów do oceny nasycenia/odcieni
    const sw = ['#e8453c', '#f2a33a', '#f6e04b', '#58c55b', '#3cb7d9', '#4b5fe0', '#a24de0', '#ffffff', '#808080', '#000000'];
    sw.forEach((col, i) => { x.fillStyle = col; x.fillRect(w * 0.02 + i * 9 * S, h * 0.04, 8 * S, 8 * S); });
  } else if (kind === 'b') { // nocne miasto z neonami
    const sky = x.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#0b1030'); sky.addColorStop(1, '#2a1640');
    x.fillStyle = sky; x.fillRect(0, 0, w, h);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 60; i++) { x.fillStyle = `rgba(255,255,255,${0.3 + rnd() * 0.6})`; x.fillRect(rnd() * w, rnd() * h * 0.4, S, S); }
    let bx = 0;
    while (bx < w) {
      const bw = (18 + rnd() * 30) * S, bh = h * (0.3 + rnd() * 0.5);
      x.fillStyle = `hsl(${230 + rnd() * 30},25%,${10 + rnd() * 8}%)`; x.fillRect(bx, h - bh, bw - 2 * S, bh);
      for (let wy = h - bh + 6 * S; wy < h - 6 * S; wy += 7 * S) for (let wx = bx + 3 * S; wx < bx + bw - 6 * S; wx += 6 * S)
        if (rnd() > 0.55) { x.fillStyle = rnd() > 0.5 ? '#ffd88a' : '#9fe3ff'; x.fillRect(wx, wy, 2.5 * S, 3 * S); }
      bx += bw;
    }
    x.lineWidth = 3 * S; x.shadowBlur = 8 * S;
    x.strokeStyle = x.shadowColor = '#ff4fa3'; x.beginPath(); x.arc(w * 0.3, h * 0.35, 18 * S, 0, 7); x.stroke();
    x.strokeStyle = x.shadowColor = '#43f0e0'; x.strokeRect(w * 0.58, h * 0.22, 60 * S, 22 * S);
    x.shadowBlur = 0; x.fillStyle = '#43f0e0'; x.font = `bold ${15 * S}px sans-serif`; x.fillText('KADR', w * 0.58 + 10 * S, h * 0.22 + 17 * S);
    x.fillStyle = '#161226'; x.fillRect(0, h * 0.9, w, h * 0.1);
  } else if (kind === 'green') { // studio z zielonym tłem
    x.fillStyle = '#1fb24a'; x.fillRect(0, 0, w, h);
    const g = x.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.6); g.addColorStop(0, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(0,0,0,.18)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.fillStyle = '#e0a787'; x.beginPath(); x.arc(w / 2, h * 0.36, 20 * S, 0, 7); x.fill();
    x.fillStyle = '#3b3f8f'; x.beginPath(); x.ellipse(w / 2, h * 0.95, 48 * S, 55 * S, 0, 0, 7); x.fill();
    x.fillStyle = '#41291c'; x.beginPath(); x.arc(w / 2, h * 0.31, 21 * S, Math.PI, 0); x.fill();
  } else if (kind === 'alpha') { // przezroczyste tło: napis + kształt
    x.fillStyle = '#ffb347'; x.beginPath(); x.roundRect(w * 0.18, h * 0.3, w * 0.64, h * 0.4, 14 * S); x.fill();
    x.fillStyle = '#1d2027'; x.font = `800 ${34 * S}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('Kadr', w / 2, h / 2 + 2 * S);
  }
  return c;
}
