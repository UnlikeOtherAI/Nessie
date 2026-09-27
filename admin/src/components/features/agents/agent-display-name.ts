import type { TFunction } from 'i18next'
import type { AgentStatus } from '@nessie/schemas'
import type { AgentRecord } from '../../../lib/api-client'

/** Translate the fixed product blueprint name while preserving authored names. */
export const agentDisplayName = (
  agent: Pick<AgentRecord, 'agentKind' | 'name' | 'systemManaged'>,
  t: TFunction<'agents'>,
): string => agent.systemManaged && agent.agentKind === 'personal_assistant'
  ? t('personalAssistant.title')
  : agent.name

export const agentStatusLabel = (status: AgentStatus, t: TFunction<'agents'>): string =>
  t(`identity.status.${status}`)
