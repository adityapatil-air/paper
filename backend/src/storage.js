const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { supabase } = require('./supabaseClient');

const MAX_FILE_BYTES = 20 * 1024 * 1024;

const DOCUMENT_TYPES = {
  pdf: ['application/pdf'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
};
// Initial submissions are Word only (Author Guidelines: PDF is not accepted at first submission).
const WORD_TYPES = { doc: DOCUMENT_TYPES.doc, docx: DOCUMENT_TYPES.docx };
const PDF_TYPES = { pdf: DOCUMENT_TYPES.pdf };
const IMAGE_TYPES = {
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
};

// The bucket also accepts images so issue cover images can live next to issue files.
const BUCKET_MIME_TYPES = Array.from(new Set([
  ...Object.values(DOCUMENT_TYPES).flat(),
  ...Object.values(IMAGE_TYPES).flat(),
]));

const getBucketName = () => process.env.SUPABASE_STORAGE_BUCKET || 'manuscripts';

// Unpublished manuscripts, copyright forms and payment proofs live in a private bucket. The
// database stores them as "private:<path>"; signFile(s) turns that into a link that expires.
// Plain URLs are files in the public bucket (published papers, covers, photos).
const getPrivateBucketName = () => process.env.SUPABASE_PRIVATE_BUCKET || 'manuscripts-private';
const PRIVATE_PREFIX = 'private:';
const SIGNED_URL_SECONDS = 6 * 60 * 60;
const isPrivateRef = (ref) => String(ref || '').startsWith(PRIVATE_PREFIX);
const privatePath = (ref) => String(ref).slice(PRIVATE_PREFIX.length);

// Errors carry a status and a short client-safe message; the real cause is logged.
class StorageError extends Error {
  constructor(code, clientMessage, status, cause) {
    super(clientMessage);
    this.code = code;
    this.status = status;
    this.cause = cause;
  }
}

const storageUnavailable = (cause) =>
  new StorageError('STORAGE_UNAVAILABLE', 'File storage is unavailable right now. Please try again later.', 503, cause);
const fileTooLarge = () =>
  new StorageError('FILE_TOO_LARGE', 'File too large. The maximum size is 20 MB.', 413);
const unsupportedType = (allowed) =>
  new StorageError('UNSUPPORTED_FILE_TYPE', `Unsupported file type. Allowed: ${allowed.map((e) => e.toUpperCase()).join(', ')}.`, 415);

let bucketReady = false;

// Makes sure the storage bucket exists (creating it if missing). Safe to call repeatedly.
const ensureBucket = async () => {
  if (bucketReady) return true;
  if (!supabase) {
    console.error('[storage] Supabase client is not configured; uploads will fail.');
    return false;
  }
  const bucket = getBucketName();
  try {
    const { data: existing, error: getError } = await supabase.storage.getBucket(bucket);
    if (existing && !getError) {
      if (!existing.public) {
        console.warn(`[storage] Bucket "${bucket}" exists but is not public; stored file URLs will not open for visitors.`);
      }
      bucketReady = true;
      console.log(`[storage] Bucket "${bucket}" is ready.`);
      return true;
    }

    const { error: createError } = await supabase.storage.createBucket(bucket, {
      public: true,
      fileSizeLimit: MAX_FILE_BYTES,
      allowedMimeTypes: BUCKET_MIME_TYPES,
    });
    if (createError && !/already exists/i.test(createError.message || '')) {
      console.error(`[storage] Could not create bucket "${bucket}":`, createError.message || createError);
      return false;
    }
    bucketReady = true;
    console.log(`[storage] Created public bucket "${bucket}" (20 MB limit, pdf/doc/docx + images).`);
    return true;
  } catch (err) {
    console.error(`[storage] Bucket check failed for "${bucket}":`, err?.message || err);
    return false;
  }
};

let privateBucketReady = false;

const ensurePrivateBucket = async () => {
  if (privateBucketReady) return true;
  if (!supabase) return false;
  const bucket = getPrivateBucketName();
  try {
    let { data: existing } = await supabase.storage.getBucket(bucket);
    if (!existing) {
      const { error } = await supabase.storage.createBucket(bucket, {
        public: false,
        fileSizeLimit: MAX_FILE_BYTES,
        allowedMimeTypes: BUCKET_MIME_TYPES,
      });
      if (error && !/already exists/i.test(error.message || '')) throw error;
      ({ data: existing } = await supabase.storage.getBucket(bucket));
    }
    // Never put private files in a bucket the public can read.
    if (!existing || existing.public) {
      console.error(`[storage] Bucket "${bucket}" is missing or public; private uploads are refused.`);
      return false;
    }
    privateBucketReady = true;
    return true;
  } catch (err) {
    console.error(`[storage] Private bucket check failed for "${bucket}":`, err?.message || err);
    return false;
  }
};

// "My Paper (final) v2.PDF" -> "My-Paper-final-v2.pdf"
const sanitizeFilename = (originalName) => {
  const ext = path.extname(String(originalName || '')).toLowerCase().replace(/[^.a-z0-9]/g, '');
  const base = path.basename(String(originalName || 'file'), path.extname(String(originalName || '')))
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  return `${base || 'file'}${ext}`;
};

const extensionOf = (name) => path.extname(String(name || '')).toLowerCase().replace('.', '');

// The extension is only a claim; check the file's leading bytes ("magic numbers") match it.
const startsWith = (buf, bytes, offset = 0) => bytes.every((b, i) => buf[offset + i] === b);
const SIGNATURES = {
  // PDF readers accept the header anywhere in the first 1 KB.
  pdf: (buf) => buf.subarray(0, 1024).includes('%PDF-'),
  doc: (buf) => startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  docx: (buf) => startsWith(buf, [0x50, 0x4b, 0x03, 0x04]),
  png: (buf) => startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  jpg: (buf) => startsWith(buf, [0xff, 0xd8, 0xff]),
  jpeg: (buf) => startsWith(buf, [0xff, 0xd8, 0xff]),
  webp: (buf) => startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8),
};
const contentMismatch = (ext) =>
  new StorageError('FILE_CONTENT_MISMATCH', `This file is not a valid .${ext} file. Please upload the original document.`, 415);

// Checks a multer file's contents and returns its extension and content type.
const verifiedType = (file) => {
  const ext = extensionOf(file.originalname);
  const check = SIGNATURES[ext];
  if (!check || !file.buffer || !check(file.buffer)) throw contentMismatch(ext || 'unknown');
  // Store the content type for the verified extension, not the one the browser claimed.
  return { ext, contentType: (DOCUMENT_TYPES[ext] || IMAGE_TYPES[ext])[0] };
};

// Uploads a multer memory file to the private bucket and returns its "private:" reference.
// The path carries no account number or original file name, because reviewers see the link and
// review is double-blind. A journal paper ID in the file name is kept: paperCode() reads it.
const uploadPrivateFile = async (file, folder, name = 'file') => {
  if (!file) return null;
  const { ext, contentType } = verifiedType(file);
  if (!(await ensurePrivateBucket())) throw storageUnavailable(new Error('Private bucket unavailable'));
  const code = name === 'manuscript' && String(file.originalname).match(/IJEPA-\d{4}-\d{3,}/i);
  const filePath = `${folder}/${crypto.randomUUID()}-${code ? code[0].toUpperCase() : name}.${ext}`;
  const { error } = await supabase.storage.from(getPrivateBucketName()).upload(filePath, file.buffer, { contentType, upsert: false });
  if (error) {
    console.error(`[storage] Private upload failed (${contentType}, ${file.size} bytes): ${error.message || error}`);
    if (/maximum allowed size|too large|payload/i.test(error.message || '')) throw fileTooLarge();
    throw storageUnavailable(error);
  }
  return `${PRIVATE_PREFIX}${filePath}`;
};

// Turns stored references into links a browser can open, in one request. Private files get a
// link that expires; public URLs and empty values are returned unchanged. A private file that
// can't be signed becomes null, so its internal path is never sent out.
const signFiles = async (refs) => {
  const paths = [...new Set(refs.filter(isPrivateRef).map(privatePath))];
  const signed = new Map();
  if (paths.length) {
    const { data, error } = await supabase.storage.from(getPrivateBucketName()).createSignedUrls(paths, SIGNED_URL_SECONDS);
    if (error) console.error('[storage] Could not create file links:', error.message || error);
    for (const row of data || []) if (row.signedUrl && !row.error) signed.set(row.path, row.signedUrl);
  }
  return refs.map((ref) => (isPrivateRef(ref) ? signed.get(privatePath(ref)) || null : ref || null));
};
const signFile = async (ref) => (await signFiles([ref]))[0];

// Copies a private manuscript into the public bucket when its paper is published and returns
// the public URL. A file that is already public is returned as it is.
const publishFile = async (ref, code) => {
  if (!isPrivateRef(ref)) return ref;
  const { data, error } = await supabase.storage.from(getPrivateBucketName()).download(privatePath(ref));
  if (error || !data) throw storageUnavailable(error || new Error('Private file missing'));
  return uploadFile({
    originalname: `${code}.${extensionOf(privatePath(ref))}`,
    buffer: Buffer.from(await data.arrayBuffer()),
    size: data.size,
  }, 'published');
};

// Uploads a multer memory file and returns its public URL. Throws StorageError.
// If the bucket is missing at upload time (e.g. it was deleted, or a getBucket
// call gave a false positive), it recreates the bucket and retries once.
const uploadFile = async (file, pathPrefix = '', allowRetry = true) => {
  if (!file) return null;

  const { contentType } = verifiedType(file);

  if (!supabase) throw storageUnavailable(new Error('Supabase client not configured'));
  if (!(await ensureBucket())) throw storageUnavailable(new Error('Bucket unavailable'));

  const bucket = getBucketName();
  const prefix = pathPrefix ? `${String(pathPrefix).replace(/^\/+|\/+$/g, '')}/` : '';
  const filePath = `${prefix}${Date.now()}-${sanitizeFilename(file.originalname)}`;

  const { error } = await supabase.storage
    .from(bucket)
    .upload(filePath, file.buffer, { contentType, upsert: false });

  if (error) {
    const msg = error.message || String(error);
    if (/maximum allowed size|too large|payload/i.test(msg)) throw fileTooLarge();
    if (/mime type|not supported/i.test(msg)) throw unsupportedType([...Object.keys(DOCUMENT_TYPES)]);
    if (/bucket not found/i.test(msg) && allowRetry) {
      console.warn(`[storage] Bucket "${bucket}" reported missing during upload; recreating and retrying once.`);
      bucketReady = false;
      return uploadFile(file, pathPrefix, false);
    }
    console.error(`[storage] Upload failed for "${filePath}" (${contentType}, ${file.size} bytes): ${msg}`);
    throw storageUnavailable(error);
  }

  const { data } = supabase.storage.from(bucket).getPublicUrl(filePath);
  if (!data?.publicUrl) throw storageUnavailable(new Error('No public URL returned'));
  return data.publicUrl;
};

// Best-effort removal of an object we uploaded, given its public URL (used to roll back failed writes).
const removeFileByUrl = async (publicUrl) => {
  if (!publicUrl || !supabase) return;
  if (isPrivateRef(publicUrl)) {
    const { error } = await supabase.storage.from(getPrivateBucketName()).remove([privatePath(publicUrl)]);
    if (error) console.warn(`[storage] Could not remove a private file: ${error.message || error}`);
    return;
  }
  const bucket = getBucketName();
  const marker = `/object/public/${bucket}/`;
  const idx = String(publicUrl).indexOf(marker);
  if (idx < 0) return;
  const objectPath = decodeURIComponent(String(publicUrl).slice(idx + marker.length));
  const { error } = await supabase.storage.from(bucket).remove([objectPath]);
  if (error) console.warn(`[storage] Could not remove "${objectPath}": ${error.message || error}`);
};

// multer instance restricting each field to its allowed extensions.
// fieldTypes: { manuscript: 'document' | 'word' | 'pdf', coverImage: 'image', proof: 'proof' (image or PDF) }
const makeUploader = (fieldTypes) => multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES },
  fileFilter: (_req, file, cb) => {
    const kind = fieldTypes[file.fieldname];
    const table = kind === 'image' ? IMAGE_TYPES : kind === 'word' ? WORD_TYPES : kind === 'pdf' ? PDF_TYPES : kind === 'proof' ? { ...IMAGE_TYPES, ...PDF_TYPES } : DOCUMENT_TYPES;
    const ext = extensionOf(file.originalname);
    if (!kind || !table[ext]) {
      return cb(unsupportedType(Object.keys(table)));
    }
    return cb(null, true);
  },
});

// Wraps upload.fields/single so multer errors become specific JSON responses.
const handleUpload = (middleware) => (req, res, next) => {
  middleware(req, res, (err) => {
    if (!err) return next();
    if (err instanceof StorageError) return res.status(err.status).json({ success: false, error: err.message, code: err.code });
    if (err.code === 'LIMIT_FILE_SIZE') {
      const e = fileTooLarge();
      return res.status(e.status).json({ success: false, error: e.message, code: e.code });
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ success: false, error: `Unexpected file field "${err.field}".`, code: 'UNEXPECTED_FILE' });
    }
    console.error('[upload] Unexpected multer error:', err);
    return res.status(400).json({ success: false, error: 'The upload could not be processed.', code: 'UPLOAD_ERROR' });
  });
};

// Sends a StorageError as JSON, or returns false so the caller can fall back.
const sendStorageError = (res, err) => {
  if (!(err instanceof StorageError)) return false;
  res.status(err.status).json({ success: false, error: err.message, code: err.code });
  return true;
};

// Files directly inside a folder, newest first, as { name, url, uploadedAt }. Reads the private
// bucket, plus the public one for files sent before private storage existed.
const listFiles = async (folder) => {
  if (!supabase) return [];
  const prefix = String(folder).replace(/^\/+|\/+$/g, '');
  const options = { limit: 50, sortBy: { column: 'created_at', order: 'desc' } };
  const read = async (bucket, toRef) => {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, options);
    if (error) throw storageUnavailable(error);
    return (data || []).filter((f) => f && f.id).map((f) => ({ name: f.name, ref: toRef(`${prefix}/${f.name}`), uploadedAt: f.created_at || null }));
  };
  const files = [
    ...(await ensurePrivateBucket() ? await read(getPrivateBucketName(), (p) => `${PRIVATE_PREFIX}${p}`) : []),
    ...await read(getBucketName(), (p) => supabase.storage.from(getBucketName()).getPublicUrl(p).data.publicUrl),
  ].sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
  const urls = await signFiles(files.map((f) => f.ref));
  return files.map(({ name, uploadedAt }, i) => ({ name, url: urls[i], uploadedAt }));
};

module.exports = {
  MAX_FILE_BYTES,
  listFiles,
  StorageError,
  ensureBucket,
  ensurePrivateBucket,
  getBucketName,
  sanitizeFilename,
  uploadFile,
  uploadPrivateFile,
  publishFile,
  signFile,
  signFiles,
  isPrivateRef,
  getPrivateBucketName,
  PRIVATE_PREFIX,
  removeFileByUrl,
  makeUploader,
  handleUpload,
  sendStorageError,
};
