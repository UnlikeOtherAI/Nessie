import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DeepWaterBriefView } from '@nessie/schemas'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useRetryResearchDelivery } from '../../../facades/deep-water/mutations'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Notice } from '../../primitives/Notice'
import { briefActionFailure } from './brief-action-errors'
import { useIntentActionId } from './useIntentActionId'
import { requiresNewResearchBrief } from './research-presentation'
import { startAgainPlace, type StartAgain } from './research-brief-origin'

/** Source withdrawal cannot be repaired by a newer login. A new action's own
 * authentication refusal still uses the existing account sign-in flow. */

export const briefNeedsSignIn = (brief: DeepWaterBriefView): boolean =>
  brief.status === 'drafting'
  && !requiresNewResearchBrief(brief)
  && brief.origin.kind === 'person' && brief.pendingAction?.error?.code === 'identity_required'

export const BriefIdentityNotice = ({ brief, meUserId, onStartAgain }: {
  brief: DeepWaterBriefView; meUserId: string; onStartAgain?: StartAgain
}) => {
  const { t } = useTranslation('deepWater')
  const { logout } = useAuthSession()
  const retry = useRetryResearchDelivery()
  const actionId = useIntentActionId()
  const viewerIsOrganizationAdmin = useIsOrganizationAdmin()
  const [error, setError] = useState<string | null>(null)
  const requester = brief.requestedByUserId !== null && brief.requestedByUserId === meUserId
  if (!requester || brief.status !== 'drafting') return null
  if (requiresNewResearchBrief(brief)) return (
    <Notice data-testid="research-brief-sign-in" role="status" size="sm" tone="warning">
      <div className="flex flex-col items-start gap-2">
        <span>{t('delivery.requester.identityChanged')}</span>
        {onStartAgain ? <button className="admin-button admin-button-primary admin-button-compact"
          onClick={() => onStartAgain('', { ...startAgainPlace(brief), freshForRunId: brief.id })} type="button">
          {t('common.newResearch')}
        </button> : null}
      </div>
    </Notice>
  )
  if (!briefNeedsSignIn(brief)) return null

  const carryOn = () => {
    setError(null)
    const id = actionId.take({ deliver: brief.id })
    retry.mutate({ actionId: id, runId: brief.id }, {
      onError: (failure) => {
        const read = briefActionFailure(failure, 'deliver', viewerIsOrganizationAdmin)
        actionId.settle(read.retrySameAction)
        setError(read.message)
      },
      onSuccess: () => actionId.settle(false),
    })
  }

  return (
    <Notice data-testid="research-brief-sign-in" role="status" size="sm" tone="warning">
      <div className="flex flex-col gap-2">
        <span>
          {t(brief.origin.kind === 'agent' ? 'identity.agentSignInChanged' : 'identity.signInAgain')}
        </span>
        <div className="flex flex-wrap gap-2">
          <button className="admin-button admin-button-primary admin-button-compact" onClick={() => void logout()} type="button">
            {t('common.signInAgain')}
          </button>
          {brief.viewer.canRetryDelivery ? (
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={retry.isPending}
              onClick={carryOn}
              type="button"
            >
              {t('identity.retryAfterSignIn')}
            </button>
          ) : null}
        </div>
        {error ? <span role="alert">{error}</span> : null}
      </div>
    </Notice>
  )
}
