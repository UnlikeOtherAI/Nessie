import type { AgentStoreVersionDetail } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAgentStoreVersionActions } from '../../../../facades/agent-store/publish-hooks'
import { FormError } from '../../../shared/FormActions'
import { PageBody } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { agentStoreErrorMessage } from '../agent-store-errors'
import { useStoreDates } from '../agent-store-dates'
import { agentListingHref } from '../agent-store-view'

/**
 * A version that has been sent for review: when it was sent, the way to what
 * was sent, and the one way back — taking it back makes it a draft again.
 */
export const PublishWaiting = ({ onBack, version }: { onBack: () => void; version: AgentStoreVersionDetail }) => {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const actions = useAgentStoreVersionActions(version.id)
  const [error, setError] = useState<string | null>(null)

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="publish-waiting">
      <ScreenHeader
        backLabel={t('publish.back')}
        flowOwnsBack
        onBack={onBack}
        subtitle={t('publish.waitingTitle')}
        title={t('publish.title', { name: version.agentName })}
      />
      <PageBody className="max-w-2xl">
        <p className="text-sm leading-6 text-[color:var(--tx)]">
          {t('publish.waitingBody', { date: version.submittedAt ? dates.date(version.submittedAt) : '' })}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            className="admin-button admin-button-primary"
            data-testid="publish-waiting-open"
            to={`${agentListingHref(version.slug)}?tab=manage`}
          >
            {t('publish.openListing')}
          </Link>
          <button
            className="admin-button admin-button-secondary"
            data-testid="publish-take-back"
            disabled={actions.takeBack.isPending}
            onClick={() => {
              setError(null)
              actions.takeBack.mutate(undefined, {
                onError: (cause) => setError(agentStoreErrorMessage(cause, t, t('publish.takeBackError'))),
              })
            }}
            type="button"
          >
            {t('publish.takeBack')}
          </button>
        </div>
        <FormError>{error}</FormError>
      </PageBody>
    </div>
  )
}
