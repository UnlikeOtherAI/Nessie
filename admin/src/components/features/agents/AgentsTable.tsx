import type { AgentRecord } from '../../../lib/api-client'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { usePrewarm } from '../../../navigation/prewarm'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { SharedActionButton } from '../../shared/ActionToolbar'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { AgentVisibilityPill } from '../../shared/AgentVisibilityPill'
import { AgentOwnerCell } from './AgentOwnerCell'
import { AgentAvailability } from './AgentAvailability'
import { useCanDeleteAgent } from './agent-edit-authority'
import { agentDisplayName, agentDisplayRole } from './agent-display-name'

type Props = {
  agents: AgentRecord[]; emptyMessage: string; isLoading: boolean
  onDelete?: (agent: AgentRecord) => void
  onMessage: (agent: AgentRecord) => void; onOpen: (agentId: string) => void; token: string | null
}

const AgentActions = ({ agent, onDelete, onMessage }: Pick<Props, 'onDelete' | 'onMessage'> & { agent: AgentRecord }) => {
  const { t } = useTranslation('agents')
  const canDelete = useCanDeleteAgent(agent)
  return <div className="flex items-center justify-end gap-1" onClick={(event) => event.stopPropagation()}>
    {!agent.systemManaged || agent.dmAddressable ? <button
      className="admin-button admin-button-secondary admin-button-compact"
      onClick={() => onMessage(agent)} type="button">{t('list.message')}</button> : null}
    {onDelete && canDelete ? <SharedActionButton
      aria-label={t('list.deleteNamed', { name: agentDisplayName(agent, t) })}
      onClick={() => onDelete(agent)} type="button"><Trash2 aria-hidden="true" /></SharedActionButton> : null}
  </div>
}

export const AgentsTable = ({ agents, emptyMessage, isLoading, onDelete, onMessage, onOpen, token }: Props) => {
  const { t } = useTranslation('agents')
  const { t: commonT } = useTranslation('common')
  const { me } = useAuthSession()
  const prewarm = usePrewarm()
  const owner = (agent: AgentRecord) => <AgentOwnerCell owner={agent.owner}
    systemManaged={agent.systemManaged} token={token} />
  const columns: DataTableColumn<AgentRecord>[] = [
    { key: 'agent', header: t('table.agentColumn'), render: (agent) => <div className="flex min-w-0 items-center gap-3">
      <AgentAvatar agent={agent} size="md" token={token} />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-words font-medium">{agentDisplayName(agent, t)}</span>
          <AgentVisibilityPill visibility={agent.visibility} />
        </div>
        <div className="mt-0.5 text-xs text-[color:var(--tx3)]">
          {agentDisplayRole(agent, t)}{' · '}
          <span data-testid="agent-row-state">{t(`identity.status.${agent.status}`)}</span>
        </div>
        <AgentAvailability agentId={agent.id} localBindingId={agent.localInferenceBindingId}
          systemManaged={agent.systemManaged}
          provider={agent.provider} canRepair={Boolean(!agent.systemManaged && agent.ownerUserId === me?.user.id)} />
        {/* The owner has its own column from `md` up; below it folds in here. */}
        <div className="mt-1 md:hidden">{owner(agent)}</div>
      </div>
    </div> },
    { key: 'owner', header: t('table.ownerColumn'), hideBelow: 'md', render: owner, width: '14rem' },
    { key: 'actions', header: '', render: (agent) => <AgentActions agent={agent}
      onDelete={onDelete} onMessage={onMessage} />, width: '8rem' },
  ]
  return <DataTable columns={columns} empty={emptyMessage} expandable={false} label={t('table.label')}
    layout="fixed" loading={isLoading} rows={agents} rowKey={(agent) => agent.id}
    onRowClick={(agent) => onOpen(agent.id)} rowActionLabel={(agent) => `${commonT('open')} ${agentDisplayName(agent, t)}`}
    onRowPrewarm={(agent) => prewarm(`/admin/agents/${agent.id}`)} />
}
