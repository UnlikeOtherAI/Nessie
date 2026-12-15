import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import type { ModelResidency } from '../../../../facades/inference-models/tiers'
import { useCurrentOrganization } from '../../../../facades/organization/hooks'
import { residencyName } from '../../model-tiers/tier-copy'
import { TIER_OPTION_PROVIDER } from '../../model-tiers/tier-options'

/**
 * A missing executor model is repaired through the owner's accounts/computer.
 * The organisation's models are tiers: one goes missing only when no model is
 * set up for the place the team's models run in, which the notice names and an
 * owner or admin changes on AI models. Opaque executor model identifiers are never used as public
 * display labels.
 */
export const ModelUnavailableNotice = ({ model, provider, residency = null }: {
  model: string
  provider?: string
  residency?: ModelResidency | null
}) => {
  const { t } = useTranslation('agents')
  const { t: connectionsT } = useTranslation('settingsConnections')
  if (provider === 'executor/chatgpt' || provider === 'local/ollama') return (
    <p className="text-xs text-[color:var(--tx3)]">
      {connectionsT(provider === 'executor/chatgpt'
        ? 'localInference.personalPlanUnavailable' : 'localInference.binding.modelUnavailable')}{' '}
      <Link className="underline" to="/settings/accounts?tab=ai">{t('overhaul.connectedAccounts')}</Link>
    </p>
  )
  return (
    <HostedModelUnavailableNotice model={provider === TIER_OPTION_PROVIDER ? '' : model} residency={residency} />
  )
}

const HostedModelUnavailableNotice = ({ model, residency }: { model: string; residency: ModelResidency | null }) => {
  const { t } = useTranslation('agents')
  const { t: tiersT } = useTranslation('modelTiers')
  const organization = useCurrentOrganization()
  const canManageOrganization = organization.data?.administration.status === 'allowed'
  const place = residency ? residencyName(residency, tiersT) : null

  return (
    <p className="text-xs text-[color:var(--tx3)]">
      {model
        ? t('designer.modelUnavailableNamed', { model })
        : place
          ? t(canManageOrganization ? 'designer.modelUnavailableInAdmin' : 'designer.modelUnavailableIn', { residency: place })
          : t('designer.modelUnavailable')}
      {canManageOrganization ? (
        <>
          {' '}
          <Link className="underline" to="/admin/models">
            {t('overhaul.aiModels')}
          </Link>
        </>
      ) : null}
    </p>
  )
}
