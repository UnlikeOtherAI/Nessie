import type { AccountDependentAgentReason, AccountUsedIn as AccountUsedInRecord } from '@nessie/schemas'

import { projectSettingsPath } from '../../../navigation/project-sections'
import { Row, RowList } from '../../shared/RowList'

/**
 * Used in (plan §6.7): the agents, projects, automations and browsers that
 * depend on this account, so revoking it is never blind. Each row opens the
 * thing itself; what the viewer may not see is counted and never named.
 */

const REASON: Record<AccountDependentAgentReason, string> = {
  acts_without_asking: 'May send without asking',
  browser: 'Keeps its own browser on it',
  may_use: 'Allowed to use it',
  runs_on: 'Runs on it',
}

export const AccountUsedIn = ({ usedIn }: { usedIn: AccountUsedInRecord }) => {
  const nothing = usedIn.agents.length === 0 && usedIn.projects.length === 0
    && usedIn.automations.length === 0 && usedIn.browsers.length === 0 && usedIn.hiddenCount === 0
  if (nothing) {
    return (
      <p className="text-sm text-[color:var(--tx2)]" data-testid="account-used-in">
        Nothing depends on it yet. Disconnecting it changes nothing else.
      </p>
    )
  }
  const browsersByAgent = new Map(usedIn.browsers.map((browser) => [browser.agentId, browser]))
  return (
    <div className="grid gap-3" data-testid="account-used-in">
      {usedIn.agents.length > 0 ? (
        <RowList label="Agents that depend on it">
          {usedIn.agents.map((agent) => {
            const browser = browsersByAgent.get(agent.id)
            const sites = browser && browser.signedInSites > 0
              ? ` · signed in to ${browser.signedInSites} site${browser.signedInSites === 1 ? '' : 's'}`
              : ''
            return (
              <Row
                href={`/admin/agents/${agent.id}`}
                key={`${agent.id}-${agent.reason}`}
                subtitle={`${REASON[agent.reason]}${sites}`}
                title={agent.name}
              />
            )
          })}
        </RowList>
      ) : null}
      {usedIn.projects.length > 0 ? (
        <RowList label="Projects that sync through it">
          {usedIn.projects.map((project) => (
            <Row
              href={projectSettingsPath(project.id, 'sources')}
              key={project.id}
              subtitle="Its boards sync through this account"
              title={project.name}
            />
          ))}
        </RowList>
      ) : null}
      {usedIn.automations.length > 0 ? (
        <RowList label="Automations that wait for it">
          {usedIn.automations.map((automation) => (
            <Row
              href={`/admin/automations/triggers/${automation.id}`}
              key={automation.id}
              subtitle="Wakes when mail arrives in this account"
              title={automation.name}
            />
          ))}
        </RowList>
      ) : null}
      {usedIn.hiddenCount > 0 ? (
        <p className="text-sm text-[color:var(--tx3)]">
          {usedIn.hiddenCount === 1
            ? 'And 1 more you cannot see.'
            : `And ${usedIn.hiddenCount} more you cannot see.`}
        </p>
      ) : null}
    </div>
  )
}
