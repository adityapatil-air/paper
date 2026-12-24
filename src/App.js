import React, { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { ToastProvider } from './components/ui/Toast';
import ProtectedRoute from './components/ProtectedRoute';
import Header from './components/Header';
import Footer from './components/Footer';
import BackToTop from './components/BackToTop';
import LoadingSpinner from './components/LoadingSpinner';
import RouteTitle from './components/RouteTitle';
import SmoothScroll from './components/motion/SmoothScroll';

// Pages

import Landing from './pages/Landing';
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import AuthorGuidelines from './pages/AuthorGuidelines';
import CallForPapers from './pages/CallForPapers';
import Indexing from './pages/Indexing';
import JournalIssues from './pages/JournalIssue';
import JoinEditorialTeam from './pages/JoinEditorialTeam';
import ContactUs from './pages/ContactUs';
import AboutUs from './pages/AboutUs';
import PrivacyPolicy from './pages/PrivacyPolicy';
import TermsOfService from './pages/TermsOfService';
import EditorialBoard from './pages/EditorialBoard';
import NotFound from './pages/NotFound';

// Dashboards and the PDF viewers (react-pdf / pdf.js) load on demand, so public visitors
// don't download them with the home page.
const BrowsePapers = lazy(() => import('./pages/BrowsePapers'));
const AuthorDashboard = lazy(() => import('./pages/AuthorDashboard'));
const ReviewerDashboard = lazy(() => import('./pages/ReviewerDashboard'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const ReviewPaper = lazy(() => import('./pages/ReviewPaper'));
const SubmitForm = lazy(() => import('./pages/SubmitForm'));
const Certificate = lazy(() => import('./pages/Certificate'));
const PaperRedirect = lazy(() => import('./pages/PaperRedirect'));


function App() {
  return (
    <AuthProvider>
      <ToastProvider>
      <Router>
        <RouteTitle />
        <SmoothScroll />
        <div className="min-h-screen flex flex-col">
          <a href="#main-content" className="skip-link">Skip to main content</a>
          <Header />
          <main className="flex-1" id="main-content" tabIndex={-1}>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><LoadingSpinner size="lg" text="Loading..." /></div>}>
            <Routes>
              {/* Public Routes */}
              <Route path="/" element={<Landing />} />
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/papers" element={<BrowsePapers />} />
              <Route path="/author-guidelines" element={<AuthorGuidelines />} />
              <Route path="/indexing" element={<Indexing />} />
              <Route path="/article/:volume/:issue/:code" element={<PaperRedirect />} />
              <Route path="/article/:code" element={<PaperRedirect />} />
              <Route path="/p/:id" element={<PaperRedirect />} />
              <Route path="/paper/:slug" element={<PaperRedirect />} />
                <Route path="/callforpapers" element={<CallForPapers />} />
                <Route path="/journal-issues" element={<JournalIssues />} />
                <Route path="/joinusedito" element={<JoinEditorialTeam />} />
                <Route path="/submitform" element={<SubmitForm />} />
                <Route path="/contact-us" element={<ContactUs />} />
                <Route path="/about-us" element={<AboutUs />} />
                <Route path="/privacy-policy" element={<PrivacyPolicy />} />
                <Route path="/terms-of-service" element={<TermsOfService />} />
                <Route path="/editorial-board" element={<EditorialBoard />} />
              {/*  Routes */}
              <Route
                path="/author-dashboard"
                element={
                  <ProtectedRoute requiredRole="author">
                    <AuthorDashboard />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/reviewer-dashboard"
                element={
                  <ProtectedRoute requiredRole="reviewer">
                    <ReviewerDashboard />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/review/paper/:id"
                element={
                  <ProtectedRoute allowedRoles={["reviewer", "admin"]}>
                    <ReviewPaper />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin-dashboard"
                element={
                  <ProtectedRoute requiredRole="admin">
                    <AdminDashboard />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/certificate/:type/:paperId"
                element={
                  <ProtectedRoute>
                    <Certificate />
                  </ProtectedRoute>
                }
              />

              {/* Unknown URLs */}
              <Route path="*" element={<NotFound />} />
            </Routes>
            </Suspense>
          </main>
          <Footer />
          <BackToTop />
        </div>
      </Router>
      </ToastProvider>
    </AuthProvider>
  );
}

export default App;
