import type { AccountAgentGrant, AccountAgentGrants, AgentAccountGrant } from '@nessie/schemas'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import {
  useAccountAgentGrants,
  useAgentAccountGrants,
  useSetAccountAgentAccess,
} from '../../../facades/accounts/hooks'
import { Switch } from '../../primitives/Switch'
import { AgentVisibilityPill } from '../../shared/AgentVisibilityPill'
import { EmptyState } from '../../shared/EmptyState'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { accountPagePath } from './account-presentation'

/**
 * Allow — the one grant (plan §6.7, §10.2): which agents may use an account,
 * an app connection or a computer. Given an account it is that account's
 * "Agents with access"; given an agent it is the same decisions from the
 * agent's side, which the agent's Access tab mounts. Both write through the
 * one grant route, into the table the decision already lives in.
 *
 * A mailbox needs two decisions, and they stay two: this switch is the
 * mailbox's own access row, and the agent's mailbox tools are shown beside it
 * as they stand — never flipped by this switch (connected-mailboxes standard).
 * An account with no per-agent switch says in words who it reaches and where
 * that is decided, so nobody hunts for a switch that does not exist.
 */

type AllowAgentsProps = { accountId: string } | { agentId: string }

const toolsLine = (label: string | null, state: 'on' | 'off' | null): string | null =>
  label && state ? `${label} ${state === 'on' ? 'on' : 'off'}` : null

/** The row's own words where the account has no switch, by the account's rule. */
const ruleState = (grants: AccountAgentGrants, agent: AccountAgentGrant): string | null => {
  switch (grants.rule) {
    case 'owned_agents':
      return agent.allowed ? 'Runs on this' : 'Runs on another model'
    case 'browser_grant':
      return agent.allowed ? 'Has the cloud browser' : 'No cloud browser'
    case 'requester':
      return agent.allowed === false ? 'Turned off for this' : null
    default:
      return null
  }
}

const AccountSide = ({ accountId }: { accountId: string }) => {
  const grants = useAccountAgentGrants(accountId)
  const write = useSetAccountAgentAccess()
  const [error, setError] = useState<string | null>(null)

  const toggle = (agent: AccountAgentGrant, allowed: boolean) => {
    setError(null)
    write.mutate(
      { accountId, agentId: agent.agentId, allowed },
      { onError: (cause) => setError(cause instanceof Error ? cause.message : 'That did not save. Try again.') },
    )
  }

  return (
    <QueryState errorLabel="Could not load the agents." loadingLabel="Loading agents…" query={grants}>
      {() => {
        const data = grants.data
        if (!data) return null
        const switchable = data.rule === 'listed'
        return (
          <div className="grid gap-3" data-testid="allow-agents">
            <p className="max-w-3xl text-sm text-[color:var(--tx2)]">
              {switchable
                ? 'Only the agents switched on here may use it.'
                : data.manageReason}
            </p>
            {switchable && !data.canManage && data.manageReason ? (
              <p className="text-xs text-[color:var(--tx3)]">{data.manageReason}</p>
            ) : null}
            {data.agents.length === 0 ? (
              data.rule === 'not_used' ? null : (
                <EmptyState title="No agents yet">There are no agents to give access to yet.</EmptyState>
              )
            ) : (
              <RowList label="Agents with access">
                {data.agents.map((agent) => {
                  const tools = toolsLine(data.toolsLabel, agent.tools)
                  const state = ruleState(data, agent)
                  return (
                    <Row
                      key={agent.agentId}
                      leading={<AgentVisibilityPill visibility={agent.visibility} />}
                      subtitle={[agent.role, tools, state].filter(Boolean).join(' · ') || undefined}
                      title={agent.name}
                      trailing={switchable ? (
                        <Switch
                          checked={agent.allowed === true}
                          disabled={!data.canManage || write.isPending}
                          label={`Let ${agent.name} use this`}
                          onChange={(next) => toggle(agent, next)}
                        />
                      ) : (
                        <Link className="text-xs text-[color:var(--lnk)] hover:underline" to={`/admin/agents/${agent.agentId}`}>
                          Open agent
                        </Link>
                      )}
                    />
                  )
                })}
              </RowList>
            )}
            {switchable && data.toolsLabel ? (
              <p className="text-xs text-[color:var(--tx3)]">
                An agent also needs its {data.toolsLabel.toLowerCase()} on, on its own page. This switch
                says which account; the tools say whether it may use one at all.
              </p>
            ) : null}
            <FormError>{error}</FormError>
          </div>
        )
      }}
    </QueryState>
  )
}

const AgentSide = ({ agentId }: { agentId: string }) => {
  const grants = useAgentAccountGrants(agentId)
  const write = useSetAccountAgentAccess()
  const [error, setError] = useState<string | null>(null)

  const toggle = (entry: AgentAccountGrant, allowed: boolean) => {
    setError(null)
    write.mutate(
      { accountId: entry.account.id, agentId, allowed },
      { onError: (cause) => setError(cause instanceof Error ? cause.message : 'That did not save. Try again.') },
    )
  }

  return (
    <QueryState errorLabel="Could not load the accounts." loadingLabel="Loading accounts…" query={grants}>
      {() => {
        const accounts = grants.data?.accounts ?? []
        return (
          <div className="grid gap-3" data-testid="allow-agents-for-agent">
            {accounts.length === 0 ? (
              <EmptyState title="No mailboxes to allow">
                No mailbox you can see is connected yet. Connect one from Connected accounts.
              </EmptyState>
            ) : (
              <RowList label="Mailboxes this agent may use">
                {accounts.map((entry) => (
                  <Row
                    key={entry.account.id}
                    subtitle={[entry.account.serviceName, toolsLine('Mailbox tools', entry.tools)]
                      .filter(Boolean).join(' · ')}
                    // The switch sits in the row, so the row itself is not a
                    // link: the account's name is.
                    title={(
                      <Link className="hover:underline" to={accountPagePath(entry.account)}>
                        {entry.account.label}
                      </Link>
                    )}
                    trailing={(
                      <Switch
                        checked={entry.allowed}
                        disabled={!entry.canManage || write.isPending}
                        label={`Let this agent use ${entry.account.label}`}
                        onChange={(next) => toggle(entry, next)}
                      />
                    )}
                  />
                ))}
              </RowList>
            )}
            <FormError>{error}</FormError>
          </div>
        )
      }}
    </QueryState>
  )
}

export const AllowAgents = (props: AllowAgentsProps) =>
  'accountId' in props ? <AccountSide accountId={props.accountId} /> : <AgentSide agentId={props.agentId} />
