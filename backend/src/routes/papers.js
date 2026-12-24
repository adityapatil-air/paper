const express = require('express');
const { supabase } = require('../supabaseClient');
const { toJournalDate } = require('../publicationDate');
const { signFile, signFiles, removeFileByUrl } = require('../storage');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/requireAdmin');
const { paperCode, articlePath } = require('../paperCode');

const router = express.Router();

const ensureSupabase = (res) => {
  if (!supabase) {
    res.status(500).json({ success: false, error: 'Supabase client is not configured on the server.' });
    return false;
  }
  return true;
};

// DELETE /api/papers/:id - delete a paper by id
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    if (!ensureSupabase(res)) return;

    const id = parseInt(req.params.id, 10);
    if (Number.isNaN(id)) {
      return res.status(400).json({ success: false, error: 'Invalid paper id.' });
    }

    const { data: deleted, error } = await supabase
      .from('papers')
      .delete()
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error) {
      console.error('Error deleting paper', error, {
        code: error.code,
        details: error.details,
        hint: error.hint,
        message: error.message,
      });
      return res.status(500).json({ success: false, error: 'Failed to delete paper.' });
    }

    // Remove its files too, so old links stop working. A PDF another paper still uses is kept.
    if (deleted?.pdf_url) {
      const { data: shared, error: sharedError } = await supabase.from('papers').select('id').eq('pdf_url', deleted.pdf_url);
      if (!sharedError && !(shared || []).length) await removeFileByUrl(deleted.pdf_url);
    }
    if (deleted?.copyright_url) await removeFileByUrl(deleted.copyright_url);

    return res.json({ success: true });
  } catch (err) {
    console.error('Unexpected error in DELETE /api/papers/:id', err);
    return res.status(500).json({ success: false, error: 'Failed to delete paper.' });
  }
});

// Everyone gets the bibliographic fields. The rest depends on who is asking (user is null for
// guests): fee, payment and copyright form go to the admin and the paper's author; reviewers'
// ids go to the admin only, and a reviewer sees just their own assignment.
const mapPaperRow = (row, assignmentsByPaperId, issueByPaperId = {}, user = null) => {
  const assignedReviewers = assignmentsByPaperId[row.id] || [];
  const code = paperCode(row);
  const issue = issueByPaperId[row.id] || null;
  const isAdmin = user?.role === 'admin';
  const isOwner = Boolean(user) && row.main_author_id === user.id;
  const isAssigned = Boolean(user) && assignedReviewers.includes(user.id);

  return {
    id: row.id,
    title: row.title,
    authors: row.authors || [],
    abstract: row.abstract || '',
    keywords: row.keywords || [],
    status: row.status,
    submissionDate: row.submission_date,
    publicationDate: toJournalDate(row.publication_date),
    doi: row.doi,
    pdfUrl: row.pdf_url,
    category: row.category,
    wordCount: row.word_count,
    citationCount: row.citation_count,
    paperCode: code,
    issue,
    articlePath: articlePath(code, issue),
    ...((isAdmin || isOwner) && {
      copyrightUrl: row.copyright_url || null,
      submissionFee: row.submission_fee,
      paymentStatus: row.payment_status,
    }),
    ...((isAdmin || isOwner || isAssigned) && { reviewDeadline: row.review_deadline }),
    ...(isAdmin && { assignedReviewers }),
    ...(!isAdmin && isAssigned && { assignedReviewers: [user.id] }),
  };
};

// Replaces stored file references with links the browser can open.
const withFileLinks = async (papers) => {
  const urls = await signFiles(papers.flatMap((p) => [p.pdfUrl, p.copyrightUrl]));
  return papers.map((p, i) => ({
    ...p,
    pdfUrl: urls[i * 2],
    ...('copyrightUrl' in p && { copyrightUrl: urls[i * 2 + 1] }),
  }));
};

// Issue (volume/number) each paper belongs to. Special issues have issue number 0.
const loadIssueByPaper = async () => {
  const { data, error } = await supabase.from('issue_papers').select('paper_id, issues!inner(id, volume, issue)');
  if (error) {
    console.error('Error loading paper issues', error);
    return {};
  }
  return Object.fromEntries((data || []).map((r) => [r.paper_id, { id: r.issues.id, volume: r.issues.volume, issue: r.issues.issue }]));
};

const loadAssignmentsByPaper = async () => {
  const result = await supabase
    .from('review_assignments')
    .select('paper_id, reviewer_id');

  if (result.error) {
    throw result.error;
  }

  const assignmentsByPaperId = {};
  for (const row of result.data || []) {
    if (!assignmentsByPaperId[row.paper_id]) {
      assignmentsByPaperId[row.paper_id] = [];
    }
    assignmentsByPaperId[row.paper_id].push(row.reviewer_id);
  }

  return assignmentsByPaperId;
};

// Published papers are public. Anything else is visible only to admins, the paper's
// author and its assigned reviewers.
const canViewPaper = (user, row, assignmentsByPaperId) => {
  if (row.status === 'published') return true;
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (row.main_author_id === user.id) return true;
  return (assignmentsByPaperId[row.id] || []).includes(user.id);
};

// Double-blind review: reviewers do not receive author names for unpublished papers.
const hideAuthorsFromReviewer = (paper, user) => (
  user?.role === 'reviewer' && paper.status !== 'published'
    ? { ...paper, authors: [], authorsHidden: true }
    : paper
);

// GET /api/papers - the caller's papers: admins see every paper, authors only the papers
// they submitted, reviewers only the papers assigned to them. Guests use /published.
router.get('/', requireAuth, async (req, res) => {
  try {
    if (!ensureSupabase(res)) return;

    const { id: userId, role } = req.user;
    if (!['admin', 'author', 'reviewer'].includes(role)) {
      return res.json({ success: true, papers: [] });
    }

    const assignmentsByPaperId = await loadAssignmentsByPaper();

    let query = supabase
      .from('papers')
      .select('*')
      .order('submission_date', { ascending: false });

    if (role === 'author') {
      query = query.eq('main_author_id', userId);
    } else if (role === 'reviewer') {
      const assignedIds = Object.keys(assignmentsByPaperId)
        .filter((paperId) => assignmentsByPaperId[paperId].includes(userId))
        .map(Number);
      if (assignedIds.length === 0) {
        return res.json({ success: true, papers: [] });
      }
      query = query.in('id', assignedIds);
    }

    const { data: paperRows, error } = await query;

    if (error) {
      console.error('Error fetching papers', error, {
        code: error.code,
        details: error.details,
        hint: error.hint,
        message: error.message,
      });
      return res.status(500).json({ success: false, error: 'Failed to fetch papers.' });
    }

    const issueByPaperId = await loadIssueByPaper();
    const papers = (paperRows || []).map((row) => hideAuthorsFromReviewer(mapPaperRow(row, assignmentsByPaperId, issueByPaperId, req.user), req.user));

    return res.json({ success: true, papers: await withFileLinks(papers) });
  } catch (err) {
    console.error('Unexpected error in GET /api/papers', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch papers.' });
  }
});

// GET /api/papers/published - published papers only
router.get('/published', async (req, res) => {
  try {
    if (!ensureSupabase(res)) return;

    const { data: paperRows, error } = await supabase
      .from('papers')
      .select('*')
      .eq('status', 'published')
      .order('publication_date', { ascending: false });

    if (error) {
      console.error('Error fetching published papers', error, {
        code: error.code,
        details: error.details,
        hint: error.hint,
        message: error.message,
      });
      return res.status(500).json({ success: false, error: 'Failed to fetch published papers.' });
    }

    const issueByPaperId = await loadIssueByPaper();
    const papers = (paperRows || []).map((row) => mapPaperRow(row, {}, issueByPaperId));

    return res.json({ success: true, papers: await withFileLinks(papers) });
  } catch (err) {
    console.error('Unexpected error in GET /api/papers/published', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch published papers.' });
  }
});

// GET /api/papers/:id/download - stream a paper PDF through this server
router.get('/:id/download', optionalAuth, async (req, res) => {
  try {
    if (!ensureSupabase(res)) return;

    const id = parseInt(req.params.id, 10);
    if (Number.isNaN(id)) {
      return res.status(400).json({ success: false, error: 'Invalid paper id.' });
    }

    const { data: row, error } = await supabase
      .from('papers')
      .select('id, title, pdf_url, status, main_author_id')
      .eq('id', id)
      .maybeSingle();

    if (error) {
      console.error('Error fetching paper for download', error, {
        code: error.code,
        details: error.details,
        hint: error.hint,
        message: error.message,
      });
      return res.status(500).json({ success: false, error: 'Failed to fetch paper.' });
    }

    const downloadAssignments = row && row.status !== 'published' ? await loadAssignmentsByPaper() : {};
    if (!row || !canViewPaper(req.user, row, downloadAssignments)) {
      return res.status(404).json({ success: false, error: 'Paper not found.' });
    }

    const pdfUrl = await signFile(row.pdf_url);
    if (!pdfUrl) {
      return res.status(404).json({ success: false, error: 'Paper PDF is not available.' });
    }

    let cleanedPdfUrl = String(pdfUrl || '').trim();

    // If it starts with http, it might be a full URL (possibly with quotes)
    if (cleanedPdfUrl.toLowerCase().includes('http')) {
      cleanedPdfUrl = cleanedPdfUrl
        .replace(/^["'“”]+/, '')
        .replace(/["'“”]+$/, '')
        .trim();
    }

    let validatedUrl = null;
    try {
      const urlObj = new URL(cleanedPdfUrl);
      validatedUrl = urlObj.toString();
    } catch (_e) {
      console.error('Invalid pdf_url stored for paper', { id: row.id });
      return res.status(404).json({ success: false, error: 'Paper PDF URL is invalid or not found.' });
    }

    // ALWAYS redirect for now as it is the most reliable across all environments
    // and avoids the header character issues with titles.
    return res.redirect(302, validatedUrl);
  } catch (err) {
    console.error('Unexpected error in GET /api/papers/:id/download', err);
    return res.status(500).json({ success: false, error: 'Failed to download paper file.' });
  }
});

// GET /api/papers/:id - single paper by id (see canViewPaper)
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    if (!ensureSupabase(res)) return;

    const id = parseInt(req.params.id, 10);
    if (Number.isNaN(id)) {
      return res.status(400).json({ success: false, error: 'Invalid paper id.' });
    }

    const { data: row, error } = await supabase
      .from('papers')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) {
      console.error('Error fetching paper by id', error, {
        code: error.code,
        details: error.details,
        hint: error.hint,
        message: error.message,
      });
      return res.status(500).json({ success: false, error: 'Failed to fetch paper.' });
    }

    const assignmentsByPaperId = await loadAssignmentsByPaper();
    if (!row || !canViewPaper(req.user, row, assignmentsByPaperId)) {
      return res.status(404).json({ success: false, error: 'Paper not found.' });
    }

    const paper = hideAuthorsFromReviewer(mapPaperRow(row, assignmentsByPaperId, await loadIssueByPaper(), req.user), req.user);

    return res.json({ success: true, paper: (await withFileLinks([paper]))[0] });
  } catch (err) {
    console.error('Unexpected error in GET /api/papers/:id', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch paper.' });
  }
});

// POST /api/papers - submit a new paper (metadata only; the site uses /api/submissions).
// Owner, fee and payment status are set by the server, never taken from the request.
router.post('/', requireAuth, async (req, res) => {
  try {
    if (!ensureSupabase(res)) return;

    const {
      title,
      authors,
      abstract,
      keywords,
      category,
      wordCount,
    } = req.body || {};

    if (!title || !authors || !Array.isArray(authors) || authors.length === 0) {
      return res.status(400).json({ success: false, error: 'Title and at least one author are required.' });
    }

    const mappedKeywords = Array.isArray(keywords) ? keywords : [];
    const wordCountInt = wordCount ? parseInt(wordCount, 10) : null;

    const insertPayload = {
      title,
      authors,
      abstract: abstract || null,
      keywords: mappedKeywords,
      category: category || null,
      word_count: wordCountInt,
      submission_fee: 1500,
      payment_status: 'pending',
      status: 'submitted',
    };

    if (req.user.role !== 'admin') {
      insertPayload.main_author_id = req.user.id;
    }

    const { data, error } = await supabase
      .from('papers')
      .insert(insertPayload)
      .select('*')
      .single();

    if (error) {
      console.error('Error inserting paper', error, {
        code: error.code,
        details: error.details,
        hint: error.hint,
        message: error.message,
      });
      return res.status(500).json({ success: false, error: 'Failed to submit paper.' });
    }

    const assignmentsByPaperId = {};
    const paper = mapPaperRow(data, assignmentsByPaperId, {}, req.user);

    return res.json({ success: true, paper });
  } catch (err) {
    console.error('Unexpected error in POST /api/papers', err);
    return res.status(500).json({ success: false, error: 'Failed to submit paper.' });
  }
});

module.exports = router;
