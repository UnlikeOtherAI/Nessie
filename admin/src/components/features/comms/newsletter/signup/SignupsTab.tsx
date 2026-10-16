import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  NEWSLETTER_SIGNUP_FILTERS,
  type NewsletterRecordRef,
  type NewsletterSignup,
  type NewsletterSignupFilter,
  type NewsletterSignupForm,
} from '@nessie/schemas'

import { useResendSignupConfirmation, useSignups } from '../../../../../facades/comms-newsletter/signup-hooks'
import { useTabParam } from '../../../../../navigation/useTabParam'
import { Notice } from '../../../../primitives/Notice'
import { TabBar } from '../../../../primitives/TabBar'
import { EmptyState } from '../../../../shared/EmptyState'
import { ListToolbar } from '../../../../shared/ListToolbar'
import { QueryState } from '../../../../shared/QueryState'
import { useNewsletterRefusal } from '../newsletter-errors'
import { RemoveSignupDialog } from './SignupFormDialogs'
import { SignupsTable } from './SignupsTable'
import { signupFilterCounts } from './signup-model'

const SEARCH_DELAY_MS = 300

/**
 * Who came in through the form, person by person. The server holds them: the
 * strip and the search are its query, a page arrives at a time, and more load
 * when asked for. The strip's numbers are the whole form's, so they do not
 * change with the page on screen.
 */
export const SignupsTab = ({ form, onOpenRecord }: {
  form: NewsletterSignupForm
  onOpenRecord: (record: NewsletterRecordRef) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const [show, setShow] = useTabParam<NewsletterSignupFilter>('show', NEWSLETTER_SIGNUP_FILTERS, 'all')
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const [draft, setDraft] = useState(query)
  const [synced, setSynced] = useState(query)
  if (synced !== query) {
    setSynced(query)
    setDraft(query)
  }
  useEffect(() => {
    if (draft.trim() === query) return undefined
    const timer = window.setTimeout(() => setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (draft.trim()) next.set('q', draft.trim())
      else next.delete('q')
      return next
    }, { replace: true }), SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [draft, query, setParams])

  const signups = useSignups(form.id, show, query)
  const resend = useResendSignupConfirmation()
  const [removing, setRemoving] = useState<NewsletterSignup | null>(null)
  const [notice, setNotice] = useState<{ text: string; tone: 'danger' | 'success' } | null>(null)
  const rows = signups.data?.pages.flatMap((page) => page.rows) ?? []
  const total = signups.data?.pages[0]?.meta.total
  const stripCounts = signupFilterCounts(form.counts)
  const loaded = signups.data !== undefined
  const sendAgain = (signup: NewsletterSignup) => {
    setNotice(null)
    resend.mutateAsync({ formId: form.id, signupId: signup.id })
      .then(() => setNotice({ text: t('forms.signups.resent', { email: signup.email }), tone: 'success' }))
      .catch((failure: unknown) => setNotice({ text: refusal(failure, t('forms.signups.resendFailed')), tone: 'danger' }))
  }

  return (
    <>
      {notice ? <Notice role={notice.tone === 'danger' ? 'alert' : 'status'} tone={notice.tone}>{notice.text}</Notice> : null}
      <ListToolbar
        count={!loaded ? undefined : total !== undefined && rows.length < total
          ? t('forms.signups.showing', { shown: rows.length, total })
          : t('forms.signups.count', { count: total ?? rows.length })}
        search={{ label: t('forms.signups.search'), onChange: setDraft, value: draft }}
      >
        <TabBar
          ariaLabel={t('forms.signups.filterLabel')}
          items={NEWSLETTER_SIGNUP_FILTERS.map((value) => ({
            count: value === 'all' ? undefined : stripCounts[value], label: t(`forms.signups.filters.${value}`), value,
          }))}
          onChange={setShow}
          role="radiogroup"
          size="sm"
          value={show}
        />
      </ListToolbar>
      {!loaded && !signups.isError ? (
        <SignupsTable loading onOpenRecord={onOpenRecord} onRemove={() => undefined} onResend={() => undefined}
          rows={[]} />
      ) : (
        <QueryState errorLabel={t('forms.signups.loadFailed')} loadingLabel={t('forms.signups.loading')} query={signups}>
          {() => rows.length === 0 ? (
            <EmptyState>{t(stripCounts.all === 0 ? 'forms.signups.nobodyYet' : 'forms.signups.empty')}</EmptyState>
          ) : (
            <>
              <SignupsTable onOpenRecord={onOpenRecord} onRemove={setRemoving} onResend={sendAgain} rows={rows} />
              {signups.hasNextPage ? (
                <div className="flex justify-center">
                  <button className="admin-button admin-button-secondary" disabled={signups.isFetchingNextPage}
                    onClick={() => void signups.fetchNextPage()} type="button">
                    {t(signups.isFetchingNextPage ? 'recipients.loadingMore' : 'recipients.more')}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </QueryState>
      )}
      <RemoveSignupDialog formId={form.id} onClose={() => setRemoving(null)} signup={removing} />
    </>
  )
}
