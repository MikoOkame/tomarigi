// MP4 の書き出し：1 コマずつ描いて WebCodecs で H.264 に、音は先に全部作って AAC（作れなければ Opus）に。mp4-muxer で 1 本に。
// どちらも作れないブラウザでは、画面の録画（MediaRecorder）に切り替える（main.js）
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

const VIDEO_CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.640033', 'avc1.42e028'];

export async function pickCodecs(W, H, fps) {
  const out = { video: null, audio: null, webcodecs: typeof VideoEncoder !== 'undefined' };
  if (!out.webcodecs) return out;
  for (const codec of VIDEO_CODECS) {
    try {
      const r = await VideoEncoder.isConfigSupported({ codec, width: W, height: H, bitrate: 10e6, framerate: fps });
      if (r.supported) { out.video = codec; break; }
    } catch (e) { /* 次を試す */ }
  }
  if (typeof AudioEncoder !== 'undefined') {
    for (const [codec, name] of [['mp4a.40.2', 'aac'], ['opus', 'opus']]) {
      try {
        const r = await AudioEncoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 });
        if (r.supported) { out.audio = { codec, name }; break; }
      } catch (e) { /* 次を試す */ }
    }
  }
  return out;
}

// drawFrame(i, t) は、その時刻を描いた canvas（2D）を返す。audio は AudioBuffer（48kHz・2ch）か null
export async function encodeMp4({ W, H, fps, frames, drawFrame, audio, codecs, onProgress, isCancelled }) {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width: W, height: H, frameRate: fps },
    audio: audio && codecs.audio ? { codec: codecs.audio.name, numberOfChannels: 2, sampleRate: 48000 } : undefined,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });
  let err = null;
  const venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => { err = e; } });
  venc.configure({ codec: codecs.video, width: W, height: H, bitrate: Math.round(W * H * fps * .18), framerate: fps, avc: { format: 'avc' } });

  // 音：先に全部
  if (audio && codecs.audio) {
    const aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => { err = e; } });
    aenc.configure({ codec: codecs.audio.codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 });
    const L = audio.getChannelData(0), R = audio.numberOfChannels > 1 ? audio.getChannelData(1) : L, n = audio.length, step = 1024;
    for (let s = 0; s < n; s += step) {
      const k = Math.min(step, n - s), data = new Float32Array(k * 2);
      data.set(L.subarray(s, s + k), 0); data.set(R.subarray(s, s + k), k);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: k, numberOfChannels: 2, timestamp: Math.round(s / 48000 * 1e6), data });
      aenc.encode(ad); ad.close();
    }
    await aenc.flush(); aenc.close();
  }
  // 映像：1 コマずつ
  const dur = Math.round(1e6 / fps);
  for (let i = 0; i < frames; i++) {
    if (err) throw err;
    if (isCancelled && isCancelled()) { venc.close(); return null; }
    const cv = drawFrame(i, i / fps);
    const vf = new VideoFrame(cv, { timestamp: i * dur, duration: dur });
    venc.encode(vf, { keyFrame: i % (fps * 2) === 0 }); vf.close();
    while (venc.encodeQueueSize > 4) await new Promise(r => setTimeout(r, 0));
    if (onProgress && (i % 3 === 0 || i === frames - 1)) { onProgress((i + 1) / frames); await new Promise(r => setTimeout(r, 0)); }
  }
  await venc.flush(); venc.close();
  if (err) throw err;
  muxer.finalize();
  return new Blob([target.buffer], { type: 'video/mp4' });
}

// 画面の録画で書き出す（WebCodecs が無い時）：実時間で再生しながら。playFrom(t) と stop は main.js
export function pickRecorderType() {
  const types = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
  if (typeof MediaRecorder === 'undefined') return null;
  return types.find(t => MediaRecorder.isTypeSupported(t)) || null;
}
