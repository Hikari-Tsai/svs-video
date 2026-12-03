// Find where a backing track (karaoke / off-vocal) sits relative to the project timeline.
//
// 1. Coarse: slide the melody's pitch classes (from the .ustx notes) over the backing's chroma
//    (pitch-class energy) and keep the lag where the harmony agrees best with the melody.
// 2. Fine: around that lag, line the project's beat grid up with the backing's drum hits
//    (onsets), which pins it down to a few milliseconds.
//
// Returns { lag, ... } where lag means: backing time = project time + lag. A positive lag means the
// song starts later in the backing file than in the project (skip that much of the backing); a
// negative lag means the backing has to be delayed.
import { execFileSync } from "node:child_process";

const SR = 11025;
const HOP = 0.1; // chroma frame step (s)
const N = 4096; // chroma window (~0.37 s)
const OHOP = 55; // onset hop in samples (~5 ms)

function decode(file) {
  const buf = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-ac", "1", "-ar", String(SR), "-f", "f32le", "pipe:1"], {
    maxBuffer: 2 ** 31,
  });
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const h = len >> 1;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < h; k++) {
        const c = Math.cos(ang * k);
        const s = Math.sin(ang * k);
        const a = i + k;
        const b = a + h;
        const vr = re[b] * c - im[b] * s;
        const vi = re[b] * s + im[b] * c;
        re[b] = re[a] - vr;
        im[b] = im[a] - vi;
        re[a] += vr;
        im[a] += vi;
      }
  }
}

/** Unit-length 12-bin chroma per HOP, frame k centred at k*HOP seconds. */
function chroma(x) {
  const nf = Math.floor(x.length / (SR * HOP));
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const pc = new Int8Array(N / 2).fill(-1);
  for (let b = 1; b < N / 2; b++) {
    const f = (b * SR) / N;
    if (f >= 80 && f <= 2000) pc[b] = (((Math.round(69 + 12 * Math.log2(f / 440)) % 12) + 12) % 12);
  }
  const out = new Array(nf);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let k = 0; k < nf; k++) {
    const s = Math.round(k * SR * HOP) - N / 2;
    for (let i = 0; i < N; i++) {
      const j = s + i;
      re[i] = j >= 0 && j < x.length ? x[j] * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    const c = new Float64Array(12);
    for (let b = 1; b < N / 2; b++) if (pc[b] >= 0) c[pc[b]] += Math.hypot(re[b], im[b]);
    const m = Math.hypot(...c);
    out[k] = m > 1e-6 ? c.map((v) => v / m) : null;
  }
  return out;
}

/** Transient strength per OHOP samples: `hi` = rise in high-frequency energy, `lo` = rise below ~150 Hz (kick). */
function onsets(x) {
  const n = Math.floor(x.length / OHOP);
  const eh = new Float64Array(n);
  const el = new Float64Array(n);
  const al = Math.exp((-2 * Math.PI * 150) / SR);
  let y = 0;
  for (let k = 0; k < n; k++) {
    let b = 0;
    let l = 0;
    for (let i = k * OHOP; i < (k + 1) * OHOP; i++) {
      if (i > 0) {
        const d = x[i] - x[i - 1];
        b += d * d;
      }
      y = al * y + (1 - al) * x[i];
      l += y * y;
    }
    eh[k] = Math.log(1e-9 + b);
    el[k] = Math.log(1e-9 + l);
  }
  const hi = new Float64Array(n);
  const lo = new Float64Array(n);
  for (let k = 2; k < n; k++) {
    hi[k] = Math.max(0, eh[k] - eh[k - 2]);
    lo[k] = Math.max(0, el[k] - el[k - 2]);
  }
  return { hi, lo };
}

/**
 * @param {string} file backing audio
 * @param {{notes: {t0:number,t1:number,tone:number}[], beats: number[], downbeats: number[], minLag?: number, maxLag?: number}} opts
 */
export function alignBacking(file, { notes, beats = [], downbeats = [], minLag = -30, maxLag = 60 }) {
  const x = decode(file);
  const dur = x.length / SR;
  const C = chroma(x);

  // Melody pitch classes per frame.
  const end = Math.max(0, ...notes.map((n) => n.t1));
  const M = [];
  for (let k = 0; k * HOP < end; k++) M.push(null);
  for (const n of notes)
    for (let k = Math.ceil(n.t0 / HOP); k < M.length && k * HOP < n.t1; k++) {
      const m = M[k] || (M[k] = []);
      const p = (((Math.round(n.tone) % 12) + 12) % 12);
      if (!m.includes(p)) m.push(p);
    }
  const sung = [];
  M.forEach((m, k) => m && sung.push(k));
  if (sung.length < 50) return { lag: 0, ok: false, reason: "too few notes to match" };

  // Coarse search over whole frames.
  const lo = Math.round(Math.max(minLag, -end) / HOP);
  const hi = Math.round(Math.min(maxLag, dur) / HOP);
  const scores = [];
  for (let l = lo; l <= hi; l++) {
    let s = 0;
    let c = 0;
    for (const k of sung) {
      const v = C[k + l];
      if (!v) continue;
      let d = 0;
      for (const p of M[k]) d += v[p];
      s += d / Math.sqrt(M[k].length);
      c++;
    }
    // Lags that leave most of the singing without backing don't count.
    scores.push(c >= sung.length * 0.6 ? s / c : NaN);
  }
  const valid = scores.filter((v) => !isNaN(v));
  if (valid.length < 10) return { lag: 0, ok: false, reason: "backing too short to match" };
  let bi = 0;
  scores.forEach((v, i) => !isNaN(v) && (isNaN(scores[bi]) || v > scores[bi]) && (bi = i));
  const coarse = (lo + bi) * HOP;
  const best = scores[bi];
  const sorted = valid.slice().sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];
  const mad = sorted.map((v) => Math.abs(v - median)).sort((a, b) => a - b)[sorted.length >> 1] || 1e-9;
  // Best score away from the winning peak (repeated choruses give look-alike peaks).
  let second = -Infinity;
  scores.forEach((v, i) => !isNaN(v) && Math.abs(i - bi) * HOP > 1.5 && (second = Math.max(second, v)));
  const prominence = (best - median) / mad; // robust z-score of the peak
  const margin = (best - median) / Math.max(1e-9, second - median); // >1: peak beats every other region

  // Fine: the pitch match is only good to a few tenths of a second (a harmony line can be off by a
  // beat), so look at every beat-locked lag within ~0.6 bar of it and take the one where the kick drum
  // lands on the downbeats.
  let lag = coarse;
  let beatGain = 0;
  let downGain = 0;
  if (beats.length >= 16) {
    const { hi: o, lo: kick } = onsets(x);
    const at = (arr, t) => {
      const k = Math.round((t * SR) / OHOP);
      return k >= 1 && k < arr.length - 1 ? Math.max(arr[k - 1], arr[k], arr[k + 1]) : 0;
    };
    const avg = (arr, ts, L) => {
      let s = 0;
      for (const t of ts) s += at(arr, t + L);
      return s / ts.length;
    };
    const gaps = [];
    for (let i = 1; i < downbeats.length; i++) gaps.push(downbeats[i] - downbeats[i - 1]);
    gaps.sort((a, b) => a - b);
    const bar = gaps.length ? gaps[gaps.length >> 1] : 2;
    const W = Math.min(1.2, 0.6 * bar);
    const step = OHOP / SR;
    const Ls = [];
    const vs = [];
    for (let L = coarse - W; L <= coarse + W + 1e-9; L += step) {
      Ls.push(L);
      vs.push(avg(o, beats, L));
    }
    const top = Math.max(...vs);
    const mean = vs.reduce((a, b) => a + b, 0) / vs.length;
    // Only trust the beat grid if its peaks clearly stand out (the arrangement may be rubato or beatless).
    beatGain = top / Math.max(1e-9, mean);
    if (beatGain >= 1.5) {
      const peaks = [];
      for (let i = 1; i < vs.length - 1; i++)
        if (vs[i] >= vs[i - 1] && vs[i] >= vs[i + 1] && vs[i] >= 0.85 * top && !peaks.some((p) => Math.abs(Ls[p] - Ls[i]) < 0.05)) peaks.push(i);
      const ranked = peaks
        .map((i) => ({ L: Ls[i], d: downbeats.length >= 8 ? avg(kick, downbeats, Ls[i]) : 0 }))
        .sort((a, b) => b.d - a.d);
      if (ranked.length > 1 && ranked[0].d >= 1.1 * ranked[1].d) {
        lag = ranked[0].L;
        downGain = ranked[0].d / ranked[1].d;
      } else {
        // Downbeats don't decide it: take the beat-locked lag nearest the pitch match.
        lag = ranked.length ? ranked.reduce((a, b) => (Math.abs(b.L - coarse) < Math.abs(a.L - coarse) ? b : a)).L : coarse;
      }
    }
  }

  // Confidence. Measured: the right backing gives a beat gain of ~4.8, another song's backing ~1.1.
  // Pitch matching alone is weaker (repeated sections look alike), so without a clear beat lock it
  // has to be very decisive. A best match at the edge of the search range is never trusted.
  let firstValid = scores.findIndex((v) => !isNaN(v));
  let lastValid = scores.length - 1;
  while (lastValid > 0 && isNaN(scores[lastValid])) lastValid--;
  const atEdge = bi <= firstValid + 2 || bi >= lastValid - 2;
  const ok = !atEdge && (beatGain >= 2 || (prominence >= 8 && margin >= 1.5));
  return {
    lag: Math.round(lag * 1000) / 1000,
    coarse: Math.round(coarse * 100) / 100,
    ok,
    prominence: Math.round(prominence * 10) / 10,
    margin: Math.round(margin * 100) / 100,
    beatGain: Math.round(beatGain * 100) / 100,
    downGain: Math.round(downGain * 100) / 100,
  };
}
