import { useState } from 'react'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { ModelResidency } from '../../../../facades/inference-models/tiers'
import type { AgentModelOption } from '../../../../lib/api-client'
import { FieldLabel } from '../../../primitives/FieldLabel'
import { runsOnLine } from '../../model-tiers/tier-copy'
import { tierOfOption } from '../../model-tiers/tier-options'
import { ModelCombobox } from './ModelCombobox'
import { ModelUnavailableNotice } from './ModelUnavailableNotice'
import { OwnPlanDialog } from './OwnPlanDialog'
import { LocalModelNotice } from '../../local-inference/LocalModelNotice'
import { LocalModelContextField } from '../../local-inference/LocalModelContextField'
import { Notice } from '../../../primitives/Notice'
import {
  canEnterLocalContext, modelOptionDescription, modelOptionUsesExecutor, type ChosenModelOption,
} from './model-options'
import { fieldErrorAria, renderFieldError } from '../../../shared/FormFieldError'
import { QueryState } from '../../../shared/QueryState'
import type { AgentConfigForm } from '../page/useAgentConfigForm'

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
  onSelect: (option: ChosenModelOption) => void
  /** A person's own models and the organisation's tiers (`tierOptions`). */
  options: AgentModelOption[]
  provider: string
  /** Where the team's models run: a region is said under a chosen level, and names a missing one. */
  residency?: ModelResidency | null
  selected: AgentModelOption | null
  streaming: boolean
  /** A team agent, which teammates can use on its owner's computer once that is shared. */
  teamAgent: boolean
  unconfirmed?: boolean
  /** Personal choices can still be used while this independent read is retried. */
  unreadLevels?: AgentConfigForm['unreadLevels']
}

/**
 * What the selection is, under the field. A tier says what it is for and, in
 * small type, the model it runs on — the one fact a tier must never hide from
 * somebody who wants it. Anything else keeps the catalogue's own description.
 */
const SelectionDetail = ({ residency, selected }: { residency: ModelResidency | null; selected: AgentModelOption }) => {
  const { t } = useTranslation('agents')
  const { t: tiersT } = useTranslation('modelTiers')
  if (selected.source === 'personal_plan') return null
  if (tierOfOption(selected)) {
    return (
      <div className="grid gap-0.5">
        <p className="text-xs text-[color:var(--tx2)]">{selected.description}</p>
        <p className="text-[10px] leading-4 text-[color:var(--tx3)]">
          {runsOnLine(selected.providerDisplayName, residency, tiersT)}
        </p>
      </div>
    )
  }
  if (selected.source === 'subscription') {
    return <p className="text-xs text-[color:var(--tx3)]">
      {[selected.model, selected.description].filter(Boolean).join(' · ')}
    </p>
  }
  return (
    <p className="text-xs text-[color:var(--tx3)]">
      {modelOptionDescription(selected) ?? t('designer.runsThrough', { provider: selected.providerDisplayName })}
    </p>
  )
}

/** The one model chooser used by the Model section for every agent surface. */
export const AgentModelField = ({
  agentId, disabled, error, id = 'agent-model', loading, model, needsReselect = false, onSelect, options,
  provider, residency = null, selected, streaming, teamAgent, unconfirmed, unreadLevels,
}: AgentModelFieldProps) => {
  const { t } = useTranslation('agents')
  const { t: pageT } = useTranslation('agentPage')
  const navigate = useOpenRoute()
  const [lending, setLending] = useState<AgentModelOption | null>(null)
  const unavailable = Boolean((model || provider) && !selected && !unconfirmed)
  const personalPlan = provider === 'executor/chatgpt'
  const visibleError = personalPlan ? undefined : error
  const errorAria = fieldErrorAria(id, visibleError)
  // Every way of choosing passes here, so a team agent never gets a person's own plan without their yes.
  const choose = (option: ChosenModelOption) => {
    if (teamAgent && option.ownCodex) setLending(option)
    else onSelect(option)
  }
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
        onSelect={choose}
        options={options}
        placeholder={loading ? t('designer.loadingModels') : t('designer.searchModels')}
        value={selected}
      />
      <OwnPlanDialog option={lending} onCancel={() => setLending(null)}
        onConfirm={(option) => { setLending(null); onSelect({ ...option, ownPlanForTeam: true }) }} />
      {unreadLevels ? (
        <QueryState className="py-2" query={unreadLevels}
          errorLabel={pageT('errors.levelsLoadFailed')} loadingLabel={t('designer.loadingModels')}>
          {() => null}
        </QueryState>
      ) : null}
      {unavailable ? <ModelUnavailableNotice model={model} provider={provider} residency={residency} /> : null}
      {selected ? <SelectionDetail residency={residency} selected={selected} /> : null}
      {selected && modelOptionUsesExecutor(selected)
        ? <LocalModelNotice option={selected} teamAgent={teamAgent} /> : null}
      {selected && canEnterLocalContext(selected) && !disabled && !selected.selectionDisabled ? (
        <LocalModelContextField
          key={JSON.stringify([agentId, selected.localInferenceHostId, selected.model, selected.localManifestDigest])}
          onEntered={option => choose({ ...option, contextEntered: true })}
          option={selected}
        />
      ) : null}
      {selected && needsReselect ? (
        <Notice data-testid="local-model-reselect" tone="warning">
          <span className="grid justify-items-start gap-2">
            <span>{t('designer.localReselect')}</span>
            <button className="admin-button admin-button-secondary" disabled={disabled}
              onClick={() => choose(selected)} type="button">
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
