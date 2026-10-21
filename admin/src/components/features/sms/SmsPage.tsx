import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ScreenHeader, type ScreenHeaderProps } from '../../shared/ScreenHeader'
import { PageBody } from '../../shared/PageBody'
import { HelpButton, HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../shared/HelpRail'
import { Pill, type PillTone } from '../../primitives/Pill'
import { Icon } from '../../primitives/icons'
import { QueryState } from '../../shared/QueryState'
import { smsReviewEnabled } from '../../../lib/sms-review'
import type { SmsErrorDetail } from '../../../facades/sms/error-message'

export const SmsPage = ({ title, back, actions, children, tabs, help = 'help.numbers' }: {
  title: string; back?: string; actions?: ScreenHeaderProps['actions']; children: ReactNode
  tabs?: ReactNode; help?: string
}) => {
  const { t } = useTranslation('sms')
  const navigate = useOpenRoute()
  const rail = useHelpRail('sms-' + help)
  return <HelpRailLayout open={rail.open} wide={rail.wide} onClose={() => rail.setOpen(false)}
    rail={<HelpRail id="sms-help" onClose={() => rail.setOpen(false)}>
      <HelpRailSection title={t('howItWorks')}>{t(help)}</HelpRailSection>
      {smsReviewEnabled && <HelpRailSection title={t('sampleData')}>{t('sampleExplanation')}</HelpRailSection>}
    </HelpRail>}>
    <ScreenHeader title={title} leading={<Icon name="phone" />}
      actions={actions}
      onBack={back ? () => void navigate(back) : undefined} />
    <PageBody>
      <div className="flex min-w-0 items-center justify-between gap-3">
        {tabs ?? (smsReviewEnabled ? <Pill tone="info" uppercase={false}>{t('sampleData')}</Pill> : <span />)}
        <HelpButton onClick={() => rail.setOpen(!rail.open)} />
      </div>
      {children}
    </PageBody>
  </HelpRailLayout>
}

export const SmsStatus = ({ status }: { status: string }) => {
  const { t } = useTranslation('sms')
  const tones: Record<string, PillTone> = {
    ready: 'success', approved: 'success', verified: 'success', active: 'success',
    rejected: 'danger', failed: 'danger', suspended: 'danger', action: 'danger',
    pending: 'info', reviewing: 'info', waiting: 'info', submitted: 'info',
    expired: 'warning', missing: 'warning', setup: 'warning', provisional: 'warning',
  }
  return <Pill tone={tones[status] ?? 'muted'} uppercase={false}>{t(`status.${status}`)}</Pill>
}

/**
 * The one SMS error block: what happened in a sentence and, when the server named it, its code. It takes focus
 * and scrolls into view when it appears, so a person on a phone sees it without scrolling.
 */
export const SmsError = ({ error }: { error: string | SmsErrorDetail | undefined }) => {
  const { t } = useTranslation('sms')
  const block = useRef<HTMLDivElement>(null)
  const detail = typeof error === 'string' ? { message: error } : error
  const message = detail?.message
  useEffect(() => {
    if (!message || !block.current) return
    block.current.scrollIntoView?.({ block: 'nearest' })
    block.current.focus({ preventScroll: true })
  }, [message])
  if (!detail?.message) return null
  return <div ref={block} role="alert" tabIndex={-1} className={'w-full rounded-md border '
    + 'border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-sm text-[var(--danger-text)] outline-none'}>
    <p>{detail.message}</p>
    {detail.code && <p className="mt-1 text-xs opacity-80">{t('errors.codeLabel', { code: detail.code })}</p>}
  </div>
}

/** What an SMS screen shows while the data it needs is read: a spinner and the word, where the content will be. */
export const SmsLoading = () => {
  const { t } = useTranslation('sms')
  return <div role="status" className="flex min-h-24 items-center justify-center gap-2 py-8 text-sm
    text-[color:var(--tx2)]"><Icon name="loader" size="sm" className="motion-safe:animate-spin" />{t('loading')}</div>
}

export const SmsQuery = ({ query, children, empty }: {
  query: { isError: boolean; isLoading: boolean; refetch: () => unknown }; children: () => ReactNode; empty?: boolean
}) => {
  const { t } = useTranslation('sms')
  if (query.isLoading) return <SmsLoading />
  return <QueryState query={query} isEmpty={empty} errorLabel={t('loadFailed')}
    loadingLabel={t('loading')} emptyLabel={t('notFound')}>{children}</QueryState>
}
