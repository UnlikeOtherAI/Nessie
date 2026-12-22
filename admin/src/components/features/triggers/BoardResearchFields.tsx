import { useTranslation } from 'react-i18next'
import { TicketChangedStoredConfigSchema, type BoardResearchPolicy } from '@nessie/schemas'
import { useAgents } from '../../../facades/agents/hooks'
import { useAgentTriggers } from '../../../facades/triggers/hooks'
import { useDeepCrmAgentTools } from '../../../facades/integrations/deep-crm-hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { RecipientBar } from '../../shared/RecipientBar'
import { SwitchRow } from '../../shared/SwitchRow'
import { Checkbox } from '../../primitives/Checkbox'
import { TriggerFieldError, TriggerFieldSection } from './TriggerFieldParts'
import { fieldLabelClass } from './trigger-config'

type Props = {
  agentId: string
  boardId: string
  columns: Array<{ id: string; name: string; category: string }>
  value?: BoardResearchPolicy | null
  onChange: (value: BoardResearchPolicy | null) => void
  error?: string
}

/** The existing rule editor owns the explicit human opt-in. It never grants an agent more tools. */
export function useResearchChoices({ agentId, boardId, value, onChange }:
  Pick<Props, 'agentId' | 'boardId' | 'value' | 'onChange'>) {
  const { t } = useTranslation('triggers')
  const { me, token } = useAuthSession()
  const enabled = Boolean(value)
  const agents = useAgents({ enabled })
  const rules = useAgentTriggers(value?.coordinatorAgentId || undefined, enabled)
  const crm = useDeepCrmAgentTools(agentId || null, enabled)
  const patch = (change: Partial<BoardResearchPolicy>) => { if (value) onChange({ ...value, ...change }) }
  const options = (agents.data ?? []).filter(agent => agent.id !== agentId && agent.visibility === 'team' && !agent.systemManaged && agent.ownerUserId)
  const tools = (crm.data?.teams ?? []).filter(team => team.teamId === me?.context.teamId)
    .flatMap(team => team.groups.flatMap(group => group.tools))
  const readyRules = (rules.data ?? []).filter(rule => {
    const config = TicketChangedStoredConfigSchema.safeParse(rule.config)
    return rule.agentId === value?.coordinatorAgentId && rule.type === 'ticket_changed'
      && config.success && config.data.boardId === boardId
      && config.data.pickup?.columnIds.includes(value?.readyColumnId ?? '')
  })
  const failed = crm.isError || agents.isError || rules.isError
  return { t, token, enabled, patch, options, tools, readyRules, failed }
}

export const BoardResearchFields = ({ agentId, boardId, columns, value, onChange, error }: Props) => {
  const { t, token, enabled, patch, options, tools, readyRules, failed } =
    useResearchChoices({ agentId, boardId, value, onChange })
  return <TriggerFieldSection title={t('ticket.research.title')} hint={t('ticket.research.hint')}
    error={error} errorField="boardResearch">
    <SwitchRow checked={enabled} label={t('ticket.research.enable')}
      onChange={on => onChange(on ? { coordinatorAgentId: '', readyTriggerId: '',
        readyColumnId: columns.find(column => column.category === 'review')?.id ?? '',
        crmRegistryEntryIds: [], crmReadRegistryEntryIds: [], localOnly: true, dossierIndexing: 'none' } : null)} />
    {value ? <div className="grid gap-4">
      <p className="text-sm text-[color:var(--tx2)]">{t('ticket.research.authority')}</p>
      <RecipientBar agents={options} users={[]} token={token} single closeAfterSelection
        label={t('ticket.research.coordinator')} placeholder={t('ticket.research.chooseAgent')}
        recipients={value.coordinatorAgentId ? [{ kind: 'agent', id: value.coordinatorAgentId }] : []}
        onChange={recipients => patch({ coordinatorAgentId: recipients[0]?.id ?? '', readyTriggerId: '' })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5"><span className={fieldLabelClass}>{t('ticket.research.reviewColumn')}</span>
          <select className="admin-input" value={value.readyColumnId}
            onChange={event => patch({ readyColumnId: event.target.value, readyTriggerId: '' })}>
            <option value="">{t('ticket.research.chooseColumn')}</option>
            {columns.filter(column => column.category === 'review').map(column =>
              <option key={column.id} value={column.id}>{column.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5"><span className={fieldLabelClass}>{t('ticket.research.reviewRule')}</span>
          <select className="admin-input" value={value.readyTriggerId}
            onChange={event => patch({ readyTriggerId: event.target.value })}>
            <option value="">{t('ticket.research.chooseRule')}</option>
            {readyRules.map(rule => <option key={rule.id} value={rule.id}>{rule.name ?? t('ticket.research.unnamedRule')}</option>)}
          </select>
        </label>
      </div>
      <p className="text-xs text-[color:var(--tx3)]">{t('ticket.research.toolsHint')}</p>
      {tools.map(tool => <div className="grid gap-2" key={tool.registryEntryId}>
        <Checkbox label={tool.description || tool.name}
          checked={value.crmRegistryEntryIds.includes(tool.registryEntryId)}
          disabled={!tool.enabled || tool.stale}
          onChange={on => patch({
            crmRegistryEntryIds: on ? [...value.crmRegistryEntryIds, tool.registryEntryId]
              : value.crmRegistryEntryIds.filter(id => id !== tool.registryEntryId),
            crmReadRegistryEntryIds: on ? value.crmReadRegistryEntryIds
              : value.crmReadRegistryEntryIds.filter(id => id !== tool.registryEntryId),
          })} />
        {value.crmRegistryEntryIds.includes(tool.registryEntryId) ? <Checkbox
          label={t('ticket.research.readbackTool')} disabled={!tool.readOnly} checked={value.crmReadRegistryEntryIds.includes(tool.registryEntryId)}
          onChange={on => patch({ crmReadRegistryEntryIds: on ? [...value.crmReadRegistryEntryIds, tool.registryEntryId]
            : value.crmReadRegistryEntryIds.filter(id => id !== tool.registryEntryId) })} /> : null}
      </div>)}
      {failed ? <p role="alert">{t('ticket.research.loadFailed')}</p> : null}
      <p className="text-xs text-[color:var(--tx3)]">{t('ticket.research.indexing')}</p>
      <p className="text-xs text-[color:var(--tx3)]">{t('ticket.research.local')}</p>
    </div> : null}
    <TriggerFieldError field="boardResearch" message={error} />
  </TriggerFieldSection>
}
