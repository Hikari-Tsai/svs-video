// Turn OpenUtau note lyrics into sung syllables and display lines.
import fs from "node:fs";

const RE_KANA = /[぀-ヿ]/;
const RE_HAN = /[㐀-鿿豈-﫿]/;
const RE_HANGUL = /[가-힯]/;
const RE_CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯]/;
const SMALL_KANA = /[ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ]/;

const REST = /^(r|rest|br\d*|breath\d*|ap|sp|pau|sil|cl|dummy|_)$/i;
const EXTEND = /^(\+.*|-|~|ー)$/;

function cleanLyric(raw) {
  let s = String(raw).trim();
  s = s.replace(/\[[^\]]*\]/g, "").trim(); // phonetic hints: あ[a]
  const parts = s.split(/\s+/); // VCV style "a か" -> "か"
  s = parts[parts.length - 1] || "";
  s = s.replace(/[_]?[A-G]#?\d$/, ""); // pitch suffix: か_C4
  s = s.replace(/[↑↓]+$/, "");
  if (!RE_CJK.test(s)) s = s.replace(/\d+$/, ""); // pinyin tone digits
  return s;
}

export function detectScript(notes) {
  let cjk = 0;
  let kana = 0;
  let han = 0;
  let hangul = 0;
  let ascii = 0;
  for (const n of notes) {
    const s = cleanLyric(n.lyric);
    if (!s || REST.test(s) || EXTEND.test(s)) continue;
    if (RE_CJK.test(s)) cjk++;
    else ascii++;
    if (RE_KANA.test(s)) kana++;
    if (RE_HAN.test(s)) han++;
    if (RE_HANGUL.test(s)) hangul++;
  }
  const isCjk = cjk >= ascii;
  const lang = !isCjk ? "latin" : hangul > kana + han ? "ko" : kana >= han ? "ja" : "zh";
  return { isCjk, lang };
}

/**
 * notes: one track's notes (sorted). Returns syllables:
 * {text, t0, t1, notes:[...]} where extensions are merged into the previous syllable.
 */
export function toSyllables(notes, { isCjk }) {
  const syl = [];
  let prev = null;
  for (const n of notes) {
    const s = cleanLyric(n.lyric);
    if (!s || REST.test(s)) {
      prev = null;
      continue;
    }
    // In a CJK track, a bare romaji lyric ("a", "o") is a vowel tail of the previous note.
    const ext = EXTEND.test(s) || (isCjk && !RE_CJK.test(s));
    if (ext) {
      if (prev && n.t0 - prev.t1 < 0.12) {
        prev.t1 = Math.max(prev.t1, n.t1);
        prev.notes.push(n);
      }
      continue;
    }
    prev = { text: s, t0: n.t0, t1: n.t1, notes: [n] };
    syl.push(prev);
  }
  return syl;
}

const width = (text, isCjk) => (isCjk ? [...text].filter((c) => !SMALL_KANA.test(c)).length : text.length * 0.55);

function lineWidth(syls, isCjk) {
  return syls.reduce((w, s) => w + width(s.text, isCjk), 0) + (isCjk ? 0 : (syls.length - 1) * 0.3);
}

/**
 * Group syllables into display lines with a small dynamic program: each line costs how far it is
 * from a comfortable length, and each break earns credit for a rest before it, a held note, or a
 * downbeat after it. Long silences always break.
 */
export function autoLines(syls, { isCjk, maxChars, downbeats = [] }) {
  const n = syls.length;
  if (!n) return [];
  if (!isCjk) maxChars *= 1.4; // latin width units are rough; allow longer lines
  const target = maxChars * 0.7;
  const nearDownbeat = (t) => {
    // binary search
    let lo = 0;
    let hi = downbeats.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (downbeats[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    const d = Math.min(Math.abs((downbeats[lo] ?? 1e9) - t), Math.abs((downbeats[lo - 1] ?? 1e9) - t));
    return d < 0.04;
  };
  // Credit for breaking before syllable i (1..n-1); i === n is the end.
  const credit = (i) => {
    if (i >= n) return 0;
    const gap = syls[i].t0 - syls[i - 1].t1;
    let c = Math.min(gap, 1) * 4 + (gap > 0.02 ? 0.5 : -2.5);
    if (syls[i - 1].t1 - syls[i - 1].t0 >= 0.38) c += 0.8;
    if (nearDownbeat(syls[i].t0)) c += 0.8;
    return c;
  };
  const forced = (i) => i < n && syls[i].t0 - syls[i - 1].t1 >= 1.2;
  const best = new Array(n + 1).fill(Infinity);
  const from = new Array(n + 1).fill(-1);
  best[0] = 0;
  for (let j = 1; j <= n; j++) {
    let w = 0;
    for (let i = j - 1; i >= 0; i--) {
      w += width(syls[i].text, isCjk) + (isCjk || i === j - 1 ? 0 : 0.3);
      if (w > maxChars && i < j - 1) break;
      if (i < j - 1 && forced(i + 1)) {
        // cannot span a forced break: syllables i..j-1 contain one
        let blocked = false;
        for (let k = i + 1; k < j; k++) if (forced(k)) blocked = true;
        if (blocked) break;
      }
      const dur = syls[j - 1].t1 - syls[i].t0;
      const lenCost = 6 * ((w - target) / target) ** 2 + (dur > 7 ? (dur - 7) * 1.5 : 0);
      const cost = best[i] + lenCost - credit(j);
      if (cost < best[j]) {
        best[j] = cost;
        from[j] = i;
      }
    }
  }
  const out = [];
  for (let j = n; j > 0; j = from[j]) out.unshift(syls.slice(from[j], j));
  return out.map((s) => makeLine(s.map((x) => ({ text: x.text, syls: [x] })), isCjk));
}

function makeLine(tokens, isCjk) {
  for (const tk of tokens) {
    tk.t0 = tk.syls[0].t0;
    tk.t1 = tk.syls[tk.syls.length - 1].t1;
  }
  return { tokens, t0: tokens[0].t0, t1: tokens[tokens.length - 1].t1, joiner: isCjk ? "" : " " };
}

/** Editable text form of lines: CJK lines without spaces, others space separated. */
export function linesToText(lines, { isCjk }) {
  return lines.map((l) => l.tokens.map((t) => t.text).join(isCjk ? "" : " ")).join("\n") + "\n";
}

/**
 * Parse an edited lyrics file and map it onto syllables in order.
 * Each non-empty line is a display line. Tokens: a CJK line without spaces is split per character
 * (small kana stick to the previous one); otherwise tokens are space separated.
 * `{text}` groups characters; a trailing `*n` makes a token span n sung syllables (e.g. 僕*2, {愛言葉}*4).
 */
export function linesFromFile(file, syls, opts) {
  return linesFromText(fs.readFileSync(file, "utf8"), syls, opts);
}

/** Split edited lyrics text into display rows of { text, span } tokens (comments and blank lines dropped). */
export function parseLyricsText(raw) {
  const rows = raw
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  return rows.map((row) => {
    const tokens = [];
    if (/\s/.test(row) || !RE_CJK.test(row)) {
      for (const w of row.split(/\s+/)) {
        const m = w.match(/^\{?(.+?)\}?(?:\*(\d+))?$/);
        tokens.push({ text: m[1], span: m[2] ? +m[2] : 1 });
      }
    } else {
      const re = /\{([^}]*)\}(?:\*(\d+))?|(.)(?:\*(\d+))?/gu;
      let m;
      while ((m = re.exec(row))) {
        if (m[1] !== undefined) tokens.push({ text: m[1], span: m[2] ? +m[2] : 1 });
        else if (SMALL_KANA.test(m[3]) && tokens.length && !m[4]) tokens[tokens.length - 1].text += m[3];
        else tokens.push({ text: m[3], span: m[4] ? +m[4] : 1 });
      }
    }
    tokens.spaced = /\s/.test(row);
    return tokens;
  });
}

/** Same as linesFromFile, from text already in memory. */
export function linesFromText(raw, syls, { isCjk } = {}) {
  const parsed = parseLyricsText(raw);
  const need = parsed.flat().reduce((a, t) => a + t.span, 0);
  if (need !== syls.length) {
    throw new Error(
      `Lyrics file has ${need} sung syllables but the project has ${syls.length}. ` +
        `Each token covers one note (use *n for a word over n notes). Start from the generated lyrics.txt.`,
    );
  }
  let i = 0;
  return parsed.map((tokens) =>
    makeLine(
      tokens.map((t) => {
        const s = syls.slice(i, i + t.span);
        i += t.span;
        return { text: t.text, syls: s };
      }),
      !tokens.spaced,
    ),
  );
}
