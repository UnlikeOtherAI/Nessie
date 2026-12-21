import type { AgentStoreAudience, AgentStoreInventory } from '@nessie/schemas'
import { Checkbox } from '../../../primitives/Checkbox'
import { Switch } from '../../../primitives/Switch'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { FormError } from '../../../shared/FormActions'
import { PageBody } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { toggled } from '../install-view'
import { PublishListingFields } from './PublishListingFields'
import { PublishFixedGroup, PublishTravelGroup } from './PublishTravelGroup'
import { usePublishChoices } from './usePublishChoices'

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
  const {
    t, createDraft, form, setForm, tried, error, problems, select, allOf, selectableDocumentIds,
    selectableScheduleIds, documentRows, memoryRows, checklistRows, scheduleRows, audienceOptions,
    sharing, staying, prepare,
  } = usePublishChoices(agentId, audiences, inventory)
  const actions: PageHeaderAction[] = [{
    disabled: createDraft.isPending,
    id: 'publish-prepare',
    label: createDraft.isPending ? t('publish.preparing') : t('publish.prepare'),
    onSelect: () => prepare(),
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
