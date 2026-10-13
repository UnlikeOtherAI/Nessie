import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { UNSUBSCRIBE_REASONS, type UnsubscribeReason, type UnsubscribeScope } from '../newsletter-model'

export type UnsubscribeState = 'already' | 'ask' | 'done' | 'expired' | 'resubscribed'

/**
 * The page the footer's Unsubscribe link opens: no sign-in, no chrome, one
 * question. The email address is shown so the person knows which one this
 * is about; the two choices are what they can actually leave; the reason is
 * optional and feeds the report. Done offers the way back, because a slip
 * of the finger should not cost a subscriber.
 */
export const UnsubscribePage = ({ contactEmail, email, listName, onResubscribe, onUnsubscribe, state, teamName }: {
  /** The sender's address, the way out when the link itself has stopped working. */
  contactEmail: string
  email: string
  listName: string
  onResubscribe: () => void
  onUnsubscribe: (scope: UnsubscribeScope, reason: UnsubscribeReason | null) => void
  state: UnsubscribeState
  teamName: string
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [scope, setScope] = useState<UnsubscribeScope>('list')
  const [reason, setReason] = useState<UnsubscribeReason | null>(null)
  const [scopeDone, setScopeDone] = useState<UnsubscribeScope>('list')
  const radio = (name: string, checked: boolean, label: string, onChange: () => void, description?: string) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-md border border-[color:var(--sep)] p-3">
      <input checked={checked} className="mt-1 accent-[var(--accent)]" name={name} onChange={onChange} type="radio" />
      <span>
        <span className="block text-sm text-[color:var(--tx)]">{label}</span>
        {description ? <span className="block text-xs text-[color:var(--tx3)]">{description}</span> : null}
      </span>
    </label>
  )
  return (
    <main className="min-h-dvh bg-[color:var(--bg)] px-4 py-10 text-[color:var(--tx)]">
      <div className="mx-auto grid w-full max-w-md gap-5">
        <h1 className="text-lg font-semibold">{teamName}</h1>
        {state === 'ask' ? (
          <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); setScopeDone(scope); onUnsubscribe(scope, reason) }}>
            <p className="text-sm text-[color:var(--tx2)]">{t('public.ask.lead', { email })}</p>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">{t('public.ask.what')}</legend>
              {radio('scope', scope === 'list', t('public.ask.list', { list: listName, team: teamName }), () => setScope('list'),
                t('public.ask.listHelp', { team: teamName }))}
              {radio('scope', scope === 'all', t('public.ask.all', { team: teamName }), () => setScope('all'), t('public.ask.allHelp'))}
            </fieldset>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">{t('public.ask.why')}</legend>
              {UNSUBSCRIBE_REASONS.map((value) => radio('reason', reason === value, t(`reasons.${value}`), () => setReason(value)))}
            </fieldset>
            <button className="admin-button admin-button-primary" type="submit">{t('public.ask.confirm')}</button>
            <p className="text-xs text-[color:var(--tx3)]">{t('public.ask.footnote')}</p>
          </form>
        ) : state === 'done' ? (
          <div className="grid gap-3">
            <p className="text-sm">{scopeDone === 'all' ? t('public.done.all', { team: teamName }) : t('public.done.list', { list: listName })}</p>
            <p className="text-sm text-[color:var(--tx2)]">{t('public.done.mistake')}</p>
            <button className="admin-button admin-button-secondary justify-self-start" onClick={onResubscribe} type="button">
              {t('public.done.resubscribe')}
            </button>
          </div>
        ) : state === 'already' ? (
          <div className="grid gap-3">
            <p className="text-sm">{t('public.already.lead', { email, list: listName, team: teamName })}</p>
            <button className="admin-button admin-button-secondary justify-self-start" onClick={onResubscribe} type="button">
              {t('public.done.resubscribe')}
            </button>
          </div>
        ) : state === 'resubscribed' ? (
          <p className="text-sm">{t('public.resubscribed.lead', { list: listName })}</p>
        ) : (
          <div className="grid gap-3">
            <p className="text-sm">{t('public.expired.lead')}</p>
            <p className="text-sm text-[color:var(--tx2)]">{t('public.expired.help', { email: contactEmail, team: teamName })}</p>
          </div>
        )}
      </div>
    </main>
  )
}
