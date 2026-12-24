import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import Alert from '../components/Alert';
import logo from '../assets/logo.png';

// Must match MIN_PASSWORD_LENGTH in backend/src/routes/auth.js.
const MIN_PASSWORD_LENGTH = 8;
const RESEND_SECONDS = 60;
const DASHBOARDS = { admin: '/admin-dashboard', reviewer: '/reviewer-dashboard' };

const ForgotPassword = () => {
  const { startPasswordReset, completePasswordReset } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.email || '');
  const [pending, setPending] = useState(null); // { resetToken, email } once a code was requested
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const codeRef = useRef(null);

  useEffect(() => {
    if (!cooldown) return undefined;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (pending) codeRef.current?.focus();
  }, [pending]);

  const requestCode = async () => {
    setLoading(true);
    setError('');
    setNotice('');
    const result = await startPasswordReset(email.trim());
    setLoading(false);
    if (!result.success) {
      setError(result.error);
      return false;
    }
    setPending({ resetToken: result.resetToken, email: email.trim() });
    setCode('');
    setCooldown(RESEND_SECONDS);
    return true;
  };

  const handleRequest = (e) => {
    e.preventDefault();
    requestCode();
  };

  const handleResend = async () => {
    if (await requestCode()) setNotice('If the account exists, a new code is on its way. Older codes no longer work here.');
  };

  const changeEmail = () => {
    setPending(null);
    setCode('');
    setError('');
    setNotice('');
  };

  const handleReset = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code from the email.');
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
    if (password !== confirm) return setError('Passwords do not match.');
    setLoading(true);
    setError('');
    setNotice('');
    const result = await completePasswordReset(pending.resetToken, code, password);
    setLoading(false);
    if (result.success) return navigate(DASHBOARDS[result.user?.role] || '/author-dashboard', { replace: true });
    return setError(result.error);
  };

  const mismatch = confirm && password !== confirm;

  return (
    <div className="auth-page">
      <div className="auth-shell">
        <div className="auth-visual">
          <div className="auth-visual-brand">
            <img src={logo} alt="IJEPA" />
            <strong>IJEPA</strong>
          </div>
          <div>
            <h2>Get back to your research in a minute.</h2>
            <ul className="auth-visual-points">
              <li><span className="dot" /> We email a 6-digit code to your account address</li>
              <li><span className="dot" /> Enter it and choose a new password</li>
              <li><span className="dot" /> Your papers and reviews stay exactly as they were</li>
            </ul>
          </div>
          <p className="auth-visual-foot">International Journal of Engineering Practices and Applications</p>
        </div>

        <div className="auth-panel">
          <div className="auth-card">
            <h1>Reset your password</h1>
            <p className="auth-subtitle">
              Remembered it? <Link to="/login">Back to sign in</Link>
            </p>

            {error && <Alert type="error" message={error} onClose={() => setError('')} />}
            {notice && <Alert type="success" message={notice} onClose={() => setNotice('')} />}

            {pending ? (
              <form onSubmit={handleReset} className="verify-step" noValidate>
                <h2>Check your email</h2>
                <p>If an account exists for <strong>{pending.email}</strong>, we sent it a 6-digit code. It expires in 15 minutes.</p>
                <div className="form-group">
                  <label htmlFor="code">Reset code</label>
                  <input
                    ref={codeRef}
                    id="code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
                    className="form-input code-input"
                    placeholder="000000"
                    aria-describedby="code-hint"
                  />
                  <p id="code-hint" className="form-hint">Can’t find it? Check your spam or promotions folder.</p>
                </div>
                <div className="form-group">
                  <label htmlFor="new-password">New password</label>
                  <div className="password-field">
                    <input
                      id="new-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => { setPassword(e.target.value); setError(''); }}
                      className="form-input"
                      aria-describedby="new-password-hint"
                    />
                    <button type="button" onClick={() => setShowPassword((s) => !s)} className="password-toggle">
                      {showPassword ? 'HIDE' : 'SHOW'}
                    </button>
                  </div>
                  <p id="new-password-hint" className="form-hint">At least {MIN_PASSWORD_LENGTH} characters.</p>
                </div>
                <div className="form-group">
                  <label htmlFor="confirm-password">Confirm new password</label>
                  <input
                    id="confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => { setConfirm(e.target.value); setError(''); }}
                    className="form-input"
                  />
                  {mismatch && <p className="field-error">Passwords don’t match yet.</p>}
                </div>
                <button type="submit" disabled={loading || code.length !== 6 || !password || !confirm} className="button button-primary button-block">
                  {loading ? 'Saving…' : 'Save password and sign in →'}
                </button>
                <div className="verify-actions">
                  <button type="button" className="link-button is-neutral" onClick={handleResend} disabled={loading || cooldown > 0}>
                    {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
                  </button>
                  <button type="button" className="link-button is-neutral" onClick={changeEmail} disabled={loading}>Use a different email</button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleRequest} className="auth-form">
                <div className="form-group">
                  <label htmlFor="email">Email address</label>
                  <input
                    id="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => { setEmail(e.target.value); setError(''); }}
                    required
                    className="form-input"
                    placeholder="you@institution.edu"
                  />
                </div>
                <button type="submit" disabled={loading} className="button button-primary button-block">
                  {loading ? 'Sending code…' : 'Send reset code →'}
                </button>
              </form>
            )}

            <p className="auth-footer-link">
              Still can’t sign in? Email <a href="mailto:info@buildsofttech.in?subject=Password%20reset%20request">info@buildsofttech.in</a>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ForgotPassword;
