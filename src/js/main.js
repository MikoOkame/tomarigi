import * as THREE from 'three';
// とまり木：設定・下見・動きと声の並べ方・書き出しの段取り・設定の保存
import { perch, initRenderer, renderer, camera, setLight, drawBackground, buildPerch, seatBird, loadBird, loadPerch, hasPerchModel, treeReady, partGroups, setPick, poseAt, placeCamera, render, clips, birdRoot, focus, poseClip, setEye, paintSun, paintHemi, bird } from './scene.js';
import { applyLook, applyPerchLook, updatePaint, setWaterAmt } from './looks.js';
import { renderVoiceJson, decodeAudioFile, mixVoices } from './voice.js';
import { pickCodecs, encodeMp4, pickRecorderType } from './export.js';

const $ = id => document.getElementById(id);
const ASPECTS = { '9:16': [1080, 1920], '1:1': [1080, 1080], '16:9': [1920, 1080] };
const CAM_PRESETS = { side: { yaw: 90, pitch: 4, dist: 6.0, panX: 0, panY: 0 }, diag: { yaw: 35, pitch: 8, dist: 5.6, panX: 0, panY: 0 }, close: { yaw: 25, pitch: 6, dist: 3.0, panX: 0, panY: 0 } };
const FPS = 30;

// 設定（保存する中身）
const st = {
  v: 2,
  bird: { yaw: 0, lift: 0 },
  perch: { kind: 'plinth', look: 'normal', water: 1 },   // plinth 台座・tree N の木・model 開いた FBX・none 無し。look は木とモデルの見た目（鳥と同じ 4 つ）
  bg: { kind: 'grad', c1: '#dfe8ee', c2: '#f4efe2', blur: 1, bright: 1 },
  light: { color: '#fff1e0', shadow: '#a9b2c8', power: 2.4, yaw: -45, pitch: 40, depth: .6, blur: .3, bounce: .3, bounceColor: '#ffe9d0' },   // depth 影の濃さ・blur 影のぼかし・bounce 反射光
  pick: {},                        // 部位の作り分け：{body: 'body_01', crest: '', beak: 'beak_01', foot: 'foot_01'}（'' は出さない）
  water: 1,                        // 鳥の水彩の強さ（とまり木は perch.water）
  look: 'normal',                  // 見た目：normal・water・toon・metal
  cam: { yaw: 35, pitch: 8, dist: 5.6, orbit: 0 },
  aspect: '9:16', len: 12,
  parts: [],                       // 区切り [{name, clip, from, to, loop}]（素材の from〜to 秒に名前）
  moves: [],                       // 並び [{part, at}]
  voices: [],                      // [{at, gain}]
  singPart: '', reverb: .15,
  eyes: { base: 0, list: [] },     // 目の表情：base が初め、list [{at, cell}] でその秒から切り替え
  text: { name: '', credit: '©丘芽美湖', show: true },
};
let photo = null, voiceBuf = null, voiceName = '', mixed = null, mixedKey = '';
let playing = false, actx = null, src = null, playT0 = 0, playFrom = 0, t = 0;
let peek = null;                    // 素材を見ている間：{clip, time} か {part, t0}（区切りを繰り返して見る）

/* ---- 下見の大きさ：出来上がりと同じ形で、画面に収まるように ---- */
const gl = $('gl'), over = $('over'), stage = $('stage');
initRenderer(gl);
function aspectOf() { const [w, h] = ASPECTS[st.aspect]; return w / h; }
function layout() {
  const a = aspectOf(), maxW = Math.min(window.innerWidth - 32, 900), maxH = Math.max(220, window.innerHeight * .56);
  let w = maxW, h = w / a; if (h > maxH) { h = maxH; w = h * a; }
  stage.style.width = w + 'px'; stage.style.height = h + 'px';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
  over.width = Math.round(w * dpr); over.height = Math.round(h * dpr);
  drawBackground(st.bg, photo, a);
  dirty = true;
}
window.addEventListener('resize', layout);

/* ---- 文字（名前と作者）：下見の上と、書き出しの絵に同じものを描く ---- */
function drawText(g, W, H) {
  g.clearRect(0, 0, W, H);
  if (!st.text.show) return;
  const u = Math.min(W, H) / 1080, pad = 54 * u;
  g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
  if (st.text.name) {
    g.font = `500 ${Math.round(64 * u)}px "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif`;
    g.lineWidth = 8 * u; g.strokeStyle = '#fbf8f2'; g.fillStyle = '#3b352d';
    g.strokeText(st.text.name, pad, H - pad); g.fillText(st.text.name, pad, H - pad);
  }
  if (st.text.credit) {
    g.font = `${Math.round(30 * u)}px -apple-system,"Hiragino Sans","Yu Gothic UI",sans-serif`;
    const w = g.measureText(st.text.credit).width;
    g.lineWidth = 5 * u; g.strokeStyle = '#fbf8f2'; g.fillStyle = '#5c5448';
    g.strokeText(st.text.credit, W - pad - w, H - pad); g.fillText(st.text.credit, W - pad - w, H - pad);
  }
}

/* ---- 動きの並び：区切りの名前を素材の秒に直す。鳴く間は鳴く動きに（声の置き場所から作る） ---- */
const partOf = name => st.parts.find(p => p.name === name);
const segOf = (name, at) => { const p = partOf(name); return p && { clip: p.clip, from: p.from, to: p.to, loop: p.loop, at, part: name }; };
function segments() {
  const base = st.moves.map(m => segOf(m.part, m.at)).filter(Boolean).sort((a, b) => a.at - b.at);
  if (!partOf(st.singPart) || !voiceBuf || !st.voices.length) return base;
  const d = voiceBuf.duration, spans = st.voices.map(v => [v.at, v.at + d]).sort((a, b) => a[0] - b[0]);
  const inSpan = x => spans.some(([a, b]) => x > a && x < b);
  const baseAt = x => { let c = base[0]; for (const m of base) if (m.at <= x) c = m; return c; };
  const out = base.filter(m => !inSpan(m.at));
  for (const [a, b] of spans) { out.push(segOf(st.singPart, a)); const c = baseAt(b); if (c) out.push({ ...c, at: b }); }
  return out.sort((x, y) => x.at - y.at);
}

/* ---- 1 コマ描く ---- */
let dirty = true;
function drawAt(time, W, H) {
  if (peek && peek.clip) poseClip(peek.clip, peek.time);
  else if (peek) { const p = partOf(peek.part); p ? poseAt([segOf(p.name, 0)], (performance.now() - peek.t0) / 1000) : (peek = null); }
  else poseAt(segments(), time);
  { let c = st.eyes.base; for (const e of st.eyes.list.slice().sort((a, b) => a.at - b.at)) if (e.at <= time) c = e.cell; setEye(c); }
  placeCamera(st.cam, time, st.len);
  if (st.look === 'water' || perchLook() === 'water') { camera.updateMatrixWorld(); updatePaint(camera, paintSun, paintHemi, W, H); setWaterAmt(st.water, st.perch.water); }
  render(W, H);
}
function frame() {
  requestAnimationFrame(frame);
  if (playing) {
    t = playFrom + (actx.currentTime - playT0);
    if (t >= st.len) { stopPlay(); t = st.len; }
    $('time').value = t; showTime(); dirty = true;
  }
  if (peek && peek.part) dirty = true;
  if (!dirty) return;
  dirty = false;
  drawAt(t, gl.width, gl.height);
  drawText(over.getContext('2d'), over.width, over.height);
}
function showTime() { $('tlab').textContent = `${t.toFixed(1)} / ${st.len.toFixed(1)} 秒`; }

/* ---- 音：置いた声をまとめた一本（変わった時だけ作り直す） ---- */
async function mixedAudio() {
  const key = JSON.stringify([st.voices, st.len, st.reverb, voiceName]);
  if (mixed && key === mixedKey) return mixed;
  mixed = voiceBuf && st.voices.length ? await mixVoices(voiceBuf, st.voices, st.len, st.reverb) : null;
  mixedKey = key; return mixed;
}
async function startPlay() {
  stopPeek();
  actx = actx || new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === 'suspended') await actx.resume();
  const buf = await mixedAudio();
  playFrom = t >= st.len - .05 ? 0 : t; playT0 = actx.currentTime + .05;
  if (buf) { src = actx.createBufferSource(); src.buffer = buf; src.connect(actx.destination); src.start(playT0, playFrom); src.onended = () => { try { src && src.disconnect(); } catch (e) {} }; }
  playing = true; $('play').textContent = '止める';
}
function stopPlay() {
  playing = false; $('play').textContent = '再生';
  if (src) { try { src.stop(); } catch (e) {} src = null; }
}
$('play').onclick = () => playing ? stopPlay() : startPlay();
$('time').oninput = () => { if (playing) stopPlay(); stopPeek(); t = +$('time').value; showTime(); dirty = true; };

/* ---- 下見の上の操作：一本指で向きと高さ、二本指とホイールで距離 ---- */
const pts = new Map(); let pinch0 = 0, dist0 = 0, mid0 = null;
const mid = () => { const [a, b] = [...pts.values()]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
// 一画素で動く量（距離と画角から）
const perPx = () => 2 * st.cam.dist * Math.tan(camera.fov * Math.PI / 360) / stage.clientHeight;
stage.addEventListener('pointerdown', e => { stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); dist0 = st.cam.dist; mid0 = mid(); } });
stage.addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId)) return;
  const p = pts.get(e.pointerId), dx = e.clientX - p[0], dy = e.clientY - p[1]; pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (pts.size === 1 && (e.shiftKey || e.buttons === 2)) { const k = perPx(); st.cam.panX = (st.cam.panX || 0) - dx * k; st.cam.panY = (st.cam.panY || 0) + dy * k; }
  else if (pts.size === 1) { st.cam.yaw = wrap(st.cam.yaw - dx * .4); st.cam.pitch = clamp(st.cam.pitch + dy * .25, -15, 60); }
  else if (pts.size === 2 && pinch0 > 0) { const [a, b] = [...pts.values()]; st.cam.dist = clamp(dist0 * pinch0 / Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])), .6, 14);
    const m = mid(), k = perPx(); st.cam.panX = (st.cam.panX || 0) - (m[0] - mid0[0]) * k; st.cam.panY = (st.cam.panY || 0) + (m[1] - mid0[1]) * k; mid0 = m; }
  syncCam(); dirty = true;
});
const up = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch0 = 0; };
stage.addEventListener('contextmenu', e => e.preventDefault());
stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
stage.addEventListener('wheel', e => { e.preventDefault(); st.cam.dist = clamp(st.cam.dist * (1 + e.deltaY * .001), .6, 14); syncCam(); dirty = true; }, { passive: false });
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), wrap = a => ((a + 180) % 360 + 360) % 360 - 180;

/* ---- つまみ ---- */
function bindRange(id, get, set, fmt = v => v) {
  const i = $(id), o = i.nextElementSibling;
  const show = () => { if (o && o.tagName === 'OUTPUT') o.textContent = fmt(+i.value); };
  i.value = get(); show();
  i.oninput = () => { set(+i.value); show(); dirty = true; };
  return () => { i.value = get(); show(); };
}
const deg = v => Math.round(v) + '°', f2 = v => v.toFixed(2), pc = v => Math.round(v * 100) + '%';
const sync = [];
sync.push(bindRange('b_yaw', () => st.bird.yaw, v => { st.bird.yaw = v; seatBird(st.bird); }, deg));
sync.push(bindRange('b_lift', () => st.bird.lift, v => { st.bird.lift = v; seatBird(st.bird); }, f2));
for (const k of ['power', 'yaw', 'pitch']) sync.push(bindRange('l_' + k, () => st.light[k], v => { st.light[k] = v; setLight(st.light); }, k === 'power' ? f2 : deg));
for (const k of ['depth', 'blur', 'bounce']) sync.push(bindRange('l_' + k, () => st.light[k], v => { st.light[k] = v; setLight(st.light); }, k === 'bounce' ? f2 : pc));
$('l_bounceColor').oninput = () => { st.light.bounceColor = $('l_bounceColor').value; setLight(st.light); dirty = true; };
$('l_color').oninput = () => { st.light.color = $('l_color').value; setLight(st.light); dirty = true; };
$('l_shadow').oninput = () => { st.light.shadow = $('l_shadow').value; setLight(st.light); dirty = true; };
$('bg_c1').oninput = () => { st.bg.c1 = $('bg_c1').value; drawBackground(st.bg, photo, aspectOf()); dirty = true; };
$('bg_c2').oninput = () => { st.bg.c2 = $('bg_c2').value; drawBackground(st.bg, photo, aspectOf()); dirty = true; };
const syncCam = (() => { const fs = [bindRange('c_yaw', () => st.cam.yaw, v => st.cam.yaw = v, deg), bindRange('c_pitch', () => st.cam.pitch, v => st.cam.pitch = v, deg),
  bindRange('c_dist', () => st.cam.dist, v => st.cam.dist = v, f2), bindRange('c_orbit', () => st.cam.orbit, v => st.cam.orbit = v, deg)]; return () => fs.forEach(f => f()); })();
sync.push(syncCam);
sync.push(bindRange('o_len', () => st.len, v => { st.len = v; $('time').max = v; if (t > v) t = v; showTime(); }, v => v + ' 秒'));
sync.push(bindRange('v_rev', () => st.reverb, v => { st.reverb = v; }, pc));
$('tx_name').oninput = () => { st.text.name = $('tx_name').value; dirty = true; };
$('tx_credit').oninput = () => { st.text.credit = $('tx_credit').value; dirty = true; };
$('tx_show').onchange = () => { st.text.show = $('tx_show').checked; dirty = true; };

function seg(id, get, set) {
  const box = $(id), mark = () => box.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === get()));
  box.querySelectorAll('button').forEach(b => b.onclick = () => { set(b.dataset.k); mark(); dirty = true; });
  mark(); return mark;
}
sync.push(bindRange('bg_blur', () => st.bg.blur, v => { st.bg.blur = v; drawBackground(st.bg, photo, aspectOf()); }, v => v));
sync.push(bindRange('bg_bright', () => st.bg.bright, v => { st.bg.bright = v; drawBackground(st.bg, photo, aspectOf()); }, pc));
sync.push(seg('bgKind', () => st.bg.kind, k => { st.bg.kind = k; drawBackground(st.bg, photo, aspectOf()); }));
// 見た目の切り替えが効くとまり木（木・開いたモデル）の時だけ、その見た目。台座・無しは null
function perchLook() { return st.perch.kind === 'tree' || st.perch.kind === 'model' ? st.perch.look || 'normal' : null; }
// 金属がある時だけ、音写しと同じ ACES のトーンマッピング。金属でない側は材質ごとに外す（looks.js）
const lookTone = () => { const k = perchLook(); if (k && perch.userData.exact) applyPerchLook(perch, k, renderer, st.look); renderer.toneMapping = st.look === 'metal' || k === 'metal' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping; renderer.toneMappingExposure = 1; waterRows(); };
// 水彩の強さは、水彩を選んでいる時だけ出す
function waterRows() { $('waterRow').hidden = st.look !== 'water'; $('perchWaterRow').hidden = perchLook() !== 'water'; }
sync.push(bindRange('b_water', () => st.water, v => { st.water = v; }, pc));
sync.push(bindRange('p_water', () => st.perch.water, v => { st.perch.water = v; }, pc));
sync.push(seg('look', () => st.look, k => { st.look = k; applyLook(bird, k, renderer); lookTone(); }));
sync.push(seg('camPreset', () => Object.keys(CAM_PRESETS).find(k => ['yaw', 'pitch', 'dist'].every(q => CAM_PRESETS[k][q] === st.cam[q])) || '', k => { Object.assign(st.cam, CAM_PRESETS[k]); syncCam(); }));
const perchRows = k => { document.querySelectorAll('.modelOnly').forEach(e => e.hidden = k !== 'model'); $('perchLookRow').hidden = k !== 'tree' && k !== 'model'; };
sync.push(seg('perchKind', () => st.perch.kind || 'plinth', k => { st.perch.kind = k; perchRows(k); rebuildPerch(); }));
sync.push(seg('perchLook', () => st.perch.look, k => { st.perch.look = k; lookTone(); }));
perchRows(st.perch.kind);
// Maya で作ったとまり木（FBX と、一緒に選んだ画像。鳥の root を原点に置いて作る）
$('pfbx').onchange = async e => {
  const fs = [...e.target.files]; e.target.value = '';
  const f = fs.find(x => /\.fbx$/i.test(x.name)), imgs = fs.filter(x => x !== f);
  if (!f) { $('perchSt').textContent = 'FBX が選ばれていない'; return; }
  $('perchSt').textContent = '読み込み中…';
  try {
    const r = await loadPerch(f, imgs);
    st.perch.kind = 'model'; sync.forEach(s => s()); perchRows('model'); rebuildPerch();
    $('perchSt').textContent = f.name + (r.maps.length ? '　画像 ' + r.maps.join('・') : '');
  } catch (err) { console.error(err); $('perchSt').textContent = '読めなかった：' + (err.message || err); }
};
sync.push(seg('aspect', () => st.aspect, k => { st.aspect = k; layout(); }));

function rebuildPerch() { buildPerch(st.perch); seatBird(st.bird); setLight(st.light); lookTone(); dirty = true; }

/* ---- タブ ---- */
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('main section').forEach(s => s.classList.toggle('on', s.id === 't-' + b.dataset.t));
});

/* ---- 鳥を開く ---- */
$('fbx').onchange = async () => {
  const files = [...$('fbx').files]; $('fbx').value = '';
  const f = files.find(x => /\.fbx$/i.test(x.name)), imgs = files.filter(x => x !== f && /\.(png|jpe?g|webp|tga|bmp)$/i.test(x.name));
  if (!f) { $('birdSt').textContent = 'FBX が選ばれていない'; return; }
  $('birdSt').textContent = '読み込み中…';
  try {
    const r = await loadBird(f, imgs);
    rebuildPerch(); applyLook(bird, st.look, renderer); lookTone();   // (とまり木のモデルは鳥と同じ倍率なので、鳥が変わったら作り直す)
    drawPicks();
    fitParts(r.clips);
    fillClipLists(); drawParts(); drawMoves();
    $('birdSt').textContent = `${f.name}　動き ${r.clips.length}` + (imgs.length ? `　画像 ${r.maps.length} / ${imgs.length} 枚を貼った` : '');
    dirty = true;
  } catch (e) { console.error(e); $('birdSt').textContent = '読めなかった：' + (e.message || e); }
};

// 部位の作り分け。札の名前は N の表（12/23）。表に無い番号はそのまま出す
const PICK = {
  body: ['体', { '01': 'ノーマル', '02': '羽長め', '03': 'つばめ', '04': 'エナガ' }],
  crest: ['冠羽', { '01': '冠羽' }],
  beak: ['くちばし', { '01': 'フィンチ', '02': 'インコ', '03': 'カワセミ' }],
  foot: ['足', { '01': '3：1', '02': '2：2', '03': '2：1' }],
  key: ['ぜんまい', { '01': 'ぜんまい' }],
};
/* 体・くちばし・足は必ずどれか一つ。それ以外（冠羽・ぜんまい・これから足す花飾りやリボンなどの付属物）は OFF も選べ、初めは OFF（12/23、N：メカ以外にぜんまいはおかしい） */
const MUST = ['body', 'beak', 'foot'];
function drawPicks() {
  const g = partGroups(), box = $('pickRows'); box.innerHTML = '';
  const order = Object.keys(g).sort((a, b) => (MUST.includes(a) ? MUST.indexOf(a) : 9) - (MUST.includes(b) ? MUST.indexOf(b) : 9));   /* 体・くちばし・足、そのあと付属物 */
  for (const k of order) {
    const names = g[k], [label, tags] = PICK[k] || [k, {}], num = n => n.match(/(\d+)$/)[1];
    const must = MUST.includes(k), one = names.length === 1 && !must;
    if (!(k in st.pick) || (st.pick[k] && !names.includes(st.pick[k])) || (must && !st.pick[k])) st.pick[k] = must ? names[0] : '';
    const opts = one ? [['', 'OFF'], [names[0], 'ON']] : (must ? [] : [['', 'OFF']]).concat(names.map(n => [n, tags[num(n)] || num(n)]));
    const row = document.createElement('div'); row.className = 'row';
    row.innerHTML = `<label>${esc(label)}</label><span class="seg">${opts.map(([v, t]) => `<button data-k="${esc(v)}"${v === st.pick[k] ? ' class="on"' : ''}>${esc(t)}</button>`).join('')}</span>`;
    row.querySelectorAll('button').forEach(b => b.onclick = () => { st.pick[k] = b.dataset.k; drawPicks(); dirty = true; });
    box.appendChild(row);
  }
  setPick(st.pick);
}

/* ---- 区切りと並び ---- */
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const opts = (names, sel) => names.map(n => `<option${n === sel ? ' selected' : ''}>${esc(n)}</option>`).join('');
// モデルを開いた時：今の区切りのうち、その素材が無いものは捨てる。一つも残らなければ、素材ごとに丸ごとの区切りを作る
function fitParts(list) {
  const has = n => list.some(c => c.name === n);
  st.parts = st.parts.filter(p => has(p.clip));
  if (!st.parts.length) st.parts = list.map(c => ({ name: c.name, clip: c.name, from: 0, to: +c.dur.toFixed(2), loop: true }));
  const first = (st.parts.find(p => /idle|止|まる/i.test(p.name)) || st.parts[0] || {}).name;
  st.moves = st.moves.filter(m => partOf(m.part));
  if (!st.moves.length && first) st.moves = [{ part: first, at: 0 }];
  if (st.singPart && !partOf(st.singPart)) st.singPart = '';
  if (!st.singPart) { const s = st.parts.find(p => /sing|鳴|さえず/i.test(p.name)); if (s) st.singPart = s.name; }
}
function fillClipLists() {
  $('singPart').innerHTML = '<option value="">そのまま</option>' + opts(st.parts.map(p => p.name), st.singPart);
  const pc = $('peekClip'), cur = pc.value;
  pc.innerHTML = opts(clips.map(c => c.name), cur || (clips[0] && clips[0].name));
  peekRange();
}
$('singPart').onchange = () => { st.singPart = $('singPart').value; dirty = true; };
// 素材を見る：つまみの間は、下見がその素材のその秒になる
function peekRange() {
  const c = clips.find(c => c.name === $('peekClip').value);
  $('peekT').max = c ? c.duration.toFixed(2) : 1; $('peekO').textContent = (+$('peekT').value).toFixed(2) + ' 秒';
}
$('peekClip').onchange = () => { $('peekT').value = 0; peekRange(); };
$('peekT').oninput = () => { if (playing) stopPlay(); stopPeek(); peek = { clip: $('peekClip').value, time: +$('peekT').value }; peekRange(); dirty = true; };
function stopPeek() { if (!peek) return; peek = null; document.querySelectorAll('#partList button.on').forEach(b => b.classList.remove('on')); dirty = true; }
function drawParts() {
  const box = $('partList'); box.innerHTML = '';
  st.parts.forEach((p, i) => {
    const d = document.createElement('div'); d.className = 'item';
    d.innerHTML = `<input type="text" value="${esc(p.name)}"><select>${opts(clips.map(c => c.name), p.clip)}</select>`
      + `<input type="number" min="0" step="0.01" value="${p.from}">〜<input type="number" min="0" step="0.01" value="${p.to}"> 秒`
      + `<label><input type="checkbox"${p.loop !== false ? ' checked' : ''}> くり返す</label><button class="see">見る</button><button class="x">外す</button>`;
    const [nm, from, to] = d.querySelectorAll('input[type=text],input[type=number]'), sel = d.querySelector('select'), lp = d.querySelector('input[type=checkbox]');
    const see = d.querySelector('.see');
    nm.onchange = () => {   // 名前を変えたら、並びと鳴く動きの方も合わせる
      const old = p.name, n = nm.value.trim() || old;
      if (n !== old && partOf(n)) { nm.value = old; return; }
      p.name = n; nm.value = n;
      st.moves.forEach(m => { if (m.part === old) m.part = n; }); if (st.singPart === old) st.singPart = n;
      if (peek && peek.part === old) peek.part = n;
      fillClipLists(); drawMoves();
    };
    sel.onchange = () => { p.clip = sel.value; dirty = true; };
    from.oninput = () => { p.from = Math.max(0, +from.value || 0); dirty = true; };
    to.oninput = () => { p.to = Math.max(0, +to.value || 0); dirty = true; };
    lp.onchange = () => { p.loop = lp.checked; dirty = true; };
    see.onclick = () => {
      const on = peek && peek.part === p.name; if (playing) stopPlay(); stopPeek();
      if (!on) { peek = { part: p.name, t0: performance.now() }; see.classList.add('on'); }
    };
    d.querySelector('.x').onclick = () => {
      if (st.parts.length < 2) return;
      st.parts.splice(i, 1); stopPeek();
      st.moves = st.moves.filter(m => m.part !== p.name); if (st.singPart === p.name) st.singPart = '';
      fillClipLists(); drawParts(); drawMoves(); dirty = true;
    };
    box.appendChild(d);
  });
}
$('partAdd').onclick = () => {
  const c = clips.find(c => c.name === $('peekClip').value) || clips[0]; if (!c) return;
  let k = st.parts.length + 1; while (partOf('動き' + k)) k++;
  const at = +(+$('peekT').value).toFixed(2);
  st.parts.push({ name: '動き' + k, clip: c.name, from: at, to: +Math.min(c.duration, at + 2).toFixed(2), loop: true });
  fillClipLists(); drawParts(); drawMoves();
};
function drawMoves() {
  const box = $('moveList'); box.innerHTML = '';
  st.moves.forEach((m, i) => {
    const d = document.createElement('div'); d.className = 'item';
    d.innerHTML = `<select>${opts(st.parts.map(p => p.name), m.part)}</select><input type="number" min="0" step="0.1" value="${m.at}"> 秒から<button class="x">外す</button>`;
    const [sel, num, x] = [d.querySelector('select'), d.querySelector('input'), d.querySelector('.x')];
    sel.onchange = () => { m.part = sel.value; dirty = true; };
    num.oninput = () => { m.at = Math.max(0, +num.value || 0); dirty = true; };
    x.onclick = () => { st.moves.splice(i, 1); drawMoves(); dirty = true; };
    box.appendChild(d);
  });
}
$('moveAdd').onclick = () => { const last = st.moves[st.moves.length - 1]; if (!st.parts.length) return; st.moves.push({ part: (last || {}).part || st.parts[0].name, at: last ? +(last.at + 2).toFixed(1) : 0 }); drawMoves(); dirty = true; };

/* ---- 目の表情 ---- */
const EYE_N = 8, eyeOpts = sel => Array.from({ length: EYE_N }, (_, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${i + 1}</option>`).join('');
function drawEyes() {
  $('eyeBase').innerHTML = eyeOpts(st.eyes.base);
  const box = $('eyeList'); box.innerHTML = '';
  st.eyes.list.forEach((e, i) => {
    const d = document.createElement('div'); d.className = 'item';
    d.innerHTML = `<select>${eyeOpts(e.cell)}</select><input type="number" min="0" step="0.1" value="${e.at}"> 秒から<button class="x">外す</button>`;
    const [sel, num] = [d.querySelector('select'), d.querySelector('input')];
    sel.onchange = () => { e.cell = +sel.value; dirty = true; };
    num.oninput = () => { e.at = Math.max(0, +num.value || 0); dirty = true; };
    d.querySelector('.x').onclick = () => { st.eyes.list.splice(i, 1); drawEyes(); dirty = true; };
    box.appendChild(d);
  });
}
$('eyeBase').onchange = () => { st.eyes.base = +$('eyeBase').value; dirty = true; };
$('eyeAdd').onclick = () => { const l = st.eyes.list[st.eyes.list.length - 1]; st.eyes.list.push({ cell: 1, at: l ? +(l.at + 1).toFixed(1) : +t.toFixed(1) }); drawEyes(); dirty = true; };

/* ---- 声 ---- */
$('vfile').onchange = async () => {
  const f = $('vfile').files[0]; $('vfile').value = ''; if (!f) return;
  $('voiceSt').textContent = '読み込み中…';
  try {
    voiceBuf = /\.json$/i.test(f.name) ? await renderVoiceJson(await f.text()) : await decodeAudioFile(await f.arrayBuffer());
    voiceName = f.name; mixed = null;
    if (!st.voices.length) st.voices = [{ at: 1, gain: 1 }];
    drawVoices();
    $('voiceSt').textContent = `${f.name}　${voiceBuf.duration.toFixed(2)} 秒`;
    dirty = true;
  } catch (e) { console.error(e); $('voiceSt').textContent = '読めなかった：' + (e.message || e); }
};
$('vhear').onclick = async () => {
  if (!voiceBuf) return;
  actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') await actx.resume();
  const s = actx.createBufferSource(); s.buffer = voiceBuf; s.connect(actx.destination); s.onended = () => s.disconnect(); s.start();
};
function drawVoices() {
  const box = $('voiceList'); box.innerHTML = '';
  st.voices.forEach((v, i) => {
    const d = document.createElement('div'); d.className = 'item';
    d.innerHTML = `<input type="number" min="0" step="0.1" value="${v.at}"> 秒に<input type="range" min="0" max="1.5" step="0.01" value="${v.gain}" style="flex:1;min-width:90px"><output>${Math.round(v.gain * 100)}%</output><button class="x">外す</button>`;
    const [num, rg, out, x] = [d.querySelector('input[type=number]'), d.querySelector('input[type=range]'), d.querySelector('output'), d.querySelector('.x')];
    num.oninput = () => { v.at = Math.max(0, +num.value || 0); dirty = true; };
    rg.oninput = () => { v.gain = +rg.value; out.textContent = Math.round(v.gain * 100) + '%'; };
    x.onclick = () => { st.voices.splice(i, 1); drawVoices(); dirty = true; };
    box.appendChild(d);
  });
}
$('voiceAdd').onclick = () => { const last = st.voices[st.voices.length - 1]; st.voices.push({ at: last ? +(last.at + 3).toFixed(1) : 1, gain: 1 }); drawVoices(); dirty = true; };

/* ---- 写真 ---- */
$('photo').onchange = async () => {
  const f = $('photo').files[0]; $('photo').value = ''; if (!f) return;
  const img = new Image(); img.src = URL.createObjectURL(f); await img.decode();
  photo = img; st.bg.kind = 'photo'; sync.forEach(s => s()); drawBackground(st.bg, photo, aspectOf()); dirty = true;
};

/* ---- 書き出し ---- */
let cancelled = false;
$('cancel').onclick = () => { cancelled = true; };
const fileBase = () => (st.text.name || 'tomarigi').replace(/[\\/:*?"<>|\s]+/g, '_');
// 書き出しの大きさで描く用意。draw(time) は文字まで重ねた絵（canvas）を返す。back() で下見の大きさに戻す
function openComp() {
  const [W, H] = ASPECTS[st.aspect], comp = document.createElement('canvas'), tc = document.createElement('canvas');
  comp.width = tc.width = W; comp.height = tc.height = H;
  const cg = comp.getContext('2d'), prevRatio = renderer.getPixelRatio(), prevW = gl.width, prevH = gl.height;
  renderer.setPixelRatio(1); renderer.setSize(W, H, false); drawBackground(st.bg, photo, W / H);
  drawText(tc.getContext('2d'), W, H);
  return { W, H, comp,
    draw: time => { drawAt(time, W, H); cg.drawImage(gl, 0, 0, W, H); cg.drawImage(tc, 0, 0); return comp; },
    back: () => { renderer.setPixelRatio(prevRatio); renderer.setSize(prevW / prevRatio, prevH / prevRatio, false); layout(); } };
}
// 出来たファイルの保存と共有（iPhone・iPad は共有から写真に入れられる）
function offer(blob, file) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file; a.textContent = file + ' を保存'; $('dl').appendChild(a);
  const fobj = new File([blob], file, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [fobj] })) { const b = document.createElement('button'); b.textContent = '共有'; b.onclick = () => navigator.share({ files: [fobj] }).catch(() => {}); $('dl').appendChild(b); }
}
// 今の場面を PNG に：下見に出ている姿勢のまま（素材を見ている間なら、その姿勢）
$('still').onclick = async () => {
  if (playing) stopPlay();
  $('dl').innerHTML = ''; $('still').disabled = $('export').disabled = true;
  let c = null;
  try {
    c = openComp(); c.draw(t);
    const blob = await new Promise(r => c.comp.toBlob(r, 'image/png'));
    if (!blob) throw new Error('画像を作れない');
    $('outSt').textContent = `PNG　${c.W}×${c.H}　${(blob.size / 1e6).toFixed(1)}MB`;
    offer(blob, `${fileBase()}_${t.toFixed(1)}s.png`);
  } catch (e) { console.error(e); $('outSt').textContent = '書き出せなかった：' + (e.message || e); }
  if (c) c.back();
  $('still').disabled = $('export').disabled = false;
};
$('export').onclick = async () => {
  if (playing) stopPlay(); stopPeek();
  const [W, H] = ASPECTS[st.aspect];
  const name = fileBase();
  $('dl').innerHTML = ''; cancelled = false;
  $('export').disabled = $('still').disabled = true; $('cancel').hidden = false; $('prog').hidden = false; $('prog').value = 0;
  const audio = await mixedAudio();
  const codecs = await pickCodecs(W, H, FPS);
  const { comp, draw, back } = openComp(), drawFrame = (i, time) => draw(time);
  let blob = null, kind = '';
  try {
    if (codecs.video) {
      kind = `H.264・${codecs.audio ? (codecs.audio.name === 'aac' ? 'AAC' : 'Opus') : '音なし'}`;
      $('outSt').textContent = `書き出し中（${kind}）`;
      blob = await encodeMp4({ W, H, fps: FPS, frames: Math.round(st.len * FPS), drawFrame, audio, codecs,
        onProgress: p => { $('prog').value = p; }, isCancelled: () => cancelled });
    } else {
      const type = pickRecorderType();
      if (!type) throw new Error('このブラウザでは動画を作れない');
      kind = type.startsWith('video/mp4') ? 'MP4（録画）' : 'WebM（録画）';
      $('outSt').textContent = `書き出し中（${kind}・実時間）`;
      blob = await recordRealtime(type, comp, drawFrame, audio);
    }
  } catch (e) { console.error(e); $('outSt').textContent = '書き出せなかった：' + (e.message || e); }
  back();
  $('export').disabled = $('still').disabled = false; $('cancel').hidden = true; $('prog').hidden = true;
  if (!blob) { if (cancelled) $('outSt').textContent = 'やめた'; return; }
  const ext = blob.type.includes('webm') ? 'webm' : 'mp4';
  $('outSt').textContent = `${kind}　${(blob.size / 1e6).toFixed(1)}MB` + (codecs.audio && codecs.audio.name === 'opus' ? '　音は Opus（SNS によっては受け付けない）' : '');
  offer(blob, `${name}.${ext}`);
  window.__lastExport = { size: blob.size, type: blob.type, kind };
};
// 録画：実時間で描きながら、絵と音を MediaRecorder に
async function recordRealtime(type, comp, drawFrame, audio) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 }); await ctx.resume();
  const dest = ctx.createMediaStreamDestination(), vs = comp.captureStream(FPS);
  const stream = new MediaStream([...vs.getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 10e6 }), parts = [];
  rec.ondataavailable = e => e.data.size && parts.push(e.data);
  const done = new Promise(r => rec.onstop = r);
  rec.start(250);
  const t0 = ctx.currentTime + .1;
  if (audio) { const s = ctx.createBufferSource(); s.buffer = audio; s.connect(dest); s.start(t0); }
  await new Promise(res => { const step = () => { if (cancelled) return res(); const tt = ctx.currentTime - t0; if (tt >= st.len) return res(); drawFrame(0, Math.max(0, tt)); $('prog').value = Math.max(0, tt) / st.len; requestAnimationFrame(step); }; step(); });
  rec.stop(); await done; ctx.close();
  return cancelled ? null : new Blob(parts, { type: type.split(';')[0] });
}

/* ---- 設定の保存と読み込み ---- */
$('saveSet').onclick = () => {
  const blob = new Blob([JSON.stringify(st, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `tomarigi_${(st.text.name || 'settei').replace(/[\\/:*?"<>|\s]+/g, '_')}.json`; a.click();
};
$('loadSet').onchange = async () => {
  const f = $('loadSet').files[0]; $('loadSet').value = ''; if (!f) return;
  try {
    const o = JSON.parse(await f.text());
    for (const k of ['bird', 'perch', 'bg', 'cam', 'text', 'eyes']) if (o[k]) Object.assign(st[k], o[k]);
    st.water = o.water ?? 1; if (o.perch) st.perch.water = o.perch.water ?? 1;   // （強さが無かった頃の設定は 100%）
    if (o.perch && !o.perch.look) st.perch.look = 'normal';   // （見た目の切り替えが無かった頃の設定）
    if (o.light && typeof o.light === 'object') Object.assign(st.light, { depth: 1, blur: 0, bounce: 0 }, o.light);   // （影の濃さなどが無かった頃の設定は、前の光のまま）
    for (const k of ['aspect', 'len', 'singPart', 'reverb', 'look']) if (o[k] != null) st[k] = o[k];
    $('l_color').value = st.light.color; $('l_shadow').value = st.light.shadow; $('l_bounceColor').value = st.light.bounceColor; applyLook(bird, st.look, renderer); lookTone(); if (o.pick) st.pick = o.pick; drawPicks();
    for (const k of ['parts', 'moves', 'voices']) if (Array.isArray(o[k])) st[k] = o[k];
    if (clips.length) fitParts(clips.map(c => ({ name: c.name, dur: c.duration })));
    $('tx_name').value = st.text.name; $('tx_credit').value = st.text.credit; $('tx_show').checked = st.text.show;
    if (st.perch.kind === 'branch') st.perch.kind = 'tree';   // (前のコードの枝は 12/21 に N の木と入れ替えた)
    $('bg_c1').value = st.bg.c1; $('bg_c2').value = st.bg.c2;
    sync.forEach(s => s()); fillClipLists(); drawParts(); drawMoves(); drawVoices(); drawEyes(); $('time').max = st.len;
    perchRows(st.perch.kind); rebuildPerch(); layout(); mixed = null;
  } catch (e) { $('outSt').textContent = '設定を読めなかった'; }
};

/* ---- 始め ---- */
treeReady.then(() => { if (st.perch.kind === 'tree') rebuildPerch(); });
rebuildPerch(); layout(); showTime(); fillClipLists(); drawParts(); drawMoves(); drawVoices(); drawEyes();
requestAnimationFrame(frame);
window.__tomarigi = { st, get t() { return t; }, set t(v) { t = v; dirty = true; }, birdRoot, focus, segments, poseAt, clips: () => clips, drawPicks };
