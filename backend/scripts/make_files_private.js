// Moves files that should never have been public (unpublished manuscripts, copyright forms,
// payment proofs, superseded versions) from the public bucket to the private one, and points
// the papers at their new location. Published PDFs, covers and photos stay where they are.
//
//   node scripts/make_files_private.js           preview: prints counts, changes nothing
//   node scripts/make_files_private.js --apply   move the files
//
// Deploy the API version that understands "private:" references before using --apply.
// Safe to run again: each file is copied and its paper updated before the old copy is removed.
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const crypto = require('crypto');
const path = require('path');
const { supabase } = require('../src/supabaseClient');
const { getBucketName, getPrivateBucketName, ensurePrivateBucket, PRIVATE_PREFIX } = require('../src/storage');

const PRIVATE_FOLDERS = /^(user-[^/]+|paper-[^/]+|anonymous|payment-proofs)\//;

const listAll = async (bucket, prefix = '') => {
  const found = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw error;
    for (const f of data) {
      const full = prefix ? `${prefix}/${f.name}` : f.name;
      if (f.id) found.push({ path: full, type: f.metadata?.mimetype });
      else found.push(...await listAll(bucket, full));
    }
    if (data.length < 100) return found;
  }
};

const publicPath = (url) => {
  const marker = `/object/public/${getBucketName()}/`;
  const at = String(url || '').indexOf(marker);
  return at < 0 ? null : decodeURIComponent(String(url).slice(at + marker.length).split(/[?#]/)[0]);
};

// Decides what happens to each file. Pure, so it can be tested without a database.
const planMoves = (files, papers) => {
  const keep = new Set(papers.filter((p) => p.status === 'published').map((p) => publicPath(p.pdf_url)));
  const uses = new Map();
  const use = (p, column) => {
    const file = publicPath(p[column]);
    if (!file || keep.has(file)) return;
    uses.set(file, [...(uses.get(file) || []), { id: p.id, column }]);
  };
  for (const p of papers) {
    if (p.status !== 'published') use(p, 'pdf_url');
    use(p, 'copyright_url');
  }
  return files.filter((f) => !keep.has(f.path) && (uses.has(f.path) || PRIVATE_FOLDERS.test(f.path))).map((f) => {
    const rows = uses.get(f.path) || [];
    const ext = path.extname(f.path).toLowerCase();
    if (!rows.length) return { ...f, rows, kind: f.path.startsWith('payment-proofs/') ? 'payment proof' : 'old version', to: f.path.startsWith('payment-proofs/') ? f.path : `archive/${f.path}` };
    if (rows[0].column === 'copyright_url') return { ...f, rows, kind: 'copyright form', to: `copyright/${crypto.randomUUID()}-copyright-form${ext}` };
    const code = f.path.match(/IJEPA-\d{4}-\d{3,}/i);
    return { ...f, rows, kind: 'unpublished manuscript', to: `manuscripts/${crypto.randomUUID()}-${code ? code[0].toUpperCase() : 'manuscript'}${ext}` };
  });
};

const move = async (m) => {
  const from = supabase.storage.from(getBucketName());
  const to = supabase.storage.from(getPrivateBucketName());
  const { data, error } = await from.download(m.path);
  if (error) throw error;
  const { error: upError } = await to.upload(m.to, Buffer.from(await data.arrayBuffer()), { contentType: m.type || data.type, upsert: true });
  if (upError) throw upError;
  for (const { id, column } of m.rows) {
    const { error: dbError } = await supabase.from('papers').update({ [column]: `${PRIVATE_PREFIX}${m.to}` }).eq('id', id);
    if (dbError) throw dbError;
  }
  const { error: rmError } = await from.remove([m.path]);
  if (rmError) throw rmError;
};

const main = async () => {
  const apply = process.argv.includes('--apply');
  const files = await listAll(getBucketName());
  const { data: papers, error } = await supabase.from('papers').select('*');
  if (error) throw error;
  const moves = planMoves(files, papers);
  const counts = {};
  for (const m of moves) counts[m.kind] = (counts[m.kind] || 0) + 1;
  console.log(`${files.length} public files, ${papers.length} papers. To move: ${moves.length}`, counts);
  if (!apply) return console.log('Preview only. Run again with --apply to move them.');
  if (!(await ensurePrivateBucket())) throw new Error('The private bucket is not available.');
  let failed = 0;
  for (const m of moves) {
    try { await move(m); } catch (e) { failed += 1; console.error(`Failed (${m.kind}, paper ${m.rows.map((r) => r.id).join(',') || '-'}):`, e.message || e); }
  }
  console.log(`Moved ${moves.length - failed}, failed ${failed}.`);
  if (failed) process.exitCode = 1;
};

if (require.main === module) main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
module.exports = { planMoves, main };
