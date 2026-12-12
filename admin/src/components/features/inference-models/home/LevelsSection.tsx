import {
  AGENT_MODEL_TIERS,
  MODEL_LEVEL_ACCESS,
  ModelLevelAccessSchema,
  type AgentModelTier,
  type ModelLevelAccess,
  type ModelResidency,
  type ModelResidencySettings,
  type ModelTierOffer,
} from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Notice } from '../../../primitives/Notice'
import { Select } from '../../../shared/FormControls'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import { CostMeter } from '../../model-tiers/CostMeter'
import { estimateLine } from '../../model-tiers/estimate-copy'
import { modelTierDescription, modelTierName, residencyName } from '../../model-tiers/tier-copy'
import { offerRunsOn } from '../../model-tiers/tier-options'
import { accessOf, teamAccessChoiceOf, teamAccessChoices, type AccessChange } from './level-access-model'
import type { ModelsTeam } from './models-home-model'

/**
 * Who can choose each level, per row. An organisation owner or admin sets
 * the organisation's value and, while the switch is off, the working team's
 * stricter one; a team's own owner or admin sets only the team's; anybody
 * else reads it. Null `settings` is that reader, who has the offers alone.
 */
type AccessView =
  | { kind: 'manage'; onChange: (change: AccessChange) => void; settings: ModelResidencySettings }
  | { kind: 'read'; offers: readonly (ModelTierOffer & { access: ModelLevelAccess })[] }

type LevelsSectionProps = {
  access: AccessView
  /** What each level runs on in the team's place, with what credits buy on it. */
  ladder: readonly ModelTierOffer[]
  referenceCredits: number | null
  residency: ModelResidency
  team: ModelsTeam | null
}

// Selects sit at the row's end on wide lists, below its text on narrower lists, and stack on phones.
const TRAILING = [
  '@2xl:flex-nowrap flex-wrap items-start',
  '[&>.finder-row-trailing]:basis-full [&>.finder-row-trailing]:pl-[2.25rem]',
  '[&>.finder-row-trailing]:w-full [&>.finder-row-trailing]:min-w-0',
  '@2xl:[&>.finder-row-trailing]:basis-auto @2xl:[&>.finder-row-trailing]:pl-0',
  '@2xl:[&>.finder-row-trailing]:w-auto',
].join(' ')
const ORG_WIDTH = '@2xl:w-[9.5rem]'
const TEAM_WIDTH = '@2xl:w-[12.5rem]'

const AccessSelect = ({ ariaLabel, children, column, onChange, value, width }: {
  ariaLabel: string
  children: ReactNode
  column: string
  onChange: (value: string) => void
  value: string
  width: string
}) => (
  <label className={`grid w-full min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1 ${width} @2xl:flex-none`}>
    {/* The column heads say this where the list is wide. */}
    <span aria-hidden="true" className="text-xs text-[color:var(--tx3)] @2xl:hidden">{column}</span>
    <Select aria-label={ariaLabel} onChange={(event) => onChange(event.target.value)} size="compact" value={value}>
      {children}
    </Select>
  </label>
)

/**
 * "Levels people choose from": one row per level with what it is for, what
 * credits buy on it in this team's place, the model it runs on, and who can
 * choose it for an agent.
 */
export const LevelsSection = ({ access, ladder, referenceCredits, residency, team }: LevelsSectionProps) => {
  const { i18n, t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const { t: setupT } = useTranslation('agentSetup')
  const place = residencyName(residency, tiersT)
  const accessName = (value: ModelLevelAccess) => t(`levels.access.${value === 'no_one' ? 'none' : value}`)
  const settings = access.kind === 'manage' ? access.settings : null
  const canOrganisation = settings?.canEdit.organisation ?? false
  const teamColumn = settings?.team && team ? (settings.organisation.required ? 'required' : 'select') : null
  const canTeam = teamColumn === 'select' && (settings?.canEdit.team ?? false)
  const twoColumns = settings !== null && teamColumn !== null
  const intro = team
    ? t('levels.intro', { residency: place, team: team.name })
    : t('levels.introNoTeam', { residency: place })

  const controls = (tier: AgentModelTier) => {
    if (!settings || access.kind !== 'manage') return null
    const organisation = accessOf(settings.organisation.levelAccess, tier)
    const name = modelTierName(tier, tiersT)
    return (
      <div className="flex w-full min-w-0 flex-col items-start gap-3 @md:flex-row @2xl:w-auto"
        data-testid={`models-level-access-${tier}`}>
        {canOrganisation ? (
          <AccessSelect
            ariaLabel={t('levels.access.forOrganisation', { level: name })}
            column={t('levels.access.column.organisation')}
            onChange={(value) => access.onChange({
              access: ModelLevelAccessSchema.parse(value), level: 'organisation', tier,
            })}
            value={organisation}
            width={ORG_WIDTH}
          >
            {MODEL_LEVEL_ACCESS.map((value) => <option key={value} value={value}>{accessName(value)}</option>)}
          </AccessSelect>
        ) : (
          <span className={`grid min-w-0 flex-1 gap-1 ${ORG_WIDTH} @2xl:flex-none`}>
            <span className="text-xs text-[color:var(--tx3)] @2xl:hidden">{t('levels.access.column.organisation')}</span>
            <span className="text-sm text-[color:var(--tx2)]">{accessName(organisation)}</span>
          </span>
        )}
        {teamColumn === 'select' && team && canTeam ? (
          <AccessSelect
            ariaLabel={t('levels.access.forTeam', { level: name, team: team.name })}
            column={t('levels.access.column.team', { team: team.name })}
            onChange={(value) => access.onChange({
              access: value === 'follow' ? null : ModelLevelAccessSchema.parse(value), level: 'team', tier,
            })}
            value={teamAccessChoiceOf(settings, tier)}
            width={TEAM_WIDTH}
          >
            {teamAccessChoices(organisation).map((value) => (
              <option key={value} value={value}>
                {value === 'follow' ? t('levels.access.follow') : accessName(value)}
              </option>
            ))}
          </AccessSelect>
        ) : null}
      </div>
    )
  }

  const readText = (tier: AgentModelTier): string | null => {
    if (access.kind !== 'read') return null
    const offer = access.offers.find((candidate) => candidate.tier === tier)
    return offer?.access === 'admins' ? t('levels.access.row.admins') : null
  }

  return (
    <Section description={intro} title={t('levels.title')}>
      {ladder.length === 0 ? (
        <Notice size="sm" tone="warning">{t('levels.none', { residency: place })}</Notice>
      ) : (
        <div className="@container grid gap-2">
          {twoColumns && teamColumn === 'select' ? (
            <div aria-hidden="true"
              className="hidden justify-end gap-3 px-3 text-xs font-medium text-[color:var(--tx3)] @2xl:flex">
              <span className={ORG_WIDTH}>{t('levels.access.column.organisation')}</span>
              {team ? <span className={TEAM_WIDTH}>{t('levels.access.column.team', { team: team.name })}</span> : null}
            </div>
          ) : null}
          <RowList label={t('levels.title')}>
            {AGENT_MODEL_TIERS.map((tier) => {
              const offer = ladder.find((candidate) => candidate.tier === tier)
              const offeredHere = Boolean(offer)
                && (access.kind === 'manage' || access.offers.some((candidate) => candidate.tier === tier))
              // A level this place has no model for, or nobody may choose, is said, not left out.
              if (!offer || !offeredHere) {
                return (
                  <Row
                    className="opacity-60"
                    data={{ 'data-testid': `models-level-${tier}` }}
                    key={tier}
                    leading={<CostMeter tier={tier} />}
                    title={modelTierName(tier, tiersT)}
                  >
                    <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{t('levels.access.row.none')}</span>
                  </Row>
                )
              }
              const estimate = estimateLine(offer.estimate, referenceCredits, setupT, i18n.language)
              const note = readText(tier)
              return (
                <Row
                  className={settings ? TRAILING : undefined}
                  data={{ 'data-testid': `models-level-${tier}` }}
                  key={tier}
                  leading={<CostMeter tier={tier} />}
                  title={modelTierName(tier, tiersT)}
                  trailing={controls(tier)}
                >
                  <span className="mt-0.5 block text-xs text-[color:var(--tx2)]">
                    {modelTierDescription(tier, tiersT)}
                  </span>
                  {estimate ? <span className="block text-xs text-[color:var(--tx2)]">{estimate}</span> : null}
                  <span className="block text-[10px] leading-4 text-[color:var(--tx3)]">
                    {tiersT('runsOnModel', { model: offerRunsOn(offer) })}
                  </span>
                  {note ? <span className="mt-0.5 block text-xs text-[color:var(--tx2)]">{note}</span> : null}
                </Row>
              )
            })}
          </RowList>
          {teamColumn === 'required' ? (
            <p className="text-xs text-[color:var(--tx3)]" data-testid="models-levels-required">
              {t('levels.access.required')}
            </p>
          ) : null}
          {team ? (
            <div className="grid gap-1 text-xs leading-5 text-[color:var(--tx3)]">
              {teamColumn === 'select' ? <p>{t('levels.access.teamRule', { team: team.name })}</p> : null}
              <p>{t('levels.access.adminsMeans', { team: team.name })} {t('levels.access.whatItControls')}</p>
            </div>
          ) : (
            <p className="text-xs leading-5 text-[color:var(--tx3)]">{t('levels.access.whatItControls')}</p>
          )}
        </div>
      )}
    </Section>
  )
}
