import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'

import { useOpenRoute } from '../../../navigation/useOpenRoute'

/**
 * The store's way out when nothing on it fits: brief the Head of HR, who finds
 * or sets up the agent for the job. It opens Hire an agent on Describe the job
 * and brings the person back to the store view they left.
 */
export const AgentStoreAskHr = ({ nothingListed = false }: {
  /** The store holds nothing yet, so there is nobody who could fail to fit. */
  nothingListed?: boolean
}) => {
  const { t } = useTranslation('agentStore')
  const navigate = useOpenRoute()
  const location = useLocation()
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="agent-store-ask-hr">
      <p className="text-sm text-[color:var(--tx2)]">{t(nothingListed ? 'store.askHrEmpty' : 'store.askHr')}</p>
      <button
        className="admin-button admin-button-secondary admin-button-compact"
        data-testid="agent-store-ask-hr-action"
        onClick={() => void navigate('/admin/agents/new?mode=create', {
          state: { returnTo: `${location.pathname}${location.search}` },
        })}
        type="button"
      >
        {t('store.askHrAction')}
      </button>
    </div>
  )
}
