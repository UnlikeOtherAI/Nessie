import type { AccessCheckOutcome, AccessCheckStep } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useAccessCheck, useAccounts } from '../../../facades/accounts/hooks'
import { useAgents } from '../../../facades/agents/queries'
import { useChannels } from '../../../facades/channels/hooks'
import { Pill, type PillTone } from '../../primitives/Pill'
import { agentSelectionLabel } from '../../shared/AgentVisibilityPill'
import { QueryState } from '../../shared/QueryState'

/**
 * Check access (plan §6.7, §10.13): pick an agent and a place it is asked
 * from, and the server answers each step the runtime would take, in order, in
 * words — with the one thing the viewer may do about the first that fails. It
 * is a read of `GET /api/v1/identity/accounts/:id/access-check`; nothing here decides.
 *
 * Opened from an account, it asks which agent; opened from an agent (its
 * Access tab), it asks which account. Either way it asks where from.
 */

export type CheckAccessProps = { accountId: string; agentId?: never } | { accountId?: never; agentId: string }

const OUTCOME: Record<AccessCheckOutcome, { key: string; tone: PillTone }> = {
  fail: { key: 'outcomeFail', tone: 'danger' },
  pass: { key: 'outcomePass', tone: 'success' },
  skip: { key: 'outcomeSkip', tone: 'muted' },
  warn: { key: 'outcomeWarn', tone: 'warning' },
}

/**
 * A step skipped because an earlier one stopped is not "not needed": it has
 * not been checked. And the check stops at its first failing step; one that
 * fails after it also stops the agent, but it is not where the check stopped.
 */
export const outcomeLabel = (
  step: AccessCheckStep,
  laterFailure: boolean,
  t: (key: string) => string,
): string => {
  if (step.outcome === 'skip' && step.reason.code === 'after_earlier_steps') return t('accountsPresentation.notChecked')
  if (step.outcome === 'fail' && laterFailure) return t('accountsPresentation.alsoStops')
  return t(`accountsPresentation.${OUTCOME[step.outcome].key}`)
}

const StepRow = ({ laterFailure, step, t }: {
  laterFailure: boolean
  step: AccessCheckStep
  t: (key: string) => string
}) => (
  <li className="grid gap-1 border-t border-[color:var(--sep)] py-3 first:border-t-0">
    <div className="flex flex-wrap items-center gap-2">
      <Pill size="sm" tone={OUTCOME[step.outcome].tone} uppercase={false}>{outcomeLabel(step, laterFailure, t)}</Pill>
      <span className="text-sm font-medium text-[color:var(--tx)]">{step.label}</span>
    </div>
    <p className="text-sm text-[color:var(--tx2)]">{step.reason.sentence}</p>
    {step.remedy ? (
      step.remedy.href ? (
        <Link className="text-sm font-medium text-[color:var(--lnk)] hover:underline" to={step.remedy.href}>
          {step.remedy.label}
        </Link>
      ) : (
        <p className="text-sm font-medium text-[color:var(--tx)]">{step.remedy.label}</p>
      )
    ) : null}
  </li>
)

export function useAccountCheck(props: CheckAccessProps) {
  const agents = useAgents({ enabled: !props.agentId })
  // From an agent's side, the accounts to check are the viewer's own that an
  // agent can use at all — an account no agent uses has nothing to check.
  const accounts = useAccounts('me', !props.accountId)
  const channels = useChannels()
  const [agentId, setAgentId] = useState(props.agentId ?? '')
  const [accountId, setAccountId] = useState(props.accountId ?? '')
  const [context, setContext] = useState('direct')
  const check = useAccessCheck(accountId, agentId && accountId ? agentId : null, context)

  const rooms = (channels.data ?? []).filter((channel) => channel.type === 'standard' && !channel.systemChannelType)
  const usable = (accounts.data?.accounts ?? []).filter((account) => account.agents.rule !== 'not_used')

  return { agents, setAgentId, agentId, accountId, setAccountId, context, setContext, check, rooms, usable }
}

export const CheckAccess = (props: CheckAccessProps) => {
  const { t } = useTranslation('settingsConnections')
  const { agents, setAgentId, agentId, accountId, setAccountId, context, setContext, check, rooms, usable }
    = useAccountCheck(props)

  return (
    <div className="grid gap-4" data-testid="check-access">
      <div className="flex flex-wrap items-end gap-3">
        {props.agentId ? null : (
          <label className="grid gap-1 text-sm">
            <span className="text-[color:var(--tx2)]">{t('accountsPresentation.agent')}</span>
            <select
              className="admin-input"
              onChange={(event) => setAgentId(event.target.value)}
              value={agentId}
            >
              <option value="">{t('accountsPresentation.chooseAgent')}</option>
              {(agents.data ?? []).map((agent) => (
                <option key={agent.id} value={agent.id}>{agentSelectionLabel(agent.name, agent.visibility)}</option>
              ))}
            </select>
          </label>
        )}
        {props.accountId ? null : (
          <label className="grid gap-1 text-sm">
            <span className="text-[color:var(--tx2)]">{t('accountsPresentation.account')}</span>
            <select
              className="admin-input"
              onChange={(event) => setAccountId(event.target.value)}
              value={accountId}
            >
              <option value="">{t('accountsPresentation.chooseAccount')}</option>
              {usable.map((account) => (
                <option key={account.id} value={account.id}>{`${account.label} — ${account.serviceName}`}</option>
              ))}
            </select>
          </label>
        )}
        <label className="grid gap-1 text-sm">
          <span className="text-[color:var(--tx2)]">{t('accountsPresentation.askedFrom')}</span>
          <select className="admin-input" onChange={(event) => setContext(event.target.value)} value={context}>
            <option value="direct">{t('accountsPresentation.direct')}</option>
            {rooms.map((room) => (
              <option key={room.id} value={`channel:${room.id}`}>{t('accountsPresentation.inChannel', { name: room.label })}</option>
            ))}
            <option value="unattended">{t('accountsPresentation.unattended')}</option>
          </select>
        </label>
      </div>

      {agentId && accountId ? (
        <QueryState
          errorLabel={t('accountsPresentation.checkFailed')}
          loadingLabel={t('accountsPresentation.checking')}
          query={check}
        >
          {() => {
            if (!check.data) return null
            const firstFailure = check.data.steps.findIndex((step) => step.outcome === 'fail')
            return (
              <div className="grid gap-2">
                <p className="text-sm font-medium text-[color:var(--tx)]" role="status">{check.data.summary}</p>
                <ol className="grid" aria-label={t('accountsPresentation.accessSteps')}>
                  {check.data.steps.map((step, index) => (
                    <StepRow
                      key={step.id}
                      laterFailure={firstFailure >= 0 && index > firstFailure}
                      step={step}
                      t={(key) => t(key)}
                    />
                  ))}
                </ol>
              </div>
            )
          }}
        </QueryState>
      ) : (
        <p className="text-sm text-[color:var(--tx3)]">
          {t('accountsPresentation.chooseSteps', {
            item: t(props.agentId ? 'accountsPresentation.accountItem' : 'accountsPresentation.agentItem'),
          })}
        </p>
      )}
    </div>
  )
}
