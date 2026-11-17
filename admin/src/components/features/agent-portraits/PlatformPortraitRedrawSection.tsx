import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Section } from '../../shared/PageBody'
import { StatGrid, StatTile } from '../../shared/StatTile'
import {
  usePlatformPortraitRedrawPlan,
  useStartPlatformPortraitRedraw,
} from '../../../facades/ops-health/portrait-redraw'

/**
 * The operator's one-off redraw of every agent portrait in its own team's
 * style, plus the shop portraits listings lack (docs/standards/agent-portraits.md).
 * Charged to the team the operator is working in, so it asks first.
 */
export const PlatformPortraitRedrawSection = () => {
  const { t } = useTranslation('operations')
  const plan = usePlatformPortraitRedrawPlan()
  const start = useStartPlatformPortraitRedraw()
  const [confirming, setConfirming] = useState(false)
  const counts = plan.data
  const nothingToDraw = !counts || counts.agents + counts.listingPortraits === 0

  return (
    <Section
      actions={(
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={nothingToDraw || start.isPending}
          onClick={() => setConfirming(true)}
          type="button"
        >
          {t('health.portraits.redraw')}
        </button>
      )}
      description={t('health.portraits.description')}
      title={t('health.portraits.title')}
    >
      <StatGrid className="sm:grid-cols-3">
        <StatTile label={t('health.portraits.agents')} value={counts?.agents ?? '—'} />
        <StatTile label={t('health.portraits.listings')} value={counts?.listingPortraits ?? '—'} />
        <StatTile label={t('health.portraits.kept')} value={counts?.kept ?? '—'} />
      </StatGrid>
      {start.isSuccess ? (
        <p className="mt-3 text-sm text-[color:var(--tx2)]" role="status">{t('health.portraits.started')}</p>
      ) : null}
      {start.isError ? (
        <p className="mt-3 text-sm text-[color:var(--danger-text)]" role="alert">{t('health.portraits.failed')}</p>
      ) : null}
      <ConfirmDialog
        body={t('health.portraits.confirmBody', {
          agents: counts?.agents ?? 0,
          listings: counts?.listingPortraits ?? 0,
        })}
        confirmLabel={t('health.portraits.redraw')}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false)
          start.mutate()
        }}
        open={confirming}
        pending={start.isPending}
        title={t('health.portraits.confirmTitle')}
      />
    </Section>
  )
}
