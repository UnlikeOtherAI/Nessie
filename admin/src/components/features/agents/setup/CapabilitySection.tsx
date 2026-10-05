import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useCurrentOrganization } from '../../../../facades/organization/hooks'
import type { AgentModelOption } from '../../../../lib/api-client'
import { Notice } from '../../../primitives/Notice'
import { useIsSuperAdmin } from '../../../shared/SuperAdminGate'
import { AgentModelField } from '../designer/AgentModelField'
import type { AgentConfigForm } from '../page/useAgentConfigForm'
import { CapabilityChoice } from './CapabilityChoice'

type CapabilitySectionProps = {
  /** The agent being edited; absent while creating one. */
  agentId?: string
  form: AgentConfigForm
  onOpenAdvanced: () => void
  suggested?: Pick<AgentModelOption, 'model' | 'provider'> | null
}

const linkClass = 'text-[color:var(--lnk)] hover:underline'

/** Where levels are set, said to whoever can set them. */
const LevelsDoorway = () => {
  const { t } = useTranslation('agentSetup')
  const isSuperAdmin = useIsSuperAdmin()
  const organization = useCurrentOrganization()
  const canManageModels = organization.data?.administration.status === 'allowed'
  if (!isSuperAdmin && !canManageModels) return null
  return (
    <p className="text-xs leading-5 text-[color:var(--tx3)]" data-testid="agent-capability-doorway">
      {t('capability.noLevels')}{' '}
      {isSuperAdmin ? (
        <Link className={linkClass} to="/admin/advanced/model-levels">{t('capability.setDefaults')}</Link>
      ) : (
        <Link className={linkClass} to="/admin/models">{t('capability.setInModels')}</Link>
      )}
    </p>
  )
}

/**
 * The body of "How capable should it be?" in every state Simple setup can be
 * in: the level cards; the one sentence when levels are set but none of their
 * models may be used here; and, on a Nessie where nobody has set levels yet,
 * the ordinary model field — a question with no answers is worse than the
 * control it stands in for.
 */
export const CapabilitySection = ({ agentId, form, onOpenAdvanced, suggested = null }: CapabilitySectionProps) => {
  const { t } = useTranslation('agentSetup')
  const { t: tiersT } = useTranslation('modelTiers')
  const modelError = form.modelOptionsError
    ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{form.modelOptionsError}</p>
    : null

  if (form.modelsLoading || !form.modelLadderSettled) {
    return <p className="text-sm text-[color:var(--tx3)]" role="status">{t('capability.loading')}</p>
  }

  if (!form.hasModelLadder) {
    return (
      <div className="grid gap-3">
        <AgentModelField
          agentId={agentId}
          disabled={false}
          error={form.modelOptionsError}
          loading={form.modelsLoading}
          model={form.state.model}
          onLocalBindingChange={form.setLocalBindingId}
          onSelect={form.onModelSelect}
          options={form.modelOptions}
          provider={form.state.provider}
          selected={form.selectedModel}
          streaming={form.state.streamingField === 'model'}
          tiers={form.modelTiers}
        />
        <LevelsDoorway />
      </div>
    )
  }

  return (
    <div className="grid gap-3">
      {form.capabilityChoices.length === 0 ? (
        <Notice size="sm" tone="warning">{tiersT('picker.noneAvailable')}</Notice>
      ) : null}
      {form.capabilityChoices.length > 0 || form.selectedModel ? (
        <CapabilityChoice
          choices={form.capabilityChoices}
          highlighted={form.state.streamingField === 'model'}
          label={t('capability.title')}
          onOpenAdvanced={onOpenAdvanced}
          onSelect={form.onModelSelect}
          referenceCredits={form.referenceCredits}
          selected={form.selectedModel}
          suggested={suggested}
        />
      ) : null}
      {modelError}
    </div>
  )
}
