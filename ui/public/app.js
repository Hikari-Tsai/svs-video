// svs-video web UI. Talks to ui/server.mjs on this machine; settings are kept per project in localStorage.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const base = (p) => String(p || "").split(/[\\/]/).pop(); // macOS and Windows paths
const fmt = (t) => {
  if (t == null || isNaN(t)) return "—";
  const s = Math.max(0, t);
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};
const parseTime = (v) => {
  v = String(v || "").trim();
  if (!v) return "";
  const m = v.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
  if (m) return +m[1] * 60 + +m[2];
  return isNaN(+v) ? "" : +v;
};

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", "X-SVS": "1" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

let toastTimer;
function toast(msg, bad = false) {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast" + (bad ? " bad" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), bad ? 6000 : 3200);
}

const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      return v ? JSON.parse(v) : d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  },
};

/* ---------- quick listen (audio only, preview segment) ---------- */
const listening = { on: false, busy: false, again: false, timer: 0, seg: null };

function listenLabel() {
  const s = state.s;
  return `${fmt(s.previewStart || 0)}–${fmt((s.previewStart || 0) + (+s.previewLength || 15))}`;
}

// While listening, swap in the new mix after a slider settles.
function relisten() {
  if (!listening.on) return;
  clearTimeout(listening.timer);
  listening.timer = setTimeout(() => listenNow(true), 350);
}

function stopListening() {
  listening.on = false;
  clearTimeout(listening.timer);
  $("listenAudio").pause();
  $("listenBtn").textContent = "▶ 試聽";
  $("listenBtn").classList.remove("playing");
  idleListenNote();
}

function idleListenNote() {
  if (!listening.on) $("listenNote").textContent = `試聽預覽段落 ${listenLabel()}（起點在右邊「預覽起點」調整）`;
}

async function listenNow(keepPosition) {
  if (!state.s.ustx) return;
  if (listening.busy) {
    listening.again = true; // the slider moved again while mixing: redo once with the latest value
    return;
  }
  listening.busy = true;
  $("player").pause();
  const audio = $("listenAudio");
  const btn = $("listenBtn");
  const first = !listening.on;
  listening.on = true;
  btn.classList.add("playing");
  btn.textContent = "■ 停止";
  const note = $("listenNote");
  if (first) note.textContent = "混音中…（第一次要先算殘響，約幾秒）";
  try {
    const settings = {
      ...state.s,
      backings: state.s.backings.map((b) => ({ path: b.path, offset: b.offset === "auto" ? (b.align?.ok ? b.align.offset : 0) : +b.offset || 0 })),
    };
    const r = await api("/api/listen", { settings });
    if (!listening.on) return; // stopped while mixing
    const pos = keepPosition && listening.seg === `${r.start}|${r.end}` ? audio.currentTime : 0;
    listening.seg = `${r.start}|${r.end}`;
    audio.src = `/api/media?path=${encodeURIComponent(r.path)}&t=${Date.now()}`;
    await new Promise((ok, bad) => {
      const done = (e) => {
        audio.removeEventListener("loadedmetadata", done);
        audio.removeEventListener("error", done);
        e.type === "error" ? bad(new Error("無法播放混音檔")) : ok();
      };
      audio.addEventListener("loadedmetadata", done);
      audio.addEventListener("error", done);
    });
    audio.currentTime = Math.min(pos, Math.max(0, audio.duration - 0.05));
    await audio.play();
    note.textContent = `正在播 ${fmt(r.start)}–${fmt(r.end)} · 殘響 ${r.reverb ? r.reverb + "%" : "關閉"}${r.vocals ? "" : "（沒有找到人聲 WAV，殘響不會有變化）"}`;
  } catch (e) {
    stopListening();
    toast("試聽失敗：" + e.message, true);
  } finally {
    listening.busy = false;
    if (listening.again && listening.on) {
      listening.again = false;
      listenNow(true);
    }
    listening.again = false;
  }
}

const DEFAULTS = {
  extras: [], backings: [], theme: "night", aspect: "both", title: "", subtitle: "", credit: "", zoom: 1, reverb: 20, volumes: {}, f0: "auto",
  lyricsTrack: "", lyricsText: null, bg: "", cover: "", quality: "standard", previewStart: null, previewLength: 15, previewAspect: "landscape", start: "", end: "", chara: null, noLyrics: false, cursorArrive: 70,
};

const state = { meta: null, projects: [], info: null, s: null, jobs: new Map(), openLogs: new Set(), alignBusy: new Set() };
const save = () => state.s && store.set("svs:s:" + state.s.ustx, state.s);

/* ---------------- project ---------------- */

function renderProjects() {
  const q = $("projectSearch").value.trim().toLowerCase();
  const items = state.projects.filter((p) => !q || p.name.toLowerCase().includes(q) || p.dir.toLowerCase().includes(q));
  $("projectList").innerHTML = items.length
    ? items
        .slice(0, 80)
        .map((p) => `<li data-path="${esc(p.path)}" class="${state.s?.ustx === p.path ? "sel" : ""}" title="${esc(p.path)}"><span class="name">${esc(p.name.replace(/\.ustx$/, ""))}</span><span class="dir">${esc(p.dir)}</span></li>`)
        .join("")
    : `<li class="empty">${state.projects.length ? "沒有符合的專案" : "沒找到 .ustx，按「選擇檔案…」"}</li>`;
}

async function openProject(path, { quiet = false } = {}) {
  if (listening.on) stopListening();
  try {
    const info = await api("/api/inspect", { ustx: path, lyricsTrack: store.get("svs:s:" + path, {})?.lyricsTrack });
    const saved = store.get("svs:s:" + path, null);
    state.info = info;
    state.s = { ...structuredClone(DEFAULTS), ...(saved || {}), ustx: info.path };
    state.s.volumes ||= {};
    if (state.s.previewStart == null) state.s.previewStart = Math.min(30, Math.max(0, Math.floor(info.duration - 20)));
    // First time: pick up a backing track sitting next to the project.
    const hasWave = info.audio.sources.some((s) => s.label.startsWith("wave"));
    if (!saved && !hasWave && !info.audio.mixdown) {
      const near = info.backings.find((b) => b.near);
      if (near) {
        state.s.backings = [{ path: near.path, offset: "auto" }];
        toast(`已自動加入同資料夾的伴奏：${near.name}`);
      }
    }
    store.set("svs:last", info.path);
    save();
    document.body.classList.add("has-project");
    renderAll();
    for (const b of state.s.backings) if (b.offset === "auto" && !b.align) runAlign(b);
  } catch (e) {
    if (!quiet) toast("無法開啟專案：" + e.message, true);
  }
}

function renderInfo() {
  const i = state.info;
  const singer = i.tracks.find((t) => t.index === i.lyricTrack)?.singer || "";
  $("projectChip").innerHTML = `<b>${esc(i.name)}</b> · ${esc(i.dir)}`;
  $("projectChip").classList.remove("hidden");
  const lang = { ja: "日文", zh: "中文", ko: "韓文", latin: "英文/拼音" }[i.lang] || i.lang;
  $("projectInfo").innerHTML = [
    ["長度", fmt(i.duration)],
    ["曲速", i.tempos.join(" → ") + " BPM"],
    ["音符", i.notes],
    ["聲庫", singer || "—"],
    ["歌詞", lang],
  ]
    .map(([k, v]) => `<div class="stat"><span>${k}</span><b>${esc(v)}</b></div>`)
    .join("");
  $("projectInfo").classList.remove("hidden");
}

/* ---------------- audio ---------------- */

function renderVocals() {
  const a = state.info.audio;
  const rows = [];
  for (const s of a.sources) {
    if (s.label === "mixdown") rows.push(item("ok", s.name, "混音檔（含伴奏）：直接使用，不另外加殘響"));
    else if (s.isolated) rows.push(item("ok", s.name, "單獨人聲：用來分析唱法曲線、加殘響"));
    else rows.push(item("ok", s.name, "專案裡的伴奏（照 OpenUtau 的位置）"));
  }
  if (!a.hasVocal && !a.mixdown)
    rows.unshift(`<div class="note">找不到匯出的人聲 WAV。請在 OpenUtau 用 <b>File → Export Wav Files</b> 匯出（會存到專案旁的 Export 資料夾），再按 <button class="btn small" id="reinspect">重新檢查</button></div>`);
  for (const w of a.warnings.filter((w) => !/No exported vocal/.test(w))) rows.push(`<div class="note">${esc(w)}</div>`);
  $("vocalList").innerHTML = rows.join("");
  $("reinspect")?.addEventListener("click", () => openProject(state.s.ustx));
}

function item(level, name, sub, extra = "") {
  return `<div class="item"><span class="dot ${level === "ok" ? "" : level}"></span><div class="grow"><span class="fname" title="${esc(name)}">${esc(base(name))}</span><span class="sub">${sub}</span></div>${extra}</div>`;
}

function offsetText(v) {
  if (!v) return "從 0 秒開始";
  return v < 0 ? `跳過伴奏開頭 ${(-v).toFixed(2)} 秒` : `伴奏延後 ${v.toFixed(2)} 秒`;
}

function renderBackings() {
  const s = state.s;
  $("backingList").innerHTML = s.backings
    .map((b, i) => {
      const busy = state.alignBusy.has(b.path);
      const auto = b.offset === "auto";
      const val = auto ? (b.align?.ok ? b.align.offset : 0) : +b.offset;
      let sub, level = "ok";
      if (busy) sub = "正在自動對齊…";
      else if (auto && b.align && !b.align.ok) {
        level = "warn";
        sub = `沒辦法確定位置，先從 0 秒開始。推測是 ${b.align.guess.toFixed(2)} 秒 <button class="btn small" data-guess="${i}">用推測值</button>`;
      } else if (auto && b.align) sub = `自動對齊：${offsetText(val)}`;
      else if (auto) sub = "自動對齊";
      else sub = `手動：${offsetText(val)} <button class="btn small" data-auto="${i}">改回自動</button>`;
      const extra = `<div class="offset"><input type="text" inputmode="decimal" value="${busy ? "" : val.toFixed(2)}" data-off="${i}" aria-label="起點偏移（秒）" ${busy ? "disabled" : ""}/><span class="unit">秒</span></div><button class="x" data-rm="${i}" aria-label="移除伴奏">×</button>`;
      return item(level, b.path, sub, extra);
    })
    .join("");
  const used = new Set(s.backings.map((b) => b.path));
  const near = state.info.backings.filter((b) => b.near && !used.has(b.path));
  const far = state.info.backings.filter((b) => !b.near && !used.has(b.path));
  const opt = (b) => `<option value="${esc(b.path)}">${esc(b.name)}</option>`;
  renderMixer();
  $("backingSelect").innerHTML =
    `<option value="">${near.length + far.length ? "從資料夾加入伴奏…" : "資料夾裡沒有其他音檔"}</option>` +
    (near.length ? `<optgroup label="專案資料夾">${near.map(opt).join("")}</optgroup>` : "") +
    (far.length ? `<optgroup label="上一層資料夾">${far.map(opt).join("")}</optgroup>` : "");
}

async function runAlign(b) {
  state.alignBusy.add(b.path);
  renderBackings();
  try {
    b.align = await api("/api/align", { ustx: state.s.ustx, backing: b.path });
  } catch (e) {
    b.align = { ok: false, guess: 0, offset: 0 };
    toast("自動對齊失敗：" + e.message, true);
  }
  state.alignBusy.delete(b.path);
  save();
  renderBackings();
}

function addBacking(path) {
  if (!path || state.s.backings.some((b) => b.path === path)) return;
  const b = { path, offset: "auto" };
  state.s.backings.push(b);
  save();
  runAlign(b);
}

function renderExtras() {
  const ex = state.info.extras;
  $("extrasField").classList.toggle("hidden", !ex.length);
  $("extrasList").innerHTML = ex
    .map((p) => `<label><input type="checkbox" data-extra="${esc(p)}" ${state.s.extras.includes(p) ? "checked" : ""}/> ${esc(base(p).replace(/\.ustx$/, ""))}</label>`)
    .join("");
  renderMixer();
}

/* ---------------- mixer ---------------- */

const ROLE_NAME = { lead: "主唱", harmony: "和音", backing: "伴奏", mixdown: "混音" };

// Every track that goes into the mix, in the same order the CLI builds it.
function mixTracks() {
  const a = state.info.audio;
  const list = [];
  const add = (x) => list.some((y) => y.path === x.path) || list.push(x);
  if (!state.s.noAutoAudio) {
    a.sources.forEach(add);
    for (const p of state.s.extras) (a.extraAudio?.[p] || []).forEach(add);
  }
  for (const b of state.s.backings) add({ path: b.path, name: base(b.path), role: "backing", label: "added" });
  return list;
}

// Only volumes of tracks that are in the mix now (a removed backing keeps no stale setting in the job).
function activeVolumes() {
  const live = new Set(mixTracks().map((t) => t.path));
  return Object.fromEntries(Object.entries(state.s.volumes).filter(([p]) => live.has(p)));
}

function defaultVolume(t) {
  return t.role === "harmony" ? (state.s.choVolume ?? state.info.audio.choVolume ?? 65) : 100;
}

function volOut(v) {
  return v === 0 ? "靜音" : `${v}%`;
}

function renderMixer() {
  const tracks = mixTracks();
  $("mixerField").classList.toggle("hidden", !tracks.length);
  $("mixer").innerHTML = tracks
    .map((t) => {
      const set = state.s.volumes[t.path];
      const v = set ?? defaultVolume(t);
      return `<div class="mix-row ${set != null && set !== defaultVolume(t) ? "changed" : ""}" data-vrow="${esc(t.path)}">
        <span class="role ${t.role}">${ROLE_NAME[t.role] || "音軌"}</span>
        <span class="fname" title="${esc(t.path)}">${esc(base(t.name || t.path))}</span>
        <input type="range" min="0" max="150" step="5" value="${v}" data-vol="${esc(t.path)}" aria-label="${esc(base(t.name || t.path))} 音量" />
        <output class="${v === 0 ? "muted-out" : ""}">${volOut(v)}</output>
        <button class="x reset" data-vreset="${esc(t.path)}" aria-label="改回預設音量" title="改回預設（${defaultVolume(t)}%）">↺</button>
      </div>`;
    })
    .join("");
}

/* ---------------- look ---------------- */

function setSeg(id, v) {
  for (const b of $(id).querySelectorAll("button")) b.setAttribute("aria-checked", String(b.dataset.v === v));
}

function applyThemeColors() {
  const t = state.meta.themes[state.s?.theme || "night"];
  if (!t) return;
  document.documentElement.style.setProperty("--accent", t.accent);
  document.documentElement.style.setProperty("--accent2", t.accent2);
}

function renderLook() {
  const s = state.s;
  const i = state.info;
  setSeg("aspectSeg", s.aspect);
  const names = { night: "夜空", sakura: "櫻花", dusk: "黃昏", mint: "薄荷" };
  $("themeList").innerHTML = Object.entries(state.meta.themes)
    .map(([k, t]) => `<button class="swatch" data-theme="${k}" role="radio" aria-checked="${s.theme === k}"><i style="background:linear-gradient(135deg,${t.bg1},${t.bg0} 55%),${t.bg0};box-shadow:inset -10px -10px 0 -4px ${t.accent}"></i>${names[k] || k}</button>`)
    .join("");
  applyThemeColors();
  const singer = i.tracks.find((t) => t.index === (s.lyricsTrack !== "" ? +s.lyricsTrack : i.lyricTrack))?.singer;
  $("title").value = s.title;
  $("title").placeholder = i.name;
  $("subtitle").value = s.subtitle;
  $("subtitle").placeholder = singer ? `Vocal: ${singer}` : "";
  $("credit").value = s.credit;
  $("zoom").value = s.zoom;
  $("zoomOut").textContent = `${Math.round(s.zoom * 100)}%`;
  $("cursorArrive").value = s.cursorArrive ?? 70;
  $("cursorArriveOut").textContent = `${s.cursorArrive ?? 70}%`;
  $("f0").value = s.f0;
  $("reverb").value = s.reverb;
  $("reverbOut").textContent = s.reverb ? `${s.reverb}%` : "關閉";
  idleListenNote();
  $("lyricsTrack").innerHTML = i.tracks
    .filter((t) => t.notes > 0)
    .map((t) => `<option value="${t.index}">${esc(t.name)}${t.singer ? " · " + esc(t.singer) : ""}（${t.notes} 音符）</option>`)
    .join("");
  $("lyricsTrack").value = s.lyricsTrack !== "" ? s.lyricsTrack : i.lyricTrack;
  renderChara();
  for (const k of ["bg", "cover"]) {
    $(k + "Pick").innerHTML = `<span class="fname" title="${esc(s[k])}">${s[k] ? esc(base(s[k])) : "未設定"}</span><button class="btn small" data-pick="${k}">選擇…</button>${s[k] ? `<button class="x" data-clear="${k}" aria-label="清除">×</button>` : ""}`;
  }
}

/* ---------------- 立繪 ---------------- */

const chara = { aspect: "landscape", drag: null };
const MIN_W = 0.03;

function charaLayout() {
  return state.meta.layouts[chara.aspect];
}

function defaultBox(asp) {
  return { ...state.meta.layouts[asp].chara };
}

/** Box height as a fraction of the frame height (width is a fraction of the frame width). */
function boxHFrac(b, c = state.s.chara) {
  const L = charaLayout();
  return (b.w * L.W * c.ih) / c.iw / L.H;
}

function curBox() {
  const c = state.s.chara;
  c.box ||= {};
  c.box[chara.aspect] ||= defaultBox(chara.aspect);
  return c.box[chara.aspect];
}

function drawStage() {
  const L = charaLayout();
  const t = state.meta.themes[state.s?.theme || "night"];
  const stage = $("charaStage");
  for (const id of ["charaBack", "charaFront"]) {
    const cv = $(id);
    const r = stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.max(1, Math.round(r.width * dpr));
    cv.height = Math.max(1, Math.round(r.height * dpr));
  }
  const k = $("charaBack").width / L.W;
  // Background layer: the theme gradient.
  let g = $("charaBack").getContext("2d");
  g.setTransform(k, 0, 0, k, 0, 0);
  const rg = g.createRadialGradient(L.W / 2, 0, 0, L.W / 2, 0, Math.max(L.W, L.H) * 0.9);
  rg.addColorStop(0, t.bg1);
  rg.addColorStop(1, t.bg0);
  g.fillStyle = rg;
  g.fillRect(0, 0, L.W, L.H);
  // Notes layer: a sketch of the full-bleed roll, lyrics band and HUD.
  g = $("charaFront").getContext("2d");
  g.setTransform(k, 0, 0, k, 0, 0);
  g.clearRect(0, 0, L.W, L.H);
  g.strokeStyle = "rgba(255,255,255,.05)";
  g.lineWidth = 1;
  for (let y = L.roll.top % L.rowH; y < L.H; y += L.rowH) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(L.W, y);
    g.stroke();
  }
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const lead = t.tracks?.[0] || t.accent;
  let x = -40;
  let row = 6;
  while (x < L.W) {
    const w = 60 + rnd() * 220;
    row = Math.max(1, Math.min(Math.floor(L.roll.h / L.rowH) - 1, row + Math.round((rnd() - 0.5) * 5)));
    const y = L.roll.top + row * L.rowH;
    g.globalAlpha = x + w < L.ph ? 0.4 : 0.95;
    g.fillStyle = lead;
    roundRect(g, x, y + L.rowH * 0.09, w - 8, L.rowH * 0.82, L.rowH * 0.3);
    if (rnd() < 0.45) {
      g.globalAlpha *= 0.45;
      roundRect(g, x + 10, y - L.rowH * 3 + L.rowH * 0.09, w - 18, L.rowH * 0.82, L.rowH * 0.3);
    }
    x += w + rnd() * 30;
  }
  g.globalAlpha = 1;
  g.fillStyle = "rgba(255,255,255,.85)";
  g.fillRect(L.ph - 2, 0, 4, L.H);
  // Lyrics band
  if (!state.s.noLyrics) {
    const bandTop = L.lyr.cur - L.lyr.font * 1.3;
    const bandBot = L.lyr.next + L.lyr.font * 0.8;
    const lg = g.createLinearGradient(0, bandTop, 0, bandBot);
    lg.addColorStop(0, t.bg0 + "00");
    lg.addColorStop(0.3, t.bg0 + "b0");
    lg.addColorStop(0.7, t.bg0 + "b0");
    lg.addColorStop(1, t.bg0 + "00");
    g.fillStyle = lg;
    g.fillRect(0, bandTop, L.W, bandBot - bandTop);
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.fillStyle = "#fff";
    g.font = `700 ${L.lyr.font}px system-ui, sans-serif`;
    g.fillText("ここに歌詞が出ます", L.W / 2, L.lyr.cur);
    g.globalAlpha = 0.55;
    g.font = `700 ${L.lyr.font * L.lyr.nextScale}px system-ui, sans-serif`;
    g.fillText("次の行の歌詞", L.W / 2, L.lyr.next);
    g.globalAlpha = 1;
  }
  g.fillStyle = "#fff";
  g.textAlign = L.hud.align;
  g.font = `700 ${L.hud.title}px system-ui, sans-serif`;
  g.fillText(state.s.title || state.info?.name || "Title", L.hud.x + (L.hud.align === "left" ? L.hud.cover + 24 : 0), L.hud.y + L.hud.title);
  g.fillStyle = "rgba(255,255,255,.25)";
  g.fillRect(L.prog.x, L.prog.y, L.prog.w, 6);
  g.fillStyle = t.accent;
  g.fillRect(L.prog.x, L.prog.y, L.prog.w * 0.35, 6);
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.roundRect(x, y, Math.max(0, w), h, r);
  g.fill();
}

function placeBox() {
  const c = state.s.chara;
  if (!c) return;
  const b = curBox();
  const hf = boxHFrac(b);
  const el = $("charaBox");
  el.style.left = `${(b.x - b.w / 2) * 100}%`;
  el.style.top = `${(b.y - hf / 2) * 100}%`;
  el.style.width = `${b.w * 100}%`;
  el.style.height = `${hf * 100}%`;
  const L = charaLayout();
  $("charaSize").textContent = `${Math.round(b.w * L.W)} × ${Math.round(hf * L.H)} px（畫面 ${L.W}×${L.H}）`;
}

function renderChara() {
  const c = state.s.chara;
  if (c && !state.meta.layouts[chara.aspect]) chara.aspect = "landscape";
  // Follow the output aspect when only one is being rendered.
  if (state.s.aspect !== "both") chara.aspect = state.s.aspect;
  const stage = $("charaStage");
  stage.classList.toggle("portrait", chara.aspect === "portrait");
  stage.classList.toggle("empty", !c);
  stage.classList.toggle("front", c?.layer === "front");
  stage.classList.toggle("behind", c?.layer !== "front");
  setSeg("charaLayerSeg", c?.layer || "behind");
  setSeg("charaAspectSeg", chara.aspect);
  for (const b of $("charaAspectSeg").querySelectorAll("button")) b.disabled = state.s.aspect !== "both" && b.dataset.v !== state.s.aspect;
  $("charaName").textContent = c ? `${c.name}（${c.iw}×${c.ih}）` : "未設定。建議用去背 PNG，也可以直接把圖拖到下面的畫面";
  $("charaName").title = c?.path || "";
  $("charaClear").classList.toggle("hidden", !c);
  $("charaReset").disabled = !c;
  $("charaSize").textContent = "";
  if (c) {
    const src = `/api/media?path=${encodeURIComponent(c.path)}`;
    if ($("charaImg").getAttribute("src") !== src) $("charaImg").src = src;
    placeBox();
  } else $("charaImg").removeAttribute("src");
  requestAnimationFrame(drawStage);
}

async function uploadChara(file) {
  if (!file) return;
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return toast("只支援 PNG、JPG、WebP、GIF 圖檔", true);
  toast("上傳立繪中…");
  try {
    const res = await fetch(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "Content-Type": file.type, "X-SVS": "1" }, body: file });
    const r = await res.json();
    if (!res.ok) throw new Error(r.error || res.statusText);
    const prev = state.s.chara;
    state.s.chara = {
      path: r.path, name: r.name, iw: r.w, ih: r.h, layer: prev?.layer || "behind",
      box: prev?.box || { landscape: defaultBox("landscape"), portrait: defaultBox("portrait") },
    };
    // A much taller or wider image than before: keep its centre, but make sure it still fits on screen.
    for (const asp of ["landscape", "portrait"]) {
      const L = state.meta.layouts[asp];
      const b = state.s.chara.box[asp];
      const hf = (b.w * L.W * r.h) / r.w / L.H;
      if (hf > 1.2) b.w *= 1.2 / hf;
    }
    save();
    renderChara();
    toast("立繪已加入，拖曳調整位置");
  } catch (e) {
    toast("上傳失敗：" + e.message, true);
  }
}

function bindChara() {
  $("charaFile").addEventListener("change", (e) => {
    uploadChara(e.target.files[0]);
    e.target.value = "";
  });
  $("charaClear").addEventListener("click", () => {
    state.s.chara = null;
    save();
    renderChara();
  });
  $("charaReset").addEventListener("click", () => {
    if (!state.s.chara) return;
    state.s.chara.box[chara.aspect] = defaultBox(chara.aspect);
    save();
    placeBox();
  });
  $("charaLayerSeg").addEventListener("click", (e) => {
    const v = e.target.dataset.v;
    if (!v || !state.s.chara) return;
    state.s.chara.layer = v;
    save();
    renderChara();
  });
  $("charaAspectSeg").addEventListener("click", (e) => {
    const v = e.target.dataset.v;
    if (!v || e.target.disabled) return;
    chara.aspect = v;
    renderChara();
  });

  const stage = $("charaStage");
  stage.addEventListener("dragover", (e) => {
    if (![...e.dataTransfer.types].includes("Files")) return;
    e.preventDefault();
    stage.classList.add("drop");
  });
  stage.addEventListener("dragleave", () => stage.classList.remove("drop"));
  stage.addEventListener("drop", (e) => {
    e.preventDefault();
    stage.classList.remove("drop");
    uploadChara(e.dataTransfer.files[0]);
  });

  // Pointer: drag the box to move it; drag a corner to resize around the opposite corner (aspect ratio kept).
  const box = $("charaBox");
  const frac = (e) => {
    const r = stage.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  box.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !state.s.chara) return;
    e.preventDefault();
    box.focus();
    box.setPointerCapture(e.pointerId);
    const b = curBox();
    const hf = boxHFrac(b);
    const [px, py] = frac(e);
    const corner = e.target.dataset?.c;
    if (corner) {
      // Anchor = the corner opposite the one grabbed.
      const ax = corner.includes("w") ? b.x + b.w / 2 : b.x - b.w / 2;
      const ay = corner.includes("n") ? b.y + hf / 2 : b.y - hf / 2;
      chara.drag = { mode: "resize", ax, ay, sx: corner.includes("w") ? -1 : 1, sy: corner.includes("n") ? -1 : 1 };
    } else chara.drag = { mode: "move", dx: px - b.x, dy: py - b.y };
    box.classList.add("dragging", "active");
  });
  box.addEventListener("pointermove", (e) => {
    const d = chara.drag;
    if (!d) return;
    const b = curBox();
    const [px, py] = frac(e);
    if (d.mode === "move") {
      b.x = Math.min(1.2, Math.max(-0.2, px - d.dx));
      b.y = Math.min(1.2, Math.max(-0.2, py - d.dy));
    } else {
      const L = charaLayout();
      const c = state.s.chara;
      const ratio = (L.H * c.iw) / (L.W * c.ih); // width fraction per height fraction
      // Whichever axis the pointer went further along drives the size.
      const w = Math.max(MIN_W, Math.max((px - d.ax) * d.sx, (py - d.ay) * d.sy * ratio), 0);
      const hf = w / ratio;
      b.w = Math.min(3, w);
      b.x = d.ax + (d.sx * b.w) / 2;
      b.y = d.ay + (d.sy * hf) / 2;
    }
    placeBox();
  });
  const end = () => {
    if (!chara.drag) return;
    chara.drag = null;
    box.classList.remove("dragging", "active");
    save();
  };
  box.addEventListener("pointerup", end);
  box.addEventListener("pointercancel", end);

  const scale = (f) => {
    const b = curBox();
    b.w = Math.min(3, Math.max(MIN_W, b.w * f));
    placeBox();
    clearTimeout(chara.saveT);
    chara.saveT = setTimeout(save, 250);
  };
  box.addEventListener(
    "wheel",
    (e) => {
      if (!state.s?.chara) return;
      e.preventDefault();
      scale(Math.exp(-e.deltaY * 0.0015));
    },
    { passive: false },
  );
  box.addEventListener("keydown", (e) => {
    if (!state.s.chara) return;
    const b = curBox();
    const step = e.shiftKey ? 0.02 : 0.004;
    const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (mv) {
      b.x += mv[0];
      b.y += mv[1];
      placeBox();
    } else if (e.key === "+" || e.key === "=") scale(1.05);
    else if (e.key === "-") scale(1 / 1.05);
    else return;
    e.preventDefault();
    clearTimeout(chara.saveT);
    chara.saveT = setTimeout(save, 250);
  });
  new ResizeObserver(() => state.s && drawStage()).observe(stage);
}

/* ---------------- lyrics ---------------- */

function renderLyricsStatus() {
  const s = state.s;
  $("showLyrics").checked = !s.noLyrics;
  $("editLyrics").disabled = !!s.noLyrics;
  $("resetLyrics").disabled = !!s.noLyrics;
  if (s.noLyrics) {
    $("lyricsStatus").textContent = "字幕已關閉：影片不顯示歌詞，捲簾會往下多用歌詞的空間。音符上的小字仍會保留。";
    $("resetLyrics").classList.toggle("hidden", !s.lyricsText);
    return;
  }
  const custom = !!s.lyricsText;
  const n = custom ? s.lyricsText.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).length : 0;
  $("lyricsStatus").textContent = custom ? `使用自訂歌詞（${n} 行）。` : `目前是自動分行（${state.info.syllables} 個音節）。可以把假名換成漢字、調整每一行在哪裡斷開。`;
  $("resetLyrics").classList.toggle("hidden", !custom);
}

let checkTimer;
async function openLyrics() {
  const s = state.s;
  let text = s.lyricsText;
  if (!text) text = (await api("/api/lyrics/auto", { ustx: s.ustx, lyricsTrack: s.lyricsTrack })).text;
  $("lyricsText").value = text;
  $("lyricsModal").classList.remove("hidden");
  $("lyricsText").focus();
  $("lyricsText").setSelectionRange(0, 0);
  $("lyricsText").scrollTop = 0;
  checkLyrics();
}
async function checkLyrics() {
  const r = await api("/api/lyrics/check", { ustx: state.s.ustx, lyricsTrack: state.s.lyricsTrack, text: $("lyricsText").value });
  // One row per textarea line (blank / # lines get an empty row) so both sides line up and scroll together.
  let k = 0;
  $("lyricsCheck").innerHTML = $("lyricsText")
    .value.split("\n")
    .map((raw) => {
      const t = raw.trim();
      if (!t || t.startsWith("#")) return `<div class="ln"></div>`;
      const l = r.lines[k++];
      if (!l) return `<div class="ln"></div>`;
      return `<div class="ln${l.over ? " over" : ""}"><span class="t">${fmt(l.t0)}</span><span class="s" title="${esc(l.sung)}">${esc(l.sung) || "（超出音符數）"}</span><span class="c">${l.count}</span></div>`;
    })
    .join("");
  $("lyricsCheck").scrollTop = $("lyricsText").scrollTop;
  const diff = r.have - r.need;
  $("lyricsSummary").innerHTML = r.ok
    ? `<span style="color:var(--ok)">✓ 對到全部 ${r.need} 個音符</span>`
    : `<span style="color:var(--bad)">${diff > 0 ? `多了 ${diff} 個` : `少了 ${-diff} 個`}（${r.have} / ${r.need}）</span>：找出灰字和歌詞對不起來的那一行`;
  $("saveLyrics").disabled = !r.ok;
}

/* ---------------- preview / output ---------------- */

function renderOutput() {
  const s = state.s;
  const d = state.info.duration;
  $("previewStart").max = Math.max(0, Math.floor(d - 3));
  $("previewStart").value = s.previewStart;
  $("previewStartOut").textContent = fmt(s.previewStart);
  $("previewLength").value = String(s.previewLength);
  setSeg("previewAspectSeg", s.previewAspect);
  $("quality").value = s.quality;
  $("rangeStart").value = s.start === "" ? "" : fmt(s.start);
  $("rangeEnd").value = s.end === "" ? "" : fmt(s.end);
  renderNote();
}
function renderNote() {
  const s = state.s;
  const len = Math.max(0, (s.end === "" ? state.info.duration + 3 : s.end) - (s.start === "" ? 0 : s.start));
  const n = s.aspect === "both" ? 2 : 1;
  const k = { draft: 0.7, standard: 1.3, high: 2 }[s.quality] || 1.3;
  const min = Math.max(1, Math.round((len * k * n) / 60));
  $("renderNote").textContent = `${n === 2 ? "橫式＋直式" : s.aspect === "portrait" ? "直式" : "橫式"}，${fmt(len)} 長，預估約 ${min} 分鐘。輸出到 svs-video/out/。`;
}

// Jobs started from this tab: only these previews autoplay here (other open tabs get the same events).
const myJobs = new Set();
// One player at a time across tabs: when this tab starts playing, the others pause.
const playerBus = "BroadcastChannel" in window ? new BroadcastChannel("svs-player") : null;
const tabId = Math.random().toString(36).slice(2);

async function startJob(kind) {
  try {
    const settings = { ...state.s, backings: state.s.backings.map((b) => ({ path: b.path, offset: b.offset })), volumes: activeVolumes() };
    const job = await api("/api/jobs", { kind, settings });
    if (job?.id) myJobs.add(job.id);
    toast(kind === "preview" ? "開始輸出預覽…" : "已加入輸出佇列");
  } catch (e) {
    toast(e.message, true);
  }
}

/* ---------------- jobs ---------------- */

const STATUS = { queued: "排隊中", running: "進行中", done: "完成", failed: "失敗", cancelled: "已取消" };
function renderJobs() {
  const jobs = [...state.jobs.values()].sort((a, b) => b.created - a.created);
  $("jobsEmpty").classList.toggle("hidden", jobs.length > 0);
  $("jobList").innerHTML = jobs
    .map((j) => {
      const aspects = Object.keys(j.progress);
      const bars = aspects
        .map((a) => `<div class="bar"><span>${a === "portrait" ? "直式" : "橫式"}</span><div class="track"><div class="fill" style="width:${j.progress[a]}%"></div></div><span class="pct">${j.progress[a]}%</span></div>`)
        .join("");
      const acts = [];
      if (j.status === "running" || j.status === "queued") acts.push(`<button class="btn small" data-cancel="${j.id}">取消</button>`);
      for (const o of j.outputs) acts.push(`<button class="btn small" data-play="${esc(o.mp4)}" data-aspect="${o.aspect}" data-ver="${j.finished || ""}">▶ 播放${o.aspect === "portrait" ? "直式" : "橫式"}</button>`);
      if (j.outputs.length) acts.push(`<button class="btn small" data-reveal="${esc(j.outputs[0].mp4)}">在 Finder 顯示</button>`);
      acts.push(`<button class="btn small ghost" data-log="${j.id}">${state.openLogs.has(j.id) ? "隱藏記錄" : "記錄"}</button>`);
      const elapsed = j.started ? ((j.finished || Date.now()) - j.started) / 1000 : 0;
      return `<li class="job">
        <div class="job-top"><span class="title">${esc(j.name)} · ${esc(j.label)}</span><span class="badge ${j.status}">${STATUS[j.status]}${j.status === "done" ? ` · ${fmt(elapsed)}` : ""}</span></div>
        <div class="stage-text">${esc(j.stage || "")}</div>
        ${bars ? `<div class="bars">${bars}</div>` : ""}
        ${j.error ? `<div class="err">${esc(j.error)}</div>` : ""}
        <div class="job-actions">${acts.join("")}</div>
        ${state.openLogs.has(j.id) ? `<pre>${esc(j.log.join("\n"))}</pre>` : ""}
      </li>`;
    })
    .join("");
}

function play(path, aspect, ver) {
  const v = $("player");
  // Version tag so a re-rendered file is never served from the browser's media cache.
  v.src = "/api/media?path=" + encodeURIComponent(path) + "&v=" + (ver || Date.now());
  $("stage").classList.toggle("portrait", aspect === "portrait");
  $("stageEmpty").classList.add("hidden");
  v.play().catch(() => {});
  $("cardPreview").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function onJob(j) {
  const prev = state.jobs.get(j.id);
  state.jobs.set(j.id, j);
  renderJobs();
  if (prev && prev.status !== "done" && j.status === "done") {
    if (j.kind === "preview" && j.outputs[0] && myJobs.has(j.id)) play(j.outputs[0].mp4, j.outputs[0].aspect, j.finished);
    else toast("影片輸出完成！");
  }
  if (prev && prev.status !== "failed" && j.status === "failed") toast("輸出失敗：" + (j.error || ""), true);
}

/* ---------------- wiring ---------------- */

function renderAll() {
  renderProjects();
  renderInfo();
  renderVocals();
  renderBackings();
  renderExtras();
  renderLook();
  renderLyricsStatus();
  renderOutput();
}

function bind() {
  bindChara();
  $("projectSearch").addEventListener("input", renderProjects);
  // A full .ustx path pasted into the search box opens that project on Enter (Windows "Copy as path" adds quotes).
  $("projectSearch").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const v = e.target.value.trim().replace(/^"(.*)"$/, "$1");
    if (/\.ustx$/i.test(v) && /[\\/]/.test(v)) openProject(v);
  });
  $("projectList").addEventListener("click", (e) => {
    const li = e.target.closest("li[data-path]");
    if (li) openProject(li.dataset.path);
  });
  $("pickProject").addEventListener("click", async () => {
    const r = await api("/api/pick", { kind: "ustx" });
    if (r.path) openProject(r.path);
    else if (r.error) toast(r.error, true);
  });

  $("backingSelect").addEventListener("change", (e) => {
    addBacking(e.target.value);
    e.target.value = "";
  });
  $("pickBacking").addEventListener("click", async () => {
    const r = await api("/api/pick", { kind: "audio" });
    if (r.path) addBacking(r.path);
  });
  $("backingList").addEventListener("click", (e) => {
    const t = e.target;
    const s = state.s;
    if (t.dataset.rm != null) {
      s.backings.splice(+t.dataset.rm, 1);
      relisten();
    }
    else if (t.dataset.auto != null) {
      const b = s.backings[+t.dataset.auto];
      b.offset = "auto";
      if (!b.align) runAlign(b);
    } else if (t.dataset.guess != null) {
      const b = s.backings[+t.dataset.guess];
      b.offset = Math.round(b.align.guess * 100) / 100;
    } else return;
    save();
    renderBackings();
  });
  $("backingList").addEventListener("change", (e) => {
    const i = e.target.dataset.off;
    if (i == null) return;
    const v = parseFloat(e.target.value);
    if (isNaN(v)) return renderBackings();
    state.s.backings[+i].offset = Math.round(v * 100) / 100;
    save();
    renderBackings();
  });
  $("extrasList").addEventListener("change", (e) => {
    const p = e.target.dataset.extra;
    if (!p) return;
    state.s.extras = e.target.checked ? [...state.s.extras, p] : state.s.extras.filter((x) => x !== p);
    save();
    renderMixer();
    relisten();
  });
  $("reverb").addEventListener("input", (e) => {
    state.s.reverb = +e.target.value;
    $("reverbOut").textContent = state.s.reverb ? `${state.s.reverb}%` : "關閉";
    save();
    relisten();
  });
  $("mixer").addEventListener("input", (e) => {
    const p = e.target.dataset.vol;
    if (p == null) return;
    const v = +e.target.value;
    state.s.volumes[p] = v;
    const row = e.target.closest(".mix-row");
    const out = row.querySelector("output");
    out.textContent = volOut(v);
    out.classList.toggle("muted-out", v === 0);
    const t = mixTracks().find((x) => x.path === p);
    row.classList.toggle("changed", !!t && v !== defaultVolume(t));
    save();
    relisten();
  });
  $("mixer").addEventListener("click", (e) => {
    const p = e.target.dataset.vreset;
    if (p == null) return;
    delete state.s.volumes[p];
    save();
    renderMixer();
    relisten();
  });
  $("listenBtn").addEventListener("click", () => {
    if (listening.on) stopListening();
    else listenNow(false);
  });
  $("listenAudio").loop = true; // keep looping the segment so the slider can be tuned by ear
  // Never play the audio-only listen and the preview video at the same time (two offset soundtracks).
  $("player").addEventListener("play", () => {
    if (listening.on) stopListening();
    playerBus?.postMessage({ from: tabId });
  });
  $("listenAudio").addEventListener("play", () => playerBus?.postMessage({ from: tabId }));
  playerBus?.addEventListener("message", (e) => {
    if (e.data?.from === tabId) return;
    $("player").pause();
    if (listening.on) stopListening();
  });

  $("aspectSeg").addEventListener("click", (e) => {
    const v = e.target.dataset.v;
    if (!v) return;
    state.s.aspect = v;
    setSeg("aspectSeg", v);
    if (v !== "both") {
      state.s.previewAspect = v;
      setSeg("previewAspectSeg", v);
    }
    save();
    renderNote();
    renderChara();
  });
  $("themeList").addEventListener("click", (e) => {
    const b = e.target.closest("[data-theme]");
    if (!b) return;
    state.s.theme = b.dataset.theme;
    save();
    renderLook();
  });
  for (const k of ["title", "subtitle", "credit"])
    $(k).addEventListener("input", (e) => {
      state.s[k] = e.target.value;
      save();
    });
  $("zoom").addEventListener("input", (e) => {
    state.s.zoom = +e.target.value;
    $("zoomOut").textContent = `${Math.round(state.s.zoom * 100)}%`;
    save();
  });
  $("cursorArrive").addEventListener("input", (e) => {
    state.s.cursorArrive = +e.target.value;
    $("cursorArriveOut").textContent = `${state.s.cursorArrive}%`;
    save();
  });
  $("f0").addEventListener("change", (e) => {
    state.s.f0 = e.target.value;
    save();
  });
  $("lyricsTrack").addEventListener("change", async (e) => {
    state.s.lyricsTrack = e.target.value;
    if (state.s.lyricsText) {
      state.s.lyricsText = null;
      toast("換了歌詞軌，自訂歌詞已改回自動分行");
    }
    save();
    state.info = await api("/api/inspect", { ustx: state.s.ustx, lyricsTrack: state.s.lyricsTrack });
    renderLook();
    renderLyricsStatus();
  });
  document.addEventListener("click", async (e) => {
    const pick = e.target.dataset?.pick;
    const clear = e.target.dataset?.clear;
    if (pick) {
      const r = await api("/api/pick", { kind: "image" });
      if (r.path) state.s[pick] = r.path;
    } else if (clear) state.s[clear] = "";
    else return;
    save();
    renderLook();
  });

  $("showLyrics").addEventListener("change", (e) => {
    state.s.noLyrics = !e.target.checked;
    save();
    renderLyricsStatus();
    drawStage();
  });
  $("editLyrics").addEventListener("click", () => openLyrics().catch((e) => toast(e.message, true)));
  $("resetLyrics").addEventListener("click", () => {
    state.s.lyricsText = null;
    save();
    renderLyricsStatus();
  });
  $("lyricsText").addEventListener("input", () => {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(() => checkLyrics().catch(() => {}), 250);
  });
  $("lyricsText").addEventListener("scroll", () => ($("lyricsCheck").scrollTop = $("lyricsText").scrollTop));
  $("lyricsAutoBtn").addEventListener("click", async () => {
    $("lyricsText").value = (await api("/api/lyrics/auto", { ustx: state.s.ustx, lyricsTrack: state.s.lyricsTrack })).text;
    checkLyrics();
  });
  $("saveLyrics").addEventListener("click", () => {
    state.s.lyricsText = $("lyricsText").value;
    save();
    renderLyricsStatus();
    $("lyricsModal").classList.add("hidden");
    toast("歌詞已套用，下次預覽或輸出就會使用");
  });
  const closeModal = () => $("lyricsModal").classList.add("hidden");
  $("closeLyrics").addEventListener("click", closeModal);
  $("lyricsModal").addEventListener("click", (e) => e.target === $("lyricsModal") && closeModal());
  document.addEventListener("keydown", (e) => e.key === "Escape" && closeModal());

  $("previewStart").addEventListener("input", (e) => {
    state.s.previewStart = +e.target.value;
    $("previewStartOut").textContent = fmt(state.s.previewStart);
    idleListenNote();
    save();
  });
  $("previewLength").addEventListener("change", (e) => {
    state.s.previewLength = +e.target.value;
    idleListenNote();
    save();
  });
  $("previewAspectSeg").addEventListener("click", (e) => {
    const v = e.target.dataset.v;
    if (!v) return;
    state.s.previewAspect = v;
    setSeg("previewAspectSeg", v);
    save();
  });
  $("quality").addEventListener("change", (e) => {
    state.s.quality = e.target.value;
    save();
    renderNote();
  });
  for (const k of ["Start", "End"])
    $("range" + k).addEventListener("change", (e) => {
      state.s[k.toLowerCase()] = parseTime(e.target.value);
      save();
      renderOutput();
    });
  $("previewBtn").addEventListener("click", () => startJob("preview"));
  $("renderBtn").addEventListener("click", () => startJob("full"));

  $("jobList").addEventListener("click", async (e) => {
    const d = e.target.dataset;
    if (d.cancel) await api("/api/jobs/cancel", { id: d.cancel });
    else if (d.play) play(d.play, d.aspect, d.ver);
    else if (d.reveal) await api("/api/reveal", { path: d.reveal });
    else if (d.log) {
      state.openLogs.has(d.log) ? state.openLogs.delete(d.log) : state.openLogs.add(d.log);
      renderJobs();
    }
  });
  $("clearJobs").addEventListener("click", async () => {
    await api("/api/jobs/clear", {});
    for (const [id, j] of state.jobs) if (!["running", "queued"].includes(j.status)) state.jobs.delete(id);
    renderJobs();
  });
}

async function init() {
  bind();
  state.meta = await api("/api/meta");
  for (const j of await api("/api/jobs")) state.jobs.set(j.id, j);
  renderJobs();
  const es = new EventSource("/api/events");
  es.onmessage = (e) => onJob(JSON.parse(e.data));
  $("projectList").innerHTML = `<li class="empty">正在找 .ustx…</li>`;
  state.projects = await api("/api/scan");
  renderProjects();
  const last = store.get("svs:last", null);
  if (last) openProject(last, { quiet: true });
}
init().catch((e) => toast("初始化失敗：" + e.message, true));
