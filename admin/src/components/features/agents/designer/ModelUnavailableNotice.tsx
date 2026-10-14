import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useCurrentOrganization } from '../../../../facades/organization/hooks'

/**
 * A missing executor model is repaired through the owner's accounts/computer.
 * Ordinary hosted models are managed in the organisation's AI models surface.
 * Opaque executor model identifiers are never used as public display labels.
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
  return <HostedModelUnavailableNotice model={model} />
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
