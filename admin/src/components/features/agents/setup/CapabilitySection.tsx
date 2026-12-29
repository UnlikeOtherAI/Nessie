import { Skeleton } from '../../../primitives/Skeleton'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useCurrentOrganization } from '../../../../facades/organization/hooks'
import type { AgentModelOption } from '../../../../lib/api-client'
import { Notice } from '../../../primitives/Notice'
import { useIsSuperAdmin } from '../../../shared/SuperAdminGate'
import { residencyName } from '../../model-tiers/tier-copy'
import { AgentModelField } from '../designer/AgentModelField'
import { AgentThinkingField } from '../designer/AgentThinkingField'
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
        <Link className={linkClass} to="/admin/advanced/models">{t('capability.setDefaults')}</Link>
      ) : (
        <Link className={linkClass} to="/admin/models">{t('capability.setInModels')}</Link>
      )}
    </p>
  )
}

/**
 * What follows the level, wherever it was chosen: why a kept level is kept,
 * that only admins can choose a level here, and — while the selection is a
 * level — its Thinking.
 */
export const LevelNotes = ({ form, readOnly = false }: { form: AgentConfigForm; readOnly?: boolean }) => {
  const { t: tiersT } = useTranslation('modelTiers')
  const level = form.thinkingLevel
  return (
    <>
      {form.keptLevelNotice ? (
        <p className="text-xs leading-5 text-[color:var(--tx2)]" data-testid="agent-level-kept">{form.keptLevelNotice}</p>
      ) : null}
      {form.onlyAdminLevels ? (
        <Notice data-testid="agent-level-admins-only" size="sm" tone="info">{tiersT('levelAccess.allAdmins')}</Notice>
      ) : null}
      {level ? (
        <AgentThinkingField
          disabled={readOnly}
          level={level}
          onChange={form.edit.thinking}
          value={form.state.thinking}
        />
      ) : null}
    </>
  )
}

/**
 * Whether the section is itself the model field: settled, with no level to
 * offer. Its "More options" must not draw the field a second time beside it.
 */
export const capabilityIsModelField = (form: AgentConfigForm): boolean =>
  !form.modelsLoading && form.modelLadderSettled && form.capabilityChoices.length === 0

/**
 * The body of "How capable should it be?" in every state Simple setup can be
 * in: the tier cards; and, where there is no card to offer — this Nessie has
 * no model for where the team's models may run, which is said — the ordinary
 * model field, which still lists a person's own models. A question with no answers is worse than the control
 * it stands in for.
 */
export const CapabilitySection = ({ agentId, form, onOpenAdvanced, suggested = null }: CapabilitySectionProps) => {
  const { t } = useTranslation('agentSetup')
  const { t: tiersT } = useTranslation('modelTiers')
  const modelError = form.modelOptionsError
    ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{form.modelOptionsError}</p>
    : null

  if (form.modelsLoading || !form.modelLadderSettled) {
    return <Skeleton label={t('capability.loading')} variant="list" />
  }

  if (form.capabilityChoices.length === 0) {
    return (
      <div className="grid gap-3">
        {form.noTierOffered ? (
          <Notice size="sm" tone="warning">
            {form.tierResidency
              ? tiersT('picker.noneAvailableIn', { residency: residencyName(form.tierResidency, tiersT) })
              : tiersT('picker.noneAvailable')}
          </Notice>
        ) : null}
        <AgentModelField
          agentId={agentId}
          disabled={false}
          error={form.modelOptionsError}
          loading={form.modelsLoading}
          model={form.state.model}
          needsReselect={form.localNeedsReselect}
          onSelect={form.onModelSelect}
          options={form.modelOptions}
          provider={form.state.provider}
          residency={form.tierResidency}
          selected={form.selectedModel}
          streaming={form.state.streamingField === 'model'}
          teamAgent={form.teamAgent}
          unconfirmed={form.unconfirmedModel}
          unreadLevels={form.unreadLevels}
        />
        <LevelNotes form={form} />
        {form.noTierOffered ? <LevelsDoorway /> : null}
      </div>
    )
  }

  return (
    <div className="grid gap-3">
      <CapabilityChoice
        choices={form.capabilityChoices}
        highlighted={form.state.streamingField === 'model'}
        label={t('capability.title')}
        onOpenAdvanced={onOpenAdvanced}
        onSelect={form.onModelSelect}
        referenceCredits={form.referenceCredits}
        residency={form.tierResidency}
        selected={form.selectedModel}
        suggested={suggested}
      />
      <LevelNotes form={form} />
      {modelError}
    </div>
  )
}
