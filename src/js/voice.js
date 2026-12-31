// 鳥の声：torinokoe（鳥の声ツール）の JSON を音にする。torinokoe の build() と同じ計算（線ごとに発振器 1 本、線どおりの音程、
// 声ごとの波形・エンベロープ・濁り・サブハーモニクス）。torinokoe の残響は入れない（この道具の「響き」を使う）。torinokoe 側を変えたら合わせる。

const ss = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

function mkVoice() {
  return { wv: 'sine', hb: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], hm: 20, E: { at: 6, dc: 80, su: 100, rl: 30 }, vol: 100, mute: false,
    ru: 0, rr: 180, ji: 0, nz: 0, db: 0, sh: 0 };
}
function fill(t, q) {
  if (q.wv) t.wv = q.wv;
  if (Array.isArray(q.hb)) t.hb = q.hb;
  if (isFinite(q.hm)) t.hm = +q.hm;
  const E = q.E || q.env; if (E) Object.assign(t.E, E);
  if (isFinite(q.vol)) t.vol = +q.vol;
  t.mute = !!q.mute;
  for (const k of ['ru', 'rr', 'ji', 'nz', 'db', 'sh']) if (isFinite(q[k])) t[k] = +q[k];
}
function coef(o) {
  const re = new Float32Array(32), im = new Float32Array(32);
  if (o.wv === 'custom') { for (let n = 1; n <= 16; n++) im[n] = o.hb[n - 1]; return { re, im }; }
  const h = o.hm / 100 * .8, w = o.wv;
  for (let n = 1; n < 32; n++) {
    if (w === 'sine') im[n] = n === 1 ? 1 : 0;
    else if (w === 'tri') im[n] = n % 2 ? (((n - 1) / 2) % 2 ? -1 : 1) / (n * n) : 0;
    else if (w === 'square') im[n] = n % 2 ? 1 / n : 0;
    else if (w === 'saw') im[n] = 1 / n;
    else re[n] = Math.sin(n * Math.PI * .25) / n;
  }
  im[2] += h; im[3] += h * .5; im[4] += h * .25;
  return { re, im };
}
// 線の点を通る音程の曲線（音程の対数の上で、行き過ぎない曲線）
function curve(p, t0, dur) {
  const n = Math.max(8, Math.ceil(dur * 2000)), o = new Float32Array(n), m = p.length;
  if (m === 1) { o.fill(p[0][1]); return o; }
  const x = p.map(q => q[0]), y = p.map(q => Math.log(q[1])), d = [], k = new Array(m).fill(0);
  for (let i = 0; i < m - 1; i++) d[i] = (y[i + 1] - y[i]) / Math.max(1e-6, x[i + 1] - x[i]);
  k[0] = d[0]; k[m - 1] = d[m - 2];
  for (let i = 1; i < m - 1; i++) k[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < m - 1; i++) {
    if (d[i] === 0) { k[i] = k[i + 1] = 0; continue; }
    const a = k[i] / d[i], b = k[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const c = 3 / Math.sqrt(h); k[i] = c * a * d[i]; k[i + 1] = c * b * d[i]; }
  }
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + dur * i / (n - 1);
    while (j < m - 2 && x[j + 1] < t) j++;
    const h = x[j + 1] - x[j], u = h > 0 ? Math.min(1, Math.max(0, (t - x[j]) / h)) : 0, u2 = u * u, u3 = u2 * u;
    o[i] = Math.exp((2 * u3 - 3 * u2 + 1) * y[j] + (u3 - 2 * u2 + u) * h * k[j] + (-2 * u3 + 3 * u2) * y[j + 1] + (u3 - u2) * h * k[j + 1]);
  }
  return o;
}
// 音程の不規則な震え（セント）。torinokoe の jit() と同じ
function jit(dur, amt, seed) {
  const n = Math.max(16, Math.ceil(dur * 1000)), o = new Float32Array(n);
  let v = 0, w = 0, q = seed * 9301 + 49297;
  const r = () => { q = (q * 16807) % 2147483647; return q / 2147483647 * 2 - 1; };
  for (let i = 0; i < n; i++) { w += (r() - w) * .25; v += (w - v) * .25; o[i] = v * amt * 2.2; }
  return o;
}
function noiseBuf(oc) {
  const n = oc.sampleRate * 2, b = oc.createBuffer(1, n, oc.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

// torinokoe の JSON（文字列か物）→ AudioBuffer（1 チャンネル、最大 .89 に揃える）
export async function renderVoiceJson(src, sr = 48000) {
  const o = typeof src === 'string' ? JSON.parse(src) : src;
  if (!o || !Array.isArray(o.strokes)) throw new Error('torinokoe の形ではない');
  const voices = [mkVoice(), mkVoice(), mkVoice(), mkVoice()];
  if (Array.isArray(o.voices) && o.voices.length) o.voices.slice(0, 4).forEach((q, i) => fill(voices[i], q || {}));
  else fill(voices[0], { wv: o.wave, hb: o.hb, hm: o.par && o.par.hm, env: o.env });
  const strokes = o.strokes.filter(s => s.p && s.p.length && !voices[s.v || 0].mute);
  if (!strokes.length) throw new Error('線が無い');
  const start = Math.min(...strokes.map(s => s.p[0][0]));
  const end = Math.max(...strokes.map(s => s.p[s.p.length - 1][0])) + .06 - start;
  const oc = new OfflineAudioContext(1, Math.ceil(end * sr), sr), bus = oc.createGain(), pws = {};
  bus.connect(oc.destination);
  const pwOf = i => pws[i] || (pws[i] = (c => oc.createPeriodicWave(c.re, c.im))(coef(voices[i])));
  for (const s of strokes) {
    const vn = s.v || 0, vo = voices[vn], Ev = vo.E, t0 = s.p[0][0] - start, dur = Math.max(.02, s.p[s.p.length - 1][0] - s.p[0][0]);
    const a = Math.min(Ev.at / 1000, dur / 2), r = Math.min(Ev.rl / 1000, dur - a), dcy = Math.max(.005, Ev.dc / 1000), sus = Ev.su / 100, te = dur - r;
    const lv = t => t < a ? ss(t / a) : t < a + dcy ? 1 + (sus - 1) * ss((t - a) / dcy) : sus;
    const nE = Math.max(16, Math.ceil(dur * 8000)), ga = new Float32Array(nE), lt = lv(te), pk = .5 * vo.vol / 100;
    for (let i = 0; i < nE; i++) { const t = dur * i / (nE - 1); ga[i] = pk * (t > te ? lt * (1 - ss((t - te) / Math.max(1e-4, r))) : lv(t)); }
    const osc = oc.createOscillator(), g = oc.createGain(), fc = curve(s.p, s.p[0][0], dur);
    osc.setPeriodicWave(pwOf(vn)); osc.frequency.setValueCurveAtTime(fc, t0, dur);
    g.gain.value = 0; g.gain.setValueCurveAtTime(ga, t0, dur);
    const ru = (vo.ru || 0) / 100, ji = vo.ji || 0, nz = (vo.nz || 0) / 100, db = vo.db || 0;
    // サブハーモニクス（torinokoe の Sub、12/31）：振動を一回ごとに強・弱と揺らす。速さは線の音程のちょうど半分（同じ曲線・同じ震え）。0 なら何も挟まない
    const sm = (vo.sh || 0) / 50, sub = (x, det) => {
      if (!(sm > 0)) return x;
      const h = oc.createOscillator(), hg = oc.createGain(), am = oc.createGain(), k = 1 / Math.sqrt(1 + sm * sm / 2);
      h.frequency.setValueCurveAtTime(fc.map(f => f / 2), t0, dur); if (det) h.detune.setValueCurveAtTime(det, t0, dur);
      am.gain.value = k; hg.gain.value = sm * k;
      h.connect(hg).connect(am.gain); x.connect(am); h.start(t0); h.stop(t0 + dur + .01);
      return am;
    };
    const j1 = ji > 0 ? jit(dur, ji, 1) : null;
    if (j1) osc.detune.setValueCurveAtTime(j1, t0, dur);
    if (db > 0) {
      const o2 = oc.createOscillator(), h = oc.createGain();
      o2.setPeriodicWave(pwOf(vn)); o2.frequency.setValueCurveAtTime(fc, t0, dur);
      const j2 = jit(dur, ji, 2).map(x => x + db); o2.detune.setValueCurveAtTime(j2, t0, dur);
      h.gain.value = .5; sub(o2, j2).connect(h).connect(g); o2.start(t0); o2.stop(t0 + dur + .01);
    }
    let out = g;
    if (ru > 0) {
      const am = oc.createGain(), lf = oc.createOscillator(), lg = oc.createGain();
      am.gain.value = 1 - ru / 2; lf.frequency.value = vo.rr || 180; lg.gain.value = ru / 2;
      lf.connect(lg).connect(am.gain); g.connect(am); out = am; lf.start(t0); lf.stop(t0 + dur + .01);
    }
    out.connect(bus);
    if (db > 0) { const h = oc.createGain(); h.gain.value = .5; sub(osc, j1).connect(h).connect(g); } else sub(osc, j1).connect(g);
    osc.start(t0); osc.stop(t0 + dur + .01);
    if (nz > 0) {
      const n = oc.createBufferSource(), bp = oc.createBiquadFilter(), ng = oc.createGain();
      n.buffer = noiseBuf(oc); n.loop = true;
      bp.type = 'bandpass'; bp.Q.value = 4; bp.frequency.setValueCurveAtTime(fc, t0, dur);
      ng.gain.value = 0; ng.gain.setValueCurveAtTime(ga.map(x => x * nz * 4), t0, dur);
      n.connect(bp).connect(ng).connect(bus); n.start(t0, Math.random() * 1.5); n.stop(t0 + dur + .01);
    }
  }
  const b = await oc.startRendering(), d = b.getChannelData(0);
  let m = 0; for (const x of d) m = Math.max(m, Math.abs(x));
  if (m > 0) for (let i = 0; i < d.length; i++) d[i] *= .89 / m;
  return b;
}

// 音のファイル（WAV・m4a・mp3 など）→ AudioBuffer
export async function decodeAudioFile(arrayBuffer, sr = 48000) {
  const oc = new OfflineAudioContext(1, 1, sr);
  return await oc.decodeAudioData(arrayBuffer);
}

// 響き：短い残響の素（減衰するノイズ、ステレオ）
export function makeImpulse(ctx, sec = 1.6) {
  const sr = ctx.sampleRate, n = Math.ceil(sec * sr), b = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c); let z = 0;
    for (let i = 0; i < n; i++) { z += .55 * ((Math.random() * 2 - 1) - z); d[i] = z * Math.pow(1 - i / n, 2.4) * Math.min(1, i / (sr * .006)); }
  }
  return b;
}

// 置いた声をまとめて一本の音にする（書き出しと同じ）：placements = [{at, gain}]、length 秒、reverb 0..1
export async function mixVoices(voiceBuf, placements, length, reverb = .15, sr = 48000) {
  const oc = new OfflineAudioContext(2, Math.max(1, Math.ceil(length * sr)), sr);
  // 全体の音量：一羽 100% で山が -4dB ほど（AAC・Opus にしたとき山が割れない余り）。終わりの 0.3 秒で絞る（途中で切れてもブツッといわない）
  const dry = oc.createGain(), wet = oc.createGain(), cv = oc.createConvolver(), master = oc.createGain();
  dry.gain.value = 1; wet.gain.value = reverb * .9; cv.buffer = makeImpulse(oc);
  master.gain.setValueAtTime(.7, 0); master.gain.setValueAtTime(.7, Math.max(0, length - .3)); master.gain.linearRampToValueAtTime(0, length);
  dry.connect(master); cv.connect(wet).connect(master); master.connect(oc.destination);
  if (voiceBuf) for (const pl of placements) {
    if (pl.at >= length) continue;
    const s = oc.createBufferSource(), g = oc.createGain();
    s.buffer = voiceBuf; g.gain.value = pl.gain ?? 1;
    s.connect(g); g.connect(dry); g.connect(cv); s.start(Math.max(0, pl.at));
  }
  const b = await oc.startRendering();
  let m = 0; for (let c = 0; c < 2; c++) for (const x of b.getChannelData(c)) m = Math.max(m, Math.abs(x));
  if (m > .85) for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= .85 / m; }
  return b;
}
