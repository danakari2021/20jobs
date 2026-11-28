import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { INDUSTRIES } from '../../shared/industries';
import { LOCALE_LABELS, LOCALES, type Locale } from '../../shared/locales';
import { ApiError } from '../api/client';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import { Button, Field, Input, Select } from '../components/ui';

export function AuthPage() {
  const { status, login, register, locale, setLocale } = useApp();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next');
  const allowNext = Boolean(next && (next.startsWith('/customer') || next.startsWith('/store')));
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === 'ready') return <Navigate to={next ?? '/'} replace />;
  if (status === 'no-tenant') {
    return <Navigate to={allowNext ? (next as string) : '/onboarding'} replace />;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        await login(email.trim(), password);
        navigate(next ?? '/', { replace: true });
      } else {
        await register({ email: email.trim(), password, fullName: fullName.trim(), locale });
        navigate(allowNext ? (next as string) : '/onboarding', { replace: true });
      }
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(
          caught.code === 'INVALID_CREDENTIALS'
            ? t('auth.invalidCredentials')
            : caught.details?.length
              ? caught.details.map((detail) => detail.message).join(' · ')
              : caught.message,
        );
      } else {
        setError(t('state.error'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <section className="auth-hero">
        <div className="row" style={{ gap: 12 }}>
          <div className="brand-mark">20</div>
          <div>
            <div className="strong" style={{ fontSize: 18 }}>
              {t('app.name')}
            </div>
            <div className="tiny faint">{t('app.tagline')}</div>
          </div>
        </div>

        <div className="stack" style={{ gap: 14, position: 'relative' }}>
          <h1 className="hero-title">{t('auth.heroTitle')}</h1>
          <p className="hero-sub">{t('auth.heroSub')}</p>
        </div>

        <div className="industry-marquee">
          {INDUSTRIES.slice(0, 10).map((industry) => (
            <span key={industry.key} className="chip" style={{ cursor: 'default' }}>
              <span aria-hidden>{industry.icon}</span>
              {industry.names[locale]}
            </span>
          ))}
          <span className="chip" style={{ cursor: 'default' }}>
            +10
          </span>
        </div>

        <div className="tiny faint" style={{ maxWidth: 460, lineHeight: 1.6 }}>
          {t('auth.trust')}
        </div>
      </section>

      <section className="auth-panel">
        <div className="glass auth-card stack" style={{ gap: 16 }}>
          <div>
            <h2 style={{ fontSize: 21, fontWeight: 700 }}>
              {mode === 'login' ? t('auth.welcomeBack') : t('auth.createAccount')}
            </h2>
            <p className="small muted" style={{ marginTop: 4 }}>
              {mode === 'login' ? t('auth.signInSub') : t('auth.signUpSub')}
            </p>
          </div>

          <form className="stack" onSubmit={submit} style={{ gap: 12 }}>
            {mode === 'register' ? (
              <Field label={t('auth.fullName')}>
                <Input
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  autoComplete="name"
                  required
                  minLength={2}
                />
              </Field>
            ) : null}

            <Field label={t('auth.email')}>
              <Input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
                required
                placeholder="you@business.com"
                dir="ltr"
              />
            </Field>

            <Field label={t('auth.password')} hint={mode === 'register' ? t('auth.passwordHint') : undefined}>
              <Input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
                minLength={mode === 'register' ? 8 : 1}
                dir="ltr"
              />
            </Field>

            {error ? <div className="error-text">{error}</div> : null}

            <Button type="submit" variant="primary" block disabled={busy}>
              {busy ? t('state.saving') : mode === 'login' ? t('action.login') : t('action.register')}
            </Button>
          </form>

          <div className="row-between">
            <span className="small muted">{mode === 'login' ? t('auth.noAccount') : t('auth.haveAccount')}</span>
            <Button variant="ghost" size="sm" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
              {mode === 'login' ? t('action.register') : t('action.login')}
            </Button>
          </div>

          <div className="divider" />

          <Field label={t('common.language')}>
            <Select value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
              {LOCALES.map((code) => (
                <option key={code} value={code}>
                  {LOCALE_LABELS[code].native} · {LOCALE_LABELS[code].english}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </section>
    </div>
  );
}
