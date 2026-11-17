import { Skeleton } from '../../../primitives/Skeleton'
import { AGENT_MODEL_TIERS } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon, type IconName } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Switch } from '../../../primitives/Switch'
import { AdministratorContact } from '../../../shared/AdministratorContact'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { HelpRailLayout, useHelpRail } from '../../../shared/HelpRail'
import { PageArrival } from '../../../shared/PageArrival'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { SwitchRow } from '../../../shared/SwitchRow'
import { CostMeter } from '../../model-tiers/CostMeter'
import { estimateLine } from '../../model-tiers/estimate-copy'
import {
  modelTierDescription, modelTierName, residencyDescription, residencyName,
} from '../../model-tiers/tier-copy'
import { offerRunsOn } from '../../model-tiers/tier-options'
import { ModelsHelpRail } from './ModelsHelpRail'
import { ModelsTabs } from './ModelsTabs'
import {
  ownComputersSentence,
  residencyChoiceOf,
  residencyOptions,
  teamHasResidencyChoice,
  teamOwnComputersSentence,
  type LevelsPolicy,
  type ModelsHomeData,
  type ModelsLevel,
  type ResidencyChoice,
} from './models-home-model'

export type ModelsHomeProps = {
  data: ModelsHomeData
  /** Open or closed to start; absent, the page's remembered choice, else open on a wide screen. */
  initialHelpOpen?: boolean
  /** What the last action said — a save, a refusal — above the sections. */
  notice?: ReactNode
  onRetryPolicy?: (level: ModelsLevel) => void
  onOwnComputersChange: (level: ModelsLevel, enabled: boolean) => void
  /** The organisation's: teams may not set their own. */
  onOwnComputersLockChange: (locked: boolean) => void
  /** A press on one of the residencies; the caller asks first, then saves. */
  onResidencyChange: (level: ModelsLevel, choice: ResidencyChoice) => void
  /** The organisation's: teams may not choose their own. */
  onResidencyLockChange: (locked: boolean) => void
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
const LevelsInForce = ({ levels }: { levels: Extract<LevelsPolicy, { state: 'ready' }> }) => {
  const { i18n, t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const { t: setupT } = useTranslation('agentSetup')
  const { offers } = levels
  return (
    <Section
      description={t('levels.intro', { residency: residencyName(levels.residency, tiersT) })}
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
            const estimate = estimateLine(offer.estimate, levels.referenceCredits, setupT, i18n.language)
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
 * Admin › AI models: one screen for everybody. An organisation owner or admin
 * decides where the organisation's models may run and, under it, whether the
 * team they are working in runs somewhere narrower — both on this page, with
 * no switch between them; another team's is reached by switching team.
 * Anybody else reads what applies to their team and whom to ask. The models
 * themselves are the instance operator's, shown as the levels people choose
 * from; AI on people's own computers keeps its switches. The help rail
 * explains the rest and never repeats the page.
 */
export const ModelsHome = ({
  data,
  initialHelpOpen,
  notice,
  onOwnComputersChange,
  onRetryPolicy,
  onOwnComputersLockChange,
  onResidencyChange,
  onResidencyLockChange,
}: ModelsHomeProps) => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const { t: commonT } = useTranslation('common')
  const { t: pagesT } = useTranslation('operations')
  const help = useHelpRail('admin-models', initialHelpOpen)
  const { canManage, levels, organisation, ownComputers, team, teamResidency } = data
  const retryPolicy = (level: ModelsLevel) => onRetryPolicy && (
    <button className="admin-button admin-button-secondary" onClick={() => onRetryPolicy(level)} type="button">
      {commonT('retry')}
    </button>
  )
  const teamPolicy = ownComputers.organisation.standing === 'allowed' && !ownComputers.organisation.lockedForTeams
    ? ownComputers.team : null
  const teamSettings = teamResidency?.state === 'ready' && teamHasResidencyChoice(teamResidency.settings)
    ? teamResidency.settings : null
  const subtitle = !team
    ? t('intro.organisation')
    : t(canManage ? 'intro.manager' : 'intro.reader', { team: team.name })

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)}
      open={help.open} rail={<ModelsHelpRail onClose={() => help.setOpen(false)} />} wide={help.wide}
    >
      <ScreenHeader subtitle={subtitle} title={pagesT('adminPages.models')} />
      <div className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto px-0 py-5">
        <PageArrival>
          <div className="admin-content-page-stack grid min-w-0 grid-cols-1 content-start gap-6">
            <ModelsTabs />
            {canManage ? null : (
              <AdministratorContact names={data.contacts} what={pagesT('adminPages.modelsRefusal')} />
            )}
            {notice}

            {organisation ? (
              <Section description={t('residency.intro.organisation')} title={t('residency.title')}>
                {organisation.state === 'loading' ? (
                  <Skeleton label={t('rows.loading')} variant="list" />
                ) : organisation.state === 'failed' ? (
                  <Notice role="alert" size="sm" tone="danger">{organisation.message}</Notice>
                ) : (
                  <>
                    <div data-testid="models-residency">
                      <ChoiceGroup
                        label={t('residency.title')}
                        labelHidden
                        onChange={(choice) => onResidencyChange('organisation', choice)}
                        options={residencyOptions(organisation.settings, t, tiersT)}
                        value={residencyChoiceOf(organisation.settings)}
                        variant="card"
                      />
                      {/* The highlighted card is what applies; an organisation that never chose is told so. */}
                      {organisation.settings.own.value === null ? (
                        <p className="mt-2 text-xs text-[color:var(--tx3)]" data-testid="models-residency-not-chosen">
                          {t('residency.notChosen', { residency: residencyName(organisation.settings.effective, tiersT) })}
                        </p>
                      ) : null}
                    </div>
                    <SwitchRow
                      checked={organisation.settings.own.locked}
                      description={t('residency.lockDetail')}
                      label={t('residency.lock')}
                      onChange={onResidencyLockChange}
                    />
                  </>
                )}
              </Section>
            ) : levels?.state === 'ready' && team ? (
              // Somebody who does not choose reads what applies to their team.
              <Section title={t('residency.title')}>
                <p className="text-sm text-[color:var(--tx2)]" data-testid="models-residency-in-force">
                  {t('residency.inForce', { residency: residencyName(levels.residency, tiersT), team: team.name })}
                  {' '}
                  {residencyDescription(levels.residency, tiersT)}
                </p>
              </Section>
            ) : null}

            {/* The team's own choice is a section only when it has one: a team that must follow says nothing. */}
            {team && teamSettings ? (
              <Section
                description={t('residency.intro.team', { team: team.name })}
                title={t('residency.teamTitle', { team: team.name })}
              >
                <div data-testid="models-team-residency">
                  <ChoiceGroup
                    label={t('residency.teamTitle', { team: team.name })}
                    labelHidden
                    onChange={(choice) => onResidencyChange('team', choice)}
                    options={residencyOptions(teamSettings, t, tiersT)}
                    value={residencyChoiceOf(teamSettings)}
                    variant="card"
                  />
                </div>
              </Section>
            ) : null}

            {levels === null ? null : levels.state === 'ready' ? (
              <LevelsInForce levels={levels} />
            ) : levels.state === 'failed' ? (
              <Notice role="alert" size="sm" tone="danger">{levels.message}</Notice>
            ) : (
              <Skeleton label={t('rows.loading')} variant="list" />
            )}

            {/* Set once, revisited rarely: each row says where it stands and carries its own switch.
                Somebody who neither sees nor sets the policy is not shown a row about it. */}
            {canManage ? (
              <RowList label={t('rows.label')}>
                <Row
                  leading={<RowIcon name="computer" />}
                  title={t('rows.ownComputers.title')}
                  trailing={ownComputers.organisation.standing === 'allowed' ? (
                    <Switch
                      checked={ownComputers.organisation.enabled}
                      disabled={!ownComputers.organisation.canEdit}
                      label={t(ownComputers.organisation.enabled ? 'rows.ownComputers.turnOff' : 'rows.ownComputers.turnOn')}
                      onChange={(enabled) => onOwnComputersChange('organisation', enabled)}
                    />
                  ) : ownComputers.organisation.standing === 'unavailable' ? retryPolicy('organisation') : null}
                >
                  <RowSentence>{ownComputersSentence(ownComputers.organisation, t)}</RowSentence>
                </Row>
                {/* Its own row, so the switches line up at the list's edge. */}
                {ownComputers.organisation.standing === 'allowed' ? (
                  <Row
                    title={t('rows.ownComputers.lock')}
                    trailing={(
                      <Switch
                        checked={ownComputers.organisation.lockedForTeams}
                        disabled={!ownComputers.organisation.canEdit}
                        label={t('rows.ownComputers.lock')}
                        onChange={onOwnComputersLockChange}
                      />
                    )}
                  />
                ) : null}
                {/* A team that may answer for itself; under the lock it has no answer of its own to show. */}
                {team && teamPolicy && (teamPolicy.standing !== 'allowed' || teamPolicy.canEdit) ? (
                  <Row
                    data={{ 'data-testid': 'models-team-own-computers' }}
                    title={t('rows.ownComputers.teamTitle', { team: team.name })}
                    trailing={teamPolicy.standing === 'allowed' ? (
                      <Switch
                        checked={teamPolicy.enabled}
                        label={t(
                          teamPolicy.enabled ? 'rows.ownComputers.teamTurnOff' : 'rows.ownComputers.teamTurnOn',
                          { team: team.name },
                        )}
                        onChange={(enabled) => onOwnComputersChange('team', enabled)}
                      />
                    ) : teamPolicy.standing === 'unavailable' ? retryPolicy('team') : null}
                  >
                    <RowSentence>{teamOwnComputersSentence(teamPolicy, team, t)}</RowSentence>
                  </Row>
                ) : null}
              </RowList>
            ) : null}
          </div>
        </PageArrival>
      </div>
    </HelpRailLayout>
  )
}
