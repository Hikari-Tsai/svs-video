// Local web UI for svs-video: a small HTTP server on 127.0.0.1 that inspects projects and runs the CLI.
// Nothing here is reachable from other machines; requests from other sites are refused (Host / header checks).
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execFile, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadUstx } from "../src/ustx.mjs";
import { detectAudio, probeDuration, mixAudio, applyReverb, assignRoles, applyVolumes, DEFAULT_CHO_VOLUME } from "../src/audio.mjs";
import { detectScript, toSyllables, autoLines, linesToText, parseLyricsText } from "../src/lyrics.mjs";
import { alignBacking } from "../src/align.mjs";
import { LAYOUTS } from "../src/build.mjs";
import { THEMES } from "../src/themes.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "ui", "public");
const CLI = path.join(ROOT, "bin", "svs-video.mjs");
const OUT = path.join(ROOT, "out");
const UI_DIR = path.join(OUT, ".ui");
const HOME = os.homedir();
const AUDIO_EXT = /\.(wav|mp3|flac|m4a|aac|ogg|aif|aiff)$/i;
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|heic)$/i;

/* ---------------- project cache ---------------- */

const cache = new Map();
function project(file) {
  const p = path.resolve(file);
  const st = fs.statSync(p);
  const hit = cache.get(p);
  if (hit && hit.mtime === st.mtimeMs) return hit.u;
  const u = loadUstx(p);
  cache.set(p, { mtime: st.mtimeMs, u });
  return u;
}

function lyricInfo(u, track) {
  const counts = {};
  for (const n of u.notes) counts[n.track] = (counts[n.track] || 0) + 1;
  const def = +Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
  const t = track != null && track !== "" ? +track : def;
  const notes = u.notes.filter((n) => n.track === t);
  const script = detectScript(notes);
  const syls = toSyllables(notes, script);
  return { track: t, defaultTrack: def, counts, script, syls };
}

/* ---------------- file discovery ---------------- */

async function scanUstx() {
  const roots = ["Downloads", "Desktop", "Documents", "Music", "OpenUtau"].map((d) => path.join(HOME, d));
  // Windows often keeps Desktop and Documents inside OneDrive.
  if (process.platform === "win32") for (const d of ["Desktop", "Documents"]) roots.push(path.join(HOME, "OneDrive", d));
  const found = [];
  const deadline = Date.now() + 2500;
  async function walk(dir, depth) {
    if (depth > 3 || Date.now() > deadline || found.length > 400) return;
    let ents;
    try {
      ents = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "Library") continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p, depth + 1);
      else if (e.name.endsWith(".ustx") && !e.name.includes("-autosave")) {
        try {
          found.push({ path: p, name: e.name, dir: path.dirname(p).replace(HOME, "~"), mtime: (await fsp.stat(p)).mtimeMs });
        } catch {}
      }
    }
  }
  for (const r of roots) await walk(r, 0);
  found.sort((a, b) => b.mtime - a.mtime);
  return found.slice(0, 200);
}

function siblings(dir, re, exclude = () => false, { parent = true } = {}) {
  const out = [];
  for (const d of parent ? [dir, path.dirname(dir)] : [dir]) {
    let ents = [];
    try {
      ents = fs.readdirSync(d, { withFileTypes: true });
    } catch {}
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isFile() && re.test(e.name) && !exclude(p) && !out.some((x) => x.path === p))
        out.push({ path: p, name: e.name, size: fs.statSync(p).size, near: d === dir });
    }
  }
  return out;
}

const PICK_PROMPT = { ustx: "選擇 OpenUtau 專案 (.ustx)", audio: "選擇音訊檔（伴奏等）", image: "選擇圖片" };
const PICK_EXT = {
  ustx: ["ustx"],
  audio: ["wav", "mp3", "flac", "m4a", "aac", "ogg", "opus", "aif", "aiff"],
  image: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
};

/** Native file picker on this computer (the server runs locally, so it can return the real path). */
function pickFile(kind) {
  const prompt = PICK_PROMPT[kind] || "選擇檔案";
  return new Promise((resolve) => {
    if (process.platform === "darwin") {
      const types = { ustx: '{"ustx"}', audio: '{"public.audio"}', image: '{"public.image"}' }[kind] || "{}";
      const script = `POSIX path of (choose file with prompt ${JSON.stringify(prompt)} of type ${types})`;
      execFile("osascript", ["-e", 'tell application "System Events" to activate', "-e", script], (err, stdout) => {
        if (err) return resolve({ path: null, cancelled: /-128/.test(String(err.message)) });
        resolve({ path: stdout.trim() });
      });
    } else if (process.platform === "win32") {
      // Windows Forms dialog via PowerShell, owned by a topmost window so it opens in front of the browser.
      // Title and filter go in through environment variables, so nothing user-facing is spliced into the script.
      const exts = PICK_EXT[kind];
      const filter = exts ? `${prompt}|${exts.map((e) => "*." + e).join(";")}|所有檔案|*.*` : "所有檔案|*.*";
      const ps = [
        "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
        "Add-Type -AssemblyName System.Windows.Forms",
        "$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }",
        "$d = New-Object System.Windows.Forms.OpenFileDialog",
        "$d.Title = $env:SVS_PICK_TITLE",
        "$d.Filter = $env:SVS_PICK_FILTER",
        "if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.FileName) } else { exit 3 }",
      ].join("; ");
      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-Command", ps],
        { env: { ...process.env, SVS_PICK_TITLE: prompt, SVS_PICK_FILTER: filter }, windowsHide: true, encoding: "utf8" },
        (err, stdout) => {
          if (err) return resolve({ path: null, cancelled: err.code === 3, error: err.code === 3 ? undefined : "無法打開選檔視窗。專案可以把 .ustx 的完整路徑貼到搜尋框後按 Enter。" });
          resolve({ path: stdout.trim() });
        },
      );
    } else {
      // Linux: zenity if it is installed.
      execFile("zenity", ["--file-selection", `--title=${prompt}`], { encoding: "utf8" }, (err, stdout) => {
        if (err) return resolve({ path: null, cancelled: err.code === 1, error: err.code === 1 ? undefined : "找不到選檔視窗（可安裝 zenity）。專案可以把 .ustx 的完整路徑貼到搜尋框後按 Enter。" });
        resolve({ path: stdout.trim() });
      });
    }
  });
}

/** Show a file in Finder / Explorer / the file manager. */
function revealFile(p) {
  if (process.platform === "darwin") execFile("open", ["-R", p], () => {});
  else if (process.platform === "win32") execFile("explorer.exe", [`/select,"${p}"`], { windowsVerbatimArguments: true }, () => {});
  else execFile("xdg-open", [path.dirname(p)], () => {});
}

/* ---------------- API handlers ---------------- */

async function inspect({ ustx, lyricsTrack }) {
  const u = project(ustx);
  const li = lyricInfo(u, lyricsTrack);
  const det = detectAudio(u, { includeWaveParts: true });
  const { warnings } = det;
  const sources = assignRoles(det.sources, { mainFile: u.file, lyricTrack: li.track });
  const exported = new Set(sources.map((s) => s.path));
  const exportDir = path.join(u.dir, "Export");
  const extraFiles = siblings(u.dir, /\.ustx$/i, (p) => p === u.file || p.includes("-autosave"), { parent: false }).map((x) => x.path);
  const brief = (s) => ({ label: s.label, name: path.basename(s.path), path: s.path, isolated: !!s.isolated, offset: s.offset, role: s.role });
  // Audio each harmony project would add, so the mixer can list it as soon as it is ticked.
  const extraAudio = {};
  for (const f of extraFiles) {
    try {
      extraAudio[f] = assignRoles(detectAudio(project(f), { includeWaveParts: true }).sources, { mainFile: u.file, lyricTrack: li.track }).map(brief);
    } catch {
      extraAudio[f] = [];
    }
  }
  return {
    path: u.file,
    name: u.base,
    dir: u.dir.replace(HOME, "~"),
    tempos: u.tempos.map((t) => t.bpm),
    duration: u.endSec,
    notes: u.notes.length,
    tracks: u.tracks.map((t) => ({ index: t.index, name: t.name, singer: t.singer, notes: li.counts[t.index] || 0, audible: t.audible })),
    lyricTrack: li.track,
    defaultLyricTrack: li.defaultTrack,
    syllables: li.syls.length,
    lang: li.script.lang,
    audio: {
      sources: sources.map(brief),
      extraAudio,
      choVolume: DEFAULT_CHO_VOLUME,
      warnings,
      hasVocal: sources.some((s) => s.isolated),
      mixdown: sources.some((s) => s.label === "mixdown"),
    },
    extras: extraFiles,
    // Same folder first (largest first), then the folder above (newest first; often a Downloads folder).
    backings: siblings(u.dir, AUDIO_EXT, (p) => exported.has(p) || p.startsWith(exportDir + path.sep))
      .map((x) => ({ ...x, mtime: fs.statSync(x.path).mtimeMs }))
      .sort((a, b) => (a.near !== b.near ? (a.near ? -1 : 1) : a.near ? b.size - a.size : b.mtime - a.mtime))
      .slice(0, 40)
      .map((x) => ({ path: x.path, name: x.name, near: x.near })),
    images: siblings(u.dir, IMAGE_EXT, undefined, { parent: false }).map((x) => x.path),
  };
}

function align({ ustx, backing }) {
  const u = project(ustx);
  const r = alignBacking(backing, { notes: u.notes, beats: u.bars.flatMap((b) => b.beats), downbeats: u.bars.map((b) => b.t) });
  return { ...r, offset: r.ok ? -r.lag : 0, guess: -r.lag, duration: probeDuration(backing) };
}

function lyricsAuto({ ustx, lyricsTrack }) {
  const u = project(ustx);
  const li = lyricInfo(u, lyricsTrack);
  const lines = autoLines(li.syls, { ...li.script, maxChars: LAYOUTS.portrait.maxChars, downbeats: u.bars.map((b) => b.t) });
  return { text: linesToText(lines, li.script), syllables: li.syls.length };
}

/** Map edited lyrics onto the sung syllables line by line, so the UI can show what each line covers. */
function lyricsCheck({ ustx, lyricsTrack, text }) {
  const u = project(ustx);
  const li = lyricInfo(u, lyricsTrack);
  const rows = parseLyricsText(text || "");
  let i = 0;
  const lines = rows.map((tokens) => {
    const n = tokens.reduce((a, t) => a + t.span, 0);
    const s = li.syls.slice(i, i + n);
    i += n;
    return {
      text: tokens.map((t) => t.text).join(tokens.spaced ? " " : ""),
      count: n,
      sung: s.map((x) => x.text).join(li.script.isCjk ? "" : " "),
      t0: s[0]?.notes?.[0]?.t0 ?? s[0]?.t0 ?? null,
      over: i > li.syls.length,
    };
  });
  return { ok: i === li.syls.length, have: i, need: li.syls.length, lines };
}

/* ---------------- quick listen (audio only) ---------------- */

// Full-wet hall reverb per vocal file, made once: changing the ratio afterwards is only a mix.
const WET_DIR = path.join(os.tmpdir(), "svs-video-wet");
function wetOf(file) {
  const st = fs.statSync(file);
  const key = crypto.createHash("sha1").update(`${file}|${st.size}|${st.mtimeMs}|v1`).digest("hex").slice(0, 16);
  const out = path.join(WET_DIR, `${key}.wav`);
  if (!fs.existsSync(out)) {
    fs.mkdirSync(WET_DIR, { recursive: true });
    applyReverb(file, out + ".tmp.wav", { mix: 1 });
    fs.renameSync(out + ".tmp.wav", out);
  }
  return out;
}

let listenSeq = 0;
function listen(s) {
  const u = project(s.ustx);
  const sources = [];
  if (!s.noAutoAudio)
    for (const p of [u, ...(s.extras || []).filter((x) => fs.existsSync(x)).map(project)]) {
      for (const x of detectAudio(p, { includeWaveParts: true }).sources) if (!sources.some((y) => y.path === x.path)) sources.push(x);
    }
  for (const b of s.backings || []) {
    if (!b.path || !fs.existsSync(b.path)) continue;
    const at = Number(b.offset) || 0; // the UI sends the resolved number (auto-align result or manual)
    sources.push({ path: b.path, offset: Math.max(0, at), skip: at < 0 ? -at : 0, gainDb: 0, label: "added" });
  }
  if (!sources.length) throw new Error("找不到任何音訊");
  const lyricTrack = lyricInfo(u, s.lyricsTrack).track;
  const leveled = applyVolumes(assignRoles(sources, { mainFile: u.file, lyricTrack }), {
    volumes: s.volumes || {},
    choVolume: s.choVolume ?? DEFAULT_CHO_VOLUME,
  });
  if (!leveled.length) throw new Error("所有分軌都被設成靜音");
  const r = Math.min(1, Math.max(0, (+s.reverb || 0) / 100));
  const mix = [];
  for (const x of leveled) {
    if (!x.isolated || r === 0) {
      mix.push(x);
      continue;
    }
    if (r < 1) mix.push({ ...x, gainDb: x.gainDb + 20 * Math.log10(1 - r) });
    mix.push({ ...x, path: wetOf(x.path), gainDb: x.gainDb + 20 * Math.log10(r) });
  }
  const start = Math.max(0, +s.previewStart || 0);
  const end = start + (+s.previewLength || 15);
  const dir = path.join(OUT, "ui-preview");
  fs.mkdirSync(dir, { recursive: true });
  // Rotate two files so the browser never reads one that is being rewritten.
  const file = path.join(dir, `listen-${listenSeq++ % 2}.wav`);
  mixAudio(mix, file, { start, end });
  return { path: file, start, end, reverb: Math.round(r * 100), vocals: sources.filter((x) => x.isolated).length };
}

/* ---------------- jobs ---------------- */

const jobs = [];
let running = null;
const listeners = new Set();

function publicJob(j) {
  const { child, ...rest } = j;
  return rest;
}
function emit(j) {
  const msg = `data: ${JSON.stringify(publicJob(j))}\n\n`;
  for (const res of listeners) res.write(msg);
}

function buildArgs(s, kind, id) {
  const a = [s.ustx];
  for (const x of s.extras || []) a.push("--extra", x);
  for (const b of s.backings || []) {
    if (!b.path) continue;
    const at = b.offset === "auto" || b.offset == null || b.offset === "" ? "" : `@${Number(b.offset)}`;
    a.push("--add-audio", b.path + at);
  }
  if (s.noAutoAudio) a.push("--no-auto-audio");
  if (s.noLyrics) a.push("--no-lyrics");
  if (s.theme) a.push("--theme", s.theme);
  for (const k of ["title", "subtitle", "credit", "bg", "cover"]) if (s[k]) a.push(`--${k}`, String(s[k]));
  if (s.zoom && +s.zoom !== 1) a.push("--zoom", String(s.zoom));
  if (s.cursorArrive != null && isFinite(+s.cursorArrive) && +s.cursorArrive !== 70) a.push("--cursor-arrive", String(Math.round(+s.cursorArrive)));
  if (s.chara?.path && fs.existsSync(s.chara.path)) {
    a.push("--chara", s.chara.path, "--chara-layer", s.chara.layer === "front" ? "front" : "behind");
    for (const asp of ["landscape", "portrait"]) {
      const b = s.chara.box?.[asp];
      if (b && [b.x, b.y, b.w].every((v) => isFinite(+v))) a.push(`--chara-box-${asp}`, [b.x, b.y, b.w].map((v) => (+v).toFixed(4)).join(","));
    }
  }
  if (s.reverb != null) a.push("--reverb", String(s.reverb));
  for (const [file, v] of Object.entries(s.volumes || {})) if (isFinite(+v)) a.push("--volume", `${file}=${+v}`);
  if (s.choVolume != null && isFinite(+s.choVolume)) a.push("--cho-volume", String(+s.choVolume));
  if (s.f0) a.push("--f0", s.f0);
  if (s.lyricsTrack !== "" && s.lyricsTrack != null) a.push("--lyrics-track", String(s.lyricsTrack));
  if (s.lyricsText) {
    fs.mkdirSync(UI_DIR, { recursive: true });
    const f = path.join(UI_DIR, `lyrics-${crypto.createHash("sha1").update(s.ustx).digest("hex").slice(0, 10)}.txt`);
    fs.writeFileSync(f, s.lyricsText);
    a.push("--lyrics", f);
  }
  if (kind === "preview") {
    const st = Math.max(0, +s.previewStart || 0);
    a.push("--start", String(st), "--end", String(st + (+s.previewLength || 15)));
    a.push("--aspect", s.previewAspect || "landscape", "--quality", "draft", "--out", previewDir(id));
  } else {
    a.push("--aspect", s.aspect || "both", "--quality", s.quality || "standard", "--out", OUT);
    if (s.start) a.push("--start", String(s.start));
    if (s.end) a.push("--end", String(s.end));
  }
  a.push("--render");
  return a;
}

// Every preview gets its own folder: re-using one file name made the browser show a cached
// older render, and the ▶ of an older job played whatever was rendered last.
const PREVIEW_KEEP = 4;
function previewDir(id) {
  return path.join(OUT, "ui-preview", `p-${id.slice(0, 8)}`);
}
function prunePreviews() {
  const root = path.join(OUT, "ui-preview");
  const live = new Set(jobs.filter((j) => j.kind === "preview" && (j.status === "queued" || j.status === "running")).map((j) => path.basename(previewDir(j.id))));
  let dirs;
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && /^p-[0-9a-f]{8}$/.test(d.name));
  } catch {
    return;
  }
  dirs
    .map((d) => ({ name: d.name, t: fs.statSync(path.join(root, d.name)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
    .filter((d) => !live.has(d.name))
    .slice(PREVIEW_KEEP)
    .forEach((d) => fs.rmSync(path.join(root, d.name), { recursive: true, force: true }));
  // Drop outputs of pruned previews so their ▶ buttons disappear.
  for (const j of jobs)
    if (j.kind === "preview" && j.outputs.length && !fs.existsSync(previewDir(j.id))) {
      j.outputs = [];
      emit(j);
    }
}

function addJob(settings, kind) {
  if (!settings?.ustx || !fs.existsSync(settings.ustx)) throw new Error("找不到專案檔");
  const id = crypto.randomUUID();
  if (kind === "preview") prunePreviews();
  const j = {
    id,
    kind,
    name: path.basename(settings.ustx, ".ustx"),
    label: kind === "preview" ? `預覽 ${fmt(+settings.previewStart || 0)} 起 ${+settings.previewLength || 15} 秒` : "完整影片",
    args: buildArgs(settings, kind, id),
    status: "queued",
    progress: {},
    stage: "排隊中",
    log: [],
    outputs: [],
    error: null,
    created: Date.now(),
  };
  jobs.unshift(j);
  if (jobs.length > 30) jobs.splice(30).forEach((x) => x.child?.kill());
  emit(j);
  pump();
  return j;
}

const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

function pump() {
  if (running) return;
  const j = jobs.slice().reverse().find((x) => x.status === "queued");
  if (!j) return;
  running = j;
  j.status = "running";
  j.stage = "準備中";
  j.started = Date.now();
  emit(j);
  const child = spawn(process.execPath, [CLI, ...j.args], {
    cwd: ROOT,
    env: { ...process.env, SVS_PROGRESS: "1", FORCE_COLOR: "0" },
    detached: true,
  });
  j.child = child;
  let buf = "";
  const onLine = (line) => {
    if (!line.trim()) return;
    let m;
    if ((m = line.match(/^@svs-progress (\{.*\})/))) {
      const p = JSON.parse(m[1]);
      j.progress[p.aspect] = p.pct;
      j.stage = `輸出${p.aspect === "portrait" ? "直式" : "橫式"}`;
    } else if ((m = line.match(/^@svs-output (\{.*\})/))) {
      const o = JSON.parse(m[1]);
      j.progress[o.aspect] = 100;
      j.outputs.push(o);
    } else {
      j.log.push(line);
      if (j.log.length > 300) j.log.shift();
      if (/^• (Audio|Auto-aligned|Reverb|F0|Duration|Lyric|Project)/.test(line)) j.stage = line.slice(2, 80);
    }
    emit(j);
  };
  const onData = (d) => {
    buf += d.toString();
    const parts = buf.split(/\r?\n/);
    buf = parts.pop();
    parts.forEach(onLine);
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("close", (code) => {
    if (buf) onLine(buf);
    j.child = undefined;
    j.finished = Date.now();
    if (j.status === "cancelled") j.stage = "已取消";
    else if (code === 0) {
      j.status = "done";
      j.stage = "完成";
    } else {
      j.status = "failed";
      j.error = j.log.filter((l) => /^✖|Error|error/.test(l)).slice(-3).join("\n") || `結束代碼 ${code}`;
      j.stage = "失敗";
    }
    running = null;
    emit(j);
    pump();
  });
}

function cancelJob(id) {
  const j = jobs.find((x) => x.id === id);
  if (!j) return;
  if (j.status === "queued") {
    j.status = "cancelled";
    j.stage = "已取消";
    emit(j);
  } else if (j.status === "running" && j.child) {
    j.status = "cancelled";
    try {
      process.kill(-j.child.pid, "SIGTERM"); // the CLI and the HyperFrames render it started
    } catch {
      j.child.kill("SIGTERM");
    }
  }
}

/* ---------------- HTTP ---------------- */

const inOut = (p) => {
  try {
    const real = fs.realpathSync(p);
    return real === fs.realpathSync(OUT) || real.startsWith(fs.realpathSync(OUT) + path.sep);
  } catch {
    return false;
  }
};

function sendJson(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".mp4": "video/mp4", ".wav": "audio/wav" };

/* ---------------- image upload (立繪) ---------------- */
const UPLOAD_EXT = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
async function upload(req, url) {
  const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  const ext = UPLOAD_EXT[type];
  if (!ext) throw new Error("只支援 PNG、JPG、WebP、GIF 圖檔");
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 40 * 1024 * 1024) throw new Error("圖檔太大（上限 40 MB）");
    chunks.push(c);
  }
  const buf = Buffer.concat(chunks);
  const dir = path.join(OUT, ".ui", "uploads");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, crypto.createHash("sha1").update(buf).digest("hex").slice(0, 16) + ext);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  // Make sure ffmpeg can read it, and hand back its size for the placement editor.
  let w, h;
  try {
    [w, h] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file], { encoding: "utf8" })
      .trim()
      .split(",")
      .map(Number);
  } catch {}
  if (!(w > 0 && h > 0)) {
    fs.rmSync(file, { force: true });
    throw new Error("無法讀取這張圖");
  }
  const name = String(url.searchParams.get("name") || path.basename(file)).slice(0, 200);
  return { path: file, name, w, h };
}

function sendFile(req, res, file) {
  const st = fs.statSync(file);
  const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? +range[1] : 0;
    const end = range[2] ? Math.min(+range[2], st.size - 1) : st.size - 1;
    res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { "Content-Type": type, "Content-Length": st.size, "Accept-Ranges": "bytes", "Cache-Control": "no-store" });
    fs.createReadStream(file).pipe(res);
  }
}

async function readBody(req) {
  let s = "";
  for await (const c of req) {
    s += c;
    if (s.length > 5e6) throw new Error("body too large");
  }
  return s ? JSON.parse(s) : {};
}

export function startServer({ port = 5178, host = "127.0.0.1" } = {}) {
  const server = http.createServer(async (req, res) => {
    // Only this machine, only this UI: refuse other Host names (DNS rebinding) and cross-site POSTs.
    const hostOk = new RegExp(`^(127\\.0\\.0\\.1|localhost):${server.address().port}$`).test(req.headers.host || "");
    if (!hostOk) return sendJson(res, 403, { error: "forbidden host" });
    const url = new URL(req.url, `http://${req.headers.host}`);
    try {
      if (req.method === "POST") {
        if (req.headers["x-svs"] !== "1") return sendJson(res, 403, { error: "forbidden" });
        if (url.pathname === "/api/upload") return sendJson(res, 200, await upload(req, url));
        const body = await readBody(req);
        switch (url.pathname) {
          case "/api/pick":
            return sendJson(res, 200, await pickFile(body.kind));
          case "/api/inspect":
            return sendJson(res, 200, await inspect(body));
          case "/api/align":
            return sendJson(res, 200, align(body));
          case "/api/listen":
            return sendJson(res, 200, listen(body.settings || {}));
          case "/api/lyrics/auto":
            return sendJson(res, 200, lyricsAuto(body));
          case "/api/lyrics/check":
            return sendJson(res, 200, lyricsCheck(body));
          case "/api/jobs":
            return sendJson(res, 200, publicJob(addJob(body.settings, body.kind === "preview" ? "preview" : "full")));
          case "/api/jobs/cancel":
            cancelJob(body.id);
            return sendJson(res, 200, { ok: true });
          case "/api/jobs/clear":
            for (let i = jobs.length - 1; i >= 0; i--) if (!["running", "queued"].includes(jobs[i].status)) jobs.splice(i, 1);
            return sendJson(res, 200, { ok: true });
          case "/api/reveal":
            if (!inOut(body.path)) return sendJson(res, 403, { error: "outside output folder" });
            revealFile(body.path);
            return sendJson(res, 200, { ok: true });
        }
        return sendJson(res, 404, { error: "not found" });
      }
      if (url.pathname === "/api/meta")
        return sendJson(res, 200, {
          themes: Object.fromEntries(Object.entries(THEMES).map(([k, t]) => [k, { bg0: t.bg0, bg1: t.bg1, accent: t.tracks[0], accent2: t.tracks[1], blobs: t.blobs }])),
          out: OUT,
          home: HOME,
          layouts: Object.fromEntries(Object.entries(LAYOUTS).map(([k, l]) => [k, { W: l.W, H: l.H, ph: l.ph, rowH: l.rowH, roll: l.roll, lyr: l.lyr, hud: l.hud, prog: l.prog, chara: l.chara }])),
        });
      if (url.pathname === "/api/scan") return sendJson(res, 200, await scanUstx());
      if (url.pathname === "/api/jobs") return sendJson(res, 200, jobs.map(publicJob));
      if (url.pathname === "/api/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
        res.write(": hi\n\n");
        listeners.add(res);
        const ping = setInterval(() => res.write(": ping\n\n"), 20000);
        req.on("close", () => {
          clearInterval(ping);
          listeners.delete(res);
        });
        return;
      }
      if (url.pathname === "/api/media") {
        const p = url.searchParams.get("path");
        if (!p || !inOut(p) || !fs.existsSync(p)) return sendJson(res, 404, { error: "not found" });
        return sendFile(req, res, p);
      }
      // static UI
      const rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
      const file = path.join(PUBLIC, rel);
      if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return sendJson(res, 404, { error: "not found" });
      return sendFile(req, res, file);
    } catch (e) {
      return sendJson(res, 500, { error: e.message });
    }
  });
  return new Promise((resolve, reject) => {
    const tryListen = (p, left) => {
      server.once("error", (e) => (e.code === "EADDRINUSE" && left > 0 ? tryListen(p + 1, left - 1) : reject(e)));
      server.listen(p, host, () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
    };
    tryListen(port, 10);
  });
}

// Stop renders when the UI server exits.
for (const sig of ["SIGINT", "SIGTERM"])
  process.on(sig, () => {
    for (const j of jobs) if (j.child) try { process.kill(-j.child.pid, "SIGTERM"); } catch {}
    process.exit(0);
  });
