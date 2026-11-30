// FrameUp image links: the one place that decides the public URL handed out
// for an image FrameUp stores in the public `frameup-links` Storage bucket
// (Copy link in the editor, gen-assets backgrounds and cut-outs).
//
// Default: OFF. publicImageUrl returns '' and callers use Supabase's own URL,
// exactly as before. To put a CDN in front later, set ONE base URL:
//   - browser (Copy link): DEFAULT_BASE below, or window.FRAMEUP_IMAGE_BASE;
//   - server (gen-assets):  env FRAMEUP_IMAGE_BASE (falls back to DEFAULT_BASE).
// The link becomes `${base}/${path}`. Examples:
//   https://frameup.essentiallysports.com/i   FrameUp's own cached route (netlify/functions/image-cdn.js,
//                                             also needs env FRAMEUP_IMAGE_ROUTE=on on Vercel)
//   https://<zone>.b-cdn.net                  a Bunny pull zone whose origin is
//                                             <supabase>/storage/v1/object/public/frameup-links
//   https://<id>.cloudfront.net               the same with CloudFront
// Old https://<project>.supabase.co/storage/v1/object/public/frameup-links/... links
// keep working unchanged: nothing here rewrites them.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FrameUpImageUrl = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  // The one-line switch for the browser. '' = Supabase URLs (today).
  const DEFAULT_BASE = '';
  const BUCKET = 'frameup-links';
  // FrameUp's own route, for when that base is chosen.
  const FRAMEUP_ROUTE_BASE = 'https://frameup.essentiallysports.com/i';

  // Only the object names FrameUp itself writes:
  //   Copy link (index.html):   2026/11/<name>[-2|-abcd].jpeg|jpg|png|webp, name = toLinkName (a-z 0-9 -)
  //   gen-assets (server):      gen-assets/<sha256>.jpg|png|webp
  //   stored cut-outs (server): gen-assets/cutouts/<40 hex>.png
  const PATTERNS = Object.freeze([
    /^\d{4}\/(?:0[1-9]|1[0-2])\/[a-z0-9][a-z0-9._-]{0,150}\.(?:png|jpe?g|webp)$/,
    /^gen-assets\/[a-f0-9]{64}\.(?:png|jpg|webp)$/,
    /^gen-assets\/cutouts\/[a-f0-9]{40}\.png$/,
  ]);

  function isServablePath(path) {
    const value = String(path == null ? '' : path);
    if (!value || value.length > 200 || value.includes('..') || value.includes('//')) return false;
    return PATTERNS.some(pattern => pattern.test(value));
  }

  // The configured base ('' when off). Only https bases count.
  function imageBase(options) {
    const opts = options || {};
    const env = opts.env || (typeof process !== 'undefined' && process.env) || {};
    const raw = opts.base != null ? opts.base
      : (env.FRAMEUP_IMAGE_BASE != null && env.FRAMEUP_IMAGE_BASE !== '') ? env.FRAMEUP_IMAGE_BASE
        : (root && typeof root.FRAMEUP_IMAGE_BASE === 'string') ? root.FRAMEUP_IMAGE_BASE
          : DEFAULT_BASE;
    const base = String(raw || '').trim().replace(/\/+$/, '');
    return /^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[A-Za-z0-9._~\/-]*)?$/i.test(base) ? base : '';
  }

  // The link to hand out, or '' (off, or not a name we write): the caller then uses Supabase's URL.
  function publicImageUrl(path, options) {
    const base = imageBase(options);
    if (!base || !isServablePath(path)) return '';
    return `${base}/${path}`;
  }

  return Object.freeze({ DEFAULT_BASE, BUCKET, FRAMEUP_ROUTE_BASE, PATTERNS, isServablePath, imageBase, publicImageUrl });
});
