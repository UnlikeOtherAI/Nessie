import type { AgentStoreAudience, AgentStoreInventory } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreateAgentStoreDraft } from '../../../../facades/agent-store/publish-hooks'
import { describeRepeatingSchedule } from '../../../../lib/schedule-words'
import { agentStoreErrorMessage } from '../agent-store-errors'
import { useStoreDates } from '../agent-store-dates'
import type { TravelRow } from './PublishTravelGroup'
import {
  initialPublishForm,
  publishDraftBody,
  publishFormProblems,
  sharingCounts,
  type PublishForm,
  type PublishSelection,
} from './publish-view'

export function usePublishChoices(agentId: string, audiences: readonly AgentStoreAudience[],
  inventory: AgentStoreInventory) {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const createDraft = useCreateAgentStoreDraft(agentId)
  const [form, setForm] = useState<PublishForm>(() => initialPublishForm(inventory, audiences))
  const [tried, setTried] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const problems = publishFormProblems(form, inventory.nextVersion)
  const select = (next: Partial<PublishSelection>) =>
    setForm((current) => ({ ...current, selection: { ...current.selection, ...next } }))
  const allOf = (ids: readonly string[], on: boolean): ReadonlySet<string> => new Set(on ? ids : [])
  const selectableDocumentIds = inventory.documents.filter((entry) => entry.selectable).map((entry) => entry.id)
  const selectableScheduleIds = inventory.schedules.filter((entry) => entry.selectable).map((entry) => entry.id)

  const documentRows = useMemo<TravelRow[]>(() => inventory.documents.map((entry) => {
    const role = {
      example: t('listing.roleExample'),
      experience: t('listing.roleExperience'),
      knowledge: t('listing.roleKnowledge'),
      procedure: t('listing.roleProcedure'),
      template: t('listing.roleTemplate'),
    }[entry.role]
    const refusal = entry.refusal === 'private_source'
      ? t('publish.refusalPrivateSource')
      : entry.refusal === 'not_text'
        ? t('publish.refusalNotText')
        : entry.refusal === 'too_large' ? t('publish.refusalTooLarge') : null
    return {
      detail: entry.folder ? `${role} · ${entry.folder}` : role,
      id: entry.id,
      refusal: entry.selectable ? null : refusal,
      title: entry.title,
    }
  }), [inventory.documents, t])
  const memoryRows = useMemo<TravelRow[]>(() => inventory.memories.map((entry) => ({
    detail: `${{
      example: t('listing.roleExample'),
      experience: t('listing.learnedLessons'),
      procedure: t('listing.roleProcedure'),
      template: t('listing.roleTemplate'),
    }[entry.kind]} · ${dates.date(entry.learnedAt)}`,
    id: entry.id,
    refusal: null,
    title: entry.text,
  })), [inventory.memories, dates, t])
  const checklistRows = useMemo<TravelRow[]>(() => inventory.checklists.map((entry) => ({
    detail: t('publish.steps', { count: entry.steps }),
    id: entry.id,
    refusal: null,
    title: entry.name,
  })), [inventory.checklists, t])
  const scheduleRows = useMemo<TravelRow[]>(() => inventory.schedules.map((entry) => ({
    // In words, as the agent's own Triggers tab says it — never the expression.
    detail: entry.intervalMinutes !== null
      ? t('publish.everyMinutes', { count: entry.intervalMinutes })
      : entry.cron ? describeRepeatingSchedule(entry.cron) : null,
    id: entry.id,
    refusal: entry.selectable ? null : t('publish.refusalBoundHere'),
    title: entry.name,
  })), [inventory.schedules, t])

  const audienceOptions: { value: AgentStoreAudience; label: string; description: string; disabled?: boolean }[] = [
    {
      description: t('publish.audienceTeamHelp', { team: inventory.teamName }),
      label: t('publish.audienceTeam'),
      value: 'team', disabled: !audiences.includes('team'),
    },
    {
      description: t('publish.audienceOrganizationHelp', { organization: inventory.organizationName }),
      label: t('publish.audienceOrganization'),
      value: 'organization', disabled: !audiences.includes('organization'),
    },
    {
      // A control this person may not use stays on screen, and says who can.
      description: audiences.includes('global')
        ? t('publish.audienceGlobalHelp')
        : t('publish.audienceGlobalRefused', { organization: inventory.organizationName }),
      disabled: !audiences.includes('global'),
      label: t('publish.audienceGlobal'),
      value: 'global',
    },
  ]

  const counts = sharingCounts(form.selection)
  const sharing = [
    t('publish.sharingInstructions'),
    counts.documents > 0 ? t('publish.sharingDocuments', { count: counts.documents }) : null,
    counts.learned > 0 ? t('publish.sharingLearned', { count: counts.learned }) : null,
    counts.checklists > 0 ? t('publish.sharingChecklists', { count: counts.checklists }) : null,
    counts.schedules > 0 ? t('publish.sharingSchedules', { count: counts.schedules }) : null,
  ].filter(Boolean).join(', ')
  const staying = [
    inventory.staying.memories > 0 ? t('publish.stayingMemories', { count: inventory.staying.memories }) : null,
    inventory.staying.privateDocuments > 0
      ? t('publish.stayingPrivate', { count: inventory.staying.privateDocuments })
      : null,
    inventory.staying.files > 0 ? t('publish.stayingFiles', { count: inventory.staying.files }) : null,
    t('publish.stayingAlways'),
  ].filter(Boolean).join(', ')

  const prepare = (listing = form.listing) => {
    const next = { ...form, listing }
    setForm(next)
    setTried(true)
    if (createDraft.isPending || !audiences.includes(next.audience)
      || publishFormProblems(next, inventory.nextVersion).length) return
    setError(null)
    createDraft.mutate(publishDraftBody(next), {
      onError: (cause) => setError(agentStoreErrorMessage(cause, t, t('publish.prepareError'))),
    })
  }
  return {
    t, createDraft, form, setForm, tried, error, problems, select, allOf, selectableDocumentIds,
    selectableScheduleIds, documentRows, memoryRows, checklistRows, scheduleRows, audienceOptions,
    sharing, staying, prepare,
  }
}
