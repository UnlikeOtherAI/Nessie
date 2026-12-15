import { useOpenRoute } from '../navigation/useOpenRoute'
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router-dom'
import { useRedirect } from '../navigation/redirect'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { fieldErrorAria, renderFieldError } from '../components/shared/FormFieldError'

const LOCAL_BOOTSTRAP_EMAIL = 'owner@example.com'
const LOCAL_BOOTSTRAP_DISPLAY_NAME = 'Owner'
const LOCAL_BOOTSTRAP_PASSWORD = 'Password123!'

const fieldClass = [
  'w-full rounded-2xl border border-[var(--line)]',
  'bg-[color:var(--surface-inverse)] px-4 py-3 text-sm text-[var(--ink)]',
  'outline-none transition focus:border-[var(--accent)]',
  'focus:ring-2 focus:ring-[var(--accent-soft)]',
].join(' ')

const primaryButtonClass = [
  'rounded-2xl bg-[var(--accent)] px-5 py-3 text-sm',
  'font-medium text-[color:var(--on-accent)] transition hover:opacity-90',
  'disabled:cursor-not-allowed disabled:opacity-60',
].join(' ')

const errorBoxClass = [
  'rounded-2xl border border-[color:var(--danger-border)]',
  'bg-[color:var(--danger-soft)] px-4 py-3 text-sm',
  'text-[color:var(--danger-text)]',
].join(' ')

export const BootstrapPage = () => {
  const { t } = useTranslation('auth')
  const { t: tCommon } = useTranslation('common')
  const navigate = useOpenRoute()
  const redirect = useRedirect()
  const { bootstrap, bootstrapState, sessionState } = useAuthSession()
  const [email, setEmail] = useState(LOCAL_BOOTSTRAP_EMAIL)
  const [displayName, setDisplayName] = useState(LOCAL_BOOTSTRAP_DISPLAY_NAME)
  const [password, setPassword] = useState(LOCAL_BOOTSTRAP_PASSWORD)
  const [bootstrapToken, setBootstrapToken] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<'email' | 'displayName' | 'password' | 'bootstrapToken', string | undefined>>({
    email: undefined, displayName: undefined, password: undefined, bootstrapToken: undefined,
  })
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (sessionState === 'authenticated') {
      redirect('/channels')
    }
  }, [redirect, sessionState])

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token')
    if (token) {
      setBootstrapToken(token)
    }
  }, [])

  if (sessionState === 'authenticated') {
    return <Navigate to="/channels" replace />
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const emailInput = event.currentTarget.elements.namedItem('email') as HTMLInputElement | null
    const nextErrors = {
      email: !email.trim() ? tCommon('required')
        : emailInput?.validity.typeMismatch ? tCommon('forms.invalidEmail') : undefined,
      displayName: !displayName.trim() ? tCommon('required') : undefined,
      password: !password ? tCommon('required') : undefined,
      bootstrapToken: !bootstrapToken.trim() ? tCommon('required') : undefined,
    }
    setFieldErrors(nextErrors)
    if (Object.values(nextErrors).some(Boolean)) return
    setError(null)
    setIsSubmitting(true)

    try {
      await bootstrap({
        bootstrapToken,
        displayName,
        email,
        password,
      })
      void navigate('/channels', { replace: true })
    } catch {
      setError(t('bootstrap.failed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main
      className={[
        'h-[var(--app-live-height)] overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch]',
        'px-4 py-6 sm:px-6 lg:py-10',
      ].join(' ')}
    >
      <div className="mx-auto grid max-w-6xl gap-6 lg:min-h-full lg:grid-cols-[1.1fr_0.9fr] lg:gap-8">
        <section className="glass-panel rounded-[2rem] p-6 lg:col-start-2 lg:row-start-1 lg:p-10">
          <h1 className="text-2xl font-semibold">{t('bootstrap.ownerAccount')}</h1>
          <form className="mt-6 grid gap-4" noValidate onSubmit={handleSubmit}>
            <label className="grid gap-2 text-sm">
              <span>{t('bootstrap.email')}</span>
              <input
                {...fieldErrorAria('bootstrap-email', fieldErrors.email)}
                autoComplete="username"
                className={fieldClass}
                id="bootstrap-email"
                name="email"
                onChange={(event) => {
                  setEmail(event.target.value)
                  setFieldErrors((current) => ({ ...current, email: undefined }))
                }}
                required
                type="email"
                value={email}
              />
              {renderFieldError('bootstrap-email', fieldErrors.email)}
            </label>
            <label className="grid gap-2 text-sm">
              <span>{t('bootstrap.displayName')}</span>
              <input
                {...fieldErrorAria('bootstrap-name', fieldErrors.displayName)}
                autoComplete="name"
                className={fieldClass}
                id="bootstrap-name"
                onChange={(event) => {
                  setDisplayName(event.target.value)
                  setFieldErrors((current) => ({ ...current, displayName: undefined }))
                }}
                required
                value={displayName}
              />
              {renderFieldError('bootstrap-name', fieldErrors.displayName)}
            </label>
            <label className="grid gap-2 text-sm">
              <span>{t('bootstrap.password')}</span>
              <input
                {...fieldErrorAria('bootstrap-password', fieldErrors.password)}
                autoComplete="new-password"
                className={fieldClass}
                id="bootstrap-password"
                onChange={(event) => {
                  setPassword(event.target.value)
                  setFieldErrors((current) => ({ ...current, password: undefined }))
                }}
                required
                type="password"
                value={password}
              />
              {renderFieldError('bootstrap-password', fieldErrors.password)}
            </label>
            <label className="grid gap-2 text-sm">
              <span>{t('bootstrap.token')}</span>
              <input
                {...fieldErrorAria('bootstrap-token', fieldErrors.bootstrapToken)}
                className={fieldClass}
                id="bootstrap-token"
                onChange={(event) => {
                  setBootstrapToken(event.target.value)
                  setFieldErrors((current) => ({ ...current, bootstrapToken: undefined }))
                }}
                required
                value={bootstrapToken}
              />
              {renderFieldError('bootstrap-token', fieldErrors.bootstrapToken)}
            </label>

            {error ? <div className={errorBoxClass} role="alert">{error}</div> : null}

            <button className={primaryButtonClass} disabled={isSubmitting} type="submit">
              {isSubmitting ? t('bootstrap.creating') : t('bootstrap.create')}
            </button>
          </form>
        </section>
        <section className="glass-panel rounded-[2rem] p-6 lg:col-start-1 lg:row-start-1 lg:p-10">
          <p className="text-xs uppercase tracking-[0.3em] text-[var(--muted)]">
            {t('bootstrap.firstTime')}
          </p>
          <h2 className="mt-4 max-w-2xl text-4xl font-semibold tracking-tight md:text-5xl">
            {t('bootstrap.title')}
          </h2>
          <p className="mt-4 max-w-2xl text-sm leading-6 text-[var(--muted)] md:text-base">
            {t('bootstrap.description')}
          </p>

          <div className="mt-8 grid gap-4 rounded-[1.5rem] border border-[var(--line)] bg-[color:var(--surface-inverse)] p-5">
            <div>
              <div className="text-xs uppercase tracking-[0.24em] text-[var(--muted)]">
                {t('bootstrap.url')}
              </div>
              <div className="mt-1 break-all font-mono text-sm">
                {bootstrapState?.bootstrapUrl ?? '/bootstrap?token=...'}
              </div>
            </div>
            <div>
              <div className="text-xs uppercase tracking-[0.24em] text-[var(--muted)]">
                {t('bootstrap.mode')}
              </div>
              <div className="mt-1 text-sm">
                {bootstrapState ? t('bootstrap.enabled') : t('bootstrap.waiting')}
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  )
}
