import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { ScreenHeader, type ScreenHeaderProps } from '../../shared/ScreenHeader'
import { PageBody } from '../../shared/PageBody'
import { HelpButton, HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../shared/HelpRail'
import { Pill, type PillTone } from '../../primitives/Pill'
import { Icon } from '../../primitives/icons'
import { QueryState } from '../../shared/QueryState'
import { smsReviewEnabled } from '../../../lib/sms-review'

export const SmsPage = ({ title, back, actions, children, tabs, help = 'help.businesses' }: {
  title: string; back?: string; actions?: ScreenHeaderProps['actions']; children: ReactNode
  tabs?: ReactNode; help?: string
}) => {
  const { t } = useTranslation('sms')
  const navigate = useNavigate()
  const rail = useHelpRail('sms-' + help)
  return <HelpRailLayout open={rail.open} wide={rail.wide} onClose={() => rail.setOpen(false)}
    rail={<HelpRail id="sms-help" onClose={() => rail.setOpen(false)}>
      <HelpRailSection title={t('howItWorks')}>{t(help)}</HelpRailSection>
      <HelpRailSection title={t('sampleData')}>{t('sampleExplanation')}</HelpRailSection>
    </HelpRail>}>
    <ScreenHeader title={title} leading={<Icon name={help === 'help.businesses' ? 'organisation' : 'phone'} />}
      actions={smsReviewEnabled ? actions : []}
      onBack={back ? () => void navigate(back) : undefined} />
    <PageBody>
      <div className="flex min-w-0 items-center justify-between gap-3">
        {tabs ?? <Pill tone="info" uppercase={false}>{t('sampleData')}</Pill>}
        <HelpButton onClick={() => rail.setOpen(!rail.open)} />
      </div>
      {smsReviewEnabled ? children : <p>{t('unavailable')}</p>}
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
  return <Pill tone={tones[status] ?? 'muted'} uppercase={false}>{t('status.' + status)}</Pill>
}

export const SmsError = ({ error }: { error: Error | null }) => error
  ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">{error.message}</p> : null

export const SmsQuery = ({ query, children, empty }: {
  query: { isError: boolean; isLoading: boolean; refetch: () => unknown }; children: () => ReactNode; empty?: boolean
}) => {
  const { t } = useTranslation('sms')
  return <QueryState query={query} isEmpty={empty} errorLabel={t('loadFailed')}
    loadingLabel={t('loading')} emptyLabel={t('notFound')}>{children}</QueryState>
}
