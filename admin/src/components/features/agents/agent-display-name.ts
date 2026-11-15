import type { TFunction } from 'i18next'
import type { AgentStatus } from '@nessie/schemas'
import type { AgentRecord } from '../../../lib/api-client'

/** Translate the fixed product blueprint name while preserving authored names. */
export type AgentDisplayIdentity = Pick<AgentRecord, 'name'>
  & Partial<Pick<AgentRecord, 'agentKind' | 'role' | 'systemManaged' | 'systemSlug'>>

export const agentDisplayName = (
  agent: AgentDisplayIdentity,
  t: TFunction<'agents'>,
): string => {
  if (agent.systemManaged && agent.systemSlug === 'app-release-agent') return t('identity.blueprints.appReleaseAgent')
  if (agent.systemManaged && agent.systemSlug === 'agent-designer') return t('identity.blueprints.agentDesigner')
  if (agent.systemManaged && agent.systemSlug === 'dashboard-designer') return t('identity.blueprints.dashboardDesigner')
  if (agent.systemManaged && agent.systemSlug === 'delivery-manager') return t('identity.blueprints.deliveryManager')
  // `AgentKindSchema` plus the database invariant make this a fixed product
  // blueprint even in projections that omit the `systemManaged` flag.
  if (agent.systemManaged && agent.systemSlug === 'cfo') return t('identity.blueprints.cfo')
  if (agent.agentKind === 'personal_assistant') return t('personalAssistant.title')
  return agent.name
}

export const agentDisplayRole = (
  agent: AgentDisplayIdentity,
  t: TFunction<'agents'>,
): string => {
  if (agent.systemManaged && agent.systemSlug === 'app-release-agent') return t('identity.roles.appReleaseAgent')
  if (agent.systemManaged && agent.systemSlug === 'agent-designer') return t('identity.roles.agentDesigner')
  if (agent.systemManaged && agent.systemSlug === 'dashboard-designer') return t('identity.roles.dashboardDesigner')
  if (agent.systemManaged && agent.systemSlug === 'delivery-manager') return t('identity.roles.deliveryManager')
  if (agent.systemManaged && agent.systemSlug === 'cfo') return t('identity.roles.cfo')
  if (agent.agentKind === 'personal_assistant') return t('identity.roles.personalAssistant')
  return agent.role ?? ''
}

export const agentStatusLabel = (status: AgentStatus, t: TFunction<'agents'>): string =>
  t(`identity.status.${status}`)
