// Parse an OpenUtau .ustx project into seconds-based notes, tracks, bars and wave parts.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

export function loadUstx(file) {
  const abs = path.resolve(file);
  const text = fs.readFileSync(abs, "utf8").replace(/^﻿/, "");
  const d = YAML.parse(text);
  const res = d.resolution || 480;

  // Tempo map: absolute tick positions. Old projects only carry a top-level bpm.
  const tempos = (d.tempos && d.tempos.length ? d.tempos : [{ position: 0, bpm: d.bpm || 120 }])
    .map((t) => ({ position: t.position || 0, bpm: t.bpm }))
    .sort((a, b) => a.position - b.position);
  if (tempos[0].position !== 0) tempos.unshift({ position: 0, bpm: tempos[0].bpm });
  // Precompute seconds at each tempo change.
  let acc = 0;
  for (let i = 0; i < tempos.length; i++) {
    tempos[i].sec = acc;
    const next = tempos[i + 1];
    if (next) acc += ((next.position - tempos[i].position) / res) * (60 / tempos[i].bpm);
  }
  const tickToSec = (tick) => {
    let t = tempos[0];
    for (const x of tempos) if (x.position <= tick) t = x;
    return t.sec + ((tick - t.position) / res) * (60 / t.bpm);
  };

  const tracks = (d.tracks || []).map((t, i) => ({
    index: i,
    name: t.track_name || `Track${i + 1}`,
    singer: t.singer || "",
    mute: !!t.mute,
    solo: !!t.solo,
    volumeDb: Number(t.volume) || 0,
  }));
  const anySolo = tracks.some((t) => t.solo);
  for (const t of tracks) t.audible = !t.mute && (!anySolo || t.solo);

  const notes = [];
  const pitd = []; // {track, pts:[[sec, cents]...]} from each part's pitch-deviation curve
  let endTick = 0;
  for (const part of d.voice_parts || []) {
    const base = part.position || 0;
    for (const c of part.curves || []) {
      if (c.abbr !== "pitd" || !c.xs || !c.xs.length) continue;
      pitd.push({ track: part.track_no || 0, pts: c.xs.map((x, i) => [tickToSec(base + x), Number(c.ys[i]) || 0]) });
    }
    endTick = Math.max(endTick, base + (part.duration || 0));
    for (const n of part.notes || []) {
      const tick0 = base + n.position;
      const tick1 = tick0 + n.duration;
      endTick = Math.max(endTick, tick1);
      notes.push({
        track: part.track_no || 0,
        tick0,
        tick1,
        t0: tickToSec(tick0),
        t1: tickToSec(tick1),
        tone: n.tone,
        lyric: String(n.lyric ?? ""),
        pitch: n.pitch || null,
        vibrato: n.vibrato || null,
      });
    }
  }
  notes.sort((a, b) => a.t0 - b.t0 || a.track - b.track);

  // Bars and beats from the time-signature list (bar_position is a bar index).
  const sigs = (d.time_signatures && d.time_signatures.length
    ? d.time_signatures
    : [{ bar_position: 0, beat_per_bar: d.beat_per_bar || 4, beat_unit: d.beat_unit || 4 }]
  ).slice().sort((a, b) => a.bar_position - b.bar_position);
  const bars = []; // {t, beats:[t...]}
  {
    let tick = 0;
    let bar = 0;
    let si = 0;
    const limit = endTick + res * 16;
    while (tick <= limit && bars.length < 5000) {
      while (si + 1 < sigs.length && sigs[si + 1].bar_position <= bar) si++;
      const s = sigs[si];
      const beatTicks = (res * 4) / s.beat_unit;
      const beats = [];
      for (let b = 0; b < s.beat_per_bar; b++) beats.push(tickToSec(tick + b * beatTicks));
      bars.push({ t: beats[0], beats });
      tick += beatTicks * s.beat_per_bar;
      bar++;
    }
  }

  const dir = path.dirname(abs);
  const waveParts = (d.wave_parts || []).map((w) => {
    // A project saved on Windows stores backslash paths; make them usable on macOS / Linux too.
    const fix = (p) => (path.sep === "/" ? String(p).replace(/\\/g, "/") : String(p));
    const rel = fix(w.relative_path || w.file_path || "");
    const abs = w.file_path ? fix(w.file_path) : "";
    const candidates = [path.resolve(dir, rel), abs && path.resolve(abs), rel && path.join(dir, path.basename(rel))].filter(Boolean);
    const found = candidates.find((p) => fs.existsSync(p));
    return {
      track: w.track_no || 0,
      name: w.name,
      path: found || candidates[0],
      exists: !!found,
      t0: tickToSec(w.position || 0),
      skipSec: (Number(w.skip_ms) || 0) / 1000,
    };
  });

  return {
    file: abs,
    dir,
    base: path.basename(abs, path.extname(abs)),
    name: d.name,
    resolution: res,
    tempos,
    tickToSec,
    pitd,
    tracks,
    notes,
    bars,
    waveParts,
    endSec: tickToSec(endTick),
  };
}
