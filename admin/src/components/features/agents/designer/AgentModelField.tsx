import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { AgentModelOption } from '../../../../lib/api-client'
import type { ModelTier } from '../../../../facades/inference-models/model-tiers'
import type { OfferedModelProfile } from '../../../../facades/inference-profiles/hooks'
import { FieldLabel } from '../../../primitives/FieldLabel'
import { findTier, tierDescription } from '../../model-tiers/tier-copy'
import { ModelCombobox } from './ModelCombobox'
import { findProfile } from './model-picker-rows'
import { ModelUnavailableNotice } from './ModelUnavailableNotice'
import { LocalModelNotice } from '../../local-inference/LocalModelNotice'
import { LocalModelContextField } from '../../local-inference/LocalModelContextField'
import { Notice } from '../../../primitives/Notice'
import { modelOptionUsesExecutor } from './model-options'
import { fieldErrorAria, renderFieldError } from '../../../shared/FormFieldError'

type AgentModelFieldProps = {
  disabled: boolean
  /** Distinct from the capability group anchor when both controls coexist. */
  id?: string
  agentId?: string
  error?: string
  loading: boolean
  model: string
  /** The stored local model's binding no longer verifies; the person chooses it again. */
  needsReselect?: boolean
  onSelect: (option: AgentModelOption) => void
  options: AgentModelOption[]
  /** The organisation's offered purpose profiles, listed in their own section. */
  profiles?: readonly OfferedModelProfile[] | null
  provider: string
  selected: AgentModelOption | null
  streaming: boolean
  /** A team agent, which teammates can use on its owner's computer once that is shared. */
  teamAgent?: boolean
  /** The organisation's simple choices in force; null or omitted lists every model. */
  tiers?: readonly ModelTier[] | null
}

/**
 * What the selection is, under the field. A choice says what it is for and,
 * in small type, the model it runs on — the one fact simple mode must never
 * hide from somebody who wants it. Anything else keeps the catalogue's own
 * description.
 */
const SelectionDetail = ({ profiles, selected, tiers }: {
  profiles: readonly OfferedModelProfile[] | null
  selected: AgentModelOption
  tiers: readonly ModelTier[] | null
}) => {
  const { t } = useTranslation('agents')
  const { t: tiersT } = useTranslation('modelTiers')
  if (selected.source === 'personal_plan') return null
  const tier = tiers ? findTier(tiers, selected) : null
  const profile = tier ? null : findProfile(profiles, selected)
  if (profile) {
    return (
      <div className="grid gap-0.5">
        {profile.guidance ? <p className="text-xs text-[color:var(--tx2)]">{profile.guidance}</p> : null}
        <p className="text-[10px] leading-4 text-[color:var(--tx3)]">
          {tiersT('runsOn', { model: selected.displayName, provider: selected.providerDisplayName })}
        </p>
      </div>
    )
  }
  if (selected.source === 'subscription') {
    return <p className="text-xs text-[color:var(--tx3)]">
      {[selected.model, selected.description].filter(Boolean).join(' · ')}
    </p>
  }
  if (!tier) {
    return (
      <p className="text-xs text-[color:var(--tx3)]">
        {selected.description ?? t('designer.runsThrough', { provider: selected.providerDisplayName })}
      </p>
    )
  }
  return (
    <div className="grid gap-0.5">
      <p className="text-xs text-[color:var(--tx2)]">{tierDescription(tier.level, tiersT)}</p>
      <p className="text-[10px] leading-4 text-[color:var(--tx3)]">
        {tiersT('runsOn', { model: selected.displayName, provider: selected.providerDisplayName })}
      </p>
    </div>
  )
}

/** The one model chooser used by the Model section for every agent surface. */
export const AgentModelField = ({
  disabled, error, id = 'agent-model', loading, model, needsReselect = false, onSelect, options, profiles = null,
  provider, selected, streaming, teamAgent = false, tiers = null,
}: AgentModelFieldProps) => {
  const { t } = useTranslation('agents')
  const navigate = useOpenRoute()
  const unavailable = Boolean((model || provider) && !selected)
  const personalPlan = provider === 'executor/chatgpt'
  const visibleError = personalPlan ? undefined : error
  const errorAria = fieldErrorAria(id, visibleError)
  return (
    <div className="grid gap-1.5">
      <FieldLabel htmlFor={id}>{t('designer.model')}</FieldLabel>
      <ModelCombobox
        ariaDescribedBy={errorAria['aria-describedby']}
        ariaInvalid={errorAria['aria-invalid']}
        disabled={loading || disabled}
        emptyLabel={t('designer.noModelMatches')}
        highlighted={streaming}
        id={id}
        onLinkSubscription={() => { void navigate('/settings/accounts?tab=ai') }}
        onSelect={onSelect}
        options={options}
        placeholder={loading ? t('designer.loadingModels') : t('designer.searchModels')}
        profiles={profiles}
        tiers={tiers}
        value={selected}
      />
      {unavailable ? <ModelUnavailableNotice model={model} provider={provider} /> : null}
      {selected ? <SelectionDetail profiles={profiles} selected={selected} tiers={tiers} /> : null}
      {selected && modelOptionUsesExecutor(selected)
        ? <LocalModelNotice option={selected} teamAgent={teamAgent} /> : null}
      {selected && modelOptionUsesExecutor(selected) && !disabled
        ? <LocalModelContextField onEntered={onSelect} option={selected} /> : null}
      {selected && needsReselect ? (
        <Notice data-testid="local-model-reselect" tone="warning">
          <span className="grid justify-items-start gap-2">
            <span>{t('designer.localReselect')}</span>
            <button className="admin-button admin-button-secondary" disabled={disabled}
              onClick={() => onSelect(selected)} type="button">
              {t('designer.localReselectAction')}
            </button>
          </span>
        </Notice>
      ) : null}
      {!personalPlan ? <p className="form-field-help text-xs leading-5 text-[color:var(--tx3)]">
        {t('overhaul.localIntro')}{' '}
        <Link className="underline" to="/settings/accounts?tab=ai">{t('overhaul.connectedAccounts')}</Link>
        {t('overhaul.localNoCloud')}
      </p> : null}
      {renderFieldError(id, visibleError)}
    </div>
  )
}
