import type { AccountAgentGrant, AccountAgentGrants, AgentAccountGrant } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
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

type ToolWords = { off: string; on: string }

/** "Mailbox tools: Enabled" — the agent's own tool decision, read beside this one. */
export const toolsLine = (label: string | null, state: 'on' | 'off' | null, words: ToolWords): string | null =>
  label && state ? `${label}: ${words[state]}` : null

/** The row's own words where the account has no switch, by the account's rule. */
export const ruleState = (
  grants: AccountAgentGrants, agent: AccountAgentGrant, t: (key: string) => string,
): string | null => {
  switch (grants.rule) {
    case 'assigned_agents':
      return agent.allowed ? t('accountsPresentation.ruleRunsThis') : t('accountsPresentation.ruleOtherModel')
    case 'browser_grant':
      return agent.allowed ? t('accountsPresentation.ruleHasBrowser') : t('accountsPresentation.ruleNoBrowser')
    case 'requester':
      return agent.allowed === false ? t('accountsPresentation.ruleOff') : null
    default:
      return null
  }
}

const AccountSide = ({ accountId }: { accountId: string }) => {
  const { t } = useTranslation(['settingsConnections', 'settings'])
  // The words live in `settings`; an unprefixed key reads only the first namespace.
  const toolWords = { off: t('common.disabled', { ns: 'settings' }), on: t('common.enabled', { ns: 'settings' }) }
  const grants = useAccountAgentGrants(accountId)
  const write = useSetAccountAgentAccess()
  const [error, setError] = useState<string | null>(null)

  const toggle = (agent: AccountAgentGrant, allowed: boolean) => {
    setError(null)
    write.mutate(
      { accountId, agentId: agent.agentId, allowed },
      { onError: (cause) => setError(cause instanceof Error ? cause.message : t('common.retry')) },
    )
  }

  return (
    <QueryState errorLabel={t('accountsPresentation.couldNotLoadAgents')} loadingLabel={t('accountsPresentation.loadingAgents')} query={grants}>
      {() => {
        const data = grants.data
        if (!data) return null
        const switchable = data.rule === 'listed'
        return (
          <div className="grid gap-3" data-testid="allow-agents">
            <p className="max-w-3xl text-sm text-[color:var(--tx2)]">
              {switchable
                ? t(data.toolsLabel === 'Gmail tools' ? 'accountsPresentation.gmailSwitchRule' : 'accountsPresentation.switchRule')
                : data.manageReason}
            </p>
            {switchable && !data.canManage && data.manageReason ? (
              <p className="text-xs text-[color:var(--tx3)]">{data.manageReason}</p>
            ) : null}
            {data.agents.length === 0 ? (
              data.rule === 'not_used' ? null : (
              <EmptyState title={t('accountsPresentation.noAgents')}>{t('accountsPresentation.noAgentsBody')}</EmptyState>
              )
            ) : (
              <RowList label={t('accountsPresentation.agentAccessList')}>
                {data.agents.map((agent) => {
                  const tools = toolsLine(data.toolsLabel, agent.tools, toolWords)
                  const state = ruleState(data, agent, (key) => t(key))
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
                          label={t('accountsPresentation.allowAgent', { name: agent.name })}
                          onChange={(next) => toggle(agent, next)}
                        />
                      ) : (
                        <Link className="text-xs text-[color:var(--lnk)] hover:underline" to={`/admin/agents/${agent.agentId}`}>
                          {t('accountsPresentation.openAgent')}
                        </Link>
                      )}
                    />
                  )
                })}
              </RowList>
            )}
            {switchable && data.toolsLabel ? (
              <p className="text-xs text-[color:var(--tx3)]">
                {t('accountsPresentation.needTool', { tools: data.toolsLabel.toLowerCase() })}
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
  const { t } = useTranslation(['settingsConnections', 'settings'])
  // The words live in `settings`; an unprefixed key reads only the first namespace.
  const toolWords = { off: t('common.disabled', { ns: 'settings' }), on: t('common.enabled', { ns: 'settings' }) }
  const grants = useAgentAccountGrants(agentId)
  const write = useSetAccountAgentAccess()
  const [error, setError] = useState<string | null>(null)

  const toggle = (entry: AgentAccountGrant, allowed: boolean) => {
    setError(null)
    write.mutate(
      { accountId: entry.account.id, agentId, allowed },
      { onError: (cause) => setError(cause instanceof Error ? cause.message : t('common.retry')) },
    )
  }

  return (
    <QueryState errorLabel={t('accountsPresentation.couldNotLoadAccounts')} loadingLabel={t('accountsPresentation.loadingAccounts')} query={grants}>
      {() => {
        const accounts = grants.data?.accounts ?? []
        return (
          <div className="grid gap-3" data-testid="allow-agents-for-agent">
            {accounts.length === 0 ? (
              <EmptyState title={t('accountsPresentation.noMailboxes')}>{t('accountsPresentation.noMailboxBody')}</EmptyState>
            ) : (
              <RowList label={t('accountsPresentation.agentMailboxList')}>
                {accounts.map((entry) => (
                  <Row
                    key={entry.account.id}
                    subtitle={[entry.account.serviceName, toolsLine('Mailbox tools', entry.tools, toolWords)]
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
                        label={t('accountsPresentation.allowAgentMailbox', { name: entry.account.label })}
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
