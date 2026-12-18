// 見た目の切り替え：通常（FBX の材質そのまま）・水彩（羽結びの鳥の水彩、目にはかけない）・トゥーン（音綴りの 3 段）・金属（メカバード用、仮）
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/* ---- 水彩：羽結び（hanemusubi-dev の src/HaneMusubi_dev.html、PAINT_GLSL・PAINT_N・glowBird）からそのまま。羽結び側を変えたら、ここも合わせる ---- */
export const paintU = { uPaintSun: { value: new THREE.Vector3(0, 1, 0) }, uPaintLight: { value: new THREE.Vector3(1, 1, 1) }, uPaintDeep: { value: .42 } };
const waterU = { value: 1 }, waterS = { value: 1 };
const PAINT_GLSL = `uniform float uWater, uPaintDeep; uniform vec3 uPaintSun, uPaintLight;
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
  float fw = max(length(dFdx(p)), length(dFdy(p))), z = max(1., 1./(85.*max(fw, 1e-6)));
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
    sh.uniforms.uWater = waterU; sh.uniforms.uWaterS = waterS; Object.assign(sh.uniforms, paintU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWaterP;').replace('#include <begin_vertex>', '#include <begin_vertex>\n  vWaterP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWaterP; uniform float uWaterS;\n' + PAINT_GLSL)
      .replace('#include <opaque_fragment>', PAINT_OUT('vWaterP*uWaterS', '.8'));
  };
  m.customProgramCacheKey = () => 'tomarigiWater';
  return m;
}
// 水彩の光：羽結びと同じ式（太陽の向きを目から見た向きにして、左上前からの光と半々。明るさは空と太陽から、色は 35% だけ）
const _d = new THREE.Vector3();
export function updatePaint(cam, sun, hemi) {
  _d.copy(sun.position).sub(sun.target.position).normalize().transformDirection(cam.matrixWorldInverse);
  paintU.uPaintSun.value.copy(_d).add(_d.set(-.45, .7, .55).normalize()).normalize();
  const L = paintU.uPaintLight.value;
  L.set(hemi.color.r, hemi.color.g, hemi.color.b).multiplyScalar(hemi.intensity * .3);
  L.add(_d.set(sun.color.r, sun.color.g, sun.color.b).multiplyScalar(sun.intensity * .25));
  const g = .3 * L.x + .59 * L.y + .11 * L.z; L.set(g + (L.x - g) * .35, g + (L.y - g) * .35, g + (L.z - g) * .35);
  L.set(Math.min(1.1, L.x), Math.min(1.1, L.y), Math.min(1.1, L.z));
}

/* ---- トゥーン：音綴りの鳥と同じ（MeshToonMaterial、3 段の階調 95・175・255、境目がぱっきり） ---- */
const gradMap = new THREE.DataTexture(new Uint8Array([95, 95, 95, 255, 175, 175, 175, 255, 255, 255, 255, 255]), 3, 1, THREE.RGBAFormat);
gradMap.minFilter = gradMap.magFilter = THREE.NearestFilter; gradMap.generateMipmaps = false; gradMap.needsUpdate = true;
const toonMat = o => new THREE.MeshToonMaterial({ map: o.map, color: o.color.clone(), gradientMap: gradMap, transparent: o.transparent, alphaTest: o.alphaTest, side: o.side });

/* ---- 金属：メカバード用の仮（材質は N が後で決める）。部屋の映り込み（RoomEnvironment）で光る ---- */
let env = null;
const metalMat = (o, renderer) => {
  if (!env) env = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture;
  return new THREE.MeshStandardMaterial({ map: o.map, color: o.color.clone(), metalness: .9, roughness: .32, envMap: env, envMapIntensity: 1, transparent: o.transparent, alphaTest: o.alphaTest, side: o.side });
};

// 鳥に見た目をかける。目（名前に eye）はいつも元のまま。span：鳥の元の大きさ（水彩の模様の細かさ）
export function applyLook(bird, kind, renderer, span) {
  if (!bird) return;
  waterS.value = 1 / Math.max(1e-6, span || 1);
  bird.traverse(o => {
    if (!o.isMesh) return;
    const u = o.userData;
    if (!u.orig) { u.orig = o.material; u.looks = {}; }
    if (/eye/i.test(o.name) || kind === 'normal') { o.material = u.orig; return; }
    if (!u.looks[kind]) {
      const mk = kind === 'water' ? waterMat : kind === 'toon' ? toonMat : m => metalMat(m, renderer);
      u.looks[kind] = Array.isArray(u.orig) ? u.orig.map(mk) : mk(u.orig);
    }
    o.material = u.looks[kind];
  });
}
