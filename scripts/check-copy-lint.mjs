#!/usr/bin/env node
// Copy lint (site-polish, 2026-11-30): FrameUp's UI copy stays short, plain
// and useful, like a good tool. Fails on marketing filler, "Let's…" /
// "Ready to…?" openers, emoji and exclamation marks in user-facing strings.
//
// Scans:
//   pages (*.html, ai-page/*.html): visible text and the placeholder, title,
//     aria-label, alt and data-tooltip attributes (not <script>, <style> or
//     comments; inline scripts are scanned as JS below)
//   client JS (*.js, ai-page/*.js, tours/*.js): string literals that read as
//     prose (have a space and a letter); comments are ignored
// Not scanned: AI rulebooks / prompts (they quote the banned words on purpose),
// vendor code, data tables (team names such as the Orlando Magic) and server code.
// A line that must keep a phrase (a real name, a quote) can end with the
// comment  copy-lint-ignore
//
// Run: node scripts/check-copy-lint.mjs      (no network, no browser)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Files that are rulebooks, prompts, data or vendor code, not UI copy.
const SKIP = new Set([
  'es-guidelines.js', 'frameup-rules.js', 'merch-guidelines.js', 'merch-rules.js',
  'logo-library-data.js', 'league-logos.js', 'listicle-data.js', 'listicle-type2-data.js', 'asap-template-data.js',
  'video-ads-teams.js', 'video-ads-brands.js', 'reel-b-sample.js', 'video-ads-competitors-demo.js', 'merch-demo.js',
  'audio-library.json', 'reels-whisper-worker.js', 'trend-design.html',
  // Artwork layout code: its strings are sample headlines drawn on designs.
  'frameup-compose.js',
]);

// Exact strings that may stay: sample copy drawn inside template artwork
// (exports must stay byte-identical) and real actions. Keep this list short.
const ALLOW = [
  /^Record Alert!$/i,                      // editor template sample pill
  /^I will Watch It From Cabo!$/,          // editor quote template sample
  /^Never say never, but i highly Doubt it!$/, // editor quote template sample
  /^Unlock layer$/,                        // editor layer lock action
  /^Upload an image to unlock position and zoom\.$/, // editor right panel (PANEL lane)
];

export const BANNED = [
  [/\bseamless(?:ly)?\b/i, 'seamless'],
  [/\beffortless(?:ly)?\b/i, 'effortless'],
  [/\bunlock(?:s|ed|ing)?\b/i, 'unlock'],
  [/\belevat(?:e|es|ed|ing)\b/i, 'elevate'],
  [/\bsupercharg/i, 'supercharge'],
  [/\bpowerful\b/i, 'powerful'],
  [/\bmagic(?:al|ally)?\b(?<!orlando magic)(?! johnson)/i, 'magic'],
  [/\bgame[- ]?changer/i, 'game-changer'],
  [/\bcutting[- ]edge\b/i, 'cutting-edge'],
  [/\brevolutioni[sz]/i, 'revolutionise'],
  [/\bunleash/i, 'unleash'],
  [/\bwith ease\b/i, 'with ease'],
  [/\bnext level\b|\blevel up\b/i, 'next level'],
  [/\bin (?:just )?a few clicks\b/i, 'a few clicks'],
  [/\bstunning\b/i, 'stunning'],
  [/\bbreathtaking\b/i, 'breathtaking'],
  [/\bworld[- ]class\b|\bbest[- ]in[- ]class\b/i, 'world-class'],
  [/\blook no further\b/i, 'look no further'],
  [/\bdelve\b/i, 'delve'],
  [/\bharness(?:es|ing)? the\b/i, 'harness the'],
  [/(?:^|[>"'.!?]\s*)let['’]s\b/i, "Let's…"],
  [/(?:^|[>"'.!?]\s*)ready to [^.?!<]{1,60}\?/i, 'Ready to…?'],
  [/\b(?:oops|whoops|yay|woohoo|hooray)\b/i, 'oops / yay'],
  [/\b(?:amazing|awesome)\b/i, 'amazing'],
];
// Pictographic emoji. Plain symbols (arrows, ✓, ×, ©, ™, •) are fine.
const EMOJI = /(?![©®™←-⇿✓✕✖•▲-▼◀-◄★☆☐-☒])\p{Extended_Pictographic}/u;
// An exclamation mark that ends a word ("Done!"), not code (!=, !important, !x).
const BANG = /[A-Za-z0-9)\]'"’]!(?=$|[\s<'"’)\]]|&nbsp;)/;

function jsStrings(src) {
  // Minimal scanner: skips comments and regex literals, returns string literal
  // bodies with their line numbers. Template ${…} parts are scanned as code.
  const out = [];
  let i = 0, line = 1, prev = '';
  const n = src.length;
  const stack = []; // template nesting
  const push = (text, at) => out.push({ text, line: at });
  while (i < n) {
    const ch = src[i];
    if (ch === '\n') { line++; i++; continue; }
    if (ch === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (ch === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; line += (src.slice(i, end).match(/\n/g) || []).length; i = end; continue; }
    if (ch === '}' && stack.length && stack[stack.length - 1] === 0) { stack.pop(); i++; ({ i, line } = readTemplate(i, line)); prev = '`'; continue; }
    if (ch === '{' && stack.length) stack[stack.length - 1]++;
    if (ch === '}' && stack.length) stack[stack.length - 1]--;
    if (ch === '"' || ch === "'") {
      let j = i + 1, s = '';
      const at = line;
      while (j < n && src[j] !== ch && src[j] !== '\n') { if (src[j] === '\\') { s += src[j + 1] || ''; j += 2; continue; } s += src[j]; j++; }
      push(s, at); i = j + 1; prev = ch; continue;
    }
    if (ch === '`') { i++; ({ i, line } = readTemplate(i, line)); prev = '`'; continue; }
    if (ch === '/' && /[(,=:[!&|?{};+\-*%<>~^]|^$|return|typeof|case/.test(prev)) {
      let j = i + 1, cls = false;
      while (j < n && src[j] !== '\n') { if (src[j] === '\\') { j += 2; continue; } if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; else if (src[j] === '/' && !cls) break; j++; }
      i = j + 1; prev = 'regex'; continue;
    }
    if (!/\s/.test(ch)) {
      if (/[A-Za-z_$]/.test(ch)) { let j = i; while (j < n && /[\w$]/.test(src[j])) j++; prev = src.slice(i, j); i = j; continue; }
      prev = ch;
    }
    i++;
  }
  function readTemplate(start, ln) {
    let j = start, s = '';
    const at = ln;
    while (j < n && src[j] !== '`') {
      if (src[j] === '\\') { s += src[j + 1] || ''; j += 2; continue; }
      if (src[j] === '$' && src[j + 1] === '{') { push(s, at); stack.push(0); return { i: j + 2, line: ln }; }
      if (src[j] === '\n') ln++;
      s += src[j]; j++;
    }
    push(s, at);
    return { i: j + 1, line: ln };
  }
  return out;
}

// A bare list of lowercase words (a word list in code) is data, not copy.
const wordList = s => /^[a-z’' -]+$/.test(s.trim()) && s.trim().split(/\s+/).length >= 6;
const prose = s => !wordList(s) && /\s/.test(s.trim()) && /[A-Za-z]{2}/.test(s) && !/^[\w.#:[\]=>~*+, -]+\{/.test(s) && !/^\s*(?:[\w-]+\s*:\s*[^;]+;\s*)+$/.test(s);
const stripTags = s => s.replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ');

function checkText(text, file, line, sourceLine, findings) {
  if (/copy-lint-ignore/.test(sourceLine || '')) return;
  const t = text.replace(/&nbsp;/g, ' ').replace(/&#39;|&rsquo;/g, '’');
  if (ALLOW.some(re => re.test(t.trim()))) return;
  for (const [re, name] of BANNED) if (re.test(t)) findings.push(`${file}:${line}  "${name}"  in: ${t.trim().replace(/\s+/g, ' ').slice(0, 110)}`);
  if (EMOJI.test(t)) findings.push(`${file}:${line}  emoji  in: ${t.trim().replace(/\s+/g, ' ').slice(0, 110)}`);
  if (BANG.test(t)) findings.push(`${file}:${line}  "!"  in: ${t.trim().replace(/\s+/g, ' ').slice(0, 110)}`);
}

function scanJs(src, file, baseLine, findings) {
  const lines = src.split('\n');
  for (const s of jsStrings(src)) {
    if (!prose(s.text)) continue;
    // Template literals holding markup: check the visible text only.
    const text = /<[a-z][^>]*>/i.test(s.text) ? stripTags(s.text) : s.text;
    checkText(text, file, baseLine + s.line, lines[s.line - 1], findings);
  }
}

function scanHtml(src, file, findings) {
  const lines = src.split('\n');
  const lineAt = idx => src.slice(0, idx).split('\n').length;
  // Inline scripts as JS (skip JSON / templates that are not JS).
  for (const m of src.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/type="(?!module|text\/javascript)/i.test(m[1])) continue;
    scanJs(m[2], file, lineAt(m.index) - 1, findings);
  }
  const masked = src.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, m => m.replace(/[^\n]/g, ' ')).replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ' '));
  for (const m of masked.matchAll(/>([^<>]+)</g)) {
    if (!/[A-Za-z]{2}/.test(m[1])) continue;
    const ln = lineAt(m.index + 1);
    checkText(m[1], file, ln, lines[ln - 1], findings);
  }
  for (const m of masked.matchAll(/\s(?:placeholder|title|aria-label|alt|data-tooltip)="([^"]+)"/g)) {
    const ln = lineAt(m.index);
    checkText(m[1], file, ln, lines[ln - 1], findings);
  }
}

const list = dir => fs.readdirSync(path.join(ROOT, dir)).map(f => (dir === '.' ? f : `${dir}/${f}`));
const files = [...list('.'), ...list('ai-page'), ...list('tours')]
  .filter(f => /\.(html|js)$/.test(f) && !SKIP.has(path.basename(f)) && fs.statSync(path.join(ROOT, f)).isFile())
  .sort();

// Known strings another lane is fixing right now (POLISH-2, 2026-11-30): they
// warn instead of failing. Delete each entry once its fix lands.
const PENDING = [
  /^reels\.html:\d+ {2}"unlock" .*export unlock once it loads/,
  /^video-ads-competitors\.js:\d+ {2}"world-class" .*Best-in-class newsletters/,
];

const all = [];
for (const f of files) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (f.endsWith('.html')) scanHtml(src, f, all);
  else scanJs(src, f, 0, all);
}
const pending = all.filter(x => PENDING.some(re => re.test(x)));
const findings = all.filter(x => !pending.includes(x));
console.log(`copy lint: ${files.length} files scanned`);
pending.forEach(p => console.log('  pending (another lane is fixing it): ' + p));
if (findings.length) {
  console.error(`copy lint FAILED: ${findings.length} user-facing string(s) with filler, emoji or "!" (keep copy short and plain; see scripts/check-copy-lint.mjs):`);
  findings.forEach(f => console.error('  ' + f));
  process.exit(1);
}
console.log('copy lint ok');
