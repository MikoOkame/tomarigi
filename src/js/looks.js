// 見た目の切り替え：通常（FBX の材質そのまま）・水彩（羽結びの鳥の水彩、目にはかけない）・トゥーン（音綴りの 3 段）・金属（メカバード用、仮）
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/* ---- 水彩：羽結び（hanemusubi-dev の src/HaneMusubi_dev.html、PAINT_GLSL・PAINT_N・glowBird）からそのまま。足したのは uWaterPx と、強さの uPaintAmt だけ。羽結び側を変えたら、ここも合わせる ---- */
export const paintU = { uPaintSun: { value: new THREE.Vector3(0, 1, 0) }, uPaintLight: { value: new THREE.Vector3(1, 1, 1) }, uPaintDeep: { value: .42 } };
const waterU = { value: 1 }, waterS = { value: 1 }, waterPx = { value: 1 };
// 水彩の強さ（0〜1）：鳥・とまり木
const amtBird = { value: 1 }, amtPerch = { value: 1 };
export function setWaterAmt(bird, perch) { amtBird.value = bird; amtPerch.value = perch; }
/* 模様の大きさ：頂点は FBX の数字のまま（cm）なので、縮めた後の大きさでなく頂点の箱で割る。羽結びは 1 / 0.357（v1 の GLB、m）で、
   これは体の前後の長さと同じ（12/24 に実際の値で確かめた）。体は body_番号 の一番若いもの、無ければ一番大きいメッシュ */
function waterScale(bird) {
  let body = null, big = 0;
  const depth = o => { const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox(); return g.boundingBox.max.z - g.boundingBox.min.z; };
  bird.traverse(o => {
    if (!o.isMesh) return;
    if (/^body_\d+$/i.test(o.name) && (!body || o.name < body.name)) body = o;
    if (depth(o) > big) big = depth(o);
  });
  const d = body ? depth(body) : big;
  return d > 0 ? 1 / d : 1;
}
const PAINT_GLSL = `uniform float uWater, uPaintDeep, uWaterPx, uPaintAmt; uniform vec3 uPaintSun, uPaintLight;
float wHash(vec3 p){ p = fract(p*.3183099 + vec3(.1, .2, .3)); p *= 17.; return fract(p.x*p.y*p.z*(p.x + p.y + p.z)); }
float wNoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
  return mix(mix(mix(wHash(i), wHash(i + vec3(1., 0., 0.)), f.x), mix(wHash(i + vec3(0., 1., 0.)), wHash(i + vec3(1., 1., 0.)), f.x), f.y),
             mix(mix(wHash(i + vec3(0., 0., 1.)), wHash(i + vec3(1., 0., 1.)), f.x), mix(wHash(i + vec3(0., 1., 1.)), wHash(i + vec3(1., 1., 1.)), f.x), f.y), f.z); }
float wFbm(vec3 p){ float v = 0., a = .5; for(int i=0;i<3;i++){ v += a*wNoise(p); p *= 2.03; a *= .5; } return v/.875; }
// c: the colour (its texture), n: the normal and v: toward the eye (view space), p: where on the thing (a few units to it), rimK: how
// much the colour gathers at the silhouette
// the paint itself, from its noises (bloom: the washes' blooms, grain: the paper's grain, dry: dry brush, tint: the colour's
// drift, fine: granulation, tooth: the paper's tooth, all 0..1)
// k: how deep the paint at full strength, how much of its colour, how thin in the light, how dark the washes' dried edges;
// k2: how far the blooms push a wash's edge, how dark a bloom's backrun, how much dry brush, how much the grain varies it (the birds'
// and the land's differ: on flat ground the birds' made contour lines everywhere and the sand a loud yellow; the dry brush and grain
// read as snow lying on the land, 11/06)
vec3 paintCore(vec3 c, vec3 n, vec3 v, float bloom, float grain, float dry, float tint, float fine, float tooth, float rimK, vec4 k, vec4 k2){
  vec3 paper = vec3(.93, .89, .82);
  float lum = dot(c, vec3(.3, .59, .11));
  // the paint at full strength: the colour taken deep (as sumi-bird's ink is black: the range from the paper to it is what reads
  // as paint), its hue kept; the pale colour comes back where it is laid thin
  vec3 pig = clamp(vec3(lum*k.x) + (c - vec3(lum))*k.y, .015, 1.);
  pig *= 1. + (tint - .5)*vec3(.3, .02, -.26);                     // the colour wandering warm and cool, as wet paint mixes on the paper
  // the light in a few washes (light, shade, a deeper shade), their edges ragged with the blooms, darker where each wash dried
  float lit = dot(n, uPaintSun)*.5 + .5 + (bloom - .5)*k2.x;
  float w1 = smoothstep(.56, .6, lit), w2 = smoothstep(.3, .34, lit);
  float dens = mix(mix(1.3, .82, w2), k.z, w1);
  dens += ((1. - smoothstep(.0, .035, abs(lit - .58))) + (1. - smoothstep(.0, .035, abs(lit - .32)))*.8)*k.w;   // the washes' dried edges
  dens += (1. - smoothstep(.02, .1, abs(bloom - .55)))*k2.y;       // a bloom's backrun inside a wash
  dens *= 1. + (grain - .5)*k2.w;                                  // the pigment settling in the paper's grain
  dens *= .82 + .36*fine;                                          // (granulation)
  dens *= 1. - dry*k2.z*w1;                                        // dry brush in the light: the paper through
  float rim = pow(1. - max(dot(n, v), 0.), 1.6);
  dens += smoothstep(.35, .9, rim)*rimK;                           // gathered at the silhouette
  vec3 col = paper*pow(min(pig/paper, vec3(1.)), vec3(clamp(dens, 0., 1.9)));   // layers of paint on paper (never black all at once)
  col *= .94 + .1*tooth;                                           // the paper's own tooth
  // 強さ：弱めるほど、絵の色に柔らかい陰だけを付けた塗りへ寄せる（光の向きは水彩と同じ。場面のライトは使わないので、値をほかのゲームへそのまま持っていける）。1 で羽結びと同じ
  if(uPaintAmt < .999) col = mix(c*mix(vec3(.5, .52, .6), vec3(1.), smoothstep(.12, .78, dot(n, uPaintSun)*.5 + .5)), col, uPaintAmt);
  return col*uPaintLight;
}
// the birds: their noises worked out where they are on the body.
// close up (11/16, user: from afar the look is right, close up the grain looks dirty; 案B): the fine noises (the grain, the
// granulation, the paper's tooth) keep the size on the screen they have in flight. z: how many times nearer than in flight (the
// bird ~85 px across at the game's own resolution; never under 1: in flight and further off, exactly as before). the noise is
// taken that many times finer, between two octaves faded by how far between them (never sliding over the body), its contrast
// kept through the fade
float wZoomN(vec3 p, float f, float z){
  float l = log2(z), l0 = floor(l), a = l - l0, f0 = f*exp2(l0);
  if(a < .001) return wNoise(p*f0);
  float m = mix(wNoise(p*f0), wNoise(p*f0*2. + 7.3), a);
  return (m - .5)/sqrt(a*a + (1. - a)*(1. - a)) + .5;
}
float wZoomF(vec3 p, float f, float z){
  float l = log2(z), l0 = floor(l), a = l - l0, f0 = f*exp2(l0);
  if(a < .001) return wFbm(p*f0);
  float m = mix(wFbm(p*f0), wFbm(p*f0*2. + 7.3), a);
  return (m - .5)/sqrt(a*a + (1. - a)*(1. - a)) + .5;
}
vec3 paintIt(vec3 c, vec3 n, vec3 v, vec3 p, float rimK){
  float fw = max(length(dFdx(p)), length(dFdy(p)))*uWaterPx, z = max(1., 1./(85.*max(fw, 1e-6)));
  return paintCore(c, n, v, wFbm(p*1.1 + vec3(1.7, .3, .9)), wZoomF(p, 5.5, z), smoothstep(.42, .7, wFbm(p*2.4 + 4.1)), wFbm(p*.8 + vec3(5.3, 2.1, .7)),
    wZoomN(p, 26., z), wZoomN(p, 60., z), rimK, vec4(uPaintDeep, .95, .22, .38), vec4(.42, .3, .75, .6));
}`;
const PAINT_N = `
#ifdef FLAT_SHADED
  vec3 pN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
#else
  vec3 pN = normalize(vNormal)*faceDirection;
#endif
`;
const PAINT_OUT = (p, rimK) => `if(uWater > .001){ ${PAINT_N} outgoingLight = mix(outgoingLight, paintIt(diffuseColor.rgb, pN, normalize(vViewPosition), ${p}, ${rimK}) + totalEmissiveRadiance, uWater); }\n#include <opaque_fragment>`;
function waterMat(orig) {
  const m = orig.clone();
  m.onBeforeCompile = sh => {
    sh.uniforms.uWater = waterU; sh.uniforms.uWaterS = waterS; sh.uniforms.uWaterPx = waterPx; sh.uniforms.uPaintAmt = amtBird; Object.assign(sh.uniforms, paintU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWaterP;').replace('#include <begin_vertex>', '#include <begin_vertex>\n  vWaterP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWaterP; uniform float uWaterS;\n' + PAINT_GLSL)
      .replace('#include <opaque_fragment>', PAINT_OUT('vWaterP*uWaterS', '.8'));
  };
  m.customProgramCacheKey = () => 'tomarigiWater';
  return m;
}
/* ---- とまり木（木・開いたモデル）の水彩：羽結びの景色の水彩（PAINT_NOISE・PAINT_BG_GLSL・paintBgMat）からそのまま。
   模様は世界の上から当てるので、とまり木の世界（鳥の高さ 1）を羽結びの大きさ（m）に直す：羽結びの鳥は高さ約 0.9 m ---- */
const PAINT_NOISE = (()=>{
  const N = 256, d = new Uint8Array(N*N*4);
  const hash = (x, y, s)=>{ let h = (x*374761393 + y*668265263 + s*1442695041) | 0; h = (h ^ (h >>> 13))*1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0)/4294967296; };
  const vnoise = (u, v, f, s)=>{ const x = u*f, y = v*f, ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx*fx*(3 - 2*fx), sy = fy*fy*(3 - 2*fy);
    const h = (a, b)=>hash(((a % f) + f) % f, ((b % f) + f) % f, s);   // (wraps: the texture tiles)
    return (h(ix, iy)*(1 - sx) + h(ix + 1, iy)*sx)*(1 - sy) + (h(ix, iy + 1)*(1 - sx) + h(ix + 1, iy + 1)*sx)*sy; };
  const fbm = (u, v, f, s)=>(vnoise(u, v, f, s)*.5 + vnoise(u, v, f*2, s + 7)*.25 + vnoise(u, v, f*4, s + 13)*.125)/.875;
  for(let y=0;y<N;y++) for(let x=0;x<N;x++){ const u = x/N, v = y/N, o = (y*N + x)*4;
    d[o] = 255*fbm(u, v, 4, 1); d[o+1] = 255*fbm(u, v, 16, 2); d[o+2] = 255*vnoise(u, v, 64, 3); d[o+3] = 255*fbm(u, v, 3, 4); }
  const t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
})();
const PAINT_BG_GLSL = `uniform sampler2D uPaintNoise; varying vec3 vPaintW;
vec3 paintBg(vec3 c, vec3 n, vec3 v, vec3 w, float rimK){
  vec2 uv = vec2(w.x + w.y*.35, w.z - w.y*.25)/45.;                // (one tile 45 m: blooms of ~11 m)
  vec4 a = texture2D(uPaintNoise, uv), b = texture2D(uPaintNoise, uv*2.2 + .37), t = texture2D(uPaintNoise, uv*8. + .61);
  return paintCore(c, n, v, a.r, a.g, smoothstep(.42, .7, b.r), a.a, a.b, t.b, rimK, vec4(.64, .72, .62, .12), vec4(.2, .1, .18, .28));   // (the land: its own colour more, gentler washes, little dry brush: its paper showing through read as snow)
}`;
const PERCH_M = .9;
function waterBgMat(orig) {
  const m = orig.clone();
  m.onBeforeCompile = sh => {
    sh.uniforms.uWater = waterU; sh.uniforms.uWaterPx = waterPx; sh.uniforms.uPaintAmt = amtPerch; sh.uniforms.uPaintNoise = { value: PAINT_NOISE }; Object.assign(sh.uniforms, paintU);
    sh.vertexShader = 'varying vec3 vPaintW;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>\n  vPaintW = (modelMatrix*vec4(transformed, 1.)).xyz*${PERCH_M};`);
    sh.fragmentShader = PAINT_GLSL + '\n' + PAINT_BG_GLSL + '\n' + sh.fragmentShader.replace('#include <opaque_fragment>',
      `if(uWater > .001){ ${PAINT_N} outgoingLight = mix(outgoingLight, paintBg(diffuseColor.rgb, pN, normalize(vViewPosition), vPaintW, .15) + totalEmissiveRadiance, uWater); }\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'tomarigiWaterBg';
  return m;
}
// 水彩の光：羽結びと同じ式（太陽の向きを目から見た向きにして、左上前からの光と半々。明るさは空と太陽から、色は 35% だけ）
const _d = new THREE.Vector3();
// 明るさは、初めの光で 1（羽結びの図鑑と同じ）になるようにそろえる。つまみで動かした分はそこから変わる
const LIGHT_K = 1 / .6875;
// 細かい粒は画面の画素で大きさが決まるので、下見と書き出しで同じに見えるよう、羽結びを iPhone で描く幅（390 × 1.5）に直して計算する
const PX_REF = 585;
export function updatePaint(cam, sun, hemi, W, H) {
  waterPx.value = Math.min(W, H) / PX_REF;
  _d.copy(sun.position).sub(sun.target.position).normalize().transformDirection(cam.matrixWorldInverse);
  paintU.uPaintSun.value.copy(_d).add(_d.set(-.45, .7, .55).normalize()).normalize();
  const L = paintU.uPaintLight.value;
  L.set(hemi.color.r, hemi.color.g, hemi.color.b).multiplyScalar(hemi.intensity * .3);
  L.add(_d.set(sun.color.r, sun.color.g, sun.color.b).multiplyScalar(sun.intensity * .25));
  L.multiplyScalar(LIGHT_K);
  const g = .3 * L.x + .59 * L.y + .11 * L.z; L.set(g + (L.x - g) * .35, g + (L.y - g) * .35, g + (L.z - g) * .35);
  L.set(Math.min(1.1, L.x), Math.min(1.1, L.y), Math.min(1.1, L.z));
}

/* ---- トゥーン：音綴りの鳥と同じ（MeshToonMaterial、3 段の階調 95・175・255、境目がぱっきり） ---- */
const gradMap = new THREE.DataTexture(new Uint8Array([95, 95, 95, 255, 175, 175, 175, 255, 255, 255, 255, 255]), 3, 1, THREE.RGBAFormat);
gradMap.minFilter = gradMap.magFilter = THREE.NearestFilter; gradMap.generateMipmaps = false; gradMap.needsUpdate = true;
// 反射光（二つ目の向きのある光。影を作る太陽がいつも先）は受けない：光ごとに段ができて、境目が三角に割れる
const toonMat = o => {
  const m = new THREE.MeshToonMaterial({ map: o.map, color: o.color.clone(), gradientMap: gradMap, transparent: o.transparent, alphaTest: o.alphaTest, side: o.side });
  m.defines = { ...m.defines, CRISP_SHADOW: '' };   // 影のぼかしも受けない（体の陰が三角形ごとの段になる。輪郭はくっきりのまま）
  m.onBeforeCompile = sh => {
    const src = THREE.ShaderChunk.lights_fragment_begin, at = src.indexOf('getDirectionalLightInfo('), call = at < 0 ? -1 : src.indexOf('RE_Direct(', at), end = src.indexOf(';', call) + 1;
    if (call < 0) { console.warn('トゥーンから反射光を外せない'); return; }
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_begin>', () => src.slice(0, call) + 'if ( UNROLLED_LOOP_INDEX == 0 ) { ' + src.slice(call, end) + ' }' + src.slice(end));
  };
  m.customProgramCacheKey = () => 'tomarigiToon';
  return m;
};

/* ---- 金属：音写し（mikookame/otoutsushi）のメカバードと同じ（src/js/04_scene.js の roughTex・envMap、src/js/05_birds.js の makeBird・seamMask）。
   音写し側を変えたら、ここも合わせる。
   - MeshStandardMaterial：metalness 0.75、roughness 1 × 粗さの模様（128px の値ノイズ、0.18〜0.55、4×4 で繰り返す）、部屋の映り込み 1.2
   - 継ぎ目（絵の暗い線、明るさ 110 以下）は金属にせず、粗さも 1（160 以上は金属。絵の明るさから metalnessMap と aoMap を作る）
   - 音写しは画面全体に ACES のトーンマッピングをかけている。ここでは金属の時だけ同じにする（main.js） ---- */
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const smooth = t => t * t * (3 - 2 * t), lerp = (a, b, t) => a + (b - a) * t;
function valueNoise(N, seed, octaves) {
  const rnd = mulberry(seed), g = new Float32Array(N * N);
  for (const [cell, amp] of octaves) {
    const c = Math.max(1, Math.round(cell)), M = Math.ceil(N / c), v = Array.from({ length: M * M }, rnd);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = x / c, fy = y / c, ix = Math.floor(fx), iy = Math.floor(fy), tx = smooth(fx - ix), ty = smooth(fy - iy), W = (i, j) => v[((iy + j) % M) * M + ((ix + i) % M)];
      g[y * N + x] += amp * lerp(lerp(W(0, 0), W(1, 0), tx), lerp(W(0, 1), W(1, 1), tx), ty);
    }
  }
  return g;
}
let roughTex = null, env = null;
function metalParts(renderer) {
  if (!roughTex) {
    const N = 128, g = valueNoise(N, 7, [[N / 4, 0.5], [N / 16, 0.3], [1, 0.2]]), px = new Uint8Array(N * N * 4);
    for (let i = 0; i < N * N; i++) { const r = Math.round(255 * (0.18 + (0.55 - 0.18) * g[i])); px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = r; px[i * 4 + 3] = 255; }
    roughTex = new THREE.DataTexture(px, N, N, THREE.RGBAFormat); roughTex.wrapS = roughTex.wrapT = THREE.RepeatWrapping; roughTex.magFilter = THREE.LinearFilter;
    roughTex.generateMipmaps = true; roughTex.minFilter = THREE.LinearMipmapLinearFilter; roughTex.repeat.set(4, 4); roughTex.needsUpdate = true;
  }
  if (!env) { const pm = new THREE.PMREMGenerator(renderer); env = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose(); }
}
function seamMask(mat) {
  try {
    const im = mat.map.image, w = im.naturalWidth || im.width, h = im.naturalHeight || im.height, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx = cv.getContext('2d'); cx.drawImage(im, 0, 0); const src = cx.getImageData(0, 0, w, h).data, md = new ImageData(w, h);
    for (let i = 0; i < src.length; i += 4) {
      const L = .3 * src[i] + .59 * src[i + 1] + .11 * src[i + 2], k = Math.max(0, Math.min(1, (L - 110) / 50));
      md.data[i] = md.data[i + 1] = md.data[i + 2] = Math.round(k * 255); md.data[i + 3] = 255;
    }
    const mm = new THREE.Texture(md); mm.flipY = mat.map.flipY; mm.needsUpdate = true; mat.metalnessMap = mm; mat.aoMap = mm;   // （絵と同じ向きに。音写しは GLB なので flipY false）
    mat.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\n  roughnessFactor = mix(1.0, roughnessFactor, texture2D(metalnessMap, vMetalnessMapUv).b);'); };
  } catch (e) { console.warn('seam mask', e); }
}
// seam：継ぎ目（絵の暗い線）を金属から外す。鳥だけ（とまり木でやると、暗い樹皮が全部外れて黒くなる）
const metalMat = (o, renderer, seam) => {
  metalParts(renderer);
  const m = new THREE.MeshStandardMaterial({ map: o.map, metalness: 0.75, roughness: 1, roughnessMap: roughTex, envMap: env, envMapIntensity: 1.2, transparent: o.transparent, alphaTest: o.alphaTest, side: o.side });
  if (o.map && seam) seamMask(m);
  return m;
};

// 元の材質ごとに、見た目を変えた材質を一度だけ作る（木は葉のメッシュが何枚も同じ材質を使う）
const made = new WeakMap();
function lookOf(m, key, mk) {
  let k = made.get(m); if (!k) made.set(m, k = {});
  return k[key] ||= mk(m);
}
// 見た目をかける。tone：画面のトーンマッピング（金属の ACES）を受けるか
function dress(obj, kind, renderer, { water, seam, keep, tone }) {
  obj.traverse(o => {
    if (!o.isMesh) return;
    const u = o.userData;
    if (!u.orig) u.orig = o.material;
    const mk = kind === 'water' ? water : kind === 'toon' ? toonMat : m => metalMat(m, renderer, seam);
    const f = (keep && keep(o)) || kind === 'normal' ? m => m : m => lookOf(m, kind, mk);
    o.material = Array.isArray(u.orig) ? u.orig.map(f) : f(u.orig);
    for (const m of [].concat(o.material)) m.toneMapped = tone;
  });
}
// 鳥：目（名前に eye）はいつも元のまま
export function applyLook(bird, kind, renderer) {
  if (!bird) return;
  waterS.value = waterScale(bird);
  dress(bird, kind, renderer, { water: waterMat, seam: true, keep: o => /eye/i.test(o.name), tone: kind === 'metal' });
}
// とまり木（木・開いたモデル）。鳥が金属の時は、通常のとまり木にも ACES がかかる（前からの見え方）
export function applyPerchLook(perch, kind, renderer, birdKind) {
  dress(perch, kind, renderer, { water: waterBgMat, seam: false, tone: kind === 'metal' || (kind === 'normal' && birdKind === 'metal') });
}
