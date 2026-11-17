import { MODEL_RESIDENCIES, type ModelResidency, type ModelResidencySettings } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { ChoiceGroup, type ChoiceOption } from '../../../shared/ChoiceGroup'
import { Section } from '../../../shared/PageBody'
import { SwitchRow } from '../../../shared/SwitchRow'
import { residencyDescription, residencyName, residencyPriceTag } from '../../model-tiers/tier-copy'
import {
  decidedBySentence,
  inForceSentence,
  placeAvailable,
  placeDescription,
  regionPercent,
  requireDetail,
  surchargeOf,
  teamChoiceOf,
  type ModelsTeam,
  type PlaceChoice,
} from './models-home-model'

/** "Standard price" as plain text; a surcharge as a small pill, so the tags read as one column. */
const PriceTag = ({ more, text }: { more: boolean; text: string }) => (
  <span
    className={more
      ? 'whitespace-nowrap rounded-full border border-[color:var(--warning-border)] bg-[color:var(--warning-soft)]'
        + ' px-2 py-px text-xs font-semibold text-[color:var(--warning-text)]'
      : 'whitespace-nowrap text-xs text-[color:var(--tx3)]'}
    data-testid="models-price-tag"
  >
    {text}
  </span>
)

/** The three places as cards: where a request is processed, the models, the price. */
const usePlaceOptions = (settings: ModelResidencySettings, superUser: boolean): ChoiceOption<ModelResidency>[] => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const surcharge = surchargeOf(settings)
  return MODEL_RESIDENCIES.map((residency) => {
    const available = placeAvailable(settings, residency)
    return {
      description: (
        <>
          {placeDescription(settings, residency, t, tiersT)}
          {!available && superUser ? (
            <>
              {' '}
              <Link className="text-[color:var(--lnk)] underline" to="/admin/advanced/models">
                {t('residency.unavailableSetUp')}
              </Link>
            </>
          ) : null}
        </>
      ),
      // A place with nothing set up cannot be chosen, except the one already in force: it stays selected.
      disabled: !available,
      label: residencyName(residency, tiersT),
      trailing: <PriceTag {...residencyPriceTag(residency, surcharge, available, tiersT)} />,
      value: residency,
    }
  })
}

type OrganisationPlaceProps = {
  onChange: (residency: ModelResidency) => void
  onRequireChange: (required: boolean) => void
  settings: ModelResidencySettings
  superUser: boolean
}

/**
 * The organisation's place, the sentence about what a region costs and who
 * gets it, and the switch that decides whether teams may choose their own.
 */
export const OrganisationPlaceSection = ({
  onChange, onRequireChange, settings, superUser,
}: OrganisationPlaceProps) => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const options = usePlaceOptions(settings, superUser)
  const { organisation } = settings
  return (
    <Section
      description={t(organisation.required ? 'residency.intro.organisationRequired' : 'residency.intro.organisation')}
      title={t('residency.title')}
    >
      <div className="grid gap-2" data-testid="models-residency">
        <ChoiceGroup
          label={t('residency.title')}
          labelHidden
          onChange={onChange}
          options={options}
          value={organisation.value}
          variant="card"
        />
        {/* The highlighted card is what applies; an organisation that never chose is told so. */}
        {organisation.chosen ? null : (
          <p className="text-xs text-[color:var(--tx3)]" data-testid="models-residency-not-chosen">
            {t('residency.notChosen')}
          </p>
        )}
        {/* Not a notice: nothing happened and nothing is wrong. It answers "why is that one dearer?". */}
        <p className="text-[13px] leading-5 text-[color:var(--tx2)]" data-testid="models-surcharge-note">
          {t('residency.surchargeNote', { percent: regionPercent(settings) })}
        </p>
      </div>
      <SwitchRow
        checked={organisation.required}
        description={requireDetail(settings, t, tiersT)}
        label={t('residency.require')}
        onChange={onRequireChange}
      />
    </Section>
  )
}

type TeamPlaceProps = {
  /** An organisation owner or admin: the read-only text names the switch above as the way to change it. */
  canManage: boolean
  onChange: (choice: PlaceChoice) => void
  settings: ModelResidencySettings
  superUser: boolean
  team: ModelsTeam
}

/**
 * The working team's place. With the switch off it follows the organisation
 * or chooses any place of its own; with it on it is read-only and says why.
 */
export const TeamPlaceSection = ({ canManage, onChange, settings, superUser, team }: TeamPlaceProps) => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const places = usePlaceOptions(settings, superUser)
  const title = t('residency.teamTitle', { team: team.name })
  const own = settings.team
  if (!own) return null
  if (settings.organisation.required || !settings.canEdit.team) {
    return (
      <Section title={title}>
        <p className="text-sm text-[color:var(--tx2)]" data-testid="models-team-residency-required">
          {t('residency.teamRequired', {
            description: residencyDescription(own.effective, tiersT),
            residency: residencyName(own.effective, tiersT),
            team: team.name,
          })}
          {' '}
          {settings.organisation.required
            ? t(canManage ? 'residency.teamRequiredBy' : 'residency.decidedBy.required')
            : decidedBySentence(own.source, team, t)}
        </p>
      </Section>
    )
  }
  const organisation = residencyName(settings.organisation.value, tiersT)
  const follow: ChoiceOption<PlaceChoice> = {
    description: t('residency.follow.description', { team: team.name }),
    label: t('residency.follow.name', { residency: organisation }),
    value: 'follow',
  }
  return (
    <Section description={t('residency.intro.team', { team: team.name })} title={title}>
      <div data-testid="models-team-residency">
        <ChoiceGroup
          label={title}
          labelHidden
          onChange={onChange}
          options={[follow, ...places]}
          value={teamChoiceOf(settings)}
          variant="card"
        />
      </div>
    </Section>
  )
}

type ReaderPlaceProps = {
  percent: number
  residency: ModelResidency
  source: Parameters<typeof decidedBySentence>[0]
  team: ModelsTeam
}

/** Somebody who changes nothing here reads where their team runs, what it costs and who decided. */
export const ReaderPlaceSection = ({ percent, residency, source, team }: ReaderPlaceProps) => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  return (
    <Section title={t('residency.title')}>
      <p className="text-sm text-[color:var(--tx2)]" data-testid="models-residency-in-force">
        {inForceSentence(residency, percent, team, t, tiersT)}
        {' '}
        {decidedBySentence(source, team, t)}
      </p>
    </Section>
  )
}
