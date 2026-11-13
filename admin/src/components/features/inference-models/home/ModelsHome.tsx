import { LocalDictationSection } from '../../channels/LocalDictationSetup'
import { Skeleton } from '../../../primitives/Skeleton'
import { AGENT_MODEL_TIERS, type ModelResidencySettings } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon, type IconName } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Switch } from '../../../primitives/Switch'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { HelpRailLayout, useHelpRail } from '../../../shared/HelpRail'
import { PageArrival } from '../../../shared/PageArrival'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { SwitchRow } from '../../../shared/SwitchRow'
import { CostMeter } from '../../model-tiers/CostMeter'
import { estimateLine } from '../../model-tiers/estimate-copy'
import { modelTierDescription, modelTierName, residencyName } from '../../model-tiers/tier-copy'
import { offerRunsOn } from '../../model-tiers/tier-options'
import { ModelsHelpRail } from './ModelsHelpRail'
import {
  ownComputersSentence,
  residencyChoiceOf,
  residencyFixedSentence,
  residencyOptions,
  type ModelsHomeData,
  type ResidencyChoice,
} from './models-home-model'

export type ModelsHomeProps = {
  data: ModelsHomeData
  /** Open or closed to start; absent, the page's remembered choice, else open on a wide screen. */
  initialHelpOpen?: boolean
  /** What the last action said — a save, a refusal — above the sections. */
  notice?: ReactNode
  onOwnComputersChange: (enabled: boolean) => void
  onOwnComputersLockChange: (locked: boolean) => void
  /** A press on one of the residencies; the caller asks first, then saves. */
  onResidencyChange: (choice: ResidencyChoice) => void
  /** Organisation only: teams may not choose their own. */
  onResidencyLockChange: (locked: boolean) => void
  /** The Organisation pages' one scope switch, already resolved for this viewer. */
  scopeStrip: ReactNode
}

/** The thing's own mark, in the title row. */
export const PageIcon = ({ name }: { name: IconName }) => (
  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[color:var(--overlay-weak)] text-[color:var(--tx2)]">
    <Icon name={name} size="md" />
  </span>
)

const RowIcon = ({ name }: { name: IconName }) => (
  <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]">
    <Icon name={name} size="sm" />
  </span>
)

/** A row's one-line state. It wraps on a phone rather than cutting the sentence short. */
const RowSentence = ({ children }: { children: string }) => (
  <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{children}</span>
)

/**
 * The levels people choose from under the residency in force: what each is
 * for, the model it runs on and what credits buy on it. Read-only — the
 * people who run this Nessie choose the models — so an owner can see what a
 * residency gives before and after choosing it.
 */
const LevelsInForce = ({ settings }: { settings: ModelResidencySettings }) => {
  const { i18n, t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const { t: setupT } = useTranslation('agentSetup')
  const offers = settings.ladders[settings.effective]
  return (
    <Section
      description={t('levels.intro', { residency: residencyName(settings.effective, tiersT) })}
      title={t('levels.title')}
    >
      {offers.length === 0 ? (
        <Notice size="sm" tone="warning">{t('levels.none')}</Notice>
      ) : (
        <RowList label={t('levels.title')}>
          {AGENT_MODEL_TIERS.map((tier) => {
            const offer = offers.find((candidate) => candidate.tier === tier)
            // A level this place has no model for is said, not left out: nobody here can pick it.
            if (!offer) {
              return (
                <Row
                  className="opacity-60"
                  data={{ 'data-testid': `models-level-${tier}` }}
                  key={tier}
                  leading={<CostMeter tier={tier} />}
                  title={modelTierName(tier, tiersT)}
                >
                  <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{t('levels.notOffered')}</span>
                </Row>
              )
            }
            const estimate = estimateLine(offer.estimate, settings.referenceCredits, setupT, i18n.language)
            return (
              <Row
                data={{ 'data-testid': `models-level-${offer.tier}` }}
                key={offer.tier}
                leading={<CostMeter tier={offer.tier} />}
                title={modelTierName(offer.tier, tiersT)}
              >
                <span className="mt-0.5 block text-xs text-[color:var(--tx2)]">
                  {modelTierDescription(offer.tier, tiersT)}
                </span>
                {estimate ? <span className="block text-xs text-[color:var(--tx2)]">{estimate}</span> : null}
                <span className="block text-[10px] leading-4 text-[color:var(--tx3)]">
                  {tiersT('runsOnModel', { model: offerRunsOn(offer) })}
                </span>
              </Row>
            )
          })}
        </RowList>
      )}
    </Section>
  )
}

/**
 * Admin › AI models: one screen for one scope — the organisation, or the team
 * the person is working in. An owner or admin decides one thing here: where
 * the organisation's models may run. The models themselves are the instance
 * operator's, shown below as the levels people choose from; AI on people's
 * own computers keeps its one switch. The help rail explains the rest and
 * never repeats the page.
 */
export const ModelsHome = ({
  data,
  initialHelpOpen,
  notice,
  onOwnComputersChange,
  onOwnComputersLockChange,
  onResidencyChange,
  onResidencyLockChange,
  scopeStrip,
}: ModelsHomeProps) => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const { t: pagesT } = useTranslation('operations')
  const help = useHelpRail('admin-models', initialHelpOpen)
  const { ownComputers, residency, scope } = data
  const team = scope.kind === 'team'
  const settings = residency.state === 'ready' ? residency.settings : null
  const options = settings ? residencyOptions(settings, t, tiersT) : []
  const fixed = settings ? residencyFixedSentence(settings, t, tiersT) : null

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)}
      open={help.open} rail={<ModelsHelpRail onClose={() => help.setOpen(false)} scope={scope} />} wide={help.wide}
    >
      <ScreenHeader
        subtitle={team ? t('intro.team', { team: scope.teamName }) : t('intro.organisation')}
        tabs={(
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">{scopeStrip}</div>
          </div>
        )}
        title={pagesT('adminPages.models')}
      />
      <div className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto px-0 py-5">
        <PageArrival>
          <div className="admin-content-page-stack grid min-w-0 grid-cols-1 content-start gap-6">
            {notice}

            <Section
              description={team ? t('residency.intro.team', { team: scope.teamName }) : t('residency.intro.organisation')}
              title={t('residency.title')}
            >
              {residency.state === 'loading' ? (
                <Skeleton label={t('rows.loading')} variant="list" />
              ) : residency.state === 'failed' ? (
                <Notice role="alert" size="sm" tone="danger">{residency.message}</Notice>
              ) : fixed ? (
                <p className="text-sm text-[color:var(--tx2)]" data-testid="models-residency-fixed">{fixed}</p>
              ) : (
                <div data-testid="models-residency">
                  <ChoiceGroup
                    label={t('residency.title')}
                    labelHidden
                    onChange={onResidencyChange}
                    options={options}
                    value={residencyChoiceOf(residency.settings)}
                    variant="card"
                  />
                  {/* The highlighted card is what applies; an organisation that never chose is told so. */}
                  {!residency.settings.organisation && residency.settings.own.value === null ? (
                    <p className="mt-2 text-xs text-[color:var(--tx3)]" data-testid="models-residency-not-chosen">
                      {t('residency.notChosen', { residency: residencyName(residency.settings.effective, tiersT) })}
                    </p>
                  ) : null}
                </div>
              )}
              {settings && !team ? (
                <SwitchRow
                  checked={settings.own.locked}
                  description={t('residency.lockDetail')}
                  label={t('residency.lock')}
                  onChange={onResidencyLockChange}
                />
              ) : null}
            </Section>

            {settings ? <LevelsInForce settings={settings} /> : null}

            {/* Set once, revisited rarely: the row says where it stands and carries its own switch. */}
            <RowList label={t('rows.label')}>
              <Row
                className={ownComputers.standing === 'allowed' ? undefined : 'opacity-60'}
                leading={<RowIcon name="computer" />}
                title={t('rows.ownComputers.title')}
                trailing={ownComputers.standing === 'allowed' ? (
                  <Switch
                    checked={ownComputers.enabled}
                    disabled={!ownComputers.canEdit}
                    label={t(ownComputers.enabled ? 'rows.ownComputers.turnOff' : 'rows.ownComputers.turnOn')}
                    onChange={onOwnComputersChange}
                  />
                ) : null}
              >
                <RowSentence>{ownComputersSentence(ownComputers, scope, t)}</RowSentence>
              </Row>
              {/* Its own row, so the two switches line up at the list's edge. */}
              {ownComputers.standing === 'allowed' && !team ? (
                <Row
                  title={t('rows.ownComputers.lock')}
                  trailing={(
                    <Switch
                      checked={ownComputers.lockedForTeams}
                      label={t('rows.ownComputers.lock')}
                      onChange={onOwnComputersLockChange}
                    />
                  )}
                />
              ) : null}
            </RowList>
            <LocalDictationSection />
          </div>
        </PageArrival>
      </div>
    </HelpRailLayout>
  )
}
