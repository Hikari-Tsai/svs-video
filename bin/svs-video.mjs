#!/usr/bin/env node
// svs-video: OpenUtau .ustx + audio  ->  piano-roll / karaoke lyric video (16:9 and/or 9:16) via HyperFrames.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { spawnSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadUstx } from "../src/ustx.mjs";
import { detectScript, toSyllables, autoLines, linesToText, linesFromFile } from "../src/lyrics.mjs";
import { detectAudio, mixAudio, probeDuration, prepareBackground, prepareCover, prepareChara, applyReverb, assignRoles, applyVolumes, DEFAULT_CHO_VOLUME } from "../src/audio.mjs";
import { LAYOUTS, writeProject } from "../src/build.mjs";
import { THEMES } from "../src/themes.mjs";
import { f0FromAudio, f0FromUstx } from "../src/f0.mjs";
import { alignBacking } from "../src/align.mjs";

// hyperframes: $HYPERFRAMES_BIN, else the copy the installer puts in <repo>/.tools, else PATH.
const TOOLS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".tools");
const LOCAL_HF = path.join(TOOLS, "bin", "hyperframes");
/**
 * On Windows npm installs commands as .cmd shims, which Node cannot spawn without a shell (and a shell
 * would mangle paths with spaces or quotes). So find the hyperframes package and run its JS entry with
 * this same Node instead.
 */
function windowsHyperframes() {
  const dirs = [path.join(TOOLS, "node_modules"), path.join(TOOLS, "lib", "node_modules")];
  if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, "npm", "node_modules"));
  for (const d of (process.env.PATH || "").split(path.delimiter)) if (d) dirs.push(path.join(d, "node_modules"));
  for (const d of dirs) {
    try {
      const pkgDir = path.join(d, "hyperframes");
      const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
      const rel = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.hyperframes;
      if (rel && fs.existsSync(path.join(pkgDir, rel))) return path.join(pkgDir, rel);
    } catch {}
  }
  return null;
}
let HF = process.env.HYPERFRAMES_BIN || (fs.existsSync(LOCAL_HF) ? LOCAL_HF : "hyperframes");
let HF_PRE = [];
if (process.platform === "win32" && !process.env.HYPERFRAMES_BIN) {
  const js = windowsHyperframes();
  if (js) {
    HF = process.execPath;
    HF_PRE = [js];
  }
}
const HF_CMD = HF_PRE.length ? "hyperframes" : HF === "hyperframes" ? "hyperframes" : JSON.stringify(path.relative(process.cwd(), HF) || HF);
const PROGRESS = process.env.SVS_PROGRESS === "1";

/** Run `hyperframes render`, printing  @svs-progress {"aspect","pct","stage"}  lines; resolves like spawnSync. */
function renderWithProgress(args, aspect) {
  return new Promise((resolve) => {
    const child = spawn(HF, [...HF_PRE, ...args], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const tail = [];
    let buf = "";
    const onData = (d) => {
      buf += d.toString();
      const parts = buf.split(/\r?\n|\r/);
      buf = parts.pop();
      for (const line of parts) {
        const m = line.match(/@hf-progress (\{.*\})/);
        if (m) {
          try {
            const p = JSON.parse(m[1]);
            console.log(`@svs-progress ${JSON.stringify({ aspect, pct: p.pct, stage: p.code })}`);
          } catch {}
        } else if (line.trim()) {
          tail.push(line);
          if (tail.length > 40) tail.shift();
        }
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (error) => resolve({ status: 1, error }));
    child.on("close", (status) => {
      if (status !== 0) console.error(tail.join("\n"));
      resolve({ status });
    });
  });
}

const HELP = `svs-video — OpenUtau 專案 (.ustx) → 歌詞 / 鋼琴捲簾影片

用法:
  svs-video <main.ustx> [options]

畫面:
  --aspect <a>        landscape | portrait | both (預設 both)。也接受 16:9 / 9:16
  --theme <name>      ${Object.keys(THEMES).join(" | ")} (預設 night)
  --bg <image>        背景圖（自動模糊、壓暗、緩慢推近）
  --cover <image>     封面小圖（橫式標題旁）
  --chara <image>     立繪（建議去背 PNG）。預設放在音符後面、背景前面
  --chara-layer <l>   behind（音符與背景之間，預設）| front（最前面，蓋過音符和歌詞）
  --chara-box <x,y,w> 立繪位置與大小：中心 x、中心 y、寬度，都是畫面的比例（0–1），高度依原圖比例。
                      --chara-box-landscape / --chara-box-portrait 可分別指定橫式、直式
  --title <text>      歌名（預設：檔名）
  --subtitle <text>   副標（預設：Vocal: <聲庫名>）
  --credit <text>     原作者等額外資訊
  --f0 <mode>         唱法曲線 (F0)：auto（預設，有單獨人聲 WAV 就從音訊分析，否則用 ustx 音高線）
                      | audio | ustx | off
  --f0-wav <file>     指定用來分析 F0 的人聲 WAV（只有人聲，不含伴奏）
  --cursor-arrive <%> 游標在音符間滑向下一個音時，滑行時間過了幾 % 就抵達（10–100，預設 70；100 = 音符開始時才到）
  --zoom <x>          整體縮放捲簾（音符高度與水平速度一起），預設 1；1.2 = 放大 20%
  --note-height <px>  只調音符高度（預設 橫式 36 / 直式 46），會覆蓋 --zoom 的垂直部分

歌詞:
  --lyrics <file>     使用編輯過的歌詞檔（先跑一次，修改輸出的 lyrics.txt）
  --lyrics-track <n>  用第 n 軌（從 0 起算）當歌詞軌（預設：音符最多的軌）
  --no-lyrics         不顯示歌詞字幕（音符上的小字保留），捲簾會往下多用歌詞的空間
  --extra <ustx>      額外的和聲專案，音符一起顯示並混音（可重複）

音訊（預設自動偵測 Export/ 內 OpenUtau 匯出的 WAV + 專案裡的伴奏 wave part）:
  --audio <file>      只用這些音檔（可重複），取代自動偵測
  --add-audio <file>  額外混入（例如伴奏），可重複。預設自動對齊到專案的節拍與旋律；
                      file@秒數 手動指定（負數 = 跳過伴奏開頭幾秒），file@0 = 不對齊、從 0 秒開始
  --no-auto-audio     不自動偵測
  --reverb <%>        人聲加 Hall 殘響的比例（0–100，預設 20；0 = 不加）。只套用在單獨匯出的人聲 WAV，不影響伴奏
  --volume <檔案>=<%> 單一分軌的音量（以原本音量為 100%，0 = 靜音，可超過 100），可重複。
                      檔案可寫完整路徑或檔名，例如 --volume "song_Track2.wav=50" --volume "伴奏.mp3=80"
  --cho-volume <%>    和音（主唱以外的人聲分軌，含 --extra 專案）的預設音量，預設 ${DEFAULT_CHO_VOLUME}（比主唱少 35%）

範圍與輸出:
  --start <sec>       從第幾秒開始（做短影音片段）
  --end <sec>         到第幾秒結束
  --out <dir>         輸出資料夾（預設 ./out）
  --render            產生專案後直接輸出 MP4
  --quality <q>       draft | standard | high（預設 standard）
  --fps <n>           影格率（預設 30）
`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    aspect: { type: "string", default: "both" },
    theme: { type: "string", default: "night" },
    bg: { type: "string" },
    cover: { type: "string" },
    chara: { type: "string" },
    "chara-layer": { type: "string", default: "behind" },
    "chara-box": { type: "string" },
    "chara-box-landscape": { type: "string" },
    "chara-box-portrait": { type: "string" },
    title: { type: "string" },
    subtitle: { type: "string" },
    credit: { type: "string" },
    "note-height": { type: "string" },
    zoom: { type: "string" },
    "cursor-arrive": { type: "string" },
    f0: { type: "string", default: "auto" },
    "f0-wav": { type: "string" },
    lyrics: { type: "string" },
    "lyrics-track": { type: "string" },
    extra: { type: "string", multiple: true, default: [] },
    audio: { type: "string", multiple: true, default: [] },
    "add-audio": { type: "string", multiple: true, default: [] },
    "no-auto-audio": { type: "boolean", default: false },
    "no-lyrics": { type: "boolean", default: false },
    reverb: { type: "string", default: "20" },
    volume: { type: "string", multiple: true, default: [] },
    "cho-volume": { type: "string", default: String(DEFAULT_CHO_VOLUME) },
    start: { type: "string" },
    end: { type: "string" },
    out: { type: "string", default: "out" },
    render: { type: "boolean", default: false },
    quality: { type: "string", default: "standard" },
    fps: { type: "string", default: "30" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (o.help || positionals.length !== 1) {
  process.stdout.write(HELP);
  process.exit(o.help ? 0 : 1);
}

const log = (...a) => console.log("•", ...a);
const warn = (...a) => console.warn("⚠", ...a);
const die = (m) => {
  console.error("✖", m);
  process.exit(1);
};

const aspectMap = { landscape: ["landscape"], "16:9": ["landscape"], portrait: ["portrait"], "9:16": ["portrait"], both: ["landscape", "portrait"] };
const aspects = aspectMap[o.aspect] || die(`Unknown --aspect ${o.aspect}`);
const theme = THEMES[o.theme] || die(`Unknown --theme ${o.theme} (${Object.keys(THEMES).join(", ")})`);

// 立繪 (character art): file, layer and per-aspect box "x,y,w" (centre and width as fractions of the frame).
if (o.chara && !fs.existsSync(o.chara)) die(`File not found: ${o.chara}`);
const charaLayer = o["chara-layer"];
if (!["behind", "front"].includes(charaLayer)) die(`--chara-layer must be behind or front (got ${charaLayer})`);
const parseBox = (v, name) => {
  const p = String(v).split(",").map((x) => parseFloat(x));
  if (p.length !== 3 || p.some((x) => !isFinite(x)) || !(p[2] > 0)) die(`${name} expects x,y,w as fractions, e.g. 0.8,0.6,0.25 (got ${v})`);
  return { x: p[0], y: p[1], w: p[2] };
};
const charaBox = (aspect, L) => {
  const v = o[`chara-box-${aspect}`] ?? o["chara-box"];
  return v != null ? parseBox(v, o[`chara-box-${aspect}`] != null ? `--chara-box-${aspect}` : "--chara-box") : { ...L.chara };
};
const qualityMap = { draft: "draft", standard: "looks", high: "delivery" };
const quality = qualityMap[o.quality] || die(`Unknown --quality ${o.quality}`);

/* ---------- load projects ---------- */
const mainFile = positionals[0];
if (!fs.existsSync(mainFile)) die(`File not found: ${mainFile}`);
const main = loadUstx(mainFile);
const extras = o.extra.map((f) => (fs.existsSync(f) ? loadUstx(f) : die(`File not found: ${f}`)));
log(`Project: ${main.base}  (${main.notes.length} notes, ${main.tempos.map((t) => t.bpm + " BPM").join(" → ")})`);

// Lyric track: the one with most notes unless chosen.
const counts = {};
for (const n of main.notes) counts[n.track] = (counts[n.track] || 0) + 1;
const lyricTrack =
  o["lyrics-track"] != null ? +o["lyrics-track"] : +Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
const lyricNotes = main.notes.filter((n) => n.track === lyricTrack);
if (!lyricNotes.length) die(`Track ${lyricTrack} has no notes.`);
const script = detectScript(lyricNotes);
const syls = toSyllables(lyricNotes, script);
log(`Lyric track ${lyricTrack} (${main.tracks[lyricTrack]?.singer || main.tracks[lyricTrack]?.name || "?"}), ${syls.length} syllables, script=${script.lang}`);

/* ---------- output folder ---------- */
const slug = main.base.replace(/[\\/:*?"<>|]+/g, "_").trim() || "song";
const outRoot = path.resolve(o.out, slug);
fs.mkdirSync(outRoot, { recursive: true });

/* ---------- audio ---------- */
const start = o.start != null ? Math.max(0, parseFloat(o.start)) : 0;
const endOpt = o.end != null ? parseFloat(o.end) : null;
let sources = [];
if (o.audio.length) sources = o.audio.map((p) => ({ path: path.resolve(p), offset: 0, skip: 0, gainDb: 0, label: "audio" }));
else if (!o["no-auto-audio"]) {
  for (const u of [main, ...extras]) {
    const { sources: s, warnings } = detectAudio(u, { includeWaveParts: true });
    warnings.forEach((w) => warn(w));
    for (const x of s) if (!sources.some((y) => y.path === x.path)) sources.push(x);
  }
}
for (const spec of o["add-audio"]) {
  const m = spec.match(/^(.*?)(?:@(-?[\d.]+|auto))?$/);
  const p = path.resolve(m[1]);
  if (!fs.existsSync(p)) die(`Audio not found: ${p}`);
  let at = m[2] && m[2] !== "auto" ? +m[2] : null;
  if (at == null) {
    // Auto-align: find where the song sits in the backing file (lag = backing time - project time).
    const r = alignBacking(p, { notes: main.notes, beats: main.bars.flatMap((b) => b.beats), downbeats: main.bars.map((b) => b.t) });
    const how = (x) => (x > 0 ? `skip its first ${x.toFixed(2)}s` : x < 0 ? `delay it by ${(-x).toFixed(2)}s` : "no shift");
    if (r.ok) {
      at = -r.lag;
      log(`Auto-aligned ${path.basename(p)}: ${how(r.lag)}  (= ${path.basename(p)}@${at.toFixed(2)})`);
    } else {
      at = 0;
      warn(
        r.reason
          ? `Could not auto-align ${path.basename(p)} (${r.reason}); starting it at 0s.`
          : `Could not auto-align ${path.basename(p)} with confidence; starting it at 0s. ` +
              `Best guess was @${(-r.lag).toFixed(2)} — if it sounds off, set it by hand with file@seconds.`,
      );
    }
  }
  sources.push({ path: p, offset: Math.max(0, at), skip: at < 0 ? -at : 0, gainDb: 0, label: "added" });
}
for (const s of sources) if (!fs.existsSync(s.path)) die(`Audio not found: ${s.path}`);

// Per-track volume: lead 100%, harmony vocals --cho-volume, everything else 100%, unless --volume says otherwise.
const volumes = {};
for (const spec of o.volume) {
  const i = spec.lastIndexOf("=");
  const v = i > 0 ? parseFloat(spec.slice(i + 1).replace("%", "")) : NaN;
  if (!(v >= 0)) die(`--volume expects <file>=<percent> (got ${spec})`);
  const f = spec.slice(0, i);
  volumes[fs.existsSync(f) ? path.resolve(f) : f] = v;
}
const choVolume = parseFloat(String(o["cho-volume"]).replace("%", ""));
if (!(choVolume >= 0)) die(`--cho-volume must be a percentage (got ${o["cho-volume"]})`);
for (const k of Object.keys(volumes))
  if (!sources.some((s) => s.path === k || path.basename(s.path) === k)) warn(`--volume: no audio track matches "${k}"`);
sources = applyVolumes(assignRoles(sources, { mainFile: main.file, lyricTrack }), { volumes, choVolume });
const audioFile = path.join(outRoot, "audio.wav");
let D;
const lastNote = Math.max(main.endSec, ...main.notes.map((n) => n.t1), ...extras.flatMap((u) => u.notes.map((n) => n.t1)));
if (sources.length) {
  sources.forEach((s) =>
    log(`Audio: ${s.label} [${s.role} ${s.volume}%]  ${path.basename(s.path)}${s.offset ? ` @${s.offset.toFixed(2)}s` : ""}${s.skip ? ` (skip ${s.skip.toFixed(2)}s)` : ""}${s.gainDb ? ` ${s.gainDb.toFixed(1)}dB` : ""}`),
  );
  // Hall reverb on the separate vocal exports only (a mixdown or --audio file may already hold the backing).
  const reverb = parseFloat(String(o.reverb).replace("%", ""));
  if (!(reverb >= 0 && reverb <= 100)) die(`--reverb must be 0–100 (got ${o.reverb})`);
  let mixSources = sources;
  let tmp = null;
  if (reverb > 0) {
    const vox = sources.filter((s) => s.isolated);
    if (vox.length) {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), "svs-reverb-"));
      mixSources = sources.map((s, i) => (s.isolated ? { ...s, path: applyReverb(s.path, path.join(tmp, `vocal-${i}.wav`), { mix: reverb / 100 }) } : s));
      log(`Reverb: hall ${reverb}% on ${vox.length} vocal track${vox.length > 1 ? "s" : ""}`);
    } else log(`Reverb: skipped (no separate vocal WAV — a mixdown or --audio file is used as is)`);
  }
  try {
    D = mixAudio(mixSources, audioFile, { start, end: endOpt });
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  }
} else {
  warn("No audio found — the video will be silent. Export WAVs from OpenUtau (File → Export) or pass --audio.");
  if (fs.existsSync(audioFile)) fs.rmSync(audioFile);
  D = (endOpt ?? lastNote + 2) - start;
}
if (endOpt != null) D = Math.min(D, endOpt - start);
D = Math.round(D * 1000) / 1000;
if (!(D > 0.5)) die(`Video would be ${D}s long — check --start/--end.`);
log(`Duration: ${D.toFixed(1)}s`);

/* ---------- lyrics ---------- */
const dl = (x) => x - start; // shift into video time
let lines;
const allLinesAuto = (maxChars) => autoLines(syls, { ...script, maxChars, downbeats: main.bars.map((b) => b.t) });
if (o.lyrics) {
  try {
    lines = linesFromFile(o.lyrics, syls, script);
  } catch (e) {
    die(e.message);
  }
  log(`Lyrics from ${o.lyrics}: ${lines.length} lines`);
} else {
  const lyricsTxt = path.join(outRoot, "lyrics.txt");
  const auto = allLinesAuto(LAYOUTS.portrait.maxChars);
  fs.writeFileSync(
    lyricsTxt,
    `# ${main.base} — 自動分行的歌詞。每行一句；每個字（或空格分開的詞）對應一個音符。\n` +
      `# 可以改分行、把假名換成漢字：一個顯示字跨多個音符就寫 字*音符數，例如 僕*2、{愛言葉}*4\n` +
      `# 改完用  --lyrics ${path.relative(process.cwd(), lyricsTxt)}  重新產生。\n` +
      linesToText(auto, script),
  );
  log(`Wrote editable lyrics → ${path.relative(process.cwd(), lyricsTxt)}`);
}

/* ---------- piano-roll notes ---------- */
const syllableStart = new Map();
for (const s of syls) syllableStart.set(s.notes[0], s.text);
const rollNotesAll = [];
const harmonyTracks = []; // { u, t, key, color } for every audible non-lyric track
let colorIdx = 0;
const addTracks = (u, key) => {
  const used = [...new Set(u.notes.map((n) => n.track))].sort((a, b) => a - b);
  for (const t of used) {
    const tr = u.tracks[t];
    if (tr && !tr.audible) continue;
    const c = u === main && t === lyricTrack ? 0 : ++colorIdx;
    if (c) harmonyTracks.push({ u, t, key: `${key}:${t}`, color: c });
    for (const n of u.notes)
      if (n.track === t)
        rollNotesAll.push({
          key: `${key}:${t}`,
          tone: n.tone,
          t0: dl(n.t0),
          t1: dl(n.t1),
          color: c,
          label: u === main && t === lyricTrack ? syllableStart.get(n) || "" : "",
        });
  }
};
addTracks(main, "main");
extras.forEach((u, i) => addTracks(u, `x${i}`));
const rollNotes = rollNotesAll.filter((n) => n.t1 > -2 && n.t0 < D + 2);
const bars = main.bars.map((b) => ({ t: dl(b.t), beats: b.beats.map(dl) })).filter((b) => b.beats.some((t) => t >= -1 && t < D + 1));

/* ---------- F0 (sung pitch line) ---------- */
let f0 = null;
if (!["auto", "audio", "ustx", "off"].includes(o.f0)) die(`Unknown --f0 ${o.f0}`);
if (o.f0 !== "off") {
  let wav = o["f0-wav"] ? path.resolve(o["f0-wav"]) : null;
  if (wav && !fs.existsSync(wav)) die(`F0 WAV not found: ${wav}`);
  if (!wav && o.f0 !== "ustx") wav = detectAudio(main).sources.find((x) => x.isolated && x.track === lyricTrack)?.path || null;
  if (o.f0 === "audio" && !wav) die("--f0 audio needs the lyric track's own vocal WAV (Export/<project>_<track>.wav) or --f0-wav");
  const raw = wav
    ? f0FromAudio(wav, lyricNotes)
    : f0FromUstx(lyricNotes, main.pitd.filter((c) => c.track === lyricTrack), main.endSec);
  const off = Math.round(start / raw.step);
  f0 = { step: raw.step, tones: Array.from(raw.tones.slice(off)) };
  log(`F0 line: ${wav ? `measured from ${path.basename(wav)}` : "OpenUtau pitch curve from the .ustx"}`);
}
// Harmony parts get their own faint pitch line and cursor (first three harmony tracks).
const f0h = [];
if (o.f0 !== "off") {
  for (const h of harmonyTracks.slice(0, 3)) {
    const notes = h.u.notes.filter((n) => n.track === h.t);
    if (!notes.some((n) => dl(n.t1) > 0 && dl(n.t0) < D)) continue;
    let curve = null;
    let from = "";
    try {
      const wav = o.f0 !== "ustx" ? detectAudio(h.u).sources.find((x) => x.isolated && x.track === h.t)?.path : null;
      curve = wav ? f0FromAudio(wav, notes) : f0FromUstx(notes, h.u.pitd.filter((c) => c.track === h.t), h.u.endSec);
      from = wav ? path.basename(wav) : "ustx";
    } catch (e) {
      log(`Harmony F0 (${h.key}) skipped: ${e.message}`);
    }
    const off = Math.round(start / (curve?.step || 1));
    f0h.push({ key: h.key, color: h.color, f0: curve ? { step: curve.step, tones: Array.from(curve.tones.slice(off)) } : null });
    log(`Harmony pitch line: ${h.u.tracks[h.t]?.name || h.key}${from ? ` (${from})` : ""}`);
  }
}

/* ---------- metadata ---------- */
const singer = main.tracks[lyricTrack]?.singer;
const meta = {
  title: o.title ?? main.base,
  subtitle: o.subtitle ?? (singer ? `Vocal: ${singer}` : ""),
  credit: o.credit ?? "",
};

/* ---------- build each aspect ---------- */
const outputs = [];
for (const aspect of aspects) {
  const noLyrics = o["no-lyrics"];
  // Without lyrics the camera's focus window reaches down to just above the progress bar.
  const L0 = LAYOUTS[aspect];
  const L = noLyrics ? { ...L0, roll: { top: L0.roll.top, h: L0.prog.y - L0.roll.top - 80 } } : L0;
  const ls = (o.lyrics ? lines : allLinesAuto(L.maxChars))
    .map((l) => ({
      ...l,
      t0: dl(l.t0),
      t1: dl(l.t1),
      tokens: l.tokens.map((t) => ({ ...t, t0: dl(t.t0), t1: dl(t.t1) })),
    }))
    .filter((l) => l.t1 > 0.2 && l.t0 < D - 0.2);
  const firstSing = Math.min(ls[0]?.t0 ?? D, ...rollNotes.filter((n) => n.t0 >= 0).map((n) => n.t0));
  let introDur = Math.min(5.5, firstSing - 0.3);
  if (start > 0 || introDur < 1.6) introDur = 0;
  const dir = path.join(outRoot, aspect);
  const hasBg = !!o.bg;
  const hasCover = !!o.cover;
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  let chara = null;
  if (o.chara) {
    const size = prepareChara(o.chara, path.join(dir, "assets/chara.png"));
    chara = { layer: charaLayer, box: charaBox(aspect, L), iw: size.w, ih: size.h };
  }
  if (hasBg) prepareBackground(o.bg, path.join(dir, "assets/bg.jpg"), L.W, L.H);
  if (hasCover) prepareCover(o.cover, path.join(dir, "assets/cover.jpg"));
  const hasAudio = fs.existsSync(audioFile);
  if (hasAudio) {
    const dst = path.join(dir, "assets/audio.wav");
    fs.rmSync(dst, { force: true });
    try {
      fs.linkSync(audioFile, dst);
    } catch {
      fs.copyFileSync(audioFile, dst);
    }
  }
  const isCjkDisplay = ls.some((l) => l.joiner === "") || script.isCjk;
  writeProject(dir, {
    L,
    theme,
    D,
    lines: ls,
    rollNotes,
    bars,
    mainTrackKey: `main:${lyricTrack}`,
    lang: script.lang,
    isCjkDisplay,
    meta,
    introDur,
    f0,
    f0h,
    noLyrics,
    cursorArrive: o["cursor-arrive"] != null ? Math.min(100, Math.max(10, parseFloat(o["cursor-arrive"]) || 70)) / 100 : 0.7,
    zoom: o.zoom ? Math.min(4, Math.max(0.3, parseFloat(o.zoom))) : 1,
    noteHeight: o["note-height"] ? Math.max(6, parseFloat(o["note-height"])) : 0,
    hasBg,
    hasCover,
    hasAudio,
    chara,
  });
  log(`${aspect}: project → ${path.relative(process.cwd(), dir)}  (${ls.length} lyric lines)`);
  outputs.push({ aspect, dir, mp4: path.join(outRoot, `${slug}-${aspect}.mp4`) });
}

if (o.render) {
  for (const { aspect, dir, mp4 } of outputs) {
    log(`Rendering ${aspect} → ${path.relative(process.cwd(), mp4)}`);
    const t = Date.now();
    const args = ["render", dir, "-o", mp4, "--quality", quality, "--fps", o.fps];
    let r;
    if (PROGRESS) {
      // Machine-readable mode for the web UI: forward HyperFrames' progress lines, keep the rest for errors.
      r = await renderWithProgress(args, aspect);
    } else {
      r = spawnSync(HF, [...HF_PRE, ...args, "--quiet"], { stdio: "inherit" });
    }
    if (r.error?.code === "ENOENT" || r.error?.code === "EINVAL")
      die(`找不到 hyperframes。請先執行安裝程式（${process.platform === "win32" ? "install.cmd" : "./install.sh"}）`);
    if (r.status !== 0) die(`Render failed for ${aspect}`);
    log(`Done ${aspect} in ${((Date.now() - t) / 1000).toFixed(0)}s → ${mp4}`);
    if (PROGRESS) console.log(`@svs-output ${JSON.stringify({ aspect, mp4 })}`);
  }
} else {
  console.log(`\nPreview:  ${HF_CMD} preview ${path.relative(process.cwd(), outputs[0].dir)}`);
  console.log(`Render:   re-run with --render, or  ${HF_CMD} render <project dir> -o out.mp4`);
}
