#!/usr/bin/env node
// Editor quick wins wired into the pages: link image size, P1 accessibility
// fixes, Reels phone Export, and the new scripts loaded in order.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');

// Link uploads: email-optimised (JPEG 0.85 unless really transparent, newsletter
// capped at 1200 px, others at 1600 px); downloads stay 0.94 at full size.
assert.match(html, /const LINK_JPEG_QUALITY = 0\.85;/);
assert.match(html, /const exportQuality = workspace\.exportType === 'image\/jpeg' \? 0\.94 : undefined;/, 'downloads keep 0.94');
const planSource = html.match(/const LINK_JPEG_QUALITY[\s\S]*?\nfunction linkImagePlan[\s\S]*?\n}\n[\s\S]*?\nfunction canvasHasTransparency[\s\S]*?\n}\n/)[0];
const sandbox = {};
vm.runInNewContext(`${planSource}; this.linkImagePlan = linkImagePlan; this.canvasHasTransparency = canvasHasTransparency; this.cache = LINK_CACHE_CONTROL;`, sandbox);
const { linkImagePlan, canvasHasTransparency } = sandbox;
const plan = args => ({ ...linkImagePlan(args) });
const jpeg = (width, height) => ({ type: 'image/jpeg', extension: '.jpeg', quality: 0.85, width, height });
assert.deepEqual(plan({ width: 1200, height: 675, type: 'image/jpeg', workspace: 'newsletter', quality: 0.94 }), jpeg(1200, 675));
assert.deepEqual(plan({ width: 2400, height: 1350, type: 'image/jpeg', workspace: 'newsletter', quality: 0.94 }), jpeg(1200, 675), '2x newsletter capped');
assert.deepEqual(plan({ width: 960, height: 640, type: 'image/jpeg', workspace: 'newsletter', quality: 0.94 }), jpeg(960, 640), 'newsletter FI kept at 960');
assert.deepEqual(plan({ width: 1080, height: 1350, type: 'image/jpeg', workspace: 'instagram', quality: 0.94 }), jpeg(1080, 1350), 'social 1x untouched');
assert.deepEqual(plan({ width: 2160, height: 2700, type: 'image/jpeg', workspace: 'instagram', quality: 0.94 }), jpeg(1600, 2000), 'social 2x capped at 1600');
// The live case: Export options "PNG" + "2x" on a Four Photo Sequence FI (1920 x 1280 PNG) -> 1200 px JPEG.
assert.deepEqual(plan({ width: 1920, height: 1280, type: 'image/png', workspace: 'newsletter', quality: undefined, hasAlpha: false }), jpeg(1200, 800), 'opaque PNG becomes a 1200 px JPEG');
assert.deepEqual(plan({ width: 960, height: 640, type: 'image/png', workspace: 'newsletter' }), jpeg(960, 640), 'PNG with unknown alpha is treated as opaque only when told');
assert.deepEqual(plan({ width: 960, height: 70, type: 'image/png', workspace: 'newsletter', quality: undefined, hasAlpha: true }), { type: 'image/png', extension: '.png', quality: undefined, width: 960, height: 70 }, 'transparent section header stays PNG');
assert.deepEqual(plan({ width: 1920, height: 140, type: 'image/png', workspace: 'newsletter', hasAlpha: true }), { type: 'image/png', extension: '.png', quality: undefined, width: 1200, height: 88 }, 'transparent PNG capped too');
assert.equal(sandbox.cache, '31536000', 'one-year cache on link uploads');
// Transparency check: reads the pixels; unreadable pixels keep the PNG.
const fakeCanvas = alphas => ({ width: alphas.length, height: 1, getContext: () => ({ getImageData: () => ({ data: Uint8ClampedArray.from(alphas.flatMap(a => [10, 20, 30, a])) }) }) });
assert.equal(canvasHasTransparency(fakeCanvas([255, 255, 255])), false);
assert.equal(canvasHasTransparency(fakeCanvas([255, 0, 255])), true);
assert.equal(canvasHasTransparency({ width: 1, height: 1, getContext: () => ({ getImageData: () => { throw new Error('tainted'); } }) }), true);
assert.match(html, /const hasAlpha = workspace\.exportType === 'image\/png' \? canvasHasTransparency\(offscreen\) : false;/, 'only PNG exports are scanned');
assert.match(html, /const plan = linkImagePlan\([\s\S]*?hasAlpha \}\);[\s\S]*?resizeCanvasForLink\(offscreen, plan\.width, plan\.height\)[\s\S]*?canvasToBlob\(linkCanvas, plan\.type, plan\.quality\)/, 'copyImageLink uses the link plan');
assert.match(html, /const extension = plan\.extension;/, 'the link name ends in the uploaded type');
assert.match(html, /contentType: blob\.type \|\| plan\.type,\s*cacheControl: LINK_CACHE_CONTROL,\s*upsert: false,/, 'upload options: type, one-year cache, never overwrite');

// P1: labelled image searches, an h1 on editor routes kept in sync.
assert.match(html, /<input type="search" data-ai-image-query-input[^>]*aria-label="Search ES images"/);
assert.match(html, /<input type="search" data-canvas-ai-image-query-input[^>]*aria-label="Search ES images"/);
assert.match(html, /<h1 class="es-sr-only" id="studio-route-heading">/);
assert.match(html, /getElementById\('studio-route-heading'\)[\s\S]{0,80}textContent = `\$\{title\} editor`/);

// New scripts load before frameup-extras.js (which opens the size pack).
const order = ['frameup-zip.js', 'frameup-size-pack.js', 'frameup-cutout.js', 'frameup-extras.js'].map(file => html.indexOf(`${file}?v=`));
order.forEach((at, i) => assert.ok(at > -1, `loads #${i}`));
assert.deepEqual([...order].sort((a, b) => a - b), order, 'in order');
assert.match(html, /frameup-quick-wins\.css\?v=/);

// Reels: phone Export starts disabled and mirrors the desktop button.
const reelsHtml = fs.readFileSync('reels.html', 'utf8');
assert.match(reelsHtml, /data-reels-mobile-export disabled/);
const reelsJs = fs.readFileSync('reels.js', 'utf8');
assert.match(reelsJs, /button\.disabled = els\.exportBtn\.disabled/);
assert.match(reelsJs, /MutationObserver\(syncMobileExport\)\.observe\(els\.exportBtn, \{ attributes: true, attributeFilter: \['disabled'\] \}\)/);

// New API is registered for Vercel.
const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
assert.ok(vercel.functions['api/remove-bg.js'], 'remove-bg has a vercel functions entry');

console.log('editor quick wins tests passed.');
