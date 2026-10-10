import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { AgentModelOption } from '../../../../lib/api-client'
import type { ModelTier } from '../../../../facades/inference-models/model-tiers'
import { FieldLabel } from '../../../primitives/FieldLabel'
import { findTier, tierDescription } from '../../model-tiers/tier-copy'
import { ModelCombobox } from './ModelCombobox'
import { ModelUnavailableNotice } from './ModelUnavailableNotice'
import { LocalModelBindingApproval } from '../../local-inference/LocalModelBindingApproval'

type AgentModelFieldProps = {
  disabled: boolean
  agentId?: string
  error?: string
  loading: boolean
  model: string
  onSelect: (option: AgentModelOption) => void
  onLocalBindingChange: (bindingId: string | null) => void
  options: AgentModelOption[]
  provider: string
  selected: AgentModelOption | null
  streaming: boolean
  /** The organisation's simple choices in force; null or omitted lists every model. */
  tiers?: readonly ModelTier[] | null
}

/**
 * What the selection is, under the field. A choice says what it is for and,
 * in small type, the model it runs on — the one fact simple mode must never
 * hide from somebody who wants it. Anything else keeps the catalogue's own
 * description.
 */
const SelectionDetail = ({ selected, tiers }: { selected: AgentModelOption; tiers: readonly ModelTier[] | null }) => {
  const { t } = useTranslation('agents')
  const { t: tiersT } = useTranslation('modelTiers')
  const tier = tiers ? findTier(tiers, selected) : null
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
  agentId, disabled, error, loading, model, onLocalBindingChange, onSelect, options, provider, selected, streaming,
  tiers = null,
}: AgentModelFieldProps) => {
  const { t } = useTranslation('agents')
  const unavailable = Boolean((model || provider) && !selected)
  return (
    <div className="grid gap-1.5">
      <FieldLabel htmlFor="agent-model">{t('designer.model')}</FieldLabel>
      <ModelCombobox
        disabled={loading || disabled}
        emptyLabel={t('designer.noModelMatches')}
        highlighted={streaming}
        id="agent-model"
        onLinkSubscription={() => { window.open('/settings/accounts?tab=ai', '_blank', 'noopener,noreferrer') }}
        onSelect={onSelect}
        options={options}
        placeholder={loading ? t('designer.loadingModels') : t('designer.searchModels')}
        tiers={tiers}
        value={selected}
      />
      {unavailable ? <ModelUnavailableNotice model={model} /> : null}
      {selected ? <SelectionDetail selected={selected} tiers={tiers} /> : null}
      {selected?.source === 'local' ? (
        <LocalModelBindingApproval
          agentId={agentId}
          disabled={disabled}
          key={`${selected.localInferenceHostId ?? 'none'}:${selected.localManifestDigest ?? 'none'}`}
          onBindingChange={onLocalBindingChange}
          option={selected}
        />
      ) : null}
      <p className="form-field-help text-xs leading-5 text-[color:var(--tx3)]">
        {t('overhaul.localIntro')}{' '}
        <Link className="underline" to="/settings/accounts?tab=ai">{t('overhaul.connectedAccounts')}</Link>
        {t('overhaul.localNoCloud')}
      </p>
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}
