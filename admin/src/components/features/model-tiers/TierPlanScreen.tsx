import {
  AGENT_MODEL_TIERS, isHostAllowedForResidency, MODEL_RESIDENCIES, MODEL_RESIDENCY_SURCHARGE_PERCENT,
} from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import type {
  AgentModelTier,
  ModelResidency,
  ModelTierPlan,
  ModelTierPlanSettings,
} from '../../../facades/inference-models/tiers'
import { useAutosave } from '../../../hooks/useAutosave'
import { Icon } from '../../primitives/icons'
import { Notice } from '../../primitives/Notice'
import { TabBar } from '../../primitives/TabBar'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import {
  HelpRail, HelpRailGuideLink, HelpRailLayout, HelpRailSection, HelpRailTerms, useHelpRail,
} from '../../shared/HelpRail'
import { PageBody, PageFooter, Section } from '../../shared/PageBody'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { SaveStatus } from '../../shared/SaveStatus'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { estimateLine } from './estimate-copy'
import { MODELS_GUIDE_HREF, residencyName, type Translate } from './tier-copy'
import { TierPlanCatalogue, type TierPlanCatalogueProps } from './TierPlanCatalogue'
import { modelUses, type CatalogueModel } from './tier-plan-catalogue'
import {
  assignedCounts,
  draftFromPlan,
  planDraftProblem,
  planFromDraft,
  samePair,
  samePlanDraft,
  withTier,
  type PlanDraft,
  type TierDraft,
} from './tier-plan-draft'
import { TierPlanLadder } from './TierPlanLadder'

/** The page's tabs: one per place — Anywhere, United States only, European Union only — then every model. */
export const TIER_PLAN_TABS = [...MODEL_RESIDENCIES, 'models'] as const
export type TierPlanTab = (typeof TIER_PLAN_TABS)[number]

export type TierPlanScreenProps = {
  /** The All models tab's page of rows, with its search, paging and tests; "used by" is added here. */
  catalogue: Omit<TierPlanCatalogueProps, 'models'> & {
    canNext: boolean
    canPrevious: boolean
    label: string
    models: readonly Omit<CatalogueModel, 'uses'>[]
    onPageChange: (page: number) => void
    onPageSizeChange: (pageSize: number) => void
    page: number
    pageCount: number
    pageSize: number
  }
  /** Open or closed to start; absent, the page's remembered choice, else open on a wide screen. */
  initialHelpOpen?: boolean
  onTabChange: (tab: TierPlanTab) => void
  /** Writes the whole plan; rejects with the server's refusal. */
  onSave: (plan: ModelTierPlan) => Promise<unknown>
  settings: ModelTierPlanSettings
  tab: TierPlanTab
}

const PageIcon = () => (
  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[color:var(--overlay-weak)] text-[color:var(--tx2)]">
    <Icon name="aiModels" size="md" />
  </span>
)

const PlanHelpRail = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('aiModels')
  return (
    <HelpRail id="tier-plan-help-heading" onClose={onClose}>
      <HelpRailSection title={t('help.plan.what')}>{t('help.plan.whatText')}</HelpRailSection>
      <HelpRailSection title={t('help.plan.residency')}>{t('help.plan.residencyText')}</HelpRailSection>
      <HelpRailSection title={t('help.plan.effort')}>{t('help.plan.effortText')}</HelpRailSection>
      <HelpRailSection title={t('help.plan.surcharge')}>
        {t('help.plan.surchargeText', { percent: MODEL_RESIDENCY_SURCHARGE_PERCENT.us })}
      </HelpRailSection>
      <HelpRailSection title={t('help.plan.words')}>
        <HelpRailTerms
          terms={[
            { meaning: t('help.plan.notOfferedMeaning'), term: t('plan.notOffered') },
            { meaning: t('help.plan.usedByMeaning'), term: t('catalogue.usedBy') },
            { meaning: t('help.plan.regionUnknownMeaning'), term: t('catalogue.regionUnknown') },
            { meaning: t('help.plan.testMeaning'), term: t('models.table.test') },
          ]}
        />
      </HelpRailSection>
      <HelpRailGuideLink href={MODELS_GUIDE_HREF} />
    </HelpRail>
  )
}

/**
 * What people are being shown for one tier, under its row: the estimate the
 * server worked out for the saved model at today's prices. A model or effort
 * that was just changed has no figure until it is saved; a saved one without
 * a figure says so.
 */
const tierPreview = (
  settings: ModelTierPlanSettings,
  residency: ModelResidency,
  tier: AgentModelTier,
  draft: TierDraft,
  t: Translate,
  setupT: Translate,
  language: string,
): string | null => {
  if (!draft.pair) return null
  const stored = settings.value.ladders[residency].find((assignment) => assignment.tier === tier)
  if (!stored || !samePair(stored, draft.pair) || stored.effort !== draft.effort) return t('plan.previewAfterSave')
  // A saved model the list no longer has is offered to nobody: its own row says so.
  const saved = settings.preview[residency].find((offer) => offer.tier === tier)
  if (!saved || settings.value.creditsPerUsd === null) return null
  const line = estimateLine(saved.estimate, settings.value.referenceCredits, setupT, language)
  return line ? t('plan.previewNow', { estimate: line }) : t('plan.previewNoPrice')
}

/**
 * Super users › AI models: the installation's plan. One tab per place holds
 * its six tiers — the model that answers, its Standard and Deep thinking — and
 * the last tab lists every model there is to choose from. The plan saves as
 * it changes (docs/standards/design-system.md → "Settings save as they
 * change"); every change sends the whole plan, a number once it is left. A
 * number that is not one is held with its rule shown, and sent once it holds.
 */
export const TierPlanScreen = ({
  catalogue, initialHelpOpen, onSave, onTabChange, settings, tab,
}: TierPlanScreenProps) => {
  const { i18n, t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const { t: setupT } = useTranslation('agentSetup')
  const help = useHelpRail('super-users-models', initialHelpOpen)
  const stored = draftFromPlan(settings.value)
  const [edited, setEdited] = useState<PlanDraft | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const draft = edited ?? stored
  const problem = planDraftProblem(draft)

  // Once what is stored says what the draft says, there is no draft left.
  useEffect(() => {
    setEdited((current) => current && samePlanDraft(current, draftFromPlan(settings.value)) ? null : current)
  }, [settings.value])
  const autosave = useAutosave<{ draft: PlanDraft }>(
    (patch) => onSave(planFromDraft(patch.draft)),
    (_patch, cause) => {
      setRefusal(formErrorMessage(cause, t('plan.saveFailed')))
      // Refused: the plan goes back to what the installation holds.
      setEdited(null)
    },
  )
  const { flush, saveAfterRest } = autosave
  /** The whole plan, merged into the one pending write; `now` sends it, otherwise it waits to be left. */
  const change = (next: PlanDraft, now: boolean) => {
    setEdited(next)
    setRefusal(null)
    if (!now || planDraftProblem(next) !== null) return
    saveAfterRest({ draft: next })
    flush()
  }
  // A number is sent when it is left: half-typed, it is not yet the number meant.
  const leaveNumber = () => {
    if (edited && !samePlanDraft(edited, stored)) change(edited, true)
  }

  const counts = assignedCounts(draft)
  const residency = tab === 'models' ? null : tab
  const choices = residency && settings.choices
    ? settings.choices.filter((choice) => isHostAllowedForResidency(residency, choice.provider))
    : null
  const fallback = settings.deploymentDefault
  const runsOnDefault = residency !== null && fallback !== null
    && isHostAllowedForResidency(residency, fallback.provider)

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)}
      open={help.open} rail={<PlanHelpRail onClose={() => help.setOpen(false)} />} wide={help.wide}
    >
      <ScreenHeader leading={<PageIcon />} title={t('plan.title')} />
      <PageBody>
        <div className="grid gap-3">
          <p className="max-w-3xl text-sm text-[color:var(--tx2)]">{t('plan.intro')}</p>
          <TabBar
            ariaLabel={t('plan.tabsLabel')}
            idPrefix="tier-plan"
            items={[
              ...MODEL_RESIDENCIES.map((entry) => ({
                label: residencyName(entry, tiersT),
                testId: `tier-plan-tab-${entry}`,
                value: entry as TierPlanTab,
              })),
              { label: t('catalogue.title'), testId: 'tier-plan-tab-models', value: 'models' as TierPlanTab },
            ]}
            onChange={onTabChange}
            value={tab}
          />
        </div>

        {residency ? (
          <div className="grid gap-6" data-testid={`tier-plan-${residency}`}>
            <div className="grid gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* What teams in this place are told about its price. */}
                <p className="max-w-3xl text-sm text-[color:var(--tx3)]" data-testid={`tier-plan-place-${residency}`}>
                  {t(`plan.place.${residency}`, { percent: MODEL_RESIDENCY_SURCHARGE_PERCENT[residency] })}
                </p>
                <SaveStatus error={refusal} onRetry={autosave.retry} state={autosave.state} />
              </div>
              {settings.saved ? null : <Notice size="sm" tone="neutral">{t('plan.builtIn')}</Notice>}
              {settings.choices === null ? (
                <Notice size="sm" tone="warning">
                  {[t('plan.catalogueUnavailable'), t('plan.catalogueStillWorks'), settings.catalogueError?.message]
                    .filter(Boolean).join(' ')}
                </Notice>
              ) : null}
              {counts[residency] > 0 ? null : (
                <Notice size="sm" tone={runsOnDefault ? 'neutral' : 'warning'}>
                  {runsOnDefault && fallback
                    ? t('plan.emptyRunsOnDefault', { model: fallback.model })
                    : t('plan.emptyUnavailable', { residency: residencyName(residency, tiersT) })}
                </Notice>
              )}
            </div>

            <TierPlanLadder
              choices={choices}
              idPrefix={`tier-plan-${residency}`}
              ladder={draft.ladders[residency]}
              onChange={(tier, next) => change(withTier(draft, residency, tier, next), true)}
              renderExtra={(tier) => {
                const row = draft.ladders[residency][AGENT_MODEL_TIERS.indexOf(tier)]
                const preview = row
                  ? tierPreview(settings, residency, tier, row, t, setupT, i18n.language) : null
                return preview ? (
                  <p className="text-xs leading-5 text-[color:var(--tx2)]"
                    data-testid={`tier-plan-${residency}-preview-${tier}`}>
                    {preview}
                  </p>
                ) : null
              }}
            />

            <Section description={t('plan.estimates.intro')} title={t('plan.estimates.title')}>
              <div className="grid items-start gap-5 md:grid-cols-2">
                <FormField
                  {...(problem === 'reference' ? { error: t('plan.estimates.referenceInvalid') } : {})}
                  help={t('plan.estimates.referenceHelp')}
                  label={t('plan.estimates.reference')}
                >
                  <Input
                    inputMode="numeric"
                    onBlur={leaveNumber}
                    onChange={(event) => change({ ...draft, referenceCredits: event.target.value }, false)}
                    size="compact"
                    value={draft.referenceCredits}
                  />
                </FormField>
                <FormField
                  {...(problem === 'rate' ? { error: t('plan.estimates.rateInvalid') } : {})}
                  help={t('plan.estimates.rateHelp')}
                  label={t('plan.estimates.rate')}
                >
                  <Input
                    inputMode="numeric"
                    onBlur={leaveNumber}
                    onChange={(event) => change({ ...draft, creditsPerUsd: event.target.value }, false)}
                    placeholder={t('plan.estimates.ratePlaceholder')}
                    size="compact"
                    value={draft.creditsPerUsd}
                  />
                </FormField>
              </div>
            </Section>
          </div>
        ) : (
          <TierPlanCatalogue
            {...(catalogue.error ? { error: catalogue.error } : {})}
            loading={catalogue.loading}
            models={catalogue.models.map((model) => ({ ...model, uses: modelUses(draft, model) }))}
            onQueryChange={catalogue.onQueryChange}
            onTest={catalogue.onTest}
            {...(catalogue.paymentCollectionEnabled === undefined
              ? {} : { paymentCollectionEnabled: catalogue.paymentCollectionEnabled })}
            query={catalogue.query}
            total={catalogue.total}
          />
        )}
      </PageBody>
      {residency ? null : (
        <PageFooter>
          <PaginationFooter
            canNext={catalogue.canNext}
            canPrevious={catalogue.canPrevious}
            label={catalogue.label}
            onPageChange={catalogue.onPageChange}
            onPageSizeChange={catalogue.onPageSizeChange}
            page={catalogue.page}
            pageCount={catalogue.pageCount}
            pageSize={catalogue.pageSize}
          />
        </PageFooter>
      )}
    </HelpRailLayout>
  )
}
