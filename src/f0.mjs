// F0 (sung pitch line) for the lyric track, either measured from the exported vocal WAV or
// rebuilt from the .ustx pitch points + vibrato + pitd curve. Both return
// { step, tones: Float64Array } where tones[k] is the pitch at k*step seconds in MIDI semitones
// (69 = A4, fractional) or NaN when unvoiced.
import { execFileSync } from "node:child_process";

const STEP = 0.01;

/* ---------------- from audio ---------------- */

function decodeMono(file, sr) {
  const buf = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-ac", "1", "-ar", String(sr), "-f", "f32le", "pipe:1"], {
    maxBuffer: 1 << 30,
  });
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

/** Expected tone at each frame from the notes (nearest note within 80 ms), or null. */
function expectedTones(notes, n, step) {
  const out = new Array(n).fill(null);
  const sorted = notes.slice().sort((a, b) => a.t0 - b.t0);
  for (const nt of sorted) {
    const k0 = Math.max(0, Math.floor((nt.t0 - 0.08) / step));
    const k1 = Math.min(n - 1, Math.ceil((nt.t1 + 0.08) / step));
    for (let k = k0; k <= k1; k++) {
      const t = k * step;
      const inside = t >= nt.t0 && t < nt.t1;
      if (inside || out[k] == null) out[k] = nt.tone;
    }
  }
  return out;
}

/**
 * Note-guided McLeod (NSDF) pitch tracker: for each 10 ms frame, search only lags within
 * ±8 semitones of the note being sung, which rules out octave errors.
 */
export function f0FromAudio(file, notes, { sr = 16000 } = {}) {
  const x = decodeMono(file, sr);
  const dur = x.length / sr;
  const n = Math.floor(dur / STEP);
  const W = 768;
  const exp = expectedTones(notes, n, STEP);
  // prefix sums of squares for O(1) energy terms
  const sq = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) sq[i + 1] = sq[i] + x[i] * x[i];
  let peak = 0;
  for (let i = 0; i < x.length; i += 64) peak = Math.max(peak, Math.abs(x[i]));
  const rmsFloor = Math.max(0.004, peak * 0.03);

  const raw = new Float64Array(n).fill(NaN);
  for (let k = 0; k < n; k++) {
    const tone = exp[k];
    if (tone == null) continue;
    const s = Math.round(k * STEP * sr - W / 2);
    const fHi = 440 * 2 ** ((tone + 8 - 69) / 12);
    const fLo = 440 * 2 ** ((tone - 8 - 69) / 12);
    const tmin = Math.max(2, Math.floor(sr / fHi) - 1);
    const tmax = Math.ceil(sr / fLo) + 1;
    if (s < 0 || s + W + tmax >= x.length) continue;
    const e = sq[s + W] - sq[s];
    if (Math.sqrt(e / W) < rmsFloor) continue;
    let best = -1;
    let bestTau = 0;
    const nsdf = new Float64Array(tmax + 2);
    for (let tau = tmin - 1; tau <= tmax + 1; tau++) {
      let r = 0;
      for (let j = 0; j < W; j++) r += x[s + j] * x[s + j + tau];
      const m = e + (sq[s + tau + W] - sq[s + tau]);
      const v = m > 0 ? (2 * r) / m : 0;
      nsdf[tau] = v;
      if (tau >= tmin && tau <= tmax && v > best) {
        best = v;
        bestTau = tau;
      }
    }
    if (best < 0.72) continue;
    // parabolic refinement
    const a = nsdf[bestTau - 1];
    const b = nsdf[bestTau];
    const c = nsdf[bestTau + 1];
    const den = a - 2 * b + c;
    const tau = den !== 0 ? bestTau + (0.5 * (a - c)) / den : bestTau;
    raw[k] = 69 + 12 * Math.log2(sr / tau / 440);
  }
  return { step: STEP, tones: clean(raw) };
}

function clean(raw) {
  const n = raw.length;
  // median of 5 over voiced neighbours
  const med = new Float64Array(n).fill(NaN);
  for (let k = 0; k < n; k++) {
    if (isNaN(raw[k])) continue;
    const w = [];
    for (let j = k - 2; j <= k + 2; j++) if (j >= 0 && j < n && !isNaN(raw[j])) w.push(raw[j]);
    w.sort((p, q) => p - q);
    med[k] = w[w.length >> 1];
  }
  // fill gaps up to 3 frames, then drop voiced runs shorter than 5 frames
  for (let k = 1; k < n; k++) {
    if (!isNaN(med[k]) || isNaN(med[k - 1])) continue;
    let j = k;
    while (j < n && isNaN(med[j]) && j - k < 4) j++;
    if (j < n && j - k <= 3 && !isNaN(med[j]) && Math.abs(med[j] - med[k - 1]) < 2)
      for (let q = k; q < j; q++) med[q] = med[k - 1] + ((med[j] - med[k - 1]) * (q - k + 1)) / (j - k + 1);
  }
  for (let k = 0; k < n; ) {
    if (isNaN(med[k])) {
      k++;
      continue;
    }
    let j = k;
    while (j < n && !isNaN(med[j])) j++;
    if (j - k < 5) for (let q = k; q < j; q++) med[q] = NaN;
    k = j;
  }
  return med;
}

/* ---------------- from the .ustx ---------------- */

const SHAPES = {
  io: (u) => (1 - Math.cos(Math.PI * u)) / 2,
  i: (u) => 1 - Math.cos((Math.PI * u) / 2),
  o: (u) => Math.sin((Math.PI * u) / 2),
  l: (u) => u,
};

/**
 * Rebuild OpenUtau's pitch line: each note's tone, bent by its pitch points (x in ms from the
 * note start, y in 10-cent units, later notes overwrite earlier ones where they overlap — that is
 * how portamento into a note works), plus vibrato over the note's tail, plus the part's pitd curve.
 */
export function f0FromUstx(notes, pitdCurves, endSec) {
  const n = Math.ceil((endSec + 0.5) / STEP);
  const cents = new Float64Array(n).fill(NaN);
  const sorted = notes.slice().sort((a, b) => a.t0 - b.t0);
  for (const nt of sorted) {
    const k0 = Math.max(0, Math.ceil(nt.t0 / STEP));
    const k1 = Math.min(n - 1, Math.floor(nt.t1 / STEP));
    for (let k = k0; k <= k1; k++) cents[k] = nt.tone * 100;
  }
  for (const nt of sorted) {
    const pts = nt.pitch?.data;
    if (!pts || pts.length < 2) continue;
    const P = pts.map((p) => ({ t: nt.t0 + (Number(p.x) || 0) / 1000, c: nt.tone * 100 + (Number(p.y) || 0) * 10, shape: p.shape || "io" }));
    for (let i = 0; i + 1 < P.length; i++) {
      const a = P[i];
      const b = P[i + 1];
      if (b.t <= a.t) continue;
      const f = SHAPES[a.shape] || SHAPES.io;
      for (let k = Math.max(0, Math.ceil(a.t / STEP)); k <= Math.min(n - 1, Math.floor(b.t / STEP)); k++) {
        const u = (k * STEP - a.t) / (b.t - a.t);
        cents[k] = a.c + (b.c - a.c) * f(u);
      }
    }
  }
  for (const nt of sorted) {
    const v = nt.vibrato;
    if (!v || !(v.length > 0) || !(v.depth > 0) || !(v.period > 0)) continue;
    const dur = nt.t1 - nt.t0;
    const len = (dur * Math.min(100, v.length)) / 100;
    const vs = nt.t1 - len;
    const fin = (len * (v.in || 0)) / 100;
    const fout = (len * (v.out || 0)) / 100;
    for (let k = Math.max(0, Math.ceil(vs / STEP)); k <= Math.min(n - 1, Math.floor(nt.t1 / STEP)); k++) {
      if (isNaN(cents[k])) continue;
      const t = k * STEP - vs;
      let env = 1;
      if (fin > 0 && t < fin) env = t / fin;
      if (fout > 0 && len - t < fout) env = Math.min(env, (len - t) / fout);
      const phase = (2 * Math.PI * t * 1000) / v.period + (2 * Math.PI * (v.shift || 0)) / 100;
      cents[k] += env * v.depth * (Math.sin(phase) + (v.drift || 0) / 100);
    }
  }
  for (const curve of pitdCurves) {
    const p = curve.pts;
    for (let i = 0; i + 1 < p.length; i++) {
      const [ta, ca] = p[i];
      const [tb, cb] = p[i + 1];
      if (tb <= ta || (ca === 0 && cb === 0)) continue;
      for (let k = Math.max(0, Math.ceil(ta / STEP)); k <= Math.min(n - 1, Math.floor(tb / STEP)); k++)
        if (!isNaN(cents[k])) cents[k] += ca + ((cb - ca) * (k * STEP - ta)) / (tb - ta);
    }
  }
  const tones = new Float64Array(n);
  for (let k = 0; k < n; k++) tones[k] = cents[k] / 100;
  return { step: STEP, tones };
}
