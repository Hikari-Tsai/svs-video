// Find the rendered audio for a project and mix it into one WAV with ffmpeg.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { stream as reverbStream, state as reverbState, tail as reverbTail } from "@audio/reverb-fdn";

export function probeDuration(file) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file],
    { encoding: "utf8" },
  );
  return parseFloat(out) || 0;
}

/**
 * Auto-detect audio for one .ustx: an OpenUtau mixdown if present, else each exported track WAV
 * (Export/<project>_<track>.wav) plus the project's wave parts (backing tracks).
 * Returns { sources: [{path, offset, skip, gainDb, label}], warnings: [] }.
 */
export function detectAudio(u, { includeWaveParts = true } = {}) {
  const sources = [];
  const warnings = [];
  const exportDir = path.join(u.dir, "Export");
  const mixdown = [path.join(exportDir, `${u.base}.wav`), path.join(u.dir, `${u.base}.wav`)].find((p) =>
    fs.existsSync(p),
  );
  if (mixdown) {
    sources.push({ path: mixdown, offset: 0, skip: 0, gainDb: 0, label: "mixdown", project: u.file });
    return { sources, warnings };
  }
  const usedTracks = new Set(u.notes.map((n) => n.track));
  for (const t of u.tracks) {
    if (!usedTracks.has(t.index) || !t.audible) continue;
    const p = path.join(exportDir, `${u.base}_${t.name}.wav`);
    if (fs.existsSync(p))
      sources.push({ path: p, offset: 0, skip: 0, gainDb: t.volumeDb, label: `vocal ${t.name}`, track: t.index, isolated: true, project: u.file });
    else warnings.push(`No exported vocal for track "${t.name}" (looked for ${path.relative(process.cwd(), p)})`);
  }
  if (includeWaveParts) {
    for (const w of u.waveParts) {
      const t = u.tracks[w.track];
      if (t && !t.audible) continue;
      if (w.exists)
        sources.push({ path: w.path, offset: w.t0, skip: w.skipSec, gainDb: t ? t.volumeDb : 0, label: `wave ${w.name}`, project: u.file });
      else warnings.push(`Backing track not found: ${w.path}`);
    }
  }
  return { sources, warnings };
}

/**
 * Role of each source in the mix: "lead" (the main project's lyric-track vocal), "harmony" (every
 * other separate vocal, incl. --extra projects), "mixdown", or "backing". When the lyric track has no
 * export, the main project's first vocal counts as lead.
 */
export function assignRoles(sources, { mainFile, lyricTrack }) {
  const isMain = (s) => s.isolated && s.project === mainFile;
  const lead = sources.find((s) => isMain(s) && s.track === lyricTrack) || sources.find(isMain);
  return sources.map((s) => ({
    ...s,
    role: s === lead ? "lead" : s.isolated ? "harmony" : s.label === "mixdown" ? "mixdown" : "backing",
  }));
}

export const DEFAULT_CHO_VOLUME = 65; // harmony vocals sit 35% below the lead by default

/** Volume (percent, linear amplitude) for one source: explicit per-file setting, else the role default. */
export function volumeOf(s, { volumes = {}, choVolume = DEFAULT_CHO_VOLUME } = {}) {
  const v = volumes[s.path] ?? volumes[path.basename(s.path)];
  if (v != null && isFinite(+v)) return Math.max(0, +v);
  return s.role === "harmony" ? choVolume : 100;
}

/** Apply per-track volumes to gainDb; muted (0%) sources are dropped. */
export function applyVolumes(sources, opts) {
  const out = [];
  for (const s of sources) {
    const pct = volumeOf(s, opts);
    if (pct <= 0) continue;
    out.push({ ...s, volume: pct, gainDb: s.gainDb + (pct === 100 ? 0 : 20 * Math.log10(pct / 100)) });
  }
  return out;
}

/** Mix sources into a 48 kHz stereo WAV, trimmed to [start, end). */
export function mixAudio(sources, outFile, { start = 0, end = null } = {}) {
  const args = ["-y", "-v", "error"];
  for (const s of sources) {
    if (s.skip > 0) args.push("-ss", String(s.skip));
    args.push("-i", s.path);
  }
  const chains = sources.map((s, i) => {
    const delay = Math.max(0, Math.round(s.offset * 1000));
    return `[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay=${delay}|${delay},volume=${s.gainDb}dB[a${i}]`;
  });
  const ins = sources.map((_, i) => `[a${i}]`).join("");
  let mix = `${ins}amix=inputs=${sources.length}:normalize=0:duration=longest,alimiter=limit=0.97:level=false`;
  if (start > 0 || end != null) mix += `,atrim=start=${start}${end != null ? `:end=${end}` : ""},asetpts=PTS-STARTPTS`;
  args.push("-filter_complex", `${chains.join(";")};${mix}[out]`, "-map", "[out]", "-c:a", "pcm_s16le", outFile);
  execFileSync("ffmpeg", args, { stdio: ["ignore", "inherit", "inherit"] });
  return probeDuration(outFile);
}

/**
 * Hall reverb on one file → 48 kHz stereo WAV. Uses @audio/reverb-fdn (MIT): an 8-line feedback delay
 * network with per-line damping. The reverb input gets a pre-delay and a low cut so the hall stays
 * clear; `mix` is a plugin-style wet/dry ratio (0.2 = 80% dry + 20% hall). The file is extended by the
 * reverb tail so the last note rings out.
 */
export function applyReverb(src, outFile, { mix = 0.2, t60 = 2.2, damping = 0.45, predelay = 0.03, lowCut = 180 } = {}) {
  const fs48 = 48000;
  const buf = execFileSync("ffmpeg", ["-v", "error", "-i", src, "-ac", "2", "-ar", String(fs48), "-f", "f32le", "pipe:1"], {
    maxBuffer: 2 ** 31,
  });
  const x = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const n = x.length / 2;
  const pre = Math.round(predelay * fs48);
  const total = n + pre + Math.ceil(reverbTail({ t60, damping, fs: fs48 }) * fs48);
  // Wet path: pre-delayed, low-cut copy run through the network at 100% wet.
  const wl = new Float32Array(total);
  const wr = new Float32Array(total);
  const a = Math.exp((-2 * Math.PI * lowCut) / fs48);
  let pl = 0, pr = 0, yl = 0, yr = 0;
  for (let i = 0; i < n; i++) {
    const l = x[2 * i], r = x[2 * i + 1];
    yl = a * (yl + l - pl); // one-pole high-pass
    yr = a * (yr + r - pr);
    pl = l;
    pr = r;
    wl[i + pre] = yl;
    wr[i + pre] = yr;
  }
  reverbStream(wl, wr, { t60: [t60], damping: [damping], mix: [1] }, reverbState(fs48));
  const out = new Float32Array(total * 2);
  for (let i = 0; i < total; i++) {
    const dl = i < n ? x[2 * i] : 0, dr = i < n ? x[2 * i + 1] : 0;
    out[2 * i] = dl * (1 - mix) + wl[i] * mix;
    out[2 * i + 1] = dr * (1 - mix) + wr[i] * mix;
  }
  execFileSync(
    "ffmpeg",
    ["-y", "-v", "error", "-f", "f32le", "-ar", String(fs48), "-ac", "2", "-i", "pipe:0", "-c:a", "pcm_f32le", outFile],
    { input: Buffer.from(out.buffer) },
  );
  return outFile;
}

/** Blur + darken + cover-crop a background image to the canvas size. */
export function prepareBackground(src, outFile, w, h) {
  const vf = `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},gblur=sigma=28,eq=brightness=-0.12:saturation=1.15`;
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", src, "-vf", vf, "-frames:v", "1", "-q:v", "3", outFile]);
}

/** Character art: keep transparency, cap the long side; returns the output size. */
export function prepareChara(src, outFile, maxSide = 2400) {
  const vf = `scale='if(gte(iw,ih),min(${maxSide},iw),-2)':'if(gte(iw,ih),-2,min(${maxSide},ih))':flags=lanczos,format=rgba`;
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", src, "-vf", vf, "-frames:v", "1", outFile]);
  const [w, h] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", outFile], { encoding: "utf8" })
    .trim()
    .split(",")
    .map(Number);
  return { w, h };
}

export function prepareCover(src, outFile, size = 512) {
  const vf = `scale=${size}:${size}:force_original_aspect_ratio=increase,crop=${size}:${size}`;
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", src, "-vf", vf, "-frames:v", "1", "-q:v", "2", outFile]);
}
