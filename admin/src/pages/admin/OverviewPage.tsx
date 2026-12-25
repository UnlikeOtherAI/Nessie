import { Skeleton } from '../../components/primitives/Skeleton'
import { OverviewList } from '../../components/features/overview/OverviewList'
import { useOverview } from '../../components/features/overview/useOverview'
import { Notice } from '../../components/primitives/Notice'
import { EmptyState } from '../../components/shared/EmptyState'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { useOpenRoute } from '../../navigation/useOpenRoute'

/**
 * Admin › Overview: only what needs a decision, each a doorway to the page that
 * acts on it — invitations nobody accepted, schedules that stopped, work
 * waiting for an offline computer, company accounts that need attention,
 * credits that ran out, models turned off that agents still run on. Empty
 * when nothing does. It is
 * the Organisation group's first row, never Admin's landing: Admin still opens
 * on Agents.
 */
export const OverviewPage = () => {
  const open = useOpenRoute()
  const {
    text, t, billingText, allowed, administration, overview, unchecked, billingUnchecked,
    attention, billingPending, rows,
  } = useOverview()

  return (
    <SettingsPanel
      eyebrow={t('overview.organisation')}
      subtitle={t('overview.subtitle')}
      title={t('overview.title')}
    >
      {!allowed ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {administration === undefined
            ? t('overview.checkingAccess')
            : t('overview.accessDenied')}
        </p>
      ) : (
        <QueryState
          errorLabel={t('overview.loadFailed')}
          loadingLabel={t('overview.loading')}
          query={overview}
        >
          {() => (
            <div className="grid gap-4">
              {unchecked ? <Notice tone="warning">{text(unchecked)}</Notice> : null}
              {billingUnchecked && <Notice tone="warning">
                <p>{attention && attention.state !== 'confirmed' ? attention.message
                  : billingText('overview.attentionUnavailable')}</p>
                <button className="mt-2 min-h-11 text-[color:var(--lnk)] hover:underline" type="button"
                  onClick={() => { void open('/admin/billing') }}>{billingText('page.creditsAndBillingTitle')}</button>
              </Notice>}
              {billingPending && <Skeleton label={t('overview.loading')} variant="list" />}
              {rows.length === 0 && !billingPending && !billingUnchecked ? (
                <EmptyState title={t('overview.emptyTitle')}>
                  {t('overview.emptyDetail')}
                </EmptyState>
              ) : rows.length > 0 ? (
                <OverviewList rows={rows} />
              ) : null}
            </div>
          )}
        </QueryState>
      )}
    </SettingsPanel>
  )
}
