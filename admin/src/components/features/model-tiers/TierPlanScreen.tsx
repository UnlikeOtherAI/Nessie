import {
  AGENT_MODEL_TIERS, MODEL_RESIDENCIES, MODEL_RESIDENCY_SURCHARGE_PERCENT,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import type {
  ModelTierPlan,
  ModelTierPlanSettings,
} from '../../../facades/inference-models/tiers'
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
import { MODELS_GUIDE_HREF, residencyName } from './tier-copy'
import { TierPlanCatalogue, type TierPlanCatalogueProps } from './TierPlanCatalogue'
import { modelUses, type CatalogueModel } from './tier-plan-catalogue'
import { withTier } from './tier-plan-draft'
import { tierPreview, useTierEditor, type TierPlanTab } from './useTierEditor'
import { TierPlanLadder } from './TierPlanLadder'

export { TIER_PLAN_TABS, type TierPlanTab } from './useTierEditor'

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
  const { draft, problem, autosave, change, leaveNumber, refusal, counts, residency, choices, fallback, runsOnDefault }
    = useTierEditor(settings, tab, onSave)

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
