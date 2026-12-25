import type { AgentStoreItemGroup, AgentStoreAudience, AgentStoreGateBlocker, AgentStoreVersionDetail } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { removedTotal, type PublishItemMark } from './publish-view'

export function usePublishSummary(version: AgentStoreVersionDetail) {
  const { t } = useTranslation('agentStore')
  const { gate } = version
  const audienceLabel: Record<AgentStoreAudience, string> = {
    global: t('publish.audienceGlobal'),
    organization: t('publish.audienceOrganization'),
    team: t('publish.audienceTeam'),
  }
  const failure = version.failure
    ? {
      agent_gone: t('publish.failureAgentGone'),
      internal: t('publish.failureInternal'),
      model_unavailable: t('publish.failureModel'),
      over_limit: t('publish.failureLimit'),
      source_unreadable: t('publish.failureSource'),
    }[version.failure]
    : null

  const included = version.items.filter((item) => item.included).length
  const removed = removedTotal(version.removed)
  const todo = [
    gate.toFix > 0 ? t('publish.stripToFix', { count: gate.toFix }) : null,
    gate.toDecide > 0 ? t('publish.stripToDecide', { count: gate.toDecide }) : null,
    gate.unchecked > 0 ? t('publish.stripUnchecked', { count: gate.unchecked }) : null,
  ].filter(Boolean)
  const ready = {
    global: t('publish.stripReadyGlobal'),
    organization: t('publish.stripReadyOrganization'),
    team: t('publish.stripReadyTeam'),
  }[version.audience]
  const blockerLabel = (blocker: AgentStoreGateBlocker): string => ({
    audience_not_allowed: t('publish.gateAudience'),
    findings_to_decide: t('publish.gateToDecide', { count: gate.toDecide }),
    findings_to_fix: t('publish.gateToFix', { count: gate.toFix }),
    listing_incomplete: t('publish.gateListing'),
    still_preparing: t('publish.gateStillPreparing'),
    unchecked_items: t('publish.gateUnchecked'),
  }[blocker])

  return { t, gate, audienceLabel, failure, included, removed, todo, ready, blockerLabel }
}

export function usePublishLabels() {
  const { t } = useTranslation('agentStore')
  const groupLabel: Record<AgentStoreItemGroup, string> = {
    checklists: t('publish.groupChecklists'),
    documents: t('publish.groupDocuments'),
    instructions: t('publish.groupInstructions'),
    learned: t('publish.groupLearned'),
    listing: t('publish.groupListing'),
    schedules: t('publish.groupSchedules'),
  }
  const markLabel: Record<PublishItemMark, string> = {
    busy: t('publish.markBusy'),
    clean: t('publish.markClean'),
    decide: t('publish.markDecide'),
    excluded: t('publish.markExcluded'),
    fix: t('publish.markFix'),
    unprepared: t('publish.markUnprepared'),
  }
  return { groupLabel, markLabel }
}
