import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Sheet } from '../../overlays/Sheet'
import type { AgentRecord } from '../../../lib/api-client'
import { useCanEditAgent } from './agent-edit-authority'
import { AgentIdentityBlock } from './AgentIdentityBlock'
import { AgentDetailTabs } from './AgentDetailTabs'
import { agentDisplayName } from './agent-display-name'

type AgentDetailDrawerProps = {
  agent: AgentRecord | null
  onClose: () => void
  onSelectAgent: (agentId: string) => void
}

export const AgentDetailDrawer = ({
  agent,
  onClose,
  onSelectAgent,
}: AgentDetailDrawerProps) => {
  const { t } = useTranslation('agents')
  const navigate = useNavigate()
  const canEdit = useCanEditAgent(agent)

  if (!agent) {
    return null
  }

  return (
    <Sheet onClose={onClose} open side="right" size="lg" title={t('drawer.title', { name: agentDisplayName(agent, t) })}>
      <div
        className={[
          'flex h-full w-full min-h-0 flex-col overflow-hidden',
          'rounded-2xl border border-[color:var(--sep)] bg-[color:var(--sb)]',
          'shadow-[0_32px_80px_var(--scrim-strong)]',
        ].join(' ')}
      >
        <header
          className={[
            'flex-shrink-0 flex items-start justify-between gap-4',
            'border-b border-[color:var(--sep)] px-6 py-5',
          ].join(' ')}
        >
          <div className="flex items-center gap-3">
            <AgentIdentityBlock agent={agent} canEditAvatar={canEdit} />
          </div>
          <div className="flex gap-2">
            {canEdit ? (
              <button
                className="admin-button admin-button-secondary"
                onClick={() => void navigate(`/admin/agents/designer/${agent.id}`)}
                type="button"
              >
                {t('drawer.editDetails')}
              </button>
            ) : null}
            <button
              className="admin-button admin-button-secondary"
              onClick={onClose}
              type="button"
            >
              {t('drawer.close')}
            </button>
          </div>
        </header>

        <AgentDetailTabs key={agent.id} agent={agent} onSelectAgent={onSelectAgent} />
      </div>
    </Sheet>
  )
}
