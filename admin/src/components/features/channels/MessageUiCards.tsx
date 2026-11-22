import { readIntegrationUiCards, type IntegrationUiCard } from '@nessie/schemas'

import { useTranslation } from 'react-i18next'
import type { PillTone } from '../../primitives/Pill'
import { AgentActivityTimeline } from './AgentActivityTimeline'
import { BasicChatResult } from './BasicChatResult'
import { integrationResultSurface } from './integration-result-surface'

const productLabel = (slug: string | undefined, integrationLabel: string): string => {
  if (slug === 'deep-water') return 'Deep Water'
  if (slug === 'deeptest') return 'DeepTest'
  if (slug === 'buildme') return 'buildme.live'
  if (slug === 'deepsignal') return 'DeepSignal'
  return integrationLabel
}

const statusKey = (status: IntegrationUiCard['status']): string => `child.integrationStatus.${status}`

const statusTone = (status: IntegrationUiCard['status']): PillTone =>
  status === 'completed'
    ? 'success'
    : status === 'failed'
      ? 'danger'
      : status === 'warning' || status === 'needs_setup'
        ? 'warning'
        : status === 'running' || status === 'queued'
          ? 'accent'
          : 'muted'

export function MessageUiCards({ metadata, isExternalAgent = false }: {
  metadata: Record<string, unknown> | undefined
  isExternalAgent?: boolean
}) {
  const { t } = useTranslation('channels')
  const activities: IntegrationUiCard[] = []
  const results = readIntegrationUiCards(metadata).flatMap((card, index) => {
    if ('createSurface' in card) {
      return [<BasicChatResult key={'external:' + card.createSurface.surfaceId} surface={card} />]
    }
    if (isExternalAgent && card.role === 'activity') {
      activities.push(card)
      return []
    }
    const surface = integrationResultSurface(card, 'result' + index,
      productLabel(card.productSlug, t('child.integrationStatus.integration')), t(statusKey(card.status)))
    return [<BasicChatResult key={surface.createSurface.surfaceId} surface={surface}
      statusTone={statusTone(card.status)} />]
  })
  return <>
    {activities.length > 0 && <AgentActivityTimeline activities={activities} />}
    {results.length > 0 && <div className="mt-2 grid max-w-2xl gap-2">{results}</div>}
  </>
}
