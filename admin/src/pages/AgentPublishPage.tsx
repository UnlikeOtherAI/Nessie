import { useOpenRoute } from '../navigation/useOpenRoute'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { PublishChooseStep } from '../components/features/agent-store/publish/PublishChooseStep'
import { PublishReviewStep } from '../components/features/agent-store/publish/PublishReviewStep'
import { PublishWaiting } from '../components/features/agent-store/publish/PublishWaiting'
import { Skeleton } from '../components/primitives/Skeleton'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import {
  useAgentStoreInventory,
  useAgentStorePublication,
  useAgentStoreVersion,
} from '../facades/agent-store/publish-hooks'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'

/**
 * `/admin/agents/:agentId/publish` — publishing one agent to the Agent Store
 * (docs/plans/2026-10-05-agent-store/04-ui.md §4). A Flow of two steps.
 *
 * Which step shows is the server's state for this agent's listing, never local
 * state, so a reload or a second device lands on the same step: no open
 * version is step 1; one being prepared, drafted or sent back is step 2; one
 * in review is the waiting screen.
 */
export const AgentPublishPage = () => {
  const { t } = useTranslation('agentStore')
  const navigate = useOpenRoute()
  const navigation = usePhoneNavigation()
  const { agentId } = useParams<{ agentId?: string }>()
  const publication = useAgentStorePublication(agentId)
  const openVersionId = publication.data?.openVersion?.id
  const version = useAgentStoreVersion(openVersionId)
  const choosing = publication.data !== undefined && publication.data.publishable && !openVersionId
  const inventory = useAgentStoreInventory(agentId, choosing)
  const agentPath = `/admin/agents/${agentId ?? ''}`
  const onBack = () => {
    if (navigation) {
      navigation.back({ fallback: agentPath, returnTo: null })
      return
    }
    void navigate(agentPath)
  }

  const frame = (body: ReactNode) => (
    <div className="flex h-full min-h-0 flex-col" data-testid="agent-publish-page">
      <ScreenHeader backLabel={t('publish.back')} flowOwnsBack onBack={onBack} title={t('publish.titleFallback')} />
      <PageBody>{body}</PageBody>
    </div>
  )
  const message = (text: string, testId: string) =>
    frame(<p className="py-10 text-center text-sm text-[color:var(--tx3)]" data-testid={testId}>{text}</p>)

  if (publication.isError) return message(t('publish.loadError'), 'publish-load-error')
  if (!publication.data) return frame(<Skeleton variant="detail" />)

  if (openVersionId) {
    // What was read stays on screen over a failed re-read: a version discarded a
    // moment ago answers 404 until the publication's own read says it is gone.
    if (!version.data) {
      return version.isError
        ? message(t('publish.loadError'), 'publish-load-error')
        : frame(<Skeleton variant="detail" />)
    }
    return (
      <div className="h-full min-h-0" data-testid="agent-publish-page">
        {version.data.status === 'in_review'
          ? <PublishWaiting onBack={onBack} version={version.data} />
          : <PublishReviewStep onBack={onBack} version={version.data} />}
      </div>
    )
  }

  if (!publication.data.publishable) {
    const reason = publication.data.notPublishableReason
    const reasons = {
      built_in: t('doorway.notPublishableBuiltIn'),
      external_product: t('doorway.notPublishableExternal'),
      helper: t('doorway.notPublishableHelper'),
      local_model: t('doorway.notPublishableLocal'),
      not_yours_to_edit: t('doorway.notPublishableNotYours'),
    }
    return message(reason ? reasons[reason] : t('publish.notPublishable'), 'publish-not-publishable')
  }

  if (inventory.isError) return message(t('publish.loadError'), 'publish-load-error')
  if (!inventory.data) return frame(<Skeleton variant="detail" />)

  return (
    <div className="h-full min-h-0" data-testid="agent-publish-page">
      <PublishChooseStep
        agentId={agentId ?? ''}
        agentName={inventory.data.listing.name}
        audiences={publication.data.audiences}
        inventory={inventory.data}
        // A different agent is a different form.
        key={agentId}
        onBack={onBack}
      />
    </div>
  )
}
