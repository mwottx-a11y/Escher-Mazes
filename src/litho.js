// The look: a hand-coloured print. Sunlight and shadow come from one baked channel (0-0.5 is
// occlusion in the shade, 0.5-1 adds direct sun); the shade is coloured, and carries
// engraver's hatching. Everything, near or far, fades into the same sky, so distant
// buildings dissolve into whatever part of the sky is behind them.
import * as THREE from 'three';

const rgb = (hex) => new THREE.Vector3((hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255);

function hatchTexture() {
  const S = 512, layers = [];
  let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const layer = (draw) => {
    const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, S, S); draw(g); layers.push(g.getImageData(0, 0, S, S).data);
  };
  const strokes = (g, n, ang, len, alpha) => {
    g.lineWidth = 1.3; g.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const x = r() * S, y = r() * S, a = ang + (r() - .5) * .22, l = len * (.5 + r());
      g.strokeStyle = `rgba(0,0,0,${alpha * (.5 + r() * .5)})`;
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l); g.stroke();
      }
    }
  };
  layer((g) => strokes(g, 2600, Math.PI * .27, 34, .8));           // R: first hatch
  layer((g) => strokes(g, 3000, -Math.PI * .22, 30, .9));          // G: cross hatch
  layer((g) => {                                                    // B: ashlar joints
    g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 2;
    const rows = 4, rh = S / rows;
    for (let j = 0; j < rows; j++) {
      g.beginPath(); g.moveTo(0, j * rh + 1); g.lineTo(S, j * rh + 1); g.stroke();
      for (let i = 0; i < 2; i++) { const x = (i + (j % 2) * .5 + .13 * j) * (S / 2) % S; g.beginPath(); g.moveTo(x, j * rh); g.lineTo(x, (j + 1) * rh); g.stroke(); }
    }
    strokes(g, 500, 1.2, 9, .25);
  });
  const out = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) { out[i * 4] = layers[0][i * 4]; out[i * 4 + 1] = layers[1][i * 4]; out[i * 4 + 2] = layers[2][i * 4]; out[i * 4 + 3] = 255; }
  const t = new THREE.DataTexture(out, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

let hatch = null;
const white = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat); white.needsUpdate = true;

// One set of uniforms shared by every material in the level.
export const shared = {
  time: { value: 0 }, skyTop: { value: new THREE.Vector3() }, skyMid: { value: new THREE.Vector3() }, skyLow: { value: new THREE.Vector3() },
  sunCol: { value: new THREE.Vector3() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, shade: { value: new THREE.Vector3() },
  ink: { value: new THREE.Vector3() }, fogDensity: { value: 0.005 }, eye: { value: new THREE.Vector3() }, starry: { value: 0 },
};
export function setLight(cfg, sun) {
  const u = shared;
  u.skyTop.value.copy(rgb(cfg.sky[0])); u.skyMid.value.copy(rgb(cfg.sky[1])); u.skyLow.value.copy(rgb(cfg.sky[2]));
  u.sunCol.value.copy(rgb(cfg.sunCol)); u.sunDir.value.fromArray(sun).normalize(); u.shade.value.copy(rgb(cfg.shade));
  u.ink.value.copy(rgb(cfg.ink)); u.fogDensity.value = cfg.dens; u.starry.value = cfg.stars ? 1 : 0;
}

const SKY = `
uniform vec3 skyTop; uniform vec3 skyMid; uniform vec3 skyLow; uniform vec3 sunCol; uniform vec3 sunDir;
vec3 skyAt(vec3 d) {
  vec3 c = d.y > 0.0 ? mix(skyMid, skyTop, pow(d.y, 0.72)) : mix(skyMid, skyLow, pow(-d.y, 0.8));
  c = mix(c, vec3(1.0, 0.99, 0.97), 0.30 * exp(-22.0 * (d.y - 0.30) * (d.y - 0.30)));     // keeps warm-to-cool from passing through grey
  float s = max(dot(d, sunDir), 0.0);
  return mix(c, sunCol, 0.38 * pow(s, 5.0) + 0.42 * pow(s, 48.0));
}`;
const FADE = `
uniform float fogDensity; uniform vec3 eye;
varying vec3 vSky; varying float vD;
void fade(vec3 wp) { vec3 d = wp - eye; vD = length(d); vSky = skyAt(d / max(vD, 1e-3)); }`;
const FADED = `
uniform float fogDensity; varying vec3 vSky; varying float vD;
vec3 faded(vec3 c) { float f = fogDensity * vD; return mix(vSky, c, exp(-f * f)); }`;

export function lithoMaterial(cfg, lightTex) {
  hatch ||= hatchTexture();
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...shared, lightMap: { value: lightTex || white }, hatch: { value: hatch },
      axisX: { value: rgb(cfg.axis[0]) }, axisY: { value: rgb(cfg.axis[1]) }, axisZ: { value: rgb(cfg.axis[2]) } },
    vertexShader: `
attribute vec4 color; attribute vec4 pos4;
uniform float time; uniform vec3 axisX; uniform vec3 axisY; uniform vec3 axisZ;
varying vec3 vP; varying vec3 vC; varying float vA; varying vec2 vUv; varying vec2 vH;
${SKY}${FADE}
void main() {
  vec4 wp = modelMatrix * vec4(pos4.xyz, 1.0);
  if (pos4.w > 0.5) { float a = time * 5.0 + wp.x * 1.7 + wp.z * 1.3; wp.xyz += vec3(sin(a), 0.5 * sin(a * 1.3 + 1.0), cos(a * 0.9)) * 0.13; }
  vP = wp.xyz; vUv = uv;
  vec3 n = normal, w = n * n;
  vC = color.rgb * (axisX * w.x + axisY * w.y + axisZ * w.z); vA = color.a;    // each world axis has its own cast
  w = abs(n);                                                                  // flat faces: one projection is enough
  vH = 0.31 * (w.x > w.y && w.x > w.z ? wp.zy : w.y > w.z ? wp.xz : wp.xy);
  fade(wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
    fragmentShader: `
precision highp float;
uniform sampler2D lightMap; uniform sampler2D hatch; uniform vec3 ink; uniform vec3 shade; uniform vec3 sunCol;
varying vec3 vP; varying vec3 vC; varying float vA; varying vec2 vUv; varying vec2 vH;
${FADED}
void main() {
  float L = texture2D(lightMap, vUv).r, occ = clamp(L * 2.0, 0.0, 1.0), lit = smoothstep(0.46, 0.92, L);
  vec3 col;
  if (vA < 0.25) col = vC * (0.74 + 0.10 * occ + 0.20 * lit);                  // bends stay bright
  else {
    vec3 dark = vC * mix(shade, vec3(1.0), 0.16 * occ) * (0.52 + 0.48 * occ);
    vec3 sunny = vC * mix(vec3(1.0), sunCol, 0.35) * 1.07;
    col = mix(dark, sunny, lit);
    float far = smoothstep(75.0, 22.0, vD);
    if (far > 0.0) {
      vec3 h = 1.0 - texture2D(hatch, vH).rgb;
      float stone = step(0.75, vA), dim = 1.0 - lit;
      float amt = h.r * dim * (0.16 + 0.42 * (1.0 - occ)) + h.g * dim * smoothstep(0.75, 0.25, occ) * 0.55;
      col = mix(col, ink, min(0.8, far * (amt * mix(0.45, 0.85, stone) + h.b * stone * (0.20 + 0.16 * dim))));
    }
  }
  gl_FragColor = vec4(faded(col), 1.0);
}`,
  });
}

// Flat-coloured things: balloons, birds, clouds, walkers, treasure. Works with instancing.
// Vertex alpha says how much of the instance colour a part takes.
export function propMaterial({ glow = 0, flap = false, soft = false, opacity = 1 } = {}) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: opacity < 1, uniforms: { ...shared, glow: { value: glow }, opacity: { value: opacity } },
    vertexShader: `
attribute vec4 color; varying vec3 vC; uniform float time; uniform vec3 shade; uniform float glow;
${SKY}${FADE}
void main() {
  mat4 m = modelMatrix; vec3 tint = vec3(1.0);
  #ifdef USE_INSTANCING
    m = m * instanceMatrix;
  #endif
  #ifdef USE_INSTANCING_COLOR
    tint = instanceColor;
  #endif
  vec3 p = position;
  ${flap ? 'float a = sin(time * 9.0 + instanceMatrix[3].x * 0.7 + instanceMatrix[3].z) * 0.75; p.y += abs(p.x) * sin(a); p.x *= cos(a);' : ''}
  vec4 wp = m * vec4(p, 1.0);
  vec3 n = normalize(mat3(m) * normal);
  float l = ${soft ? '0.5 + 0.5 * dot(n, sunDir)' : 'smoothstep(-0.25, 0.75, dot(n, sunDir))'};
  vec3 c = color.rgb * mix(vec3(1.0), tint, color.a);
  vC = mix(mix(c * shade, c * mix(vec3(1.0), sunCol, 0.3) * 1.05, l), c, glow);
  fade(wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
    fragmentShader: `precision highp float; varying vec3 vC; uniform float opacity; ${FADED} void main() { gl_FragColor = vec4(faded(vC), opacity); }`,
  });
}

// Sparks: soft round lights that breathe. aLife 1 = there, 0 = taken.
export function sparkMaterial(color, size = 0.5) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.NormalBlending,
    uniforms: { ...shared, tint: { value: rgb(color) }, size: { value: size }, px: { value: 800 }, alpha: { value: 1 } },
    vertexShader: `attribute float aLife; attribute float aSeed; uniform float time; uniform float size; uniform float px; uniform vec3 eye; varying float vL; varying float vT;
void main() {
  vec3 wp = position; float d = length(wp - eye);
  vL = aLife * smoothstep(110.0, 55.0, d); vT = 0.5 + 0.5 * sin(time * 3.0 + aSeed);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  gl_PointSize = vL > 0.0 ? clamp(px * size * (0.85 + 0.3 * vT) * (2.0 - aLife) / max(gl_Position.w, 0.2), 2.0, 260.0) : 0.0;
}`,
    fragmentShader: `precision highp float; uniform vec3 tint; uniform float alpha; varying float vL; varying float vT;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0; float r = length(q); if (r > 1.0 || vL <= 0.0) discard;
  float star = max(0.0, 1.0 - 5.0 * abs(q.x * q.y) - r * 0.9), core = smoothstep(0.34, 0.16, r), halo = (1.0 - r) * (1.0 - r);
  gl_FragColor = vec4(mix(tint, vec3(1.0, 1.0, 0.94), min(1.0, core + star * 0.6)), alpha * vL * min(1.0, core + 0.55 * halo + star * (0.5 + 0.4 * vT)));
}`,
  });
}

export function waterMaterial(cfg) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { ...shared, tint: { value: rgb(cfg.water) } },
    vertexShader: `varying vec3 vP; ${SKY}${FADE} void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vP = wp.xyz; fade(wp.xyz); gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `precision highp float; uniform float time; uniform vec3 tint; varying vec3 vP; ${FADED}
void main() {
  float s = vP.x + vP.y + vP.z;
  float a = sin(s * 5.0 - time * 5.0 + sin((vP.x - vP.z) * 3.0) * 1.5), b = sin(s * 11.0 - time * 8.0 + vP.y * 2.0);
  float lines = smoothstep(0.75, 1.0, a) + 0.5 * smoothstep(0.85, 1.0, b);
  gl_FragColor = vec4(faded(mix(tint, vec3(1.0), clamp(lines, 0.0, 1.0))), 0.72);
}`,
  });
}

// Drawn last, at the far plane, so only the sky you can actually see costs anything.
export function makeSky() {
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: shared,
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `precision highp float; varying vec3 vDir; uniform float time; uniform float starry; ${SKY}
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main() {
  vec3 d = normalize(vDir), c = skyAt(d);
  float s = dot(d, sunDir);
  // thin engraved streaks of cirrus, following the horizon
  float band = sin(d.y * 34.0 + 1.6 * sin(d.x * 3.1 + time * 0.01) + 1.3 * sin(d.z * 4.3 + 1.7)) * sin(d.x * 4.0 + d.z * 5.0 + d.y * 6.0);
  c = mix(c, mix(skyMid, vec3(1.0), 0.6), 0.22 * smoothstep(0.35, 1.0, band) * smoothstep(0.9, 0.2, abs(d.y)));
  if (starry > 0.5 && d.y > 0.02) {
    vec3 g = d * 95.0, id = floor(g); float h = hash(id);
    if (h > 0.985) { vec3 o = fract(g) - 0.5; c += vec3(1.0, 0.95, 0.8) * smoothstep(0.32, 0.05, length(o)) * (0.6 + 0.4 * sin(time * 2.0 + h * 900.0)) * smoothstep(0.02, 0.4, d.y); }
  }
  // the sun: a printed disc with two engraved rings
  c = mix(c, vec3(1.0, 0.98, 0.9), smoothstep(0.9972, 0.9978, s));
  float ring = smoothstep(0.0009, 0.0, abs(s - 0.9945)) + 0.6 * smoothstep(0.0009, 0.0, abs(s - 0.9905));
  c = mix(c, vec3(1.0, 0.98, 0.9), 0.55 * ring);
  gl_FragColor = vec4(c + (hash(vec3(gl_FragCoord.xy, 1.0)) - 0.5) / 160.0, 1.0);   // dithered: no banding
}`,
  }));
  m.frustumCulled = false; m.renderOrder = 5; return m;
}
export { rgb };
