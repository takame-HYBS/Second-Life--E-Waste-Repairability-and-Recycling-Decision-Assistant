import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { Button, Card, ErrorText, Field, Input, Notice, Select } from '../ui.jsx';

export const home = (u) => (u.role === 'partner' ? '/my-locations' : u.role === 'admin' ? '/admin' : '/devices');

function useSubmit(fn) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try { await fn(new FormData(e.target)); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return { error, busy, submit };
}

function NotConfigured() {
  const { configured } = useAuth();
  if (configured) return null;
  return (
    <div className="mb-4">
      <Notice kind="warn">
        Firebase is not connected yet, so sign-in will not work. Create <code>client/.env</code> with your Firebase settings
        and restart the app. The steps are in <code>FIREBASE_SETUP.md</code>.
      </Notice>
    </div>
  );
}

export function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const from = useLocation().state?.from;
  const { error, busy, submit } = useSubmit(async (f) => {
    const r = await login(f.get('email').trim(), f.get('password'));
    if (r.needsVerification) return navigate('/verify', { replace: true });
    navigate(from || home(r), { replace: true });
  });
  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <Card>
        <h1 className="mb-4 text-2xl font-bold">Sign in</h1>
        <NotConfigured />
        <form onSubmit={submit} className="space-y-4">
          <ErrorText error={error} />
          <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
          <Field label="Password"><Input name="password" type="password" autoComplete="current-password" required /></Field>
          <Button disabled={busy} className="w-full">{busy ? 'Signing in…' : 'Sign in'}</Button>
        </form>
        <p className="mt-4 text-sm text-muted"><Link className="underline" to="/forgot">Forgot your password?</Link></p>
        <p className="mt-2 text-sm text-muted">New here? <Link className="underline" to="/register">Create an account</Link></p>
      </Card>
    </main>
  );
}

export function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const { error, busy, submit } = useSubmit(async (f) => {
    if (f.get('password') !== f.get('confirm')) throw new Error('The two passwords do not match.');
    await register({
      name: f.get('name').trim(), email: f.get('email').trim(), password: f.get('password'), role: f.get('role'),
    });
    navigate('/verify', { replace: true });
  });
  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <Card>
        <h1 className="mb-4 text-2xl font-bold">Create an account</h1>
        <NotConfigured />
        <form onSubmit={submit} className="space-y-4">
          <ErrorText error={error} />
          <Field label="Name"><Input name="name" autoComplete="name" required maxLength={100} /></Field>
          <Field label="Email" hint="We will send a verification link to this address. You must click it before you can use the app.">
            <Input name="email" type="email" autoComplete="email" required />
          </Field>
          <Field label="Password" hint="At least 8 characters."><Input name="password" type="password" autoComplete="new-password" minLength={8} required /></Field>
          <Field label="Confirm password"><Input name="confirm" type="password" autoComplete="new-password" minLength={8} required /></Field>
          <Field label="I am" hint="Partners list their shop or collection point. Listings are checked by an administrator before they appear publicly.">
            <Select name="role" required defaultValue="">
              <option value="" disabled>Choose one</option>
              <option value="user">A device owner</option>
              <option value="partner">A repair or recycling partner</option>
            </Select>
          </Field>
          <Button disabled={busy} className="w-full">{busy ? 'Creating…' : 'Create account'}</Button>
        </form>
        <p className="mt-4 text-sm text-muted">Already registered? <Link className="underline" to="/login">Sign in</Link></p>
      </Card>
    </main>
  );
}

// Shown after sign-up (and after signing in with an unverified email). The page checks every few seconds,
// so it moves on by itself once the link in the email has been clicked.
export function Verify() {
  const { pendingEmail, user, checkVerified, resendVerification, logout } = useAuth();
  const navigate = useNavigate();
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [wait, setWait] = useState(0);
  const checking = useRef(false);

  const check = async (manual) => {
    if (checking.current) return;
    checking.current = true;
    try {
      const profile = await checkVerified();
      if (profile) return navigate(home(profile), { replace: true });
      if (manual) setInfo('Not verified yet. Open the link in the email, then press this button again.');
    } catch (err) {
      if (manual) setError(err.message);
    } finally {
      checking.current = false;
    }
  };

  useEffect(() => {
    if (user) navigate(home(user), { replace: true });
  }, [user, navigate]);

  useEffect(() => {
    if (!pendingEmail) return undefined;
    const t = setInterval(() => check(false), 4000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEmail]);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  if (!pendingEmail) {
    return (
      <main className="mx-auto max-w-md px-4 py-10">
        <Card>
          <p>There is no sign-up waiting for verification. <Link className="underline" to="/register">Create an account</Link> or <Link className="underline" to="/login">sign in</Link>.</p>
        </Card>
      </main>
    );
  }

  const resend = async () => {
    setError(''); setInfo('');
    try {
      await resendVerification();
      setInfo('A new verification email was sent.');
      setWait(30);
    } catch (err) { setError(err.message); }
  };

  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <Card>
        <h1 className="mb-2 text-2xl font-bold">Verify your email</h1>
        <p className="mb-4 text-sm text-muted">
          We sent a verification link to <strong>{pendingEmail}</strong>. Open the email and click the link, then come back here.
          Check your spam folder if you do not see it.
        </p>
        <div className="space-y-3">
          <ErrorText error={error} />
          {info && <Notice>{info}</Notice>}
          <Button className="w-full" onClick={() => check(true)}>I have verified my email</Button>
          <Button variant="secondary" className="w-full" onClick={resend} disabled={wait > 0}>
            {wait > 0 ? `Send the email again (${wait}s)` : 'Send the email again'}
          </Button>
          <button type="button" className="text-sm underline" onClick={() => { logout(); navigate('/login'); }}>Use a different account</button>
        </div>
      </Card>
    </main>
  );
}

export function Forgot() {
  const { resetPassword } = useAuth();
  const [sent, setSent] = useState(false);
  const { error, busy, submit } = useSubmit(async (f) => {
    await resetPassword(f.get('email').trim());
    setSent(true);
  });
  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <Card>
        <h1 className="mb-4 text-2xl font-bold">Reset your password</h1>
        {sent ? (
          <Notice>If an account exists for that email, we sent a link to choose a new password.</Notice>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <ErrorText error={error} />
            <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
            <Button disabled={busy} className="w-full">{busy ? 'Sending…' : 'Send reset link'}</Button>
          </form>
        )}
        <p className="mt-4 text-sm text-muted"><Link className="underline" to="/login">Back to sign in</Link></p>
      </Card>
    </main>
  );
}
