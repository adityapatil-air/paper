const express = require('express');
const { paperCode } = require('../paperCode');
const { supabase } = require('../supabaseClient');
const { toJournalDate } = require('../publicationDate');
const { makeUploader, handleUpload, uploadPrivateFile, signFile, removeFileByUrl, sendStorageError } = require('../storage');
const { requireAuth } = require('../middleware/auth');
const {
  later, sendEmail, sendToMany, templates, getAdminRecipients, getUserRecipients, getAssignedReviewerIds, notifyInApp,
} = require('../email');

const router = express.Router();

// New submissions accept Word only (per the Author Guidelines); revisions keep the document rule.
const submissionUpload = makeUploader({ manuscript: 'word', copyrightForm: 'document' });
// Papers an admin adds from the dashboard are final PDFs (POST /api/submissions?format=pdf).
const adminPdfUpload = makeUploader({ manuscript: 'pdf', copyrightForm: 'document' });
const isAdminPdf = (req) => req.user?.role === 'admin' && req.query.format === 'pdf';
const upload = makeUploader({ manuscript: 'document', copyrightForm: 'document' });
const copyrightUpload = makeUploader({ copyrightForm: 'pdf' });

// The journal's subject areas; must match SUBJECT_AREAS in src/pages/SubmitForm.js.
// Authors who pick "Other" send their own text instead, which is accepted up to 120 characters.
const SUBJECT_AREAS = [
  'Civil, Mechanical, Electrical, and Electronics Engineering',
  'Computer Science, Artificial Intelligence, and Information Technology',
  'Industrial and Manufacturing Engineering',
  'Materials Science and Engineering Applications',
  'Communication, Signal Processing, and Control Systems',
  'Renewable Energy, Green Technologies, and Sustainable Engineering',
  'Emerging Trends and Interdisciplinary Engineering Practices',
];
const CATEGORY_MAX = 120;

const ensureSupabase = (res) => {
  if (!supabase) {
    res.status(500).json({ success: false, error: 'Supabase client is not configured on the server.' });
    return false;
  }
  return true;
};

// POST /api/submissions - handle full paper submission with file uploads
router.post(
  '/',
  requireAuth,
  (req, res, next) => handleUpload((isAdminPdf(req) ? adminPdfUpload : submissionUpload).fields([
    { name: 'manuscript', maxCount: 1 },
    { name: 'copyrightForm', maxCount: 1 },
  ]))(req, res, next),
  async (req, res) => {
    try {
      if (!ensureSupabase(res)) return;

      const {
        fullName,
        email,
        affiliation,
        paperTitle,
        keywords,
        abstract,
        comments,
        coAuthors,
        category,
      } = req.body || {};

      if (category && !SUBJECT_AREAS.includes(category) && String(category).trim().length > CATEGORY_MAX) {
        return res.status(400).json({ success: false, error: `Keep the subject area under ${CATEGORY_MAX} characters.` });
      }

      // The submitting author is the signed-in user, never a client-supplied id. When an
      // admin submits on an author's behalf, the paper belongs to the registered author whose
      // email matches the corresponding author's (if any), so they can follow it.
      let ownerId = req.user.role === 'admin' ? null : req.user.id;
      if (req.user.role === 'admin' && email) {
        const { data: authorAccount, error: authorLookupError } = await supabase
          .from('users')
          .select('id')
          .ilike('email', String(email).trim())
          .eq('role', 'author')
          .maybeSingle();
        if (authorLookupError) {
          console.warn('Could not look up the corresponding author account', authorLookupError);
        } else if (authorAccount) {
          ownerId = authorAccount.id;
        }
      }

      if (!fullName || !email || !affiliation || !paperTitle) {
        return res.status(400).json({ success: false, error: 'Required fields are missing.' });
      }

      const manuscriptFile = req.files?.manuscript?.[0] || null;
      const copyrightFile = req.files?.copyrightForm?.[0] || null;

      if (!manuscriptFile) {
        return res.status(400).json({ success: false, error: 'Manuscript file is required.' });
      }

      const manuscriptUrl = await uploadPrivateFile(manuscriptFile, 'manuscripts', 'manuscript');
      const copyrightUrl = copyrightFile
        ? await uploadPrivateFile(copyrightFile, 'copyright', 'copyright-form')
        : null;

      const keywordArray = keywords
        ? keywords
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean)
        : [];

      let parsedCoAuthors = [];
      if (coAuthors) {
        try {
          const raw = typeof coAuthors === 'string' ? JSON.parse(coAuthors) : coAuthors;
          if (Array.isArray(raw)) {
            parsedCoAuthors = raw
              .map((a) => ({
                fullName: String(a?.fullName || '').trim(),
                affiliation: String(a?.affiliation || '').trim(),
                email: String(a?.email || '').trim(),
              }))
              .filter((a) => a.fullName || a.affiliation || a.email);
          }
        } catch (_e) {
          parsedCoAuthors = [];
        }
      }

      const allAuthorNames = [
        String(fullName || '').trim(),
        ...parsedCoAuthors.map((a) => a.fullName).filter(Boolean),
      ].filter(Boolean);

      const insertPayload = {
        title: paperTitle,
        authors: allAuthorNames,
        // Prefer the dedicated abstract field; older clients only sent `comments`.
        abstract: String(abstract || '').trim() || comments || null,
        cover_letter: String(abstract || '').trim() ? (String(comments || '').trim() || null) : null,
        keywords: keywordArray,
        category: category || null,
        word_count: null,
        submission_fee: 1500,
        payment_status: 'pending',
        status: 'submitted',
        pdf_url: manuscriptUrl,
      };

      if (ownerId) {
        insertPayload.main_author_id = ownerId;
      }

      let { data, error } = await supabase
        .from('papers')
        .insert(insertPayload)
        .select('*')
        .single();

      // Until the schema columns from supabase_schema.sql exist, the cover_letter column does not exist.
      if (error && /cover_letter/.test(error.message || '')) {
        console.warn('[submissions] papers.cover_letter column missing; apply backend/supabase_schema.sql. Saving without it.');
        delete insertPayload.cover_letter;
        ({ data, error } = await supabase.from('papers').insert(insertPayload).select('*').single());
      }

      if (error) {
        console.error('Error inserting paper from submission', error);
        await Promise.all([manuscriptUrl, copyrightUrl].map(removeFileByUrl));
        return res.status(500).json({ success: false, error: 'Failed to save submission.' });
      }

      // Best-effort: persist detailed author info in a separate table if available.
      // This enables future “email all authors on publish” workflows.
      try {
        const paperId = data?.id;
        if (paperId) {
          const authorRows = [
            {
              paper_id: paperId,
              full_name: String(fullName || '').trim(),
              affiliation: String(affiliation || '').trim(),
              email: String(email || '').trim(),
              is_corresponding: true,
            },
            ...parsedCoAuthors.map((a) => ({
              paper_id: paperId,
              full_name: a.fullName,
              affiliation: a.affiliation,
              email: a.email,
              is_corresponding: false,
            })),
          ].filter((row) => row.full_name);

          if (authorRows.length > 0) {
            const { error: authorInsertError } = await supabase
              .from('paper_authors')
              .insert(authorRows);

            if (authorInsertError) {
              console.warn('Unable to persist paper_authors rows', authorInsertError);
            }
          }
        }
      } catch (authorPersistErr) {
        console.warn('Unexpected error persisting paper_authors rows', authorPersistErr);
      }

      // Best-effort: persist copyright URL on the paper record (requires papers.copyright_url column)
      if (copyrightUrl) {
        try {
          if (data?.id) {
            const { error: copyrightUpdateError } = await supabase
              .from('papers')
              .update({ copyright_url: copyrightUrl })
              .eq('id', data.id);

            if (copyrightUpdateError) {
              console.error(`[submissions] Copyright form was stored but its link could not be saved on paper ${data.id}` +
                ' (apply backend/supabase_schema.sql if papers.copyright_url is missing):', copyrightUpdateError.message || copyrightUpdateError);
            }
          }
        } catch (copyrightPersistErr) {
          console.warn('Unexpected error persisting copyright_url', copyrightPersistErr);
        }
      }

      // Confirmation to the corresponding author, and a heads-up to the editorial office.
      // Skipped for papers an admin adds: these messages announce a peer review that may not happen.
      const submitted = { id: data.id, title: data.title, pdf_url: data.pdf_url, submission_date: data.submission_date, publication_date: data.publication_date };
      if (!isAdminPdf(req)) later(async () => {
        await sendEmail({ to: { email: String(email).trim(), name: fullName }, ...templates.submissionReceivedAuthor({ name: fullName, paper: submitted }) });
        const admins = await getAdminRecipients();
        await notifyInApp(admins.map((a) => a.id), {
          title: 'New submission',
          message: `"${submitted.title}" (${paperCode(submitted)}) was submitted by ${String(fullName).trim()}. Assign a reviewer to start the review.`,
        });
        await sendToMany(admins, () => templates.submissionReceivedAdmin({ paper: submitted, authorName: fullName, authorEmail: email }));
      });

      const manuscriptLink = await signFile(manuscriptUrl);
      return res.json({
        success: true,
        paper: {
          id: data.id,
          title: data.title,
          authors: data.authors,
          abstract: data.abstract,
          keywords: data.keywords,
          status: data.status,
          submissionDate: data.submission_date,
          publicationDate: toJournalDate(data.publication_date),
          doi: data.doi,
          pdfUrl: manuscriptLink,
        },
        manuscriptUrl: manuscriptLink,
        copyrightUrl: await signFile(copyrightUrl),
      });
    } catch (err) {
      if (sendStorageError(res, err)) return;
      console.error('Unexpected error in POST /api/submissions', err);
      return res.status(500).json({ success: false, error: 'Failed to process submission.' });
    }
  }
);

// POST /api/submissions/:paperId/revision - upload a revised manuscript for an existing paper
router.post(
  '/:paperId/revision',
  requireAuth,
  handleUpload(upload.single('manuscript')),
  async (req, res) => {
    try {
      if (!ensureSupabase(res)) return;

      const paperId = parseInt(req.params.paperId, 10);
      if (Number.isNaN(paperId)) {
        return res.status(400).json({ success: false, error: 'Invalid paper id.' });
      }

      const manuscriptFile = req.file || null;
      if (!manuscriptFile) {
        return res.status(400).json({ success: false, error: 'Revised manuscript file is required.' });
      }

      // Only allow revised uploads when revisions have been explicitly requested
      const { data: paper, error: paperError } = await supabase
        .from('papers')
        .select('id, status, main_author_id')
        .eq('id', paperId)
        .maybeSingle();

      if (paperError) {
        console.error('Error loading paper before revision upload', paperError);
        return res.status(500).json({ success: false, error: 'Failed to verify paper before revision upload.' });
      }

      if (!paper) {
        return res.status(404).json({ success: false, error: 'Paper not found.' });
      }

      if (paper.main_author_id !== req.user.id) {
        return res.status(403).json({ success: false, error: 'Only the author who submitted this paper can upload a revision.', code: 'FORBIDDEN' });
      }

      if (paper.status !== 'revisions_requested') {
        return res.status(400).json({ success: false, error: 'Revised manuscript can only be uploaded after a revision request.' });
      }

      const manuscriptUrl = await uploadPrivateFile(manuscriptFile, 'manuscripts', 'manuscript');

      if (!manuscriptUrl) {
        return res.status(500).json({ success: false, error: 'Failed to upload revised manuscript.' });
      }

      const { data, error } = await supabase
        .from('papers')
        .update({ pdf_url: manuscriptUrl })
        .eq('id', paperId)
        .select('id')
        .maybeSingle();

      if (error) {
        console.error('Error updating paper with revised manuscript', error);
        return res.status(500).json({ success: false, error: 'Failed to save revised manuscript.' });
      }

      if (!data) {
        return res.status(404).json({ success: false, error: 'Paper not found.' });
      }

      // Move paper back to under_review after a successful revision upload
      const { error: statusError } = await supabase
        .from('papers')
        .update({ status: 'under_review' })
        .eq('id', paperId);

      if (statusError) {
        console.error('Error updating paper status back to under_review after revision upload', statusError);
        // Do not fail the whole request if status update fails; the revised file is already saved
      }

      // Notify admins and assigned reviewers that a revised manuscript was uploaded
      try {
        // Load basic paper info for message
        const { data: paperInfo, error: paperInfoError } = await supabase
          .from('papers')
          .select('id, title, pdf_url, submission_date, publication_date')
          .eq('id', paperId)
          .single();

        if (paperInfoError) {
          console.error('Error loading paper info for revision notification', paperInfoError);
        } else if (paperInfo) {
          const title = paperInfo.title;

          // All admins
          const { data: admins, error: adminsError } = await supabase
            .from('users')
            .select('id')
            .eq('role', 'admin');

          if (adminsError) {
            console.error('Error loading admin users for revision notification', adminsError);
          }

          // All reviewers assigned to this paper
          const { data: assignments, error: assignmentsError } = await supabase
            .from('review_assignments')
            .select('reviewer_id')
            .eq('paper_id', paperId);

          if (assignmentsError) {
            console.error('Error loading review assignments for revision notification', assignmentsError);
          }

          const reviewerIds = (assignments || []).map((row) => row.reviewer_id);
          const adminIds = (admins || []).map((row) => row.id);
          const recipientIds = Array.from(new Set([...adminIds, ...reviewerIds]));

          if (recipientIds.length > 0) {
            const notifications = recipientIds.map((userId) => ({
              user_id: userId,
              title: 'Revised manuscript uploaded',
              message: `A revised version of the paper "${title}" has been uploaded by the author.`,
              type: 'info',
            }));

            const { error: notifError } = await supabase
              .from('notifications')
              .insert(notifications);

            if (notifError) {
              console.error('Error inserting revision notifications', notifError);
            }
          }
        }
      } catch (notifErr) {
        console.error('Unexpected error while creating revision notifications', notifErr);
      }

      // Email the same people: admins and the reviewers assigned to the paper.
      later(async () => {
        const { data: revised } = await supabase.from('papers').select('id, title, pdf_url, submission_date, publication_date').eq('id', paperId).maybeSingle();
        if (!revised) return;
        const admins = await getAdminRecipients();
        const reviewers = await getUserRecipients(await getAssignedReviewerIds(paperId));
        await sendToMany(admins, (r) => templates.revisionUploaded({ name: r.name, paper: revised, forReviewer: false }));
        await sendToMany(reviewers, (r) => templates.revisionUploaded({ name: r.name, paper: revised, forReviewer: true }));
      });

      return res.json({ success: true, manuscriptUrl: await signFile(manuscriptUrl) });
    } catch (err) {
      if (sendStorageError(res, err)) return;
      console.error('Unexpected error in POST /api/submissions/:paperId/revision', err);
      return res.status(500).json({ success: false, error: 'Failed to process revised submission.' });
    }
  }
);

// POST /api/submissions/:paperId/copyright - the author uploads the signed copyright form after acceptance
router.post(
  '/:paperId/copyright',
  requireAuth,
  handleUpload(copyrightUpload.single('copyrightForm')),
  async (req, res) => {
    try {
      if (!ensureSupabase(res)) return;

      const paperId = parseInt(req.params.paperId, 10);
      if (Number.isNaN(paperId)) {
        return res.status(400).json({ success: false, error: 'Invalid paper id.' });
      }
      if (!req.file) {
        return res.status(400).json({ success: false, error: 'Signed copyright form (PDF) is required.' });
      }

      const { data: paper, error: paperError } = await supabase
        .from('papers')
        .select('id, title, pdf_url, submission_date, publication_date, status, main_author_id')
        .eq('id', paperId)
        .maybeSingle();

      if (paperError) {
        console.error('Error loading paper before copyright upload', paperError);
        return res.status(500).json({ success: false, error: 'Failed to verify paper before upload.' });
      }
      if (!paper) {
        return res.status(404).json({ success: false, error: 'Paper not found.' });
      }
      if (paper.main_author_id !== req.user.id) {
        return res.status(403).json({ success: false, error: 'Only the author who submitted this paper can upload its copyright form.', code: 'FORBIDDEN' });
      }
      if (!['accepted', 'published'].includes(paper.status)) {
        return res.status(409).json({ success: false, error: 'The copyright form is requested only after the paper is accepted.' });
      }

      const copyrightUrl = await uploadPrivateFile(req.file, 'copyright', 'copyright-form');

      const { error: updateError } = await supabase
        .from('papers')
        .update({ copyright_url: copyrightUrl })
        .eq('id', paperId);

      if (updateError) {
        console.error('Error saving copyright_url', updateError);
        return res.status(500).json({ success: false, error: 'The form was uploaded but could not be saved on the paper.' });
      }

      // Best-effort: let the admins know the form has arrived.
      try {
        const { data: admins } = await supabase.from('users').select('id').eq('role', 'admin');
        const rows = (admins || []).map((a) => ({
          user_id: a.id,
          title: 'Copyright form received',
          message: `The author uploaded the signed copyright form for "${paper.title}".`,
          type: 'info',
        }));
        if (rows.length) {
          const { error: notifError } = await supabase.from('notifications').insert(rows);
          if (notifError) console.error('Error inserting copyright notifications', notifError);
        }
      } catch (notifErr) {
        console.error('Unexpected error while creating copyright notifications', notifErr);
      }

      return res.json({ success: true, copyrightUrl: await signFile(copyrightUrl) });
    } catch (err) {
      if (sendStorageError(res, err)) return;
      console.error('Unexpected error in POST /api/submissions/:paperId/copyright', err);
      return res.status(500).json({ success: false, error: 'Failed to upload the copyright form.' });
    }
  }
);

module.exports = router;
