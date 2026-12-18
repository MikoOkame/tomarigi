// three の FBXLoader はキーの間を直線で補い、Maya の曲線（接線）を捨てる。羽ばたきのように大きく速く回る所で、翼が Maya と違う形になった
// （12/18、N の Bird_02_1217.fbx。羽結びの GLB と比べて最大 98° ずれた）。ここで FBX の曲線を接線ごと読み、毎フレームのキーに焼き直す。
// FBX（バイナリ）の中から、骨ごとの回転・位置の曲線（キーの時刻・値・接線）を読む
import { unzlibSync } from 'three/examples/jsm/libs/fflate.module.js';
import * as THREE from 'three';
export function parseFBX(ab){
  const dv = new DataView(ab), u8 = new Uint8Array(ab);
  const ver = dv.getUint32(23, true), big = ver >= 7500;
  let p = 27;
  const rd = () => { const v = big ? Number(dv.getBigUint64(p, true)) : dv.getUint32(p, true); p += big ? 8 : 4; return v; };
  function arr(type){
    const n = dv.getUint32(p, true), enc = dv.getUint32(p + 4, true), len = dv.getUint32(p + 8, true); p += 12;
    let b = u8.subarray(p, p + len); p += len;
    if(enc === 1) b = unzlibSync(b);
    const buf = b.slice().buffer;
    return type === 'f' ? new Float32Array(buf, 0, n) : type === 'd' ? new Float64Array(buf, 0, n) : type === 'l' ? new BigInt64Array(buf, 0, n) : type === 'i' ? new Int32Array(buf, 0, n) : new Uint8Array(buf, 0, n);
  }
  function node(){
    const end = rd(), np = rd(); rd(); const nl = u8[p++];
    if(end === 0) return null;
    const name = new TextDecoder().decode(u8.subarray(p, p + nl)); p += nl;
    const props = [];
    for(let i = 0; i < np; i++){
      const t = String.fromCharCode(u8[p++]);
      if(t === 'Y'){ props.push(dv.getInt16(p, true)); p += 2; }
      else if(t === 'C'){ props.push(!!u8[p++]); }
      else if(t === 'I'){ props.push(dv.getInt32(p, true)); p += 4; }
      else if(t === 'F'){ props.push(dv.getFloat32(p, true)); p += 4; }
      else if(t === 'D'){ props.push(dv.getFloat64(p, true)); p += 8; }
      else if(t === 'L'){ props.push(dv.getBigInt64(p, true)); p += 8; }
      else if(t === 'S' || t === 'R'){ const l = dv.getUint32(p, true); p += 4; const s = u8.subarray(p, p + l); p += l; props.push(t === 'S' ? new TextDecoder().decode(s) : s); }
      else props.push(arr(t));
    }
    const kids = [];
    while(p < end){ const k = node(); if(!k) break; kids.push(k); }
    p = end;
    return { name, props, kids };
  }
  const top = []; while(p < u8.length - 160){ const n = node(); if(!n) break; top.push(n); }
  return top;
}
const TICK = 46186158000;
const child = (n, nm) => n.kids.find(k => k.name === nm);
// 骨の名前 → { R: {x,y,z 曲線}, T: {...}, pre:[deg], post:[deg], order }
export function readCurves(ab){
  const top = parseFBX(ab);
  const O = top.find(n => n.name === 'Objects'), C = top.find(n => n.name === 'Connections');
  const byId = new Map();
  for(const o of O.kids) byId.set(o.props[0], o);
  const models = new Map(), curves = new Map(), cnodes = new Map();
  for(const o of O.kids){
    if(o.name === 'Model'){ const nm = String(o.props[1]).split('\u0000')[0].replace(/^Model::/, ''); const P = {}; const p70 = child(o, 'Properties70');
      if(p70) for(const q of p70.kids){ P[q.props[0]] = q.props.slice(4); }
      models.set(o.props[0], { name: nm, P }); }
    else if(o.name === 'AnimationCurve'){
      const g = nm => child(o, nm) && child(o, nm).props[0];
      curves.set(o.props[0], { t: Array.from(g('KeyTime'), v => Number(v) / TICK), v: Array.from(g('KeyValueFloat')), flags: g('KeyAttrFlags'), data: g('KeyAttrDataFloat'), ref: g('KeyAttrRefCount'), def: o });
    }
    else if(o.name === 'AnimationCurveNode') cnodes.set(o.props[0], { name: String(o.props[1]).split('\u0000')[0], curves: {} });
  }
  const out = {};
  for(const c of C.kids){
    const [type, from, to, prop] = c.props;
    if(type !== 'OP') continue;
    if(curves.has(from) && cnodes.has(to)) cnodes.get(to).curves[String(prop).replace('d|', '')] = curves.get(from);
  }
  for(const c of C.kids){
    const [type, from, to, prop] = c.props;
    if(type !== 'OP' || !cnodes.has(from) || !models.has(to)) continue;
    const m = models.get(to), e = out[m.name] = out[m.name] || { pre: m.P.PreRotation, post: m.P.PostRotation, order: m.P.RotationOrder ? m.P.RotationOrder[0] : 0, lcl: { R: m.P['Lcl Rotation'], T: m.P['Lcl Translation'] } };
    if(prop === 'Lcl Rotation') e.R = cnodes.get(from).curves;
    if(prop === 'Lcl Translation') e.T = cnodes.get(from).curves;
  }
  return out;
}
// 曲線の値（Maya の補い方：一定・直線・三次。三次は右の傾きと次の左の傾き、重みは既定の 1/3 として扱う）
export function evalCurve(c, t){
  const T = c.t, V = c.v, n = T.length;
  if(t <= T[0]) return V[0];
  if(t >= T[n - 1]) return V[n - 1];
  let i = 0, lo = 0, hi = n - 1; while(hi - lo > 1){ const m = (lo + hi) >> 1; if(T[m] <= t) lo = m; else hi = m; } i = lo;
  // このキーの属性の組
  let a = 0, acc = 0; for(; a < c.ref.length; a++){ acc += c.ref[a]; if(i < acc) break; }
  const fl = c.flags[a], d = c.data, t0 = T[i], t1 = T[i + 1], v0 = V[i], v1 = V[i + 1], dt = t1 - t0, s = (t - t0) / dt;
  if(fl & 0x2) return v0;                        // 一定
  if(fl & 0x4) return v0 + (v1 - v0) * s;         // 直線
  const m0 = d[a * 4], m1 = d[a * 4 + 1];         // 右の傾き・次の左の傾き（値/秒）
  const h00 = 2*s*s*s - 3*s*s + 1, h10 = s*s*s - 2*s*s + s, h01 = -2*s*s*s + 3*s*s, h11 = s*s*s - s*s;
  return h00*v0 + h10*dt*m0 + h01*v1 + h11*dt*m1;
}


// FBXLoader が作った動き（clips）を、FBX の曲線から fps ごとに焼き直す。回転は FBXLoader と同じ合わせ方（前回転を左から、後回転の逆を右から。
// 回転の順の番号は FBXLoader と同じ対応）。曲線の無い骨・読めない FBX はそのまま
const ORD = ['ZYX', 'YZX', 'XZY', 'ZXY', 'YXZ', 'XYZ'], D = Math.PI / 180;
export function bakeClips(ab, clips, fps = 30){
  if(new TextDecoder().decode(new Uint8Array(ab, 0, 18)) !== 'Kaydara FBX Binary') return 0;   // 文字の FBX は読まない（そのまま）
  let cv; try { cv = readCurves(ab); } catch (e) { console.warn('FBX の曲線を読めなかった', e); return 0; }
  let n = 0;
  for(const clip of clips){
    const dur = clip.duration, N = Math.max(2, Math.round(dur * fps) + 1);
    clip.tracks = clip.tracks.map(tr => {
      const m = tr.name.match(/^(.*)\.(quaternion|position)$/); if(!m) return tr;
      const e = cv[m[1]]; if(!e) return tr;
      const t0 = tr.times[0], times = new Float32Array(N), vals = new Float32Array(N * (m[2] === 'quaternion' ? 4 : 3));
      const val = (c, ax, t, d) => c && c[ax] ? evalCurve(c[ax], t) : d;
      if(m[2] === 'quaternion'){
        if(!e.R) return tr;
        const ord = ORD[e.order] || 'ZYX', l = e.lcl.R || [0, 0, 0];
        const pre = e.pre ? new THREE.Quaternion().setFromEuler(new THREE.Euler(e.pre[0] * D, e.pre[1] * D, e.pre[2] * D, ord)) : null;
        const post = e.post ? new THREE.Quaternion().setFromEuler(new THREE.Euler(e.post[0] * D, e.post[1] * D, e.post[2] * D, ord)).invert() : null;
        const q = new THREE.Quaternion(), eu = new THREE.Euler(), prev = new THREE.Quaternion();
        for(let i = 0; i < N; i++){
          const t = t0 + i / fps; times[i] = t;
          eu.set(val(e.R, 'X', t, l[0]) * D, val(e.R, 'Y', t, l[1]) * D, val(e.R, 'Z', t, l[2]) * D, ord);
          q.setFromEuler(eu); if(pre) q.premultiply(pre); if(post) q.multiply(post);
          if(i && prev.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);     // 隣のコマと同じ側に（補う時に遠回りしない）
          prev.copy(q); q.toArray(vals, i * 4);
        }
        n++; return new THREE.QuaternionKeyframeTrack(tr.name, times, vals);
      }
      if(!e.T) return tr;
      const l = e.lcl.T || [0, 0, 0];
      for(let i = 0; i < N; i++){ const t = t0 + i / fps; times[i] = t; vals[i * 3] = val(e.T, 'X', t, l[0]); vals[i * 3 + 1] = val(e.T, 'Y', t, l[1]); vals[i * 3 + 2] = val(e.T, 'Z', t, l[2]); }
      n++; return new THREE.VectorKeyframeTrack(tr.name, times, vals);
    });
  }
  return n;
}
