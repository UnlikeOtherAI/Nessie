import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useCurrentOrganization } from '../../../../facades/organization/hooks'
import { TIER_OPTION_PROVIDER } from '../../model-tiers/tier-options'

/**
 * A missing executor model is repaired through the owner's accounts/computer.
 * The organisation's models are tiers: one goes missing only when no model is
 * set up for where the team's models may run, which an owner or admin changes
 * on AI models. Opaque executor model identifiers are never used as public
 * display labels.
 */
export const ModelUnavailableNotice = ({ model, provider }: { model: string; provider?: string }) => {
  const { t } = useTranslation('agents')
  const { t: connectionsT } = useTranslation('settingsConnections')
  if (provider === 'executor/chatgpt' || provider === 'local/ollama') return (
    <p className="text-xs text-[color:var(--tx3)]">
      {connectionsT(provider === 'executor/chatgpt'
        ? 'localInference.personalPlanUnavailable' : 'localInference.binding.modelUnavailable')}{' '}
      <Link className="underline" to="/settings/accounts?tab=ai">{t('overhaul.connectedAccounts')}</Link>
    </p>
  )
  return <HostedModelUnavailableNotice model={provider === TIER_OPTION_PROVIDER ? '' : model} />
}

const HostedModelUnavailableNotice = ({ model }: { model: string }) => {
  const { t } = useTranslation('agents')
  const organization = useCurrentOrganization()
  const canManageOrganization = organization.data?.administration.status === 'allowed'

  return (
    <p className="text-xs text-[color:var(--tx3)]">
      {model
        ? t('designer.modelUnavailableNamed', { model })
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
