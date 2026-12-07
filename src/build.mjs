// Write a HyperFrames project (index.html + scene files) for one aspect ratio.
import fs from "node:fs";
import path from "node:path";

export const LAYOUTS = {
  landscape: {
    W: 1920,
    H: 1080,
    pps: 360, // piano-roll pixels per second
    ph: 560, // playhead x
    roll: { top: 170, h: 580 },
    rowH: 44, // px per semitone (note bar = 82% of it)
    lyr: { cur: 822, next: 920, font: 68, nextScale: 0.58, maxW: 1500 },
    maxChars: 16,
    hud: { x: 120, y: 70, title: 40, sub: 28, align: "left", cover: 96 },
    prog: { x: 120, y: 1004, w: 1680 },
    intro: { title: 104, sub: 30 },
    chara: { x: 0.84, y: 0.6, w: 0.24 }, // default 立繪 box: centre x/y and width, as fractions of the frame
  },
  portrait: {
    W: 1080,
    H: 1920,
    pps: 380,
    ph: 300,
    roll: { top: 380, h: 900 },
    rowH: 56,
    lyr: { cur: 1384, next: 1486, font: 66, nextScale: 0.6, maxW: 880 },
    maxChars: 11,
    hud: { x: 540, y: 236, title: 58, sub: 30, align: "center", cover: 132 },
    prog: { x: 108, y: 1590, w: 864 },
    intro: { title: 88, sub: 28 },
    chara: { x: 0.74, y: 0.68, w: 0.5 },
  },
};

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fontCss(lang) {
  // Bundled Latin faces resolve by name; Chinese falls back to a system font via local():
  // PingFang on macOS, Microsoft JhengHei / YaHei on Windows, Noto Sans CJK on Linux.
  return `
    @font-face { font-family: "SVS Han"; font-weight: 400; src: local("PingFangTC-Regular"), local("PingFang TC"), local("PingFangSC-Regular"),
      local("Microsoft JhengHei"), local("Microsoft JhengHei UI"), local("Microsoft YaHei"), local("Noto Sans CJK TC"), local("Noto Sans CJK JP"); }
    @font-face { font-family: "SVS Han"; font-weight: 700; src: local("PingFangTC-Semibold"), local("PingFangSC-Semibold"), local("PingFang TC"),
      local("Microsoft JhengHei Bold"), local("Microsoft JhengHei UI Bold"), local("Microsoft YaHei Bold"), local("Noto Sans CJK TC Bold"), local("Noto Sans CJK JP Bold"); }
    :root { --f-lyric: ${lang === "zh" ? '"SVS Han", "Noto Sans JP"' : lang === "latin" ? '"Outfit", "Noto Sans JP", "SVS Han"' : '"Noto Sans JP", "SVS Han"'}, sans-serif;
            --f-title: "Outfit", ${lang === "zh" ? '"SVS Han", "Noto Sans JP"' : '"Noto Sans JP", "SVS Han"'}, sans-serif; }`;
}

const TL_LEAD = 30; // seconds of headroom before 0 for animations that started earlier (see scene())

function scene(id, L, style, body, script) {
  return `<template>
  <style>
    ${style}
  </style>
  <div id="root" data-composition-id="${id}" data-width="${L.W}" data-height="${L.H}">
${body}
  </div>
  <script>
    (() => {
      // Animations are placed on an inner timeline shifted by LEAD seconds, so a note or lyric that began
      // before the clip start (negative time, e.g. a preview cut mid-song) keeps a valid position. GSAP
      // would otherwise move every child later until the earliest one sits at 0, putting the whole
      // layer out of sync with the audio. The registered timeline plays the inner one 1:1 from LEAD.
      const LEAD = ${TL_LEAD};
      const inner = gsap.timeline({ paused: true });
      const at = (p) => (typeof p === "number" ? Math.max(0, p + LEAD) : LEAD);
      const tl = {
        to: (t, v, p) => (inner.to(t, v, at(p)), tl),
        fromTo: (t, a, b, p) => (inner.fromTo(t, a, b, at(p)), tl),
        set: (t, v, p) => (inner.set(t, v, at(p)), tl),
      };
${script}
      const outer = gsap.timeline({ paused: true });
      outer.add(inner.tweenFromTo(LEAD, LEAD + Math.max(0.001, inner.duration() - LEAD), { ease: "none" }), 0);
      window.__timelines["${id}"] = outer;
    })();
  </script>
</template>
`;
}

/* ---------------- background ---------------- */
/* ---------- colour helpers ---------- */
function hexToHsl(hex) {
  const v = parseInt(hex.slice(1, 7), 16);
  const r = ((v >> 16) & 255) / 255, g = ((v >> 8) & 255) / 255, b = (v & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}
function hslToHex(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return "#" + [r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("");
}
/** Harmony note colour: the lead colour's hue, with less saturation; several harmony tracks differ a little in lightness. */
export function harmonyColor(lead, k = 1) {
  const [h, s, l] = hexToHsl(lead);
  const shift = [0, 0.06, -0.06, 0.12][(k - 1) % 4];
  return hslToHex(h, s * 0.45, Math.min(0.9, Math.max(0.45, l + shift)));
}

function bgScene(ctx) {
  const { L, theme, D, hasBg } = ctx;
  const rnd = mulberry32(7);
  const parts = [];
  for (let i = 0; i < 34; i++) {
    const size = r2(2 + rnd() * 5);
    parts.push({
      x: r2(rnd() * L.W),
      size,
      speed: r2(18 + rnd() * 40), // px per second upward
      off: r2(rnd() * (L.H + 40)),
      a: r2(0.12 + rnd() * 0.35),
      sway: r2(8 + rnd() * 24),
      ph: r2(rnd() * 6.28),
    });
  }
  const blobs = theme.blobs.map((c, i) => ({
    c,
    size: Math.round(Math.max(L.W, L.H) * (0.75 + i * 0.12)),
    x: [0.18, 0.78, 0.5][i] * L.W,
    y: [0.28, 0.35, 0.85][i] * L.H,
    ax: [0.1, 0.12, 0.16][i] * L.W,
    ay: [0.08, 0.1, 0.06][i] * L.H,
    fx: [0.021, 0.017, 0.013][i],
    fy: [0.016, 0.023, 0.019][i],
  }));
  const style = `
    #root { position: absolute; inset: 0; overflow: hidden; background: radial-gradient(120% 90% at 50% 0%, ${theme.bg1} 0%, ${theme.bg0} 70%); }
    .bg-blob { position: absolute; left: 0; top: 0; border-radius: 50%; opacity: ${hasBg ? 0.28 : 0.55}; mix-blend-mode: screen; }
    #bg-photo { position: absolute; inset: 0; }
    #bg-photo-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    #bg-veil { position: absolute; inset: 0; background: linear-gradient(180deg, ${theme.bg0}99 0%, ${theme.bg0}40 40%, ${theme.bg0}cc 100%); }
    #bg-vignette { position: absolute; inset: 0; background: radial-gradient(110% 80% at 50% 50%, transparent 55%, ${theme.bg0}d9 100%); }
    .bg-p { position: absolute; left: 0; top: 0; border-radius: 50%; background: ${theme.ink}; }`;
  const body = [
    hasBg
      ? `    <div id="bg-photo" class="clip" data-start="0" data-duration="${D}" data-track-index="0"><img id="bg-photo-img" src="assets/bg.jpg" alt="" /></div>`
      : "",
    ...blobs.map(
      (b, i) =>
        `    <div class="bg-blob" id="bg-blob-${i}" style="width:${b.size}px;height:${b.size}px;background:radial-gradient(circle at 50% 50%, ${b.c} 0%, ${b.c}55 35%, transparent 68%)"></div>`,
    ),
    hasBg ? `    <div id="bg-veil"></div>` : "",
    ...parts.map(
      (p, i) =>
        `    <div class="bg-p" id="bg-p-${i}" style="width:${p.size}px;height:${p.size}px;opacity:${p.a};box-shadow:0 0 ${p.size * 3}px ${theme.ink}"></div>`,
    ),
    `    <div id="bg-vignette"></div>`,
  ]
    .filter(Boolean)
    .join("\n");
  const script = `
      const D = ${D}, H = ${L.H};
      const blobs = ${JSON.stringify(blobs.map(({ c, ...b }) => b))};
      const parts = ${JSON.stringify(parts)};
      const blobEls = blobs.map((_, i) => document.getElementById("bg-blob-" + i));
      const partEls = parts.map((_, i) => document.getElementById("bg-p-" + i));
      const state = { t: 0 };
      const draw = () => {
        const t = state.t;
        blobs.forEach((b, i) => gsap.set(blobEls[i], {
          x: b.x - b.size / 2 + Math.sin(t * b.fx * 6.283 + i) * b.ax,
          y: b.y - b.size / 2 + Math.cos(t * b.fy * 6.283 + i * 2) * b.ay,
          scale: 1 + Math.sin(t * 0.05 + i) * 0.06,
        }));
        parts.forEach((p, i) => {
          const span = H + 40;
          const y = span - ((p.off + t * p.speed) % span) - 20;
          gsap.set(partEls[i], { x: p.x + Math.sin(t * 0.4 + p.ph) * p.sway, y });
        });
      };
      tl.fromTo(state, { t: 0 }, { t: D, duration: D, ease: "none", onUpdate: draw }, 0);
      draw();
      ${hasBg ? `tl.fromTo("#bg-photo-img", { scale: 1.04 }, { scale: 1.14, duration: D, ease: "none" }, 0);` : ""}`;
  return scene("bg", L, style, body, script);
}

/* ---------------- piano roll ---------------- */
/**
 * Vertical camera for the piano roll. Every 0.25 s, aim between the note being sung and the middle of
 * the next 1.5 s of melody (the current note always stays well inside the view), then smooth forwards and
 * backwards so the move eases in before a leap instead of lagging behind it.
 * Returns [[t, y], ...] for the camera layer's translateY.
 */
function cameraPath(main, { D, H, contentH, visRows, centerY, mid, behind = 1, ahead = 3 }) {
  const STEP = 0.25;
  const M = 0.1; // edge margin (fraction of the band) kept clear of the fade
  const halfU = Math.max(1, (visRows * (1 - 2 * M) - 1) / 2); // semitones either side of centre that stay clear
  const notes = main.slice().sort((a, b) => a.t0 - b.t0);
  const half = Math.max(1, visRows / 2 - 3); // current note stays at least ~3 rows from the edges
  const targets = [];
  let last = notes.length ? notes[0].tone : mid;
  for (let t = 0; t <= D + 1e-6; t += STEP) {
    let mn = Infinity;
    let mx = -Infinity;
    let cur = null;
    for (const n of notes) {
      if (n.t0 > t + 1.5) break;
      if (n.t1 < t - 0.3) continue;
      mn = Math.min(mn, n.tone);
      mx = Math.max(mx, n.tone);
      if (n.t0 <= t + 0.4 && n.t1 >= t - 0.2) cur = n.tone;
    }
    let target = isFinite(mn) ? (mn + mx) / 2 : last;
    if (cur != null) target = Math.min(cur + half, Math.max(cur - half, cur * 0.55 + target * 0.45));
    // Then fit as much of what is on screen as possible (from behind s ago to ahead s ahead),
    // nearest notes first; past notes count as twice as far. Notes that cannot fit are left out.
    const win = [];
    for (const n of notes) {
      if (n.t0 > t + ahead) break;
      if (n.t1 < t - behind) continue;
      win.push([n.t0 <= t && n.t1 >= t ? 0 : n.t0 > t ? n.t0 - t : 2 * (t - n.t1), n.tone]);
    }
    win.sort((p, q) => p[0] - q[0]);
    let flo = -Infinity;
    let fhi = Infinity;
    for (const [, tone] of win) {
      const a = Math.max(flo, tone - halfU);
      const b = Math.min(fhi, tone + halfU);
      if (a > b) continue;
      flo = a;
      fhi = b;
    }
    if (win.length) target = Math.min(fhi, Math.max(flo, target));
    targets.push(target);
    last = target;
  }
  // Zero-phase exponential smoothing (forward then backward).
  const a = 1 - Math.exp(-STEP / 0.55);
  const fwd = targets.slice();
  for (let k = 1; k < fwd.length; k++) fwd[k] = fwd[k - 1] + a * (targets[k] - fwd[k - 1]);
  const both = fwd.slice();
  for (let k = both.length - 2; k >= 0; k--) both[k] = both[k + 1] + a * (fwd[k] - both[k + 1]);
  const minY = Math.min(0, H - contentH);
  const ys = both.map((tone) => Math.min(0, Math.max(minY, H / 2 - centerY(tone))));
  // Hard rule: every note sounding near a sample stays inside the band's middle 80% (clear of the edge fade).
  let j = 0;
  ys.forEach((y, k) => {
    const t = k * STEP;
    while (j < notes.length && notes[j].t1 < t - 0.3) j++;
    // Nearest notes in time first; skip any that cannot fit alongside them.
    const near = [];
    for (let i = j; i < notes.length && notes[i].t0 <= t + 0.3; i++) {
      const n = notes[i];
      if (n.t1 < t - 0.3) continue;
      near.push({ n, d: n.t0 <= t && n.t1 >= t ? 0 : Math.min(Math.abs(n.t0 - t), Math.abs(n.t1 - t)) });
    }
    near.sort((p, q) => p.d - q.d);
    let lo = -Infinity;
    let hi = Infinity;
    for (const { n } of near) {
      const c = centerY(n.tone);
      const nlo = Math.max(lo, H * M - c);
      const nhi = Math.min(hi, H * (1 - M) - c);
      if (nlo > nhi) continue;
      lo = nlo;
      hi = nhi;
    }
    if (near.length) ys[k] = Math.min(0, Math.max(minY, Math.min(hi, Math.max(lo, y))));
  });
  const keys = [];
  ys.forEach((y, k) => {
    const t = Math.min(D, k * STEP);
    // Drop only points inside a flat run, so a hold followed by a move keeps its last held key.
    const flat = k > 0 && k < ys.length - 1 && Math.abs(y - ys[k - 1]) < 0.3 && Math.abs(ys[k + 1] - y) < 0.3;
    if (!flat) keys.push([r3(t), r2(y)]);
  });
  if (keys.length === 1) keys.push([r3(D), keys[0][1]]);
  return keys;
}

/** Group notes into sung phrases: [start, end] spans with no gap longer than `gap` seconds. */
function phrasesOf(notes, gap = 1.5) {
  const out = [];
  for (const n of notes.slice().sort((a, b) => a.t0 - b.t0)) {
    const last = out[out.length - 1];
    if (last && n.t0 - last[1] <= gap) last[1] = Math.max(last[1], n.t1);
    else out.push([n.t0, n.t1]);
  }
  return out.map(([a, b]) => [r3(a), r3(b)]);
}

function rollScene(ctx) {
  const { L, theme, D, rollNotes, bars, mainTrackKey } = ctx;
  const zoom = ctx.zoom > 0 ? ctx.zoom : 1;
  const pps = L.pps * zoom;
  const { ph } = L;
  const H = L.roll.h;
  let lo = Infinity;
  let hi = -Infinity;
  for (const n of rollNotes) {
    lo = Math.min(lo, n.tone);
    hi = Math.max(hi, n.tone);
  }
  if (!isFinite(lo)) {
    lo = 60;
    hi = 72;
  }
  lo -= 2;
  hi += 2;
  // Fixed height per semitone; the band shows a window of the range and a camera follows the melody.
  const rowH = ctx.noteHeight ? ctx.noteHeight / 0.82 : L.rowH * zoom;
  const visRows = H / rowH;
  while (hi - lo + 1 < visRows) {
    lo--;
    if (hi - lo + 1 < visRows) hi++;
  }
  // Full bleed: the band covers the whole frame. L.roll is now only the focus window the camera keeps the
  // melody in (clear of the title and the lyrics); extra rows above and below fill the rest of the frame.
  const contentH0 = (hi - lo + 1) * rowH;
  const midTone = (lo + hi) / 2;
  const padTop = Math.ceil(L.roll.top / rowH) + 2;
  const padBot = Math.ceil((L.H - L.roll.top - H) / rowH) + 2;
  hi += padTop;
  lo -= padBot;
  const camOff = L.roll.top - padTop * rowH; // focus-window camera y → band y
  const contentH = (hi - lo + 1) * rowH;
  const nh = rowH * 0.82;
  const DOT = Math.round(Math.min(26, Math.max(16, nh * 0.45)));
  const DH = DOT / 2;
  const DOTH = Math.round(DOT * 0.72);
  const DHH = DOTH / 2;
  // Harmony tracks that get their own (faint) pitch line and cursor.
  const harm = (ctx.f0h || [])
    .map((h) => ({ ...h, col: harmonyColor(theme.tracks[0], h.color), notes: rollNotes.filter((n) => n.key === h.key) }))
    .filter((h) => h.notes.length);
  const yOf = (tone) => (hi - tone) * rowH + (rowH - nh) / 2;
  const labelInside = nh >= 15;
  const labelPx = Math.round(Math.min(24, Math.max(11, nh * 0.55)));
  const radius = Math.min(nh / 2, 10);

  // Chunk the strip so only a few seconds of notes are ever in the DOM render tree.
  const CH = 8;
  const chunks = [];
  for (let c0 = 0; c0 < D; c0 += CH) chunks.push({ c0, c1: c0 + CH, notes: [], bars: [], maxEnd: c0 + CH });
  for (const n of rollNotes) {
    const ci = Math.min(chunks.length - 1, Math.max(0, Math.floor(n.t0 / CH)));
    chunks[ci].notes.push(n);
    chunks[ci].maxEnd = Math.max(chunks[ci].maxEnd, n.t1);
  }
  for (const b of bars) {
    for (const [k, bt] of b.beats.entries()) {
      if (bt < 0 || bt >= D) continue;
      const ci = Math.min(chunks.length - 1, Math.floor(bt / CH));
      chunks[ci].bars.push({ t: bt, down: k === 0 });
    }
  }
  const ahead = (L.W - ph) / pps + 0.5;
  const behind = ph / pps + 0.5;
  const octaves = [];
  for (let t = Math.ceil(lo / 12) * 12; t <= hi; t += 12) octaves.push(t);
  const blackRows = [];
  for (let t = lo; t <= hi; t++) if ([1, 3, 6, 8, 10].includes(((t % 12) + 12) % 12)) blackRows.push(t);

  const style = `
    #root { position: absolute; inset: 0; }
    #roll-band { position: absolute; left: 0; top: 0; width: ${L.W}px; height: ${L.H}px; overflow: hidden; }
    #roll-cam { position: absolute; left: 0; top: 0; width: ${L.W}px; height: ${r2(contentH)}px; }
    .roll-row { position: absolute; left: 0; width: 100%; height: ${r2(rowH)}px; background: ${theme.ink}06; }
    .roll-oct { position: absolute; left: 0; width: 100%; height: 1px; background: ${theme.ink}26; }
    .roll-oct span { position: absolute; left: ${Math.round(L.W * 0.075)}px; top: -22px; font: 600 16px/1 "Outfit", sans-serif; letter-spacing: 0.08em; color: ${theme.ink}70; }
    #roll-strip { position: absolute; left: 0; top: 0; height: ${r2(contentH)}px; width: 10px; }
    /* F0 is only drawn behind the playhead: its own strip, scrolled in sync, inside a window that ends at the playhead. */
    #roll-f0win { position: absolute; left: 0; top: 0; width: ${ph}px; height: ${r2(contentH)}px; overflow: hidden; }
    #roll-f0strip { position: absolute; left: 0; top: 0; height: ${r2(contentH)}px; width: 10px; }
    .rc { position: absolute; top: 0; height: ${r2(contentH)}px; width: ${CH * pps}px; }
    .rb { position: absolute; top: 0; width: 1px; height: ${r2(contentH)}px; background: ${theme.ink}0f; }
    .rb.d { background: ${theme.ink}24; }
    .f0 { position: absolute; left: 0; top: 0; overflow: visible; }
    .f0 path { fill: none; stroke-linecap: round; stroke-linejoin: round; }
    .f0g { stroke: ${theme.tracks[0]}; stroke-width: ${r2(Math.max(5, nh * 0.32))}; opacity: 0.28; }
    .f0c { stroke: ${theme.ink}; stroke-width: ${r2(Math.max(2, nh * 0.09))}; opacity: 0.92; }
    /* Harmony pitch lines: thinner and faint, in the harmony note colour. */
    .f0hg { stroke-width: ${r2(Math.max(4, nh * 0.22))}; opacity: 0.12; }
    .f0hc { stroke-width: ${r2(Math.max(1.5, nh * 0.06))}; opacity: 0.55; }
    .n { position: absolute; height: ${r2(nh)}px; border-radius: ${r2(radius)}px; }
    .n i { position: absolute; inset: 0; border-radius: inherit; opacity: 0.5; }
    .n b { position: absolute; inset: -2px; border-radius: inherit; opacity: 0; }
    /* Harmony: the lead's hue, washed out, and capped in strength so the lead stays in front. */
    .n.h { opacity: 0.62; }
    .n.h b { inset: -1px; }
    .n em { position: absolute; left: ${labelInside ? Math.round(Math.max(7, radius * 0.9)) : 2}px; ${labelInside ? `top: 50%; margin-top: -${labelPx / 2 + 1}px;` : `top: -${labelPx + 5}px;`}
      font: 700 ${labelPx}px/1.1 var(--f-lyric); font-style: normal; white-space: nowrap; color: ${labelInside ? theme.bg0 : theme.ink + "cc"}; }
    #roll-past { position: absolute; left: 0; top: 0; width: ${ph}px; height: ${L.H}px; background: linear-gradient(90deg, ${theme.bg0}cc 0%, ${theme.bg0}55 70%, ${theme.bg0}00 100%); }
    #roll-head { position: absolute; left: ${ph - 1}px; top: 0; width: 2px; height: ${L.H}px;
      background: linear-gradient(180deg, transparent, ${theme.ink}cc 12%, ${theme.ink}cc 88%, transparent); }
    #roll-head-glow { position: absolute; left: ${ph - 14}px; top: 0; width: 28px; height: ${L.H}px; opacity: 0.25;
      background: radial-gradient(50% 50% at 50% 50%, ${theme.tracks[0]}88, transparent 70%); }
    #roll-dot { position: absolute; left: ${ph - DH}px; top: 0; width: ${DOT}px; height: ${DOT}px; border-radius: 50%;
      background: ${theme.ink}; box-shadow: 0 0 14px 4px ${theme.tracks[0]}, 0 0 40px 10px ${theme.tracks[0]}88; }
    .roll-doth { position: absolute; left: ${r2(ph - DHH)}px; top: 0; width: ${DOTH}px; height: ${DOTH}px; border-radius: 50%; opacity: 0; }
${harm.map((h, i) => `    #roll-dot-h${i} { background: ${h.col}; box-shadow: 0 0 10px 2px ${h.col}99; }`).join("\n")}`;

  // Sung pitch line (F0), drawn per chunk as an SVG polyline in chunk-local coordinates.
  const f0 = ctx.f0;
  const yC = (tone) => (hi - tone) * rowH + rowH / 2;
  const f0Path = (f0, c0, c1) => {
    if (!f0) return "";
    const k0 = Math.max(0, Math.floor(c0 / f0.step));
    const k1 = Math.min(f0.tones.length - 1, Math.ceil(c1 / f0.step) + 1);
    const segs = [];
    let cur = "";
    for (let k = k0; k <= k1; k++) {
      const v = f0.tones[k];
      if (!Number.isFinite(v)) {
        if (cur) segs.push(cur);
        cur = "";
        continue;
      }
      const x = Math.round((k * f0.step - c0) * pps * 10) / 10;
      const y = Math.round(yC(v) * 10) / 10;
      cur += (cur ? "L" : "M") + x + " " + y;
    }
    if (cur) segs.push(cur);
    return segs.join("");
  };
  const f0Svg = (c0, c1) => {
    // Harmony lines first, so the lead line is drawn on top.
    const paths = harm
      .map((h) => {
        const d = f0Path(h.f0, c0, c1);
        return d ? `<path class="f0hg" stroke="${h.col}" d="${d}"/><path class="f0hc" stroke="${h.col}" d="${d}"/>` : "";
      })
      .join("");
    const d = f0Path(f0, c0, c1);
    const all = paths + (d ? `<path class="f0g" d="${d}"/><path class="f0c" d="${d}"/>` : "");
    if (!all) return "";
    return `<svg class="f0" width="${CH * pps + 40}" height="${r2(contentH)}" viewBox="0 0 ${CH * pps + 40} ${r2(contentH)}">${all}</svg>`;
  };
  const noteHtml = (n, c0) => {
    const x = r2((n.t0 - c0) * pps);
    const w = r2(Math.max(4, (n.t1 - n.t0) * pps - 2));
    const harmony = n.color !== 0;
    const col = harmony ? harmonyColor(theme.tracks[0], n.color) : theme.tracks[0];
    const glow = harmony ? `0 0 8px ${col}88` : `0 0 12px ${col},0 0 30px ${col}aa`;
    const label = n.label && (labelInside ? w >= labelPx * 1.2 : true) ? `<em>${esc(n.label)}</em>` : "";
    return `<div class="n${harmony ? " h" : ""}" data-t0="${r3(n.t0)}" data-t1="${r3(n.t1)}" style="left:${x}px;top:${r2(yOf(n.tone))}px;width:${w}px"><i style="background:${col}"></i><b style="background:${col};box-shadow:${glow}"></b>${label}</div>`;
  };
  const chunkHtml = chunks
    .map((c, i) => {
      const s = Math.max(0, c.c0 - ahead);
      const e = Math.min(D, c.maxEnd + behind);
      if (e <= s) return "";
      const inner = [
        ...c.bars.map((b) => `<div class="rb${b.down ? " d" : ""}" style="left:${r2((b.t - c.c0) * pps)}px"></div>`),
        // Harmony first so the lead is drawn on top where they overlap.
        ...[...c.notes].sort((a, b) => (a.color === 0) - (b.color === 0)).map((n) => noteHtml(n, c.c0)),
      ].join("");
      return `      <div class="rc clip" id="rc-${i}" data-start="${r3(s)}" data-duration="${r3(e - s)}" data-track-index="1" style="left:${r2(c.c0 * pps)}px">${inner}</div>`;
    })
    .join("\n");
  // F0 chunks: a chunk only needs to exist once its start has reached the playhead.
  const f0Html = f0 || harm.some((h) => h.f0)
    ? chunks
        .map((c, i) => {
          const svg = f0Svg(c.c0, c.c1);
          const s = Math.max(0, c.c0 - 0.1);
          const e = Math.min(D, c.c1 + 0.2 + behind);
          if (!svg || e <= s) return "";
          return `      <div class="rc clip" id="rf-${i}" data-start="${r3(s)}" data-duration="${r3(e - s)}" data-track-index="2" style="left:${r2(c.c0 * pps)}px">${svg}</div>`;
        })
        .join("\n")
    : "";

  const body = `    <div id="roll-band" data-layout-ignore data-layout-allow-overflow>
      <div id="roll-cam">
${blackRows.map((t) => `        <div class="roll-row" style="top:${r2((hi - t) * rowH)}px"></div>`).join("\n")}
${octaves.map((t) => `        <div class="roll-oct" style="top:${r2((hi - t + 1) * rowH)}px"><span>${NOTE_NAMES[t % 12]}${Math.floor(t / 12) - 1}</span></div>`).join("\n")}
        <div id="roll-strip">
${chunkHtml}
        </div>
        <div id="roll-f0win"><div id="roll-f0strip">
${f0Html}
        </div></div>
${harm.map((h, i) => `        <div class="roll-doth" id="roll-dot-h${i}"></div>`).join("\n")}
        <div id="roll-dot"></div>
      </div>
      <div id="roll-past"></div>
    </div>
    <div id="roll-head-glow"></div>
    <div id="roll-head"></div>`;

  // Cursor path follows the lyric track's pitch.
  const main = rollNotes.filter((n) => n.key === mainTrackKey);
  // Cursor heights, sampled every CSTEP: the sung pitch (F0) where there is one, else the note's pitch.
  // In the gaps between notes the cursor glides in a straight line to the next note's pitch (over at most
  // GLIDE seconds, holding before that), instead of jumping when the note begins. It arrives once ARRIVE of
  // that glide window has passed (default 70%) and waits on the new pitch for the rest.
  const CSTEP = 0.02;
  const GLIDE = 2;
  const ARRIVE = Math.min(1, Math.max(0.1, ctx.cursorArrive > 0 ? ctx.cursorArrive : 0.7));
  const cursorYs = (curve, notes, half) => {
    const sorted = notes.slice().sort((a, b) => a.t0 - b.t0);
    const n = Math.floor(D / CSTEP) + 2;
    const v = new Array(n).fill(NaN);
    let ni = 0;
    for (let k = 0; k < n; k++) {
      const t = k * CSTEP;
      let x = curve ? curve.tones[Math.round(t / curve.step)] : NaN;
      if (!Number.isFinite(x)) {
        while (ni < sorted.length && sorted[ni].t1 <= t) ni++;
        if (ni < sorted.length && sorted[ni].t0 <= t) x = sorted[ni].tone;
      }
      if (Number.isFinite(x)) v[k] = x;
    }
    const first = v.findIndex(Number.isFinite);
    if (first < 0) return null;
    for (let k = 0; k < first; k++) v[k] = v[first];
    for (let k = first; k < n; ) {
      if (Number.isFinite(v[k])) {
        k++;
        continue;
      }
      let j = k;
      while (j < n && !Number.isFinite(v[j])) j++;
      const a = v[k - 1];
      if (j >= n) {
        for (let q = k; q < n; q++) v[q] = a;
        break;
      }
      const b = v[j];
      const g0 = Math.max(k - 1, j - Math.round(GLIDE / CSTEP)); // glide from frame g0 (value a) to frame j (value b)
      const g1 = g0 + Math.max(1, (j - g0) * ARRIVE); // arrival frame
      for (let q = k; q < j; q++) v[q] = q <= g0 ? a : q >= g1 ? b : a + ((b - a) * (q - g0)) / (g1 - g0);
      k = j;
    }
    return v.map((x) => Math.round((yC(x) - half) * 10) / 10);
  };
  const cursors = [{ id: "roll-dot", ys: cursorYs(f0, main, DH) }];
  harm.forEach((h, i) => cursors.push({ id: `roll-dot-h${i}`, ys: cursorYs(h.f0, h.notes, DHH), phrases: phrasesOf(h.notes) }));
  const live = cursors.filter((c) => c.ys);
  const cursorScript = live.length
    ? `const CURS = ${JSON.stringify(live.map((c) => ({ id: c.id, ys: c.ys })))}, CSTEP = ${CSTEP};
      const dotEls = CURS.map((c) => document.getElementById(c.id));
      const cst = { t: 0 };
      const moveDot = () => {
        const f = cst.t / CSTEP;
        CURS.forEach((c, n) => {
          const i = Math.min(c.ys.length - 2, Math.max(0, Math.floor(f))), u = Math.min(1, Math.max(0, f - i));
          gsap.set(dotEls[n], { y: c.ys[i] + (c.ys[i + 1] - c.ys[i]) * u });
        });
      };
      tl.fromTo(cst, { t: 0 }, { t: D, duration: D, ease: "none", onUpdate: moveDot }, 0);
      moveDot();
      // Harmony cursors only show while their part is singing.
      const PHR = ${JSON.stringify(Object.fromEntries(live.filter((c) => c.phrases).map((c) => [c.id, c.phrases])))};
      for (const [id, list] of Object.entries(PHR))
        for (const [p0, p1] of list) {
          tl.fromTo("#" + id, { opacity: 0 }, { opacity: 0.8, duration: 0.3, ease: "none", immediateRender: false }, Math.max(0, p0 - 0.35));
          tl.fromTo("#" + id, { opacity: 0.8 }, { opacity: 0, duration: 0.4, ease: "none", immediateRender: false }, p1 + 0.1);
        }`
    : "";
  const camPath = cameraPath(main, { D, H, contentH: contentH0, visRows, centerY: (tone) => yOf(tone) + nh / 2 - padTop * rowH, mid: midTone,
    behind: Math.max(0.3, (ph - 0.07 * L.W) / pps), ahead: Math.max(1, (0.9 * L.W - ph) / pps) }).map(([t, y]) => [t, r2(y + camOff)]);
  const beats = [];
  for (const b of bars) b.beats.forEach((t, k) => t >= 0 && t < D && beats.push([r3(t), k === 0 ? 1 : 0]));

  const script = `
      const D = ${D}, PPS = ${pps}, PH = ${ph};
      tl.fromTo("#roll-strip", { x: PH }, { x: PH - D * PPS, duration: D, ease: "none" }, 0);
      if (document.querySelector("#roll-f0strip .rc")) tl.fromTo("#roll-f0strip", { x: PH }, { x: PH - D * PPS, duration: D, ease: "none" }, 0);
      // Camera: follow the melody up and down.
      const cam = ${JSON.stringify(camPath)};
      tl.set("#roll-cam", { y: cam[0][1] }, 0);
      for (let k = 1; k < cam.length; k++) {
        const [ta, ya] = cam[k - 1], [tb, yb] = cam[k];
        tl.fromTo("#roll-cam", { y: ya }, { y: yb, duration: tb - ta, ease: "none", immediateRender: false }, ta);
      }
      // Light each note while it sounds.
      document.querySelectorAll("#roll-strip .n").forEach((el) => {
        const t0 = +el.dataset.t0, t1 = +el.dataset.t1, d = Math.max(0.05, t1 - t0);
        const b = el.querySelector("b"), i = el.querySelector("i");
        tl.to(b, { keyframes: [{ opacity: 1, duration: 0.05 }, { opacity: 0.85, duration: d }, { opacity: 0, duration: 0.4 }], ease: "none" }, t0);
        tl.to(i, { keyframes: [{ opacity: 1, duration: 0.05 }, { opacity: 1, duration: d + 0.4 }, { opacity: 0.32, duration: 0.6 }], ease: "none" }, t0);
      });
      ${cursorScript}
      ${live.length ? "" : `tl.set("#roll-dot", { y: ${r2(yC(midTone) - DH)} }, 0);`}
      // Playhead breathes on the beat.
      const beats = ${JSON.stringify(beats)};
      beats.forEach(([t, down], k) => {
        const len = k + 1 < beats.length ? beats[k + 1][0] - t : 0.4;
        tl.fromTo("#roll-head-glow", { opacity: down ? 1 : 0.6, scaleX: down ? 1.6 : 1.2 }, { opacity: 0.22, scaleX: 1, duration: Math.max(0.05, len * 0.9), ease: "power2.out", immediateRender: false }, t);
      });`;
  return scene("roll", L, fontCss(ctx.lang) + style, body, script);
}

/* ---------------- lyrics ---------------- */
function lyricsScene(ctx) {
  const { L, theme, D, lines, isCjkDisplay } = ctx;
  const { lyr } = L;
  const acc = theme.tracks[0];
  // Timing: a line waits below as "next", is promoted to "current" just before it is sung, then leaves upward.
  const T = lines.map((l) => ({ ...l }));
  T.forEach((l, i) => {
    const prev = T[i - 1];
    l.promote = Math.min(l.t0 - 0.12, Math.max(prev ? prev.t1 + 0.05 : -1e9, l.t0 - 0.7));
    l.promote = Math.max(0, l.promote);
  });
  T.forEach((l, i) => {
    const prev = T[i - 1];
    const next = T[i + 1];
    l.appear = Math.max(0, Math.max(prev ? prev.promote : 0, l.promote - 4));
    if (l.appear > l.promote - 0.05) l.appear = Math.max(0, l.promote - 0.3);
    l.exit = next ? Math.min(next.promote, l.t1 + 1.6) : Math.min(D - 0.4, l.t1 + 1.6);
    l.exit = Math.max(l.exit, l.promote + 0.4);
    l.end = Math.min(D, l.exit + 0.34);
  });

  const widthEm = (l) =>
    l.tokens.reduce((w, t) => w + (isCjkDisplay ? [...t.text].length : t.text.length * 0.56), 0) +
    (l.joiner ? (l.tokens.length - 1) * 0.28 : 0);

  // Frosted band behind the lyrics: blurs and tints the notes under the text, fades out where no line is shown.
  const padY0 = Math.round(lyr.cur - lyr.font * 1.35);
  const padY1 = Math.round(lyr.next + lyr.font * lyr.nextScale * 1.35);
  const shown = [];
  for (const l of T) {
    const last = shown[shown.length - 1];
    if (last && l.appear - last[1] < 1.2) last[1] = Math.max(last[1], l.end);
    else shown.push([l.appear, l.end]);
  }
  const style = `
    #root { position: absolute; inset: 0; }
    #ly-pad { position: absolute; left: 0; top: ${padY0}px; width: ${L.W}px; height: ${padY1 - padY0}px; opacity: 0;
      background: linear-gradient(180deg, ${theme.bg0}00 0%, ${theme.bg0}99 30%, ${theme.bg0}99 70%, ${theme.bg0}00 100%);
      -webkit-backdrop-filter: blur(14px) saturate(115%); backdrop-filter: blur(14px) saturate(115%);
      -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 26%, #000 74%, transparent 100%), linear-gradient(90deg, transparent 0, #000 12%, #000 88%, transparent 100%);
      -webkit-mask-composite: source-in;
              mask-image: linear-gradient(180deg, transparent 0, #000 26%, #000 74%, transparent 100%), linear-gradient(90deg, transparent 0, #000 12%, #000 88%, transparent 100%);
              mask-composite: intersect; }
    .ly { position: absolute; left: 0; width: ${L.W}px; height: ${lyr.font * 1.6}px; top: ${lyr.cur - lyr.font * 0.8}px;
      display: flex; align-items: center; justify-content: center; }
    .ly-in { white-space: nowrap; font-family: var(--f-lyric); font-weight: 700; letter-spacing: 0.04em; color: ${theme.ink}70; transform-origin: 50% 50%;
      text-shadow: 0 2px 18px ${theme.bg0}cc; }
    .tk { position: relative; display: inline-block; }
    .tk .w { position: absolute; left: 0; top: -0.3em; bottom: -0.3em; width: 100%; overflow: hidden; }
    .tk .f { position: absolute; left: 0; top: 0.3em; white-space: nowrap; color: ${theme.ink}; text-shadow: 0 0 18px ${acc}, 0 0 4px ${acc}; }`;
  const body = `    <div id="ly-pad" data-layout-ignore></div>\n` + T.map((l, i) => {
    const fpx = Math.round(Math.min(lyr.font, lyr.maxW / Math.max(1, widthEm(l))));
    const toks = l.tokens
      .map((t) => `<span class="tk" data-layout-allow-overlap><span class="b">${esc(t.text)}</span><span class="w" data-layout-allow-overlap><span class="f" aria-hidden="true" data-layout-allow-overlap>${esc(t.text)}</span></span></span>`)
      .join(l.joiner ? " " : "");
    return `    <div class="ly clip" id="ly-${i}" data-start="${r3(l.appear)}" data-duration="${r3(l.end - l.appear)}" data-track-index="2"><div class="ly-in" id="ly-in-${i}" data-layout-allow-overlap style="font-size:${fpx}px">${toks}</div></div>`;
  }).join("\n");

  const timing = T.map((l) => [r3(l.appear), r3(l.promote), r3(l.exit), l.tokens.map((t) => [r3(t.t0), r3(t.t1)])]);
  const script = `
      const pad = document.getElementById("ly-pad"), shown = ${JSON.stringify(shown.map(([a, e]) => [r3(a), r3(e)]))};
      tl.set(pad, { opacity: shown.length && shown[0][0] <= 0.05 ? 1 : 0 }, 0);
      shown.forEach(([a, e]) => {
        if (a > 0.05) tl.fromTo(pad, { opacity: 0 }, { opacity: 1, duration: 0.45, ease: "power1.out", immediateRender: false }, a);
        if (e < ${r3(D)} - 0.05) tl.fromTo(pad, { opacity: 1 }, { opacity: 0, duration: 0.5, ease: "power1.in", immediateRender: false }, Math.max(a + 0.45, e - 0.5));
      });
      const lines = ${JSON.stringify(timing)};
      const NEXT_Y = ${lyr.next - lyr.cur}, NEXT_S = ${lyr.nextScale};
      lines.forEach(([appear, promote, exit, toks], i) => {
        const el = document.getElementById("ly-in-" + i);
        // The three moves of a line must never overlap in time: two tweens animating the same properties at
        // once leave the line in whichever state rendered last, which differs between sequential playback and
        // a direct seek (the renderer's parallel workers do both), so the line would flicker between frames.
        if (promote <= 0.001) {
          // Already the current line when the clip starts (a preview cut mid-song): no fly-in.
          tl.set(el, { y: 0, scale: 1, opacity: 1 }, 0);
        } else {
          const dA = Math.min(0.35, promote - appear);
          if (dA >= 0.04) tl.fromTo(el, { y: NEXT_Y + 24, scale: NEXT_S, opacity: 0 }, { y: NEXT_Y, opacity: 0.55, duration: dA, ease: "power2.out" }, appear);
          else tl.set(el, { y: NEXT_Y, scale: NEXT_S, opacity: 0.55 }, appear);
          tl.fromTo(el, { y: NEXT_Y, scale: NEXT_S, opacity: 0.55 }, { y: 0, scale: 1, opacity: 1, duration: Math.min(0.32, Math.max(0.04, exit - promote)), ease: "power3.out", immediateRender: false }, promote);
        }
        tl.fromTo(el, { y: 0, scale: 1, opacity: 1 }, { y: -110, scale: 0.9, opacity: 0, duration: 0.3, ease: "power2.out", immediateRender: false }, exit);
        el.querySelectorAll(".w").forEach((w, k) => {
          const [t0, t1] = toks[k];
          const d = Math.max(0.04, t1 - t0);
          // Wipe: the window slides in from the left while its text slides the other way, so the text stays put.
          tl.fromTo(w, { xPercent: -101 }, { xPercent: 0, duration: d, ease: "none" }, t0);
          tl.fromTo(w.firstElementChild, { xPercent: 101 }, { xPercent: 0, duration: d, ease: "none" }, t0);
        });
      });`;
  return scene("lyrics", L, fontCss(ctx.lang) + style, body, script);
}

/* ---------------- HUD: title, progress ---------------- */
function hudScene(ctx) {
  const { L, theme, D, meta, introDur, hasCover } = ctx;
  const h = L.hud;
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const left = h.align === "left";
  const coverPx = hasCover && h.cover ? h.cover : 0;
  const style = `
    #root { position: absolute; inset: 0; }
    /* Soft shade under the title and the progress bar so they stay readable over the full-bleed roll. */
    #hud-shade-top { position: absolute; left: 0; top: 0; width: ${L.W}px; height: ${Math.round(h.y + (coverPx || h.title + h.sub + 8) + 90)}px;
      background: linear-gradient(180deg, ${theme.bg0}d0 0%, ${theme.bg0}80 55%, ${theme.bg0}00 100%); }
    #hud-shade-bot { position: absolute; left: 0; top: ${L.prog.y - 90}px; width: ${L.W}px; height: 150px;
      background: linear-gradient(180deg, ${theme.bg0}00 0%, ${theme.bg0}a0 55%, ${theme.bg0}a0 75%, ${theme.bg0}00 100%); }
    #hud-head { position: absolute; top: ${h.y}px; ${left ? `left: ${h.x}px;` : `left: 0; width: ${L.W}px; justify-content: center;`}
      display: flex; align-items: center; gap: 22px; opacity: 0; }
    #hud-cover { width: ${coverPx}px; height: ${coverPx}px; border-radius: 14px; object-fit: cover; box-shadow: 0 8px 30px ${theme.bg0}aa; }
    #hud-text { display: flex; flex-direction: column; gap: 8px; text-align: ${left ? "left" : "center"}; }
    #hud-title { font: 700 ${h.title}px/1.1 var(--f-title); color: ${theme.ink}; letter-spacing: 0.01em; }
    #hud-sub { font: 500 ${h.sub}px/1.2 var(--f-title); color: ${theme.ink}99; letter-spacing: 0.04em; }
    #hud-prog { position: absolute; left: ${L.prog.x}px; top: ${L.prog.y}px; width: ${L.prog.w}px; height: 4px; border-radius: 2px; background: ${theme.ink}22; overflow: hidden; }
    #hud-fill { position: absolute; inset: 0; background: linear-gradient(90deg, ${theme.tracks[0]}, ${theme.tracks[1]}); transform-origin: 0 50%; }
    .hud-time { position: absolute; top: ${L.prog.y - 34}px; font: 500 22px/1 "Outfit", sans-serif; color: ${theme.ink}88; letter-spacing: 0.06em; font-variant-numeric: tabular-nums; }
    #hud-now { left: ${L.prog.x}px; }
    #hud-total { left: ${L.prog.x + L.prog.w - 120}px; width: 120px; text-align: right; }`;
  const sub = [meta.subtitle, meta.credit].filter(Boolean).join("  ·  ");
  const body = `    <div id="hud-shade-top" data-layout-ignore></div>
    <div id="hud-shade-bot" data-layout-ignore></div>
    <div id="hud-head">
      ${coverPx ? `<img id="hud-cover" src="assets/cover.jpg" alt="" />` : ""}
      <div id="hud-text">
        <div id="hud-title">${esc(meta.title)}</div>
        ${sub ? `<div id="hud-sub">${esc(sub)}</div>` : ""}
      </div>
    </div>
    <div id="hud-prog"><div id="hud-fill"></div></div>
    <div class="hud-time" id="hud-now" data-layout-ignore>0:00</div>
    <div class="hud-time" id="hud-total" data-layout-ignore>${fmt(D)}</div>`;
  const script = `
      const D = ${D};
      ${introDur > 0 ? `tl.fromTo("#hud-head", { opacity: 0, y: -12 }, { opacity: 1, y: 0, duration: 0.7, ease: "power2.out" }, ${r3(Math.max(0, introDur - 0.35))});` : `tl.set("#hud-head", { opacity: 1 }, 0);`}
      tl.fromTo("#hud-fill", { scaleX: 0 }, { scaleX: 1, duration: D, ease: "none" }, 0);
      const now = document.getElementById("hud-now");
      const clock = { t: 0 };
      const fmt = (s) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
      tl.fromTo(clock, { t: 0 }, { t: D, duration: D, ease: "none", onUpdate: () => { now.textContent = fmt(clock.t); } }, 0);`;
  return scene("hud", L, fontCss(ctx.lang) + style, body, script);
}

/* ---------------- intro title card ---------------- */
function introScene(ctx) {
  const { L, theme, meta, introDur } = ctx;
  const sub = [meta.subtitle, meta.credit].filter(Boolean).join("  ·  ");
  const style = `
    #root { position: absolute; inset: 0; }
    #intro-card { position: absolute; left: 0; top: 0; width: ${L.W}px; height: ${L.H}px; }
    #intro-wrap { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 26px; }
    #intro-shade { position: absolute; inset: 0; background: radial-gradient(60% 45% at 50% 50%, ${theme.bg0}e6 0%, ${theme.bg0}99 45%, ${theme.bg0}00 100%); }
    #intro-title { position: relative; font: 800 ${L.intro.title}px/1.08 var(--f-title); color: ${theme.ink}; text-align: center; max-width: ${Math.round(L.W * 0.8)}px;
      text-shadow: 0 0 40px ${theme.tracks[0]}66; }
    #intro-line { position: relative; width: 220px; height: 2px; background: linear-gradient(90deg, transparent, ${theme.tracks[0]}, transparent); }
    #intro-sub { position: relative; font: 500 ${L.intro.sub}px/1.3 var(--f-title); color: ${theme.ink}b3; letter-spacing: 0.12em; text-align: center; max-width: ${Math.round(L.W * 0.8)}px; }`;
  const body = `    <div id="intro-card" class="clip" data-start="0" data-duration="${r3(introDur)}" data-track-index="4">
      <div id="intro-shade"></div>
      <div id="intro-wrap">
        <div id="intro-title">${esc(meta.title)}</div>
        <div id="intro-line"></div>
        ${sub ? `<div id="intro-sub">${esc(sub)}</div>` : ""}
      </div>
    </div>`;
  const out = r3(Math.max(0.8, introDur - 0.55));
  const script = `
      tl.fromTo("#intro-title", { opacity: 0.75, y: 14, letterSpacing: "0.14em" }, { opacity: 1, y: 0, letterSpacing: "0.02em", duration: 1.2, ease: "power3.out" }, 0);
      tl.fromTo("#intro-line", { scaleX: 0 }, { scaleX: 1, duration: 0.9, ease: "power2.inOut" }, 0.45);
      ${sub ? `tl.fromTo("#intro-sub", { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.8, ease: "power2.out" }, 0.7);` : ""}
      tl.fromTo("#intro-wrap", { opacity: 1, y: 0 }, { opacity: 0, y: -16, duration: 0.5, ease: "power2.in" }, ${out});
      tl.fromTo("#intro-shade", { opacity: 1 }, { opacity: 0, duration: 0.6, ease: "power1.in" }, ${out});`;
  return scene("intro", L, fontCss(ctx.lang) + style, body, script);
}

/* ---------------- character art (立繪) ---------------- */
// One still image placed by its centre and width (fractions of the frame); height follows the image's aspect.
function charaScene(ctx) {
  const { L, chara } = ctx;
  const w = chara.box.w * L.W;
  const h = (w * chara.ih) / chara.iw;
  const left = chara.box.x * L.W - w / 2;
  const top = chara.box.y * L.H - h / 2;
  const front = chara.layer === "front";
  const style = `
    #root { position: absolute; inset: 0; overflow: hidden; }
    #chara-img { position: absolute; left: ${r2(left)}px; top: ${r2(top)}px; width: ${r2(w)}px; height: ${r2(h)}px; max-width: none;
      ${front ? `filter: drop-shadow(0 12px 32px rgba(0, 0, 0, 0.45));` : ""} }`;
  const body = `    <img id="chara-img" src="assets/chara.png" alt="" data-layout-ignore data-layout-allow-overflow />`;
  return scene("chara", L, style, body, `      tl.set("#chara-img", { opacity: 1 }, 0);`);
}

/* ---------------- root ---------------- */
function indexHtml(ctx) {
  const { L, D, hasAudio, meta, introDur, theme, chara } = ctx;
  const host = (id, z, dur = D, start = 0) =>
    `      <div id="${id}" data-composition-id="${id}" data-composition-src="compositions/${id}.html" data-start="${start}" data-duration="${r3(dur)}" data-track-index="${z}" data-track-kind="graphics" data-width="${L.W}" data-height="${L.H}" style="z-index:${z}"></div>`;
  return `<!doctype html>
<html lang="${ctx.lang === "zh" ? "zh-Hant" : ctx.lang === "ja" ? "ja" : "en"}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${L.W}, height=${L.H}" />
    <title>${esc(meta.title)}</title>
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { margin: 0; width: ${L.W}px; height: ${L.H}px; overflow: hidden; background: ${theme.bg0}; }
      #root { position: relative; width: 100%; height: 100%; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${r3(D)}" data-width="${L.W}" data-height="${L.H}" data-fps="30">
${(() => {
  // Stacking order: background, [立繪 behind the notes], roll, lyrics, title/progress, [立繪 in front], intro card.
  const order = ["bg", chara?.layer === "behind" && "chara", "roll", !ctx.noLyrics && "lyrics", "hud", chara?.layer === "front" && "chara"].filter(Boolean);
  const rows = order.map((id, z) => host(id, z));
  if (introDur > 0) rows.push(host("intro", order.length, introDur));
  return rows.join("\n");
})()}
${hasAudio ? `      <audio id="music" class="clip" src="assets/audio.wav" data-start="0" data-duration="${r3(D)}" data-track-index="10" data-volume="1"></audio>` : ""}
    </div>
    <script>
      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`;
}

export function writeProject(dir, ctx) {
  fs.mkdirSync(path.join(dir, "compositions"), { recursive: true });
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  const name = path.basename(dir);
  fs.writeFileSync(
    path.join(dir, "hyperframes.json"),
    JSON.stringify({ paths: { blocks: "compositions", components: "compositions/components", assets: "assets" }, media: { autoProxy: true } }, null, 2),
  );
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ id: name, name }, null, 2));
  fs.writeFileSync(path.join(dir, "index.html"), indexHtml(ctx));
  fs.writeFileSync(path.join(dir, "compositions/bg.html"), bgScene(ctx));
  fs.writeFileSync(path.join(dir, "compositions/roll.html"), rollScene(ctx));
  const lyricsFile = path.join(dir, "compositions/lyrics.html");
  if (!ctx.noLyrics) fs.writeFileSync(lyricsFile, lyricsScene(ctx));
  else if (fs.existsSync(lyricsFile)) fs.rmSync(lyricsFile);
  fs.writeFileSync(path.join(dir, "compositions/hud.html"), hudScene(ctx));
  const charaFile = path.join(dir, "compositions/chara.html");
  if (ctx.chara) fs.writeFileSync(charaFile, charaScene(ctx));
  else if (fs.existsSync(charaFile)) fs.rmSync(charaFile);
  const introFile = path.join(dir, "compositions/intro.html");
  if (ctx.introDur > 0) fs.writeFileSync(introFile, introScene(ctx));
  else if (fs.existsSync(introFile)) fs.rmSync(introFile);
}
