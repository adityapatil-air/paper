// Mock data for the research paper review platform
import { rollImportantDates } from '../utils/importantDates';

const getApiBaseUrl = () => {
  if (process.env.REACT_APP_API_URL) return process.env.REACT_APP_API_URL;
  if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    return 'http://localhost:4000';
  }
  return '';
};
const API_BASE_URL = getApiBaseUrl();

// Backend-issued JWT (from /api/auth/login), sent on every signed-in request.
const AUTH_TOKEN_KEY = 'authToken';
export const authHeaders = () => {
  try {
    const token = window.localStorage.getItem(AUTH_TOKEN_KEY);
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch (e) {
    return {};
  }
};
const readJson = async (response) => {
  try {
    return await response.json();
  } catch (e) {
    return {};
  }
};

const fetchWithTimeout = async (url, options = {}, timeoutMs = 15000) => {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    return response;
  } finally {
    clearTimeout(id);
  }
};

export const mockAPI = {
  // Authentication
  login: async (email, password) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await response.json();

      if (!data.success || !data.user) {
        return { success: false, error: data.error || 'Invalid credentials' };
      }

      return { success: true, user: data.user, token: data.token || null };
    } catch (error) {
      console.error('login error', error);
      return { success: false, error: 'Login failed. Please try again.' };
    }
  },

  // Registration step 1: the server emails a 6-digit code. Returns { verifyToken, email }.
  registerStart: async (userData) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/register/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(userData)
      });
      const data = await readJson(response);
      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'Registration failed. Please try again.', code: data.code };
      }
      return { success: true, verifyToken: data.verifyToken, email: data.email };
    } catch (error) {
      console.error('registerStart error', error);
      return { success: false, error: 'Registration failed. Check your connection and try again.' };
    }
  },

  // Registration step 2: the code from the email creates the account.
  registerVerify: async (verifyToken, code) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/register/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verifyToken, code })
      });
      const data = await readJson(response);
      if (!response.ok || !data.success || !data.user) {
        return { success: false, error: data.error || 'Verification failed. Please try again.', code: data.code };
      }
      return { success: true, user: data.user, token: data.token || null };
    } catch (error) {
      console.error('registerVerify error', error);
      return { success: false, error: 'Verification failed. Check your connection and try again.' };
    }
  },

  // Forgotten password, step 1: emails a code if the account exists.
  forgotPassword: async (email) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/password/forgot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      const data = await readJson(response);
      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'We couldn’t start the reset. Please try again.' };
      }
      return { success: true, resetToken: data.resetToken };
    } catch (error) {
      console.error('forgotPassword error', error);
      return { success: false, error: 'We couldn’t start the reset. Check your connection and try again.' };
    }
  },

  // Step 2: the code and a new password; signs in.
  resetPassword: async (resetToken, code, password) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/password/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resetToken, code, password })
      });
      const data = await readJson(response);
      if (!response.ok || !data.success || !data.user) {
        return { success: false, error: data.error || 'We couldn’t save the new password. Please try again.' };
      }
      return { success: true, user: data.user, token: data.token || null };
    } catch (error) {
      console.error('resetPassword error', error);
      return { success: false, error: 'We couldn’t save the new password. Check your connection and try again.' };
    }
  },

  // Exchanges a Google (Supabase) session for an IJEPA account and session.
  googleExchange: async (accessToken) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken })
      });
      const data = await readJson(response);
      if (!response.ok || !data.success || !data.user) {
        return { success: false, error: data.error || 'Google sign-in failed.' };
      }
      return { success: true, user: data.user, token: data.token || null };
    } catch (error) {
      console.error('googleExchange error', error);
      return { success: false, error: 'Google sign-in failed.' };
    }
  },

  // ---- Reviewer invites (admin) ----
  getReviewerInvites: async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/reviewer-invites`, { headers: authHeaders() });
      const data = await readJson(response);
      if (!response.ok || !data.success) return { success: false, error: data.error || 'Failed to load reviewers.', invites: [], reviewers: [] };
      return { success: true, invites: data.invites || [], reviewers: data.reviewers || [] };
    } catch (error) {
      console.error('getReviewerInvites error', error);
      return { success: false, error: 'Failed to load reviewers.', invites: [], reviewers: [] };
    }
  },

  inviteReviewer: async (email, name) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/reviewer-invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ email, name })
      });
      const data = await readJson(response);
      if (!response.ok || !data.success) return { success: false, error: data.error || 'Failed to invite the reviewer.' };
      return { success: true, status: data.status };
    } catch (error) {
      console.error('inviteReviewer error', error);
      return { success: false, error: 'Failed to invite the reviewer.' };
    }
  },

  resendReviewerInvite: async (email) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/reviewer-invites/resend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ email })
      });
      const data = await readJson(response);
      return response.ok && data.success ? { success: true } : { success: false, error: data.error || 'Failed to resend the invite.' };
    } catch (error) {
      console.error('resendReviewerInvite error', error);
      return { success: false, error: 'Failed to resend the invite.' };
    }
  },

  cancelReviewerInvite: async (email) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/reviewer-invites/${encodeURIComponent(email)}`, {
        method: 'DELETE',
        headers: authHeaders()
      });
      const data = await readJson(response);
      return response.ok && data.success ? { success: true } : { success: false, error: data.error || 'Failed to cancel the invite.' };
    } catch (error) {
      console.error('cancelReviewerInvite error', error);
      return { success: false, error: 'Failed to cancel the invite.' };
    }
  },

  revokeReviewer: async (userId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/reviewers/${userId}/revoke`, {
        method: 'POST',
        headers: authHeaders()
      });
      const data = await readJson(response);
      return response.ok && data.success ? { success: true } : { success: false, error: data.error || 'Failed to remove reviewer access.' };
    } catch (error) {
      console.error('revokeReviewer error', error);
      return { success: false, error: 'Failed to remove reviewer access.' };
    }
  },

  // Papers
  getPublishedPapers: async () => {
    try {
      const response = await fetchWithTimeout(`${API_BASE_URL}/api/papers/published`);
      const data = await response.json();

      if (!data.success || !Array.isArray(data.papers)) {
        return [];
      }

      return data.papers;
    } catch (error) {
      console.error('getPublishedPapers error', error);
      return [];
    }
  },

  getIssueAssignments: async () => {
    try {
      const response = await fetchWithTimeout(`${API_BASE_URL}/api/issues/assignments`);
      const data = await response.json();

      if (!data.success || !Array.isArray(data.assignments)) {
        return [];
      }

      return data.assignments;
    } catch (error) {
      console.error('getIssueAssignments error', error);
      return [];
    }
  },

  // Papers visible to the signed-in user (admin: all, author: own, reviewer: assigned).
  // Throws on failure so dashboards can show an error instead of an empty list.
  getAllPapers: async () => {
    const response = await fetch(`${API_BASE_URL}/api/papers`, { headers: authHeaders() });
    const data = await readJson(response);

    if (!response.ok || !data.success || !Array.isArray(data.papers)) {
      throw new Error(data.error || 'Failed to load papers.');
    }

    return data.papers;
  },

  getPaperById: async (id) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/papers/${id}`, { headers: authHeaders() });
      const data = await readJson(response);

      if (!data.success) {
        return null;
      }

      return data.paper || null;
    } catch (error) {
      console.error('getPaperById error', error);
      return null;
    }
  },

  submitPaper: async (paperData) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/papers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(paperData)
      });
      const data = await response.json();

      if (!data.success || !data.paper) {
        return { success: false, error: data.error || 'Failed to submit paper.' };
      }

      return { success: true, paper: data.paper };
    } catch (error) {
      console.error('submitPaper error', error);
      return { success: false, error: 'Failed to submit paper.' };
    }
  },

  uploadRevision: async (paperId, userId, file) => {
    try {
      const formData = new FormData();
      formData.append('manuscript', file);
      if (userId) {
        formData.append('userId', String(userId));
      }

      const response = await fetch(`${API_BASE_URL}/api/submissions/${paperId}/revision`, {
        method: 'POST',
        headers: authHeaders(),
        body: formData,
      });
      const data = await readJson(response);

      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'Failed to upload revised manuscript.' };
      }

      return { success: true, manuscriptUrl: data.manuscriptUrl };
    } catch (error) {
      console.error('uploadRevision error', error);
      return { success: false, error: 'Failed to upload revised manuscript.' };
    }
  },

  // Admin dashboard: adds a paper as a final PDF.
  submitFullPaper: async (payload) => {
    try {
      const formData = new FormData();
      formData.append('fullName', payload.fullName || '');
      formData.append('email', payload.email || '');
      formData.append('affiliation', payload.affiliation || '');
      formData.append('paperTitle', payload.paperTitle || '');
      formData.append('keywords', payload.keywords || '');
      formData.append('abstract', payload.abstract || '');
      formData.append('comments', payload.comments || '');

      if (Array.isArray(payload.coAuthors)) {
        formData.append('coAuthors', JSON.stringify(payload.coAuthors));
      }
      if (payload.userId) {
        formData.append('userId', String(payload.userId));
      }

      if (payload.manuscriptFile) {
        formData.append('manuscript', payload.manuscriptFile);
      }
      if (payload.copyrightFile) {
        formData.append('copyrightForm', payload.copyrightFile);
      }

      const response = await fetch(`${API_BASE_URL}/api/submissions?format=pdf`, {
        method: 'POST',
        headers: authHeaders(),
        body: formData,
      });

      let data = null;
      try {
        data = await response.json();
      } catch (_jsonErr) {
        const raw = await response.text().catch(() => '');
        const status = response.status;
        const fallbackMessage = status === 413
          ? 'Upload too large. Please upload a smaller file.'
          : 'Server returned an unexpected response.';
        return { success: false, error: raw ? `${fallbackMessage}` : fallbackMessage };
      }

      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'Failed to submit paper.' };
      }

      return { success: true, paper: data.paper };
    } catch (error) {
      console.error('submitFullPaper error', error);
      return { success: false, error: 'Failed to submit paper.' };
    }
  },

  adminReplacePaperFiles: async (paperId, files) => {
    try {
      const formData = new FormData();
      if (files?.manuscriptFile) {
        formData.append('manuscript', files.manuscriptFile);
      }
      if (files?.copyrightFile) {
        formData.append('copyrightForm', files.copyrightFile);
      }

      const response = await fetch(`${API_BASE_URL}/api/admin/papers/${paperId}/files`, {
        method: 'POST',
        headers: authHeaders(),
        body: formData,
      });
      const data = await readJson(response);

      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'Failed to update paper files.' };
      }

      return { success: true, manuscriptUrl: data.manuscriptUrl || null, copyrightUrl: data.copyrightUrl || null };
    } catch (error) {
      console.error('adminReplacePaperFiles error', error);
      return { success: false, error: 'Failed to update paper files.' };
    }
  },

  // Reviews
  getReviewsByReviewer: async (reviewerId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/reviews/reviewer/${reviewerId}`, { headers: authHeaders() });
      const data = await readJson(response);

      if (!data.success || !Array.isArray(data.reviews)) {
        return [];
      }

      return data.reviews;
    } catch (error) {
      console.error('getReviewsByReviewer error', error);
      return [];
    }
  },

  getReviewsByPaper: async (paperId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/reviews/paper/${paperId}`, { headers: authHeaders() });
      const data = await readJson(response);

      if (!data.success || !Array.isArray(data.reviews)) {
        return [];
      }

      return data.reviews;
    } catch (error) {
      console.error('getReviewsByPaper error', error);
      return [];
    }
  },

  // Every review, for the admin dashboard (admins only).
  getAllReviews: async () => {
    const response = await fetch(`${API_BASE_URL}/api/reviews`, { headers: authHeaders() });
    const data = await readJson(response);
    if (!response.ok || !data.success || !Array.isArray(data.reviews)) {
      throw new Error(data.error || 'Failed to load reviews.');
    }
    return data.reviews;
  },

  // Reviewer comments on the signed-in author's own paper (no reviewer identities).
  getReviewsForAuthor: async (paperId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/reviews/paper/${paperId}/for-author`, { headers: authHeaders() });
      const data = await readJson(response);
      if (!response.ok || !data.success || !Array.isArray(data.reviews)) {
        return { success: false, error: data.error || 'Failed to load reviewer comments.' };
      }
      return { success: true, reviews: data.reviews };
    } catch (error) {
      console.error('getReviewsForAuthor error', error);
      return { success: false, error: 'Failed to load reviewer comments.' };
    }
  },

  submitReview: async (reviewData) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(reviewData),
      });

      const data = await readJson(response);

      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'Failed to submit review.' };
      }

      return { success: true, review: data.review };
    } catch (error) {
      console.error('submitReview error', error);
      return { success: false, error: 'Failed to submit review.' };
    }
  },

  getIssues: async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/issues`);
      const data = await response.json();

      if (!data.success || !Array.isArray(data.issues)) {
        return [];
      }

      return data.issues;
    } catch (error) {
      console.error('getIssues error', error);
      return [];
    }
  },

  getIssuePapers: async (issueId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/issues/${issueId}/papers`);
      const data = await response.json();

      if (!data.success || !Array.isArray(data.papers)) {
        return [];
      }

      return data.papers;
    } catch (error) {
      console.error('getIssuePapers error', error);
      return [];
    }
  },

  // issueData: FormData (text fields + optional `file` / `coverImage`) or a plain object.
  createIssue: async (issueData) => {
    try {
      const isForm = typeof FormData !== 'undefined' && issueData instanceof FormData;
      const response = await fetch(`${API_BASE_URL}/api/issues`, {
        method: 'POST',
        headers: isForm ? authHeaders() : { 'Content-Type': 'application/json', ...authHeaders() },
        body: isForm ? issueData : JSON.stringify(issueData),
      });
      const data = await readJson(response);

      if (!response.ok || !data.success || !data.issue) {
        return { success: false, error: data.error || 'Failed to create issue.', code: data.code };
      }

      return { success: true, issue: data.issue };
    } catch (error) {
      console.error('createIssue error', error);
      return { success: false, error: 'Failed to create issue.' };
    }
  },

  updateIssue: async (issueId, formData) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/issues/${issueId}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: formData,
      });
      const data = await readJson(response);

      if (!response.ok || !data.success || !data.issue) {
        return { success: false, error: data.error || 'Failed to update issue.', code: data.code };
      }

      return { success: true, issue: data.issue };
    } catch (error) {
      console.error('updateIssue error', error);
      return { success: false, error: 'Failed to update issue.' };
    }
  },

  setCurrentIssue: async (issueId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/issues/${issueId}/set-current`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await response.json();

      if (!data.success || !data.issue) {
        return { success: false, error: data.error || 'Failed to update current issue.' };
      }

      return { success: true, issue: data.issue };
    } catch (error) {
      console.error('setCurrentIssue error', error);
      return { success: false, error: 'Failed to update current issue.' };
    }
  },

  deleteIssue: async (issueId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/issues/${issueId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = await response.json();

      if (!data.success) {
        return { success: false, error: data.error || 'Failed to delete issue.' };
      }

      return { success: true };
    } catch (error) {
      console.error('deleteIssue error', error);
      return { success: false, error: 'Failed to delete issue.' };
    }
  },

  // { move: true } moves a paper that is already in another issue.
  assignPaperToIssue: async (paperId, issueId, { move = false } = {}) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/issues/${issueId}/assign-paper`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ paperId, move }),
      });
      const data = await response.json();

      if (!data.success) {
        return { success: false, error: data.error || 'Failed to assign paper to issue.' };
      }

      return { success: true };
    } catch (error) {
      console.error('assignPaperToIssue error', error);
      return { success: false, error: 'Failed to assign paper to issue.' };
    }
  },

  unassignPaperFromIssue: async (paperId, issueId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/issues/${issueId}/assign-paper/${paperId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = await response.json();

      if (!data.success) {
        return { success: false, error: data.error || 'Failed to unassign paper from issue.' };
      }

      return { success: true };
    } catch (error) {
      console.error('unassignPaperFromIssue error', error);
      return { success: false, error: 'Failed to unassign paper from issue.' };
    }
  },

  // Special issues: the admin publishes papers straight into them (formData: manuscript, title, authors, ...).
  addSpecialIssuePaper: async (issueId, formData) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/issues/${issueId}/special-papers`, {
        method: 'POST',
        headers: authHeaders(),
        body: formData,
      });
      const data = await readJson(response);
      if (!response.ok || !data.success) return { success: false, error: data.error || 'Failed to add the paper.', code: data.code };
      return { success: true, paper: data.paper };
    } catch (error) {
      console.error('addSpecialIssuePaper error', error);
      return { success: false, error: 'Failed to add the paper.' };
    }
  },

  deleteSpecialIssuePaper: async (issueId, paperId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/issues/${issueId}/special-papers/${paperId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = await readJson(response);
      if (!response.ok || !data.success) return { success: false, error: data.error || 'Failed to remove the paper.' };
      return { success: true };
    } catch (error) {
      console.error('deleteSpecialIssuePaper error', error);
      return { success: false, error: 'Failed to remove the paper.' };
    }
  },

  // Notifications
  getNotifications: async (userId) => {
    try {
      // The server returns the signed-in user's notifications (the token decides, not userId).
      const response = await fetch(`${API_BASE_URL}/api/notifications`, { headers: authHeaders() });
      const data = await readJson(response);

      if (!data.success || !Array.isArray(data.notifications)) {
        return [];
      }

      return data.notifications;
    } catch (error) {
      console.error('getNotifications error', error);
      return [];
    }
  },

  markNotificationRead: async (notificationId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/notifications/${notificationId}/read`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await readJson(response);

      if (!data.success) {
        return { success: false };
      }

      return { success: true };
    } catch (error) {
      console.error('markNotificationRead error', error);
      return { success: false };
    }
  },

  deleteNotification: async (notificationId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/notifications/${notificationId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = await readJson(response);

      if (!data.success) {
        return { success: false };
      }

      return { success: true };
    } catch (error) {
      console.error('deleteNotification error', error);
      return { success: false };
    }
  },

  // Payments
  // The server sets the amount from the currency; the client never sends an amount.
  createPaymentOrder: async (paperId, currency) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/payments/create-order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ paperId, currency })
      });
      const data = await response.json();

      if (!data.success || !data.order) {
        return { success: false, error: data.error || 'Failed to create payment order.' };
      }

      return { success: true, order: data.order };
    } catch (error) {
      console.error('createPaymentOrder error', error);
      return { success: false, error: 'Failed to create payment order.' };
    }
  },

  verifyPayment: async (paymentData) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/payments/verify-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(paymentData)
      });
      const data = await response.json();

      if (!data.success) {
        return { success: false, error: data.error || data.message || 'Payment verification failed.' };
      }

      return { success: true };
    } catch (error) {
      console.error('verifyPayment error', error);
      return { success: false, error: 'Payment verification failed.' };
    }
  },

  // { configured, key, fees: { INR, USD } }
  getPaymentConfig: async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/payments/key`);
      const data = await response.json();
      return {
        configured: Boolean(data.configured && data.key),
        key: data.key || null,
        fees: data.fees || { INR: 1500, USD: 50 },
        account: data.account || null,
      };
    } catch (error) {
      console.error('getPaymentConfig error', error);
      return { configured: false, key: null, fees: { INR: 1500, USD: 50 }, account: null };
    }
  },

  submitPaymentProof: async (paperId, file, reference) => {
    try {
      const formData = new FormData();
      formData.append('proof', file);
      if (reference) formData.append('reference', reference);
      const response = await fetch(`${API_BASE_URL}/api/payments/proof/${paperId}`, {
        method: 'POST',
        headers: authHeaders(),
        body: formData,
      });
      const data = await readJson(response);
      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'Failed to upload the payment proof.' };
      }
      return { success: true, proofUrl: data.proofUrl };
    } catch (error) {
      console.error('submitPaymentProof error', error);
      return { success: false, error: 'Failed to upload the payment proof.' };
    }
  },

  // [{ name, url, uploadedAt }] newest first
  getPaymentProofs: async (paperId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/payments/proof/${paperId}`, { headers: authHeaders() });
      const data = await readJson(response);
      if (!response.ok || !data.success) return { success: false, error: data.error || 'Failed to load payment proofs.', proofs: [] };
      return { success: true, proofs: data.proofs || [] };
    } catch (error) {
      console.error('getPaymentProofs error', error);
      return { success: false, error: 'Failed to load payment proofs.', proofs: [] };
    }
  },

  uploadCopyrightForm: async (paperId, file) => {
    try {
      const formData = new FormData();
      formData.append('copyrightForm', file);
      const response = await fetch(`${API_BASE_URL}/api/submissions/${paperId}/copyright`, {
        method: 'POST',
        headers: authHeaders(),
        body: formData,
      });
      const data = await readJson(response);
      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'Failed to upload the copyright form.' };
      }
      return { success: true, copyrightUrl: data.copyrightUrl };
    } catch (error) {
      console.error('uploadCopyrightForm error', error);
      return { success: false, error: 'Failed to upload the copyright form.' };
    }
  },

  getImportantDates: async () => {
    try {
      const response = await fetchWithTimeout(`${API_BASE_URL}/api/settings/important-dates`);
      const data = await response.json();

      if (!data.success) {
        return { success: false, error: data.error || 'Failed to load important dates.' };
      }

      return { success: true, dates: rollImportantDates(data.dates) || null };
    } catch (error) {
      console.error('getImportantDates error', error);
      return { success: false, error: 'Failed to load important dates.' };
    }
  },

  saveImportantDates: async (dates) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/settings/important-dates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ dates }),
      });
      const data = await readJson(response);

      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'Failed to save important dates.' };
      }

      return { success: true };
    } catch (error) {
      console.error('saveImportantDates error', error);
      return { success: false, error: 'Failed to save important dates.' };
    }
  },

  getEditorialBoard: async () => {
    try {
      const response = await fetchWithTimeout(`${API_BASE_URL}/api/settings/editorial-board`);
      const data = await response.json();

      if (!data.success) {
        return { success: false, error: data.error || 'Failed to load editorial board.' };
      }

      return { success: true, board: data.board || null };
    } catch (error) {
      console.error('getEditorialBoard error', error);
      return { success: false, error: 'Failed to load editorial board.' };
    }
  },

  // Certificates for the signed-in user (reviewers and authors of published papers).
  getMyCertificates: async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/certificates/mine`, { headers: authHeaders() });
      const data = await readJson(response);
      if (!response.ok || !data.success) return { success: false, error: data.error || 'Failed to load certificates.', certificates: [] };
      return { success: true, certificates: data.certificates || [] };
    } catch (error) {
      console.error('getMyCertificates error', error);
      return { success: false, error: 'Failed to load certificates.', certificates: [] };
    }
  },

  getCertificate: async (type, paperId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/certificates/${encodeURIComponent(type)}/${encodeURIComponent(paperId)}`, { headers: authHeaders() });
      const data = await readJson(response);
      if (!response.ok || !data.success) return { success: false, error: data.error || 'Failed to load the certificate.' };
      return { success: true, certificate: data.certificate };
    } catch (error) {
      console.error('getCertificate error', error);
      return { success: false, error: 'Failed to load the certificate.' };
    }
  },

  uploadEditorialPhoto: async (file) => {
    try {
      const formData = new FormData();
      formData.append('photo', file);
      const response = await fetch(`${API_BASE_URL}/api/settings/editorial-board/photo`, {
        method: 'POST',
        headers: authHeaders(),
        body: formData,
      });
      const data = await readJson(response);
      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'Failed to upload the photo.' };
      }
      return { success: true, url: data.url };
    } catch (error) {
      console.error('uploadEditorialPhoto error', error);
      return { success: false, error: 'Failed to upload the photo.' };
    }
  },

  saveEditorialBoard: async (board) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/settings/editorial-board`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ board }),
      });
      const data = await readJson(response);

      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'Failed to save editorial board.' };
      }

      return { success: true, board: data.board || null };
    } catch (error) {
      console.error('saveEditorialBoard error', error);
      return { success: false, error: 'Failed to save editorial board.' };
    }
  },

  deletePaper: async (paperId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/papers/${paperId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = await readJson(response);

      if (!response.ok || !data.success) {
        return { success: false, error: data.error || 'Failed to delete paper.' };
      }

      return { success: true };
    } catch (error) {
      console.error('deletePaper error', error);
      return { success: false, error: 'Failed to delete paper.' };
    }
  }
};

// Admin helper methods attached after mockAPI definition
mockAPI.getReviewers = async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/admin/reviewers`, { headers: authHeaders() });
    const data = await readJson(response);

    if (!data.success || !Array.isArray(data.reviewers)) {
      return [];
    }

    return data.reviewers;
  } catch (error) {
    console.error('getReviewers error', error);
    return [];
  }
};

mockAPI.assignReviewer = async (paperId, reviewerId) => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/admin/assign-reviewer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ paperId, reviewerId })
    });
    const data = await readJson(response);

    if (!data.success) {
      return { success: false, error: data.error || 'Failed to assign reviewer.' };
    }

    return { success: true };
  } catch (error) {
    console.error('assignReviewer error', error);
    return { success: false, error: 'Failed to assign reviewer.' };
  }
};

// fee: article processing charge in INR that the author must pay.
mockAPI.acceptPaper = async (paperId, fee) => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/admin/accept-paper`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ paperId, fee })
    });
    const data = await readJson(response);

    if (!data.success) {
      return { success: false, error: data.error || 'Failed to accept paper.', code: data.code };
    }

    return { success: true };
  } catch (error) {
    console.error('acceptPaper error', error);
    return { success: false, error: 'Failed to accept paper.' };
  }
};

mockAPI.markPaymentReceived = async (paperId) => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/admin/mark-paid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ paperId })
    });
    const data = await readJson(response);

    if (!data.success) {
      return { success: false, error: data.error || 'Failed to record the payment.' };
    }

    return { success: true };
  } catch (error) {
    console.error('markPaymentReceived error', error);
    return { success: false, error: 'Failed to record the payment.' };
  }
};

// doi: optional DOI registered with CrossRef. issueId: journal issue to put the paper in.
// direct: publish a submitted paper without the reviewer workflow.
mockAPI.publishPaper = async (paperId, { doi, issueId, direct } = {}) => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/admin/publish-paper`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ paperId, doi: doi || undefined, issueId: issueId || undefined, direct: direct || undefined })
    });
    const data = await readJson(response);

    if (!data.success) {
      return { success: false, error: data.error || 'Failed to publish paper.' };
    }

    return { success: true };
  } catch (error) {
    console.error('publishPaper error', error);
    return { success: false, error: 'Failed to publish paper.' };
  }
};

mockAPI.requestRevisions = async (paperId, note) => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/admin/request-revisions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ paperId, note }),
    });
    const data = await readJson(response);

    if (!data.success) {
      return { success: false, error: data.error || 'Failed to request revisions.' };
    }

    return { success: true };
  } catch (error) {
    console.error('requestRevisions error', error);
    return { success: false, error: 'Failed to request revisions.' };
  }
};

mockAPI.rejectPaper = async (paperId, note) => {
  try {
    const response = await fetch(`${API_BASE_URL}/api/admin/reject-paper`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ paperId, note }),
    });
    const data = await readJson(response);

    if (!data.success) {
      return { success: false, error: data.error || 'Failed to reject paper.' };
    }

    return { success: true };
  } catch (error) {
    console.error('rejectPaper error', error);
    return { success: false, error: 'Failed to reject paper.' };
  }
};
