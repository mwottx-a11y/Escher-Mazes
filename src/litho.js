// The look: a hand-printed lithograph. Stone is shaded with engraver's hatching
// that thickens where the baked ambient occlusion and the light say it is dark.
// Textures are projected in world space, so the Blender meshes need no texture UVs
// (their one UV set is the occlusion map).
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
const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;

const VERT = `
attribute vec4 color;
varying vec3 vP; varying vec3 vN; varying vec4 vC; varying vec2 vUv; varying float vD;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vP = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vC = color; vUv = uv;
  vec4 mv = viewMatrix * wp; vD = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = `
precision highp float;
uniform sampler2D ao; uniform sampler2D hatch;
uniform vec3 paper; uniform vec3 ink; uniform vec3 shade; uniform vec3 axisX; uniform vec3 axisY; uniform vec3 axisZ; uniform vec3 fogColor; uniform vec3 light; uniform vec3 eye;
uniform float fogDensity;
varying vec3 vP; varying vec3 vN; varying vec4 vC; varying vec2 vUv; varying float vD;
void main() {
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
  float occ = texture2D(ao, vUv).r;
  occ = smoothstep(0.08, 0.95, occ);
  float lit = 0.66 + 0.30 * dot(n, light) + 0.10 * max(dot(n, normalize(eye - vP)), 0.0);
  float tone = clamp(lit * (0.50 + 0.50 * sqrt(occ)), 0.0, 1.0);   // interiors stay readable
  vec3 w = pow(abs(n), vec3(6.0)); w /= (w.x + w.y + w.z);
  float sc = 0.31;
  vec3 h = texture2D(hatch, vP.zy * sc).rgb * w.x + texture2D(hatch, vP.xz * sc).rgb * w.y + texture2D(hatch, vP.xy * sc).rgb * w.z;
  vec3 tint = pow(vC.rgb, vec3(0.4545));
  vec3 col;
  if (vC.a < 0.25) {
    col = tint * (0.80 + 0.20 * occ);                    // signal surfaces stay bright
  } else {
    // each world axis has its own cast, like the three tones of an Escher cube, and
    // shadows fall toward a colour rather than toward grey
    vec3 base = tint * paper * (axisX * w.x + axisY * w.y + axisZ * w.z);
    col = mix(base * shade, base, smoothstep(0.22, 0.92, tone));
    float stone = step(0.75, vC.a);                     // painted surfaces have no masonry joints
    float far = smoothstep(70.0, 25.0, vD);             // hatching dissolves into tone far away
    float amt = (1.0 - h.r) * smoothstep(0.78, 0.50, tone) + (1.0 - h.g) * smoothstep(0.52, 0.26, tone);
    amt = amt * mix(0.45, 0.62, stone) * far + (1.0 - h.b) * 0.38 * far * stone;
    col = mix(col, ink, clamp(amt, 0.0, 0.85));
  }
  float f = 1.0 - exp(-fogDensity * fogDensity * vD * vD);
  gl_FragColor = vec4(mix(col, fogColor, clamp(f, 0.0, 1.0)), 1.0);
}`;

export function lithoMaterial(cfg, aoTex) {
  hatch ||= hatchTexture();
  return new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
    uniforms: {
      ao: { value: aoTex || white }, hatch: { value: hatch },
      paper: { value: rgb(cfg.paper) }, ink: { value: rgb(cfg.ink) }, shade: { value: rgb(cfg.shade) },
      axisX: { value: rgb(cfg.axis[0]) }, axisY: { value: rgb(cfg.axis[1]) }, axisZ: { value: rgb(cfg.axis[2]) }, fogColor: { value: rgb(cfg.fog) },
      light: { value: new THREE.Vector3(0.45, 0.8, 0.4).normalize() }, eye: { value: new THREE.Vector3() },
      fogDensity: { value: cfg.dens },
    },
  });
}

export function waterMaterial(cfg) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { time: { value: 0 }, fogColor: { value: rgb(cfg.fog) }, fogDensity: { value: cfg.dens }, tint: { value: rgb(cfg.water) } },
    vertexShader: `varying vec3 vP; varying float vD;
      void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vP = wp.xyz; vec4 mv = viewMatrix * wp; vD = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `precision highp float; uniform float time; uniform vec3 fogColor; uniform vec3 tint; uniform float fogDensity; varying vec3 vP; varying float vD;
      void main() {
        float s = vP.x + vP.y + vP.z;
        float a = sin(s * 5.0 - time * 5.0 + sin((vP.x - vP.z) * 3.0) * 1.5), b = sin(s * 11.0 - time * 8.0 + vP.y * 2.0);
        float lines = smoothstep(0.75, 1.0, a) + 0.5 * smoothstep(0.85, 1.0, b);
        vec3 col = mix(tint, vec3(1.0), clamp(lines, 0.0, 1.0));
        float f = 1.0 - exp(-fogDensity * fogDensity * vD * vD);
        gl_FragColor = vec4(mix(col, fogColor, f), 0.62);
      }`,
  });
}
