// Browser half of the recompress tool. Not loaded by any page: it is bundled by
// `node scripts/ops/recompress-public-images.mjs --browser-snippet` after the core
// (recompress-core.mjs, exports stripped) and runs in a signed-in FrameUp tab with
// the page's own Supabase client and the person's own session. No keys involved.
// In scope from the bundle: OPTIONS, run, DEFAULTS, backupPath.
const say = (...a) => console.log('%c[recompress]', 'color:#0072CE;font-weight:bold', ...a);
const auth = window.ESAuth;
const client = (await auth?.ensureSupabaseReady?.()) ? auth.getSupabaseClient() : auth?.getSupabaseClient?.();
const session = client ? (await client.auth.getSession()).data?.session : null;
if (!client || !session) { say('Sign in to FrameUp in this tab first.'); return; }
const bucket = DEFAULTS.bucket;
const store = client.storage.from(bucket);
const publicUrl = p => store.getPublicUrl(p).data.publicUrl;
const stream = (bytes, s) => new Response(new Blob([bytes]).stream().pipeThrough(s)).arrayBuffer().then(b => new Uint8Array(b));

const io = {
  // Candidates: every "Copy link" upload in the usage log (admins can read it),
  // plus the bucket listing when a SELECT policy allows it, plus OPTIONS.paths.
  async list() {
    const found = new Map();
    (OPTIONS.paths || []).forEach(p => found.set(p, { path: p }));
    const since = new Date(Date.now() - (OPTIONS.sinceDays || 60) * 864e5).toISOString();
    const { data, error } = await client.from('frameup_usage_events').select('meta').eq('action', 'image-link').gte('created_at', since).limit(10000);
    if (error) say('usage log not readable:', error.message);
    (data || []).forEach(row => { const p = row?.meta?.file; if (p) found.set(p, { path: p }); });
    for (const folder of [...new Set([...found.keys()].map(p => p.split('/').slice(0, 2).join('/')))].concat(OPTIONS.folders || [])) {
      for (let offset = 0; ; offset += 1000) {
        const { data: rows, error: e } = await store.list(folder, { limit: 1000, offset });
        if (e || !rows || !rows.length) break;
        rows.filter(r => r.id).forEach(r => found.set(`${folder}/${r.name}`, { path: `${folder}/${r.name}`, size: r.metadata?.size, type: r.metadata?.mimetype }));
        if (rows.length < 1000) break;
      }
    }
    say(`${found.size} link file(s) found`);
    return [...found.values()];
  },
  async head(p, { fresh } = {}) {
    const res = await fetch(fresh ? `${publicUrl(p)}?v=${Date.now()}` : publicUrl(p), { method: 'HEAD', cache: 'no-store' });
    if (res.status === 404 || res.status === 400) return null;
    if (!res.ok) throw new Error(`HEAD ${p}: ${res.status}`);
    return { size: Number(res.headers.get('content-length')), type: res.headers.get('content-type') || '' };
  },
  async download(p) {
    const res = await fetch(`${publicUrl(p)}?v=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`GET ${p}: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  },
  async upload(p, bytes, { contentType, upsert, cacheControl }) {
    const { error } = await store.upload(p, new Blob([bytes], { type: contentType }), { contentType, upsert, cacheControl: cacheControl || '31536000' });
    if (error) throw new Error(`upload ${p}: ${error.statusCode || ''} ${error.message || error}`);
  },
  deflate: bytes => stream(bytes, new CompressionStream('deflate')),
  inflate: bytes => stream(bytes, new DecompressionStream('deflate')),
};

const options = { mode: OPTIONS.mode === 'apply' ? 'apply' : OPTIONS.mode === 'restore' ? 'restore' : 'dry', maxWidth: OPTIONS.maxWidth, minBytes: OPTIONS.minBytes, limit: OPTIONS.limit || 0, apply: OPTIONS.apply === true, probeOverwrite: true };
if (options.mode === 'apply' || (options.mode === 'restore' && options.apply)) {
  // The --yes step: a dry run first, then one explicit confirmation.
  const preview = await run(io, { ...options, mode: options.mode === 'restore' ? 'restore' : 'dry', apply: false }, say);
  const n = options.mode === 'restore' ? preview.items.filter(i => i.status === 'would restore').length : preview.totals.count;
  const what = options.mode === 'restore' ? `Put ${n} backup(s) back over the live files?` : `Replace ${n} file(s) in place (${preview.summary})? Each original is copied to backup/ first.`;
  if (!n || !window.confirm(what)) { say('Cancelled: nothing was written.'); window.__recompressReport = preview; return; }
}
const report = await run(io, options, say);
console.table(report.items.map(i => ({ path: i.path, status: i.status, before_kb: Math.round((i.before || 0) / 1024), after_kb: i.after ? Math.round(i.after / 1024) : '', method: i.method || '', psnr: i.psnr ?? '', size: i.to || '' })));
if (report.stoppedOnPermission) say('Stopped: this session may not overwrite files in frameup-links. An admin UPDATE policy is needed (see POLICIES in scripts/ops/recompress-public-images.mjs). Originals were not replaced.');
if (report.mode === 'dry') say('Dry run: nothing was written. Set OPTIONS.mode = "apply" to back up and replace these files.');
window.__recompressReport = report;
