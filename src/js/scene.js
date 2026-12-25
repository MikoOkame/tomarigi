// 場面：描画・光・背景・とまり木・鳥（FBX）・動き・カメラ
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { bakeClips } from './fbxcurves.js';

/* ---- 影のぼかし：three の PCFSoftShadowMap はぼかしの幅（shadow.radius）を見ないので、幅がある時だけ、円の中を 48 か所読んで平均する。
   0 の時は three のまま。読む場所をずらすと、傾いた面が自分の影で暗くなるので、面の傾きのぶん深さをずらして比べる ---- */
{
  const key = 'shadowmap_pars_fragment', a = 'if ( frustumTest ) {', src = THREE.ShaderChunk[key], at = src.indexOf(a);
  if (at < 0) console.warn('影のぼかしを入れる所が見つからない');
  else THREE.ShaderChunk[key] = src.slice(0, at) + `#ifndef CRISP_SHADOW
		vec3 sdx = dFdx( shadowCoord.xyz ), sdy = dFdy( shadowCoord.xyz );
		if ( frustumTest && shadowRadius > .5 ) {
			float det = sdx.x * sdy.y - sdx.y * sdy.x;
			vec2 slope = abs( det ) > 1e-12 ? vec2( sdy.y * sdx.z - sdx.y * sdy.z, sdx.x * sdy.z - sdy.x * sdx.z ) / det : vec2( 0. );
			slope = clamp( slope, -1., 1. );
			float turn = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) ), sum = 0.;
			for ( int i = 0; i < 48; i ++ ) {
				float r = sqrt( ( float( i ) + .5 ) / 48. ), th = float( i ) * 2.3999632 + turn;
				vec2 off = vec2( cos( th ), sin( th ) ) * r * shadowRadius / shadowMapSize;
				sum += texture2DCompare( shadowMap, shadowCoord.xy + off, shadowCoord.z + dot( slope, off ) );
			}
			shadow = sum / 48.;
		} else
		#endif
		` + src.slice(at);   // CRISP_SHADOW：ぼかさない材質（トゥーン）が立てる
}

export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(30, 9 / 16, .02, 200);
export let renderer = null;

const hemi = new THREE.HemisphereLight(0xffffff, 0x998877, 1);
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -.0004; sun.shadow.normalBias = .02;
Object.assign(sun.shadow.camera, { left: -1.6, right: 1.6, top: 1.6, bottom: -1.6, near: .1, far: 20 });
const bounce = new THREE.DirectionalLight(0xffffff, 0);   // 反射光：太陽の反対の、少し下から。影は作らない
scene.add(hemi, sun, sun.target, bounce, bounce.target);
// 水彩の明るさは、影の濃さ・反射光で変えない（濃淡を自分で塗るため）。つまみの元の値を渡す
export const paintSun = { position: sun.position, target: sun.target, color: new THREE.Color(), intensity: 1 };
export const paintHemi = { color: new THREE.Color(), intensity: 1.1 };

export function initRenderer(canvas) {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  return renderer;
}

/* ---- 光：太陽の色・強さ・向き（横の角度と高さ）、影の色（影の所を照らす空の光の色。影はこの色に沈む） ---- */
const _c = new THREE.Color();
const BLUR_MAX = .15;   // 影のぼかし 100% の幅（鳥の高さ 1 に対して）
export function setLight(L) {
  paintSun.color.set(L.color); paintSun.intensity = L.power; paintHemi.color.set(L.shadow);
  // 影の濃さ d：太陽の光のうち 1 - d を、影の中にも届く光に回す（回した分は太陽から引くので、日なたの明るさと色は変わらない）。1 で前と同じ。
  // 回す光は影の色に寄せる（太陽の色のままだと、影が灰色になって「影の色」が効かない）。d が 0 に近いほど太陽の色に戻し、0 で陰影が消える
  const d = L.depth ?? 1, lum = c => .3 * c.r + .59 * c.g + .11 * c.b;
  sun.intensity = 1; sun.color.copy(paintSun.color).multiplyScalar(L.power);
  const k = lum(sun.color) / Math.max(1e-4, lum(paintHemi.color));
  for (const ch of ['r', 'g', 'b']) {
    _c[ch] = Math.min(sun.color[ch], (1 - d) * (d * paintHemi.color[ch] * k + (1 - d) * sun.color[ch]));
    sun.color[ch] -= _c[ch];
  }
  const a = L.yaw * Math.PI / 180, e = L.pitch * Math.PI / 180;
  sun.position.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).multiplyScalar(6).add(focus);
  sun.target.position.copy(focus);
  hemi.intensity = 1; hemi.color.copy(paintHemi.color).multiplyScalar(paintHemi.intensity).add(_c);
  hemi.groundColor.copy(hemi.color).multiplyScalar(.8);
  sun.shadow.radius = (L.blur || 0) * BLUR_MAX / (sun.shadow.camera.right - sun.shadow.camera.left) * sun.shadow.mapSize.x;
  bounce.color.set(L.bounceColor || '#ffffff'); bounce.intensity = L.bounce || 0;
  bounce.position.set(-Math.sin(a), -.35, -Math.cos(a)).multiplyScalar(6).add(focus); bounce.target.position.copy(focus);
}

/* ---- 背景：色・上下のグラデーション・写真（ぼかし・明るさ）。2D の絵を作って scene.background に ---- */
const bgCanvas = document.createElement('canvas');
const bgTex = new THREE.CanvasTexture(bgCanvas); bgTex.colorSpace = THREE.SRGBColorSpace;
scene.background = bgTex;
export function drawBackground(bg, photo, aspect) {
  const W = aspect >= 1 ? 960 : Math.round(960 * aspect), H = aspect >= 1 ? Math.round(960 / aspect) : 960;
  // 大きさが変わったら作り直す（three は同じ大きさの所へ上書きしようとして失敗する）
  if (bgCanvas.width !== W || bgCanvas.height !== H) { bgCanvas.width = W; bgCanvas.height = H; bgTex.dispose(); }
  const g = bgCanvas.getContext('2d');
  if (bg.kind === 'photo' && photo) {
    // ぼかし：小さく縮めてから広げる（どのブラウザでも同じに効く）
    const k = Math.max(1, bg.blur || 0), sw = Math.max(8, Math.round(W / k)), sh = Math.max(8, Math.round(H / k));
    const t = document.createElement('canvas'); t.width = sw; t.height = sh;
    const tg = t.getContext('2d'), iw = photo.naturalWidth || photo.width, ih = photo.naturalHeight || photo.height;
    const s = Math.max(sw / iw, sh / ih), dw = iw * s, dh = ih * s;
    tg.imageSmoothingQuality = 'high';
    tg.drawImage(photo, (sw - dw) / 2 + (bg.px || 0) * sw, (sh - dh) / 2 + (bg.py || 0) * sh, dw, dh);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(t, 0, 0, W, H);
    const b = bg.bright ?? 1;
    if (b !== 1) { g.fillStyle = b > 1 ? `rgba(255,255,255,${Math.min(.8, b - 1)})` : `rgba(0,0,0,${Math.min(.8, 1 - b)})`; g.fillRect(0, 0, W, H); }
  } else if (bg.kind === 'grad') {
    const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, bg.c1); gr.addColorStop(1, bg.c2);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
  } else { g.fillStyle = bg.c1; g.fillRect(0, 0, W, H); }
  bgTex.needsUpdate = true;
}

export const perch = new THREE.Group(); scene.add(perch);
export let perchTopY = 0;

/* ---- 台座（暫定、12/18 N：枝の見栄えが悪いので、Maya のとまり木ができるまで）。モデルチェックの台座と同じ作り（年輪の天板・木目の側面）。
   モデルチェックは鳥を 2 の箱に合わせる。こちらは高さ 1 なので、半分の大きさ ---- */
function rng(seed) { return () => ((seed = Math.imul(seed ^ seed >>> 15, seed | 1) ^ (seed + Math.imul(seed ^ seed >>> 7, seed | 61))) >>> 0) / 4294967296; }
function canvasTex(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
let plinthMats = null;
function plinthParts() {
  if (!plinthMats) {
    const woodTop = canvasTex(1024, 1024, (g, w, h) => {
      const r = rng(7); g.fillStyle = '#c79a6a'; g.fillRect(0, 0, w, h);
      const cx = w * .49, cy = h * .51;
      for (let k = 0; k < 72; k++) {
        const rad = 8 + k * 7.2 + r() * 3, a0 = r() * Math.PI * 2, ph = r() * 6; g.beginPath();
        for (let s = 0; s < 126; s++) { const a = a0 + s / 126 * Math.PI * 2, wob = Math.sin(a * 3 + ph) * 2.4 + Math.sin(a * 7 + ph * 2) * 1.1; const x = cx + Math.cos(a) * (rad + wob), y = cy + Math.sin(a) * (rad + wob) * .98; s ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.closePath(); g.strokeStyle = `rgba(${120 + r() * 20 | 0},${80 + r() * 14 | 0},${48 + r() * 10 | 0},${.22 + r() * .28})`; g.lineWidth = 1.2 + r() * 2.4; g.stroke();
      }
      for (let i = 0; i < 7000; i++) { g.fillStyle = `rgba(110,70,40,${r() * .08})`; g.fillRect(r() * w, r() * h, 1 + r() * 2, 1); }
    });
    const woodSide = canvasTex(1024, 128, (g, w, h) => {
      const r = rng(19); g.fillStyle = '#b98a5a'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 150; i++) { const y = r() * h, a = .1 + r() * .22, k = 1 + (r() * 3 | 0), ph = r() * 6; g.strokeStyle = `rgba(112,72,40,${a})`; g.lineWidth = .6 + r() * 1.5; g.beginPath();
        for (let x = 0; x <= w; x += 16) { const yy = y + Math.sin(x / w * Math.PI * 2 * k + ph) * 2.2; x ? g.lineTo(x, yy) : g.moveTo(x, yy); } g.stroke(); }
    });
    woodSide.wrapS = THREE.RepeatWrapping; woodSide.repeat.set(3, 1);
    plinthMats = { side: new THREE.MeshStandardMaterial({ map: woodSide, roughness: .7 }), top: new THREE.MeshStandardMaterial({ map: woodTop, roughness: .62 }) };
  }
  const { side, top } = plinthMats, k = .5, out = [];
  const a = new THREE.Mesh(new THREE.CylinderGeometry(1.12 * k, 1.2 * k, .1 * k, 72, 1, true), side); a.position.y = -.05 * k;
  const b = new THREE.Mesh(new THREE.CircleGeometry(1.12 * k, 72), top); b.rotation.x = -Math.PI / 2;
  const c = new THREE.Mesh(new THREE.TorusGeometry(1.12 * k, .028 * k, 10, 96), side); c.rotation.x = Math.PI / 2; c.position.y = -.012 * k;
  const d = new THREE.Mesh(new THREE.CylinderGeometry(1.24 * k, 1.28 * k, .06 * k, 72), side); d.position.y = -.13 * k;
  for (const o of [a, b, c, d]) { o.castShadow = o.receiveShadow = true; out.push(o); }
  return out;
}

export function buildPerch(p) {
  for (const c of [...perch.children]) { perch.remove(c); if (c !== perchObj && c !== treeObj) c.geometry.dispose(); }
  perch.userData.exact = false;
  // tree：N の木（src/model/perch.fbx、HTML に入れてある）／model：「とまり木を開く」で選んだ FBX。どちらも原点に鳥の root
  if (p.kind === 'tree' || p.kind === 'model') {
    const o = p.kind === 'tree' ? treeObj : perchObj;
    if (o) { o.scale.setScalar(1 / rawSpan); perch.add(o); }
    perchTopY = 0; perch.userData.mid = new THREE.Vector3(0, 0, 0); perch.userData.exact = true;
    return;
  }
  if (p.kind !== 'none') for (const o of plinthParts()) perch.add(o);   // none：何も置かない（鳥だけ）
  perchTopY = 0; perch.userData.mid = new THREE.Vector3(0, 0, 0);
}

/* ---- 鳥：FBX と、一緒に選んだ画像（名前で突き合わせて貼る） ---- */
export const birdRoot = new THREE.Group(); scene.add(birdRoot);
export let bird = null, mixer = null, clips = [], rawSpan = 1;
let actions = {}, actionsB = {}, baseBox = null;   // actionsB：同じ素材の別の区切りへ溶かす時の二つ目
export const focus = new THREE.Vector3(0, .5, 0);

// 羽結びの木の皮・葉（とまり木の FBX が同じ名前の画像を指していて、それが選ばれていない時に使う）
import barkJpg from '../tex/tex_bark_01.jpg';
import leafJpg from '../tex/tex_leaf_01.jpg';
const BUILTIN_TEX = { tex_bark_01: barkJpg, tex_leaf_01: leafJpg };

/* ---- とまり木：Maya で作った FBX。鳥の root を原点に置いて作ってあるので、鳥はその原点に乗せる（12/21、N）。
   単位は鳥の FBX と同じなので、鳥と同じ倍率（1 / rawSpan）で縮める ---- */
let perchObj = null;
export const hasPerchModel = () => !!perchObj;
export async function loadPerch(fbxFile, imageFiles) {
  const r = await readPerch(await fbxFile.arrayBuffer(), imageFiles);
  perchObj = r.obj; return { maps: r.maps };
}
// N の木（12/21：コードで作っていた枝と入れ替え）。最初に一度だけ読んでおく
import treeFbx from '../model/perch.fbx';
let treeObj = null;
export const treeReady = readPerch(treeFbx.buffer.slice(treeFbx.byteOffset, treeFbx.byteOffset + treeFbx.byteLength), []).then(r => { treeObj = r.obj; });
async function readPerch(ab, imageFiles) {
  const urls = {};
  for (const f of imageFiles) urls[f.name.toLowerCase()] = URL.createObjectURL(f);
  const manager = new THREE.LoadingManager(), used = new Set();
  manager.setURLModifier(u => {
    const base = decodeURIComponent(u.split(/[\\/]/).pop() || '').toLowerCase(), stem = base.replace(/\.[^.]+$/, '');
    if (urls[base]) { used.add(base); return urls[base]; }
    const hit = Object.keys(urls).find(k => k.replace(/\.[^.]+$/, '') === stem);
    if (hit) { used.add(hit); return urls[hit]; }
    if (BUILTIN_TEX[stem]) { used.add(stem + '（内蔵）'); return BUILTIN_TEX[stem]; }
    return u;
  });
  const obj = new FBXLoader(manager).parse(ab, '');
  await new Promise(res => { let done = false; manager.onLoad = () => { if (!done) { done = true; res(); } }; setTimeout(() => { if (!done) { done = true; res(); } }, 1500); });
  obj.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    for (const m of [].concat(o.material)) {
      if (m.isMeshPhongMaterial) { m.shininess = 6; m.specular && m.specular.setScalar(.06); }
      if (m.map) { m.map.colorSpace = THREE.SRGBColorSpace; m.color && m.color.set(0xffffff); }
      if (m.alphaMap) { m.alphaMap = null; m.transparent = true; m.alphaTest = .02; }
      m.needsUpdate = true;
    }
  });
  return { obj, maps: [...used] };
}

export async function loadBird(fbxFile, imageFiles) {
  const urls = {};
  for (const f of imageFiles) urls[f.name.toLowerCase()] = URL.createObjectURL(f);
  const manager = new THREE.LoadingManager();
  const used = new Set();
  manager.setURLModifier(u => {
    const base = decodeURIComponent(u.split(/[\\/]/).pop() || '').toLowerCase();
    if (urls[base]) { used.add(base); return urls[base]; }
    // 拡張子違い（tex_a.tga を参照、tex_a.png を選んだ など）も拾う
    const stem = base.replace(/\.[^.]+$/, '');
    const hit = Object.keys(urls).find(k => k.replace(/\.[^.]+$/, '') === stem);
    if (hit) { used.add(hit); return urls[hit]; }
    return u;
  });
  const buf = await fbxFile.arrayBuffer();
  const obj = new FBXLoader(manager).parse(buf, '');
  bakeClips(buf, obj.animations || [], 30);   // Maya の曲線で毎フレームに焼き直す（fbxcurves.js）
  await new Promise(res => { let done = false; manager.onLoad = () => { if (!done) { done = true; res(); } }; setTimeout(() => { if (!done) { done = true; res(); } }, 1500); });
  // 画像が何も合わず、一枚だけ選ばれていて、材質に絵が無ければ、それを全部に貼る
  const images = Object.keys(urls);
  const mats = [];
  obj.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; for (const m of [].concat(o.material)) mats.push(m); } });
  const needMap = mats.filter(m => !m.map || !m.map.image);
  if (images.length && needMap.length) {
    const rest = images.filter(k => !used.has(k));
    const pick = rest.length === 1 ? rest[0] : images.length === 1 ? images[0] : null;
    if (pick) {
      used.add(pick);
      const t = await new THREE.TextureLoader().loadAsync(urls[pick]);
      t.colorSpace = THREE.SRGBColorSpace; t.flipY = true;
      for (const m of needMap) { m.map = t; m.color && m.color.set(0xffffff); m.needsUpdate = true; }
    }
  }
  // つやを抑える（Maya の Phong のまま光ると、つるつるに見える）
  for (const m of mats) {
    if (m.isMeshPhongMaterial) { m.shininess = 6; m.specular && m.specular.setScalar(.06); }
    if (m.map) { m.map.colorSpace = THREE.SRGBColorSpace; m.color && m.color.set(0xffffff); }   // Maya の拡散 0.8 が掛かって灰色になるのを防ぐ
    // Maya の透明（画像の透明）を FBXLoader は alphaMap にするが、three の alphaMap は緑の明るさで抜くので、黒い目が消える。画像そのものの透明で抜く
    if (m.alphaMap) { m.alphaMap = null; m.transparent = true; m.alphaTest = .02; }
    m.needsUpdate = true;
  }
  if (bird) { birdRoot.remove(bird); }
  bird = obj;
  birdRoot.add(bird);
  mixer = new THREE.AnimationMixer(bird);
  clips = obj.animations || [];
  actions = {}; actionsB = {};
  for (const c of clips) { actions[c.name] = mixer.clipAction(c); actionsB[c.name] = mixer.clipAction(c.clone()); }
  // 大きさをそろえる：休んだ姿勢（最初の動きの最初）で高さ 1
  bird.scale.setScalar(1); bird.position.set(0, 0, 0); bird.rotation.set(0, 0, 0);
  // 箱は頂点を一つずつ測る（骨で曲げた後の形。precise を付けないと、曲げる前の形で測ってしまう）
  poseAt([], 0);
  bird.updateMatrixWorld(true);
  baseBox = new THREE.Box3().setFromObject(bird, true);
  const h = Math.max(1e-6, baseBox.max.y - baseBox.min.y); rawSpan = h;
  bird.scale.setScalar(1 / h);
  bird.updateMatrixWorld(true);
  baseBox = new THREE.Box3().setFromObject(bird, true);
  return { clips: clips.map(c => ({ name: c.name, dur: c.duration })), maps: [...used], images };
}
// 鳥を枝の上へ：足（姿勢の箱の底）を枝の上の面に
export function seatBird(b) {
  if (!bird || !baseBox) return;
  const mid = perch.userData.mid || new THREE.Vector3();
  const cx = (baseBox.min.x + baseBox.max.x) / 2, cz = (baseBox.min.z + baseBox.max.z) / 2;
  if (perch.userData.exact) birdRoot.position.set(0, b.lift || 0, 0);   // Maya で置いたとおり（鳥の原点＝とまり木の原点）
  else birdRoot.position.set(mid.x - cx, perchTopY - baseBox.min.y + (b.lift || 0), mid.z - cz);
  birdRoot.rotation.y = (b.yaw || 0) * Math.PI / 180;
  focus.set(mid.x, perchTopY + .5, mid.z);
}

/* ---- 動き：時刻 t の姿勢。segs = [{clip, from, to, loop, at}] を時刻順に。
   素材（clip）の from〜to 秒を、at 秒から流す（loop なら繰り返す、でなければ最後で止まる）。つなぎは fade 秒で溶かす ---- */
export function poseAt(segs, t, fade = .35) {
  if (!mixer) return;
  mixer.stopAllAction();
  const S = segs.filter(s => actions[s.clip]).sort((a, b) => a.at - b.at);
  if (!S.length) { if (clips[0]) poseClip(clips[0].name, t % clips[0].duration); return; }
  let i = -1; for (let k = 0; k < S.length; k++) if (S[k].at <= t) i = k;
  if (i < 0) i = 0;
  const cur = S[i], prev = S[i - 1], w = prev ? Math.min(1, Math.max(0, (t - cur.at) / fade)) : 1;
  const put = (s, wt, a) => {
    const d = a.getClip().duration, f = Math.min(Math.max(0, s.from || 0), d), e = s.to > f ? Math.min(s.to, d) : d;
    const lt = Math.max(0, t - s.at), span = Math.max(1e-3, e - f);
    a.play(); a.enabled = true; a.setEffectiveTimeScale(1); a.setEffectiveWeight(wt);
    a.time = s.loop === false ? Math.min(f + lt, e - 1e-3) : f + lt % span;
  };
  if (prev && w < 1) { put(prev, 1 - w, prev.clip === cur.clip ? actionsB[prev.clip] : actions[prev.clip]); put(cur, w, actions[cur.clip]); }
  else put(cur, 1, actions[cur.clip]);
  mixer.update(0);
}
// 素材の中のある秒の姿勢（区切りを探す時）
/* ---- 目の表情：目の画像は 4×4 のマス（N の tex_bird_eye_01、2000px で一マス 500px）。目のメッシュは左上のマスを指している。
   cell 0〜15（左上から右へ、行ごと）に、絵をずらして切り替える ---- */
/* ---- 部位の作り分け（12/23、N の v2：body_01〜04・crest_01・beak_01〜03・foot_01〜03）。名前が「部位_番号」のメッシュを
   部位ごとにまとめる。目（eye）だけは別扱いで、いつも出す。ぜんまい（key）・花飾り・リボンなどの付属物も同じ形の名前で入れれば並ぶ ---- */
export function partGroups() {
  const g = {};
  if (bird) bird.traverse(o => { const m = o.isMesh && o.name.match(/^([a-z]+)_(\d+)$/i);
    if (m && !/^eye$/i.test(m[1])) (g[m[1].toLowerCase()] ||= new Set()).add(o.name); });
  for (const k in g) g[k] = [...g[k]].sort();
  return g;
}
/* pick：{部位: メッシュの名前（一つだけの部位は名前か ''＝出さない）} */
export function setPick(pick) {
  if (!bird) return;
  const g = partGroups();
  bird.traverse(o => { const m = o.isMesh && o.name.match(/^([a-z]+)_(\d+)$/i); if (!m) return;
    const k = m[1].toLowerCase(); if (!g[k]) return;
    o.visible = pick[k] === o.name; });
}
export function setEye(cell) {
  if (!bird) return;
  const c = cell % 4, r = Math.floor(cell / 4);
  bird.traverse(o => { if (o.isMesh && /eye/i.test(o.name)) for (const m of [].concat(o.material)) if (m.map) { m.map.offset.set(c * .25, -r * .25); } });
}
export function poseClip(name, time) {
  if (!mixer || !actions[name]) return;
  mixer.stopAllAction();
  const a = actions[name]; a.play(); a.enabled = true; a.setEffectiveWeight(1); a.time = time;
  mixer.update(0);
}

/* ---- カメラ：鳥（focus）を見る。向き yaw・高さ pitch（度）、距離 dist ---- */
export function placeCamera(c, t, len) {
  const orbit = (c.orbit || 0) * (len > 0 ? (t / len - .5) : 0);
  const yaw = (c.yaw + orbit) * Math.PI / 180, pitch = c.pitch * Math.PI / 180;
  camera.position.set(focus.x + Math.sin(yaw) * Math.cos(pitch) * c.dist, focus.y + Math.sin(pitch) * c.dist, focus.z + Math.cos(yaw) * Math.cos(pitch) * c.dist);
  camera.lookAt(focus.x, focus.y + (c.lookY || 0), focus.z);
  // 平行移動（二本指）：画面の右・上へ、カメラと見る所を一緒にずらす
  if (c.panX || c.panY) { camera.updateMatrixWorld(); const m = camera.matrixWorld.elements;
    camera.position.x += m[0] * (c.panX || 0) + m[4] * (c.panY || 0); camera.position.y += m[1] * (c.panX || 0) + m[5] * (c.panY || 0); camera.position.z += m[2] * (c.panX || 0) + m[6] * (c.panY || 0); }
}

// 画角：短い辺に 30°（縦長でも鳥の幅が切れない）
export function render(W, H) {
  const a = W / H;
  camera.aspect = a; camera.fov = a < 1 ? 2 * Math.atan(Math.tan(15 * Math.PI / 180) / a) * 180 / Math.PI : 30;
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
}
