import { Skeleton } from '../../../../primitives/Skeleton'
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_UNSUBSCRIBE_REASONS,
  type NewsletterPublicUnsubscribe,
  type NewsletterUnsubscribeReason,
  type NewsletterUnsubscribeScope,
} from '@nessie/schemas'

import { UnsubscribeLinkInvalid, readUnsubscribe, resubscribe, unsubscribe } from './unsubscribe-api'

/**
 * `loading` — the link is being looked up. `invalid` — it names nobody.
 * `unreachable` — the lookup did not get through. `standing` — where the
 * address stands, with what the person last did here: nothing yet, just
 * unsubscribed, or just subscribed again.
 */
type Standing = { did: 'left' | 'nothing' | 'returned'; kind: 'standing'; standing: NewsletterPublicUnsubscribe }
type View = Standing | { kind: 'invalid' | 'loading' | 'unreachable' }

const Choice = ({ checked, description, label, name, onChange }: {
  checked: boolean; description?: string; label: string; name: string; onChange: () => void
}) => (
  <label className="flex cursor-pointer items-start gap-3 rounded-md border border-[color:var(--sep)] p-3">
    <input checked={checked} className="mt-1 accent-[var(--accent)]" name={name} onChange={onChange} type="radio" />
    <span>
      <span className="block text-sm text-[color:var(--tx)]">{label}</span>
      {description ? <span className="block text-xs text-[color:var(--tx3)]">{description}</span> : null}
    </span>
  </label>
)

/**
 * The page the footer's Unsubscribe links open: no sign-in, no chrome, one
 * question. The email address is shown so the person knows which one this is
 * about; the two choices are what they can actually leave — this mailing
 * list, or every newsletter from the team — and never a list's name, which is
 * the team's own label. The reason is optional and feeds the report. Done
 * offers the way back, because a slip of the finger should not cost a
 * subscriber. A link that names nobody says so and nothing more.
 */
export const UnsubscribePage = ({ initialScope, token }: {
  /** The footer's second link arrives with every newsletter already chosen. */
  initialScope: NewsletterUnsubscribeScope
  token: string
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [scope, setScope] = useState<NewsletterUnsubscribeScope>(initialScope)
  const [reason, setReason] = useState<NewsletterUnsubscribeReason | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    setView({ kind: 'loading' })
    readUnsubscribe(token)
      .then((standing) => { if (live) setView({ did: 'nothing', kind: 'standing', standing }) })
      .catch((error: unknown) => {
        if (live) setView({ kind: error instanceof UnsubscribeLinkInvalid ? 'invalid' : 'unreachable' })
      })
    return () => { live = false }
  }, [attempt, token])

  const act = (did: 'left' | 'returned', request: () => Promise<NewsletterPublicUnsubscribe>) => {
    setBusy(true)
    setFailed(false)
    request()
      .then((standing) => setView({ did, kind: 'standing', standing }))
      .catch((error: unknown) => {
        if (error instanceof UnsubscribeLinkInvalid) setView({ kind: 'invalid' })
        else setFailed(true)
      })
      .finally(() => setBusy(false))
  }
  const leave = (event: FormEvent) => {
    event.preventDefault()
    act('left', () => unsubscribe(token, { reason, scope }))
  }
  const failure = failed ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('public.failed')}</p> : null
  const shown: Standing | null = view.kind === 'standing' ? view : null

  return (
    <main className="min-h-dvh bg-[color:var(--bg)] px-4 py-10 text-[color:var(--tx)]">
      <div className="mx-auto grid w-full max-w-md gap-5">
        <h1 className="text-lg font-semibold">{shown?.standing.teamName ?? t('public.title')}</h1>
        {view.kind === 'loading' ? (
          <Skeleton label={t('public.loading')} variant="detail" />
        ) : view.kind === 'invalid' ? (
          <div className="grid gap-3">
            <p className="text-sm">{t('public.invalid.lead')}</p>
            <p className="text-sm text-[color:var(--tx2)]">{t('public.invalid.help')}</p>
          </div>
        ) : !shown ? (
          <div className="grid gap-3">
            <p className="text-sm">{t('public.unreachable')}</p>
            <button className="admin-button admin-button-secondary justify-self-start" onClick={() => setAttempt((count) => count + 1)}
              type="button">{t('actions.retry')}</button>
          </div>
        ) : shown.standing.scope === null && shown.did === 'returned' ? (
          <p className="text-sm" role="status">
            {t('public.resubscribed.lead', { email: shown.standing.email, team: shown.standing.teamName })}
          </p>
        ) : shown.standing.scope === null ? (
          <form className="grid gap-4" onSubmit={leave}>
            <p className="text-sm text-[color:var(--tx2)]">{t('public.ask.lead', { email: shown.standing.email })}</p>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">{t('public.ask.what')}</legend>
              <Choice checked={scope === 'list'} description={t('public.ask.listHelp', { team: shown.standing.teamName })}
                label={t('public.ask.list')} name="scope" onChange={() => setScope('list')} />
              <Choice checked={scope === 'all'} description={t('public.ask.allHelp')}
                label={t('public.ask.all', { team: shown.standing.teamName })} name="scope" onChange={() => setScope('all')} />
            </fieldset>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">{t('public.ask.why')}</legend>
              {NEWSLETTER_UNSUBSCRIBE_REASONS.map((value) => (
                <Choice checked={reason === value} key={value} label={t(`reasons.${value}`)} name="reason"
                  onChange={() => setReason(value)} />
              ))}
            </fieldset>
            {failure}
            <button className="admin-button admin-button-primary" disabled={busy} type="submit">{t('public.ask.confirm')}</button>
            <p className="text-xs text-[color:var(--tx3)]">{t('public.ask.footnote')}</p>
          </form>
        ) : (
          <div className="grid gap-3">
            <p className="text-sm" role="status">
              {t(`public.${shown.did === 'left' ? 'done' : 'already'}.${shown.standing.scope}`, {
                email: shown.standing.email, team: shown.standing.teamName,
              })}
            </p>
            <p className="text-sm text-[color:var(--tx2)]">{t('public.done.mistake')}</p>
            {failure}
            <button className="admin-button admin-button-secondary justify-self-start" disabled={busy}
              onClick={() => act('returned', () => resubscribe(token))} type="button">
              {t('public.done.resubscribe')}
            </button>
          </div>
        )}
      </div>
    </main>
  )
}
