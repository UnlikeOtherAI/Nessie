import type { AgentStoreAudience, AgentStoreInventory } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreateAgentStoreDraft } from '../../../../facades/agent-store/publish-hooks'
import { describeRepeatingSchedule } from '../../../../lib/schedule-words'
import { Checkbox } from '../../../primitives/Checkbox'
import { Switch } from '../../../primitives/Switch'
import { ChoiceGroup, type ChoiceOption } from '../../../shared/ChoiceGroup'
import { FormError } from '../../../shared/FormActions'
import { PageBody } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { agentStoreErrorMessage } from '../agent-store-errors'
import { useStoreDates } from '../agent-store-dates'
import { toggled } from '../install-view'
import { PublishListingFields } from './PublishListingFields'
import { PublishFixedGroup, PublishTravelGroup, type TravelRow } from './PublishTravelGroup'
import {
  initialPublishForm,
  publishDraftBody,
  publishFormProblems,
  sharingCounts,
  type PublishForm,
  type PublishSelection,
} from './publish-view'

type PublishChooseStepProps = {
  agentId: string
  agentName: string
  /** The audiences this person may publish this agent to. */
  audiences: readonly AgentStoreAudience[]
  inventory: AgentStoreInventory
  onBack: () => void
}

const HEADING = 'mb-3 text-sm font-semibold text-[color:var(--tx)]'

/**
 * Step 1 — the listing's own words, who can add it, and what travels. Nothing
 * leaves here: pressing "Prepare for publishing" makes a private copy that the
 * next step reads, corrects and only then publishes.
 */
export const PublishChooseStep = ({ agentId, agentName, audiences, inventory, onBack }: PublishChooseStepProps) => {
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
    // In words, as the agent's own Schedule tab says it — never the expression.
    detail: entry.intervalMinutes !== null
      ? t('publish.everyMinutes', { count: entry.intervalMinutes })
      : entry.cron ? describeRepeatingSchedule(entry.cron) : null,
    id: entry.id,
    refusal: entry.selectable ? null : t('publish.refusalBoundHere'),
    title: entry.name,
  })), [inventory.schedules, t])

  const audienceOptions: ChoiceOption<AgentStoreAudience>[] = [
    {
      description: t('publish.audienceTeamHelp', { team: inventory.teamName }),
      label: t('publish.audienceTeam'),
      value: 'team',
    },
    {
      description: t('publish.audienceOrganizationHelp', { organization: inventory.organizationName }),
      label: t('publish.audienceOrganization'),
      value: 'organization',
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

  const prepare = () => {
    setTried(true)
    if (problems.length > 0) return
    setError(null)
    createDraft.mutate(publishDraftBody(form), {
      onError: (cause) => setError(agentStoreErrorMessage(cause, t, t('publish.prepareError'))),
    })
  }
  const actions: PageHeaderAction[] = [{
    disabled: createDraft.isPending,
    id: 'publish-prepare',
    label: createDraft.isPending ? t('publish.preparing') : t('publish.prepare'),
    onSelect: prepare,
    primary: true,
    priority: 100,
  }]

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="publish-step-choose">
      <ScreenHeader
        actions={actions}
        backLabel={t('publish.back')}
        flowOwnsBack
        onBack={onBack}
        subtitle={t('publish.step1')}
        title={t('publish.title', { name: agentName })}
      />
      <PageBody>
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="grid content-start gap-6">
            <section>
              <h2 className={HEADING}>{t('publish.listingHeading')}</h2>
              <PublishListingFields
                changeNoteRequired={inventory.nextVersion >= 2}
                onChange={(listing) => setForm((current) => ({ ...current, listing }))}
                problems={tried ? problems : []}
                value={form.listing}
              />
            </section>
            <section data-testid="publish-audience">
              <ChoiceGroup
                label={t('publish.audienceHeading')}
                onChange={(audience) => setForm((current) => ({ ...current, audience }))}
                options={audienceOptions}
                value={form.audience}
                variant="card"
              />
              {form.audience === 'global' ? (
                <div className="mt-3 flex items-center justify-between gap-3" data-testid="publish-show-publisher">
                  <div className="min-w-0">
                    <p className="text-sm text-[color:var(--tx)]">
                      {t('publish.showPublisher', { organization: inventory.organizationName })}
                    </p>
                    {!form.showPublisher ? (
                      <p className="text-xs text-[color:var(--tx3)]">{t('publish.showPublisherOff')}</p>
                    ) : null}
                  </div>
                  <Switch
                    checked={form.showPublisher}
                    label={t('publish.showPublisher', { organization: inventory.organizationName })}
                    onChange={(showPublisher) => setForm((current) => ({ ...current, showPublisher }))}
                  />
                </div>
              ) : null}
            </section>
          </div>

          <section className="content-start" data-testid="publish-travels">
            <h2 className={HEADING}>{t('publish.travelsHeading')}</h2>
            <PublishFixedGroup label={t('publish.groupInstructions')} note={t('publish.alwaysIncluded')} />
            <PublishTravelGroup
              help={t('publish.knowledgeHelp')}
              label={t('publish.groupDocuments')}
              onToggle={(id, on) => select({ documentIds: toggled(form.selection.documentIds, id, on) })}
              onToggleAll={(on) => select({ documentIds: allOf(selectableDocumentIds, on) })}
              rows={documentRows}
              selected={form.selection.documentIds}
              testId="publish-group-documents"
            />
            <PublishTravelGroup
              label={t('publish.groupLearned')}
              onToggle={(id, on) => select({ memoryIds: toggled(form.selection.memoryIds, id, on) })}
              onToggleAll={(on) => select({ memoryIds: allOf(inventory.memories.map((entry) => entry.id), on) })}
              rows={memoryRows}
              selected={form.selection.memoryIds}
              testId="publish-group-learned"
            />
            <PublishTravelGroup
              label={t('publish.groupChecklists')}
              onToggle={(id, on) => select({ checklistIds: toggled(form.selection.checklistIds, id, on) })}
              onToggleAll={(on) => select({ checklistIds: allOf(inventory.checklists.map((entry) => entry.id), on) })}
              rows={checklistRows}
              selected={form.selection.checklistIds}
              testId="publish-group-checklists"
            />
            <PublishTravelGroup
              help={t('publish.schedulesHelp')}
              label={t('publish.groupSchedules')}
              onToggle={(id, on) => select({ scheduleIds: toggled(form.selection.scheduleIds, id, on) })}
              onToggleAll={(on) => select({ scheduleIds: allOf(selectableScheduleIds, on) })}
              rows={scheduleRows}
              selected={form.selection.scheduleIds}
              testId="publish-group-schedules"
            />
            <section className="border-t border-[color:var(--sep)] py-3" data-testid="publish-group-picture">
              <p className="mb-2 text-sm font-medium text-[color:var(--tx)]">{t('publish.groupPicture')}</p>
              {inventory.hasPicture ? (
                <div className="grid gap-2">
                  <Checkbox
                    checked={form.selection.picture}
                    label={t('publish.usePicture')}
                    onChange={(picture) => select({
                      picture,
                      pictureAffirmed: picture && form.selection.pictureAffirmed,
                    })}
                  />
                  {form.selection.picture ? (
                    <div className="pl-6">
                      <Checkbox
                        checked={form.selection.pictureAffirmed}
                        label={t('publish.pictureAffirm')}
                        onChange={(pictureAffirmed) => select({ pictureAffirmed })}
                      />
                      {tried && problems.includes('picture') ? (
                        <p className="mt-1 text-xs text-[color:var(--danger-text)]" role="alert">
                          {t('publish.required')}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="text-sm text-[color:var(--tx3)]">{t('publish.noPicture')}</p>
              )}
            </section>
            <div className="border-t border-[color:var(--sep)] pt-3 text-sm leading-6">
              <p className="text-[color:var(--tx)]" data-testid="publish-sharing">
                {t('publish.sharing', { list: sharing })}
              </p>
              <p className="text-[color:var(--tx3)]" data-testid="publish-staying">
                {t('publish.staying', { list: staying })}
              </p>
            </div>
          </section>
        </div>
        <FormError className="mt-4">{error}</FormError>
      </PageBody>
    </div>
  )
}
