import type { AccountDependentAgentReason, AccountUsedIn as AccountUsedInRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { projectSettingsPath } from '../../../navigation/project-sections'
import { Row, RowList } from '../../shared/RowList'

/**
 * Used in (plan §6.7): the agents, projects, automations and browsers that
 * depend on this account, so revoking it is never blind. Each row opens the
 * thing itself; what the viewer may not see is counted and never named.
 */

export const REASON_KEY: Record<AccountDependentAgentReason, string> = {
  acts_without_asking: 'usedAgentReasonSend',
  browser: 'usedAgentReasonBrowser',
  may_use: 'usedAgentReasonAllowed',
  runs_on: 'usedAgentReasonModel',
}

export const AccountUsedIn = ({ usedIn }: { usedIn: AccountUsedInRecord }) => {
  const { t } = useTranslation('settingsConnections')
  const nothing = usedIn.agents.length === 0 && usedIn.projects.length === 0
    && usedIn.automations.length === 0 && usedIn.browsers.length === 0 && usedIn.hiddenCount === 0
  if (nothing) {
    return (
      <p className="text-sm text-[color:var(--tx2)]" data-testid="account-used-in">
        {t('accountsPresentation.usedNone')}
      </p>
    )
  }
  const browsersByAgent = new Map(usedIn.browsers.map((browser) => [browser.agentId, browser]))
  return (
    <div className="grid gap-3" data-testid="account-used-in">
      {usedIn.agents.length > 0 ? (
        <RowList label={t('accountsPresentation.usedAgents')}>
          {usedIn.agents.map((agent) => {
            const browser = browsersByAgent.get(agent.id)
            const sites = browser && browser.signedInSites > 0
              ? t('accountsPresentation.usedSites', { count: browser.signedInSites })
              : ''
            return (
              <Row
                href={`/admin/agents/${agent.id}`}
                key={`${agent.id}-${agent.reason}`}
                subtitle={`${t(`accountsPresentation.${REASON_KEY[agent.reason]}`)}${sites}`}
                title={agent.name}
              />
            )
          })}
        </RowList>
      ) : null}
      {usedIn.projects.length > 0 ? (
        <RowList label={t('accountsPresentation.usedProjects')}>
          {usedIn.projects.map((project) => (
            <Row
              href={projectSettingsPath(project.id, 'boards')}
              key={project.id}
              subtitle={t('accountsPresentation.projectBoards')}
              title={project.name}
            />
          ))}
        </RowList>
      ) : null}
      {usedIn.automations.length > 0 ? (
        <RowList label={t('accountsPresentation.usedAutomations')}>
          {usedIn.automations.map((automation) => (
            <Row
              href={`/admin/automations/triggers/${automation.id}`}
              key={automation.id}
              subtitle={t('accountsPresentation.automationMail')}
              title={automation.name}
            />
          ))}
        </RowList>
      ) : null}
      {usedIn.hiddenCount > 0 ? (
        <p className="text-sm text-[color:var(--tx3)]">
          {usedIn.hiddenCount === 1
            ? t('accountsPresentation.hiddenOne')
            : t('accountsPresentation.hiddenMany', { count: usedIn.hiddenCount })}
        </p>
      ) : null}
    </div>
  )
}
