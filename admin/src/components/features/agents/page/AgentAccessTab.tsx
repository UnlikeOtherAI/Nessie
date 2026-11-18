import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccessCheckCapability } from '../../../../facades/accounts/hooks'
import {
  DEEP_CRM_APP_PATH,
  useDeepCrmAgentTools,
  useDeepCrmReadiness,
  useSessionTeamName,
} from '../../../../facades/integrations/deep-crm-hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { COMPUTERS_PATH } from '../../../../navigation/computers'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { isDeepCrmNotConfigured } from '../../deep-crm/deep-crm-readiness-copy'
import { PageBody, Section } from '../../../shared/PageBody'
import { CheckAccessDialog } from '../../accounts/CheckAccessDialog'
import { AgentBrowserGrantSwitch } from '../../browser-cloud/AgentBrowserGrantSwitch'
import { AgentBrowserPanel } from '../../browser-cloud/AgentBrowserPanel'
import { AgentAvailableTools } from '../AgentAvailableTools'
import { AgentClientsChannels } from './AgentClientsChannels'
import { AgentEmailSection } from '../AgentEmailSection'
import { AgentOwnershipState } from '../AgentOwnershipState'
import { ToolPicker } from '../designer/ToolPicker'
import { AgentMemberChatSetting } from './AgentMemberChatSetting'
import { BuiltInAgentNote } from './BuiltInAgentNote'
import type { AgentConfigForm } from './useAgentConfigForm'

const linkClass = 'text-[color:var(--lnk)] hover:underline'

/**
 * A new agent's tools are part of its form, so the create flow switches them
 * in the same picker the Access tab uses and they are saved with Create.
 */
export const NewAgentTools = ({ form }: { form: AgentConfigForm }) => (
  <ToolPicker
    groups={form.toolCatalog.groups}
    onToggle={form.actions.toggleTool}
    query={form.toolCatalog}
    toolState={form.state.tools}
  />
)

/**
 * DeepCRM in "Computers, apps and research": for each team this agent has
 * DeepCRM in, how many of its tools it holds and whom it acts for when the
 * viewer asks it (the refusal, if the viewer's sign-in would stop it); and
 * where DeepCRM is not on for the viewer's team, the doorway to the one switch
 * — the team's CRM choice (grants-and-picker.md → "Doorways").
 */
const DeepCrmAccessRows = ({ agent }: { agent: AgentRecord }) => {
  const { t: tc } = useTranslation('deepCrm')
  const tools = useDeepCrmAgentTools(agent.id)
  const { readiness } = useDeepCrmReadiness()
  const { me } = useAuthSession()
  const sessionTeamName = useSessionTeamName() ?? tc('team.thisTeam')

  if (!tools.data) return null
  if (tools.data.teams.length > 0) {
    return <>{tools.data.teams.map((team) => {
      const here = team.teamId === me?.context.teamId
      const actsAs = !here
        ? tc('access.wrongTeam', { team: team.teamName })
        : readiness?.viewer.signedIn === false
          ? tc('access.notSignedIn')
          : tc('access.actsAsYou')
      return (
        <li data-testid="agent-access-deep-crm" key={team.teamId}>
          {team.counts.enabled === 0
            ? tc('access.noToolsYet', { team: team.teamName })
            : tc('access.toolsOn', { enabled: team.counts.enabled, team: team.teamName, total: team.counts.tools })}
          {' '}
          {actsAs}
          <span className="block text-xs text-[color:var(--tx3)]">{tc('access.unattended')}</span>
        </li>
      )
    })}</>
  }
  if (!readiness) return null
  if (readiness.state === 'not_selected') {
    return (
      <li data-testid="agent-access-deep-crm-doorway">
        {tc('access.notOn', { team: sessionTeamName })}{' '}
        {readiness.viewer.canConfigure ? (
          <Link className={linkClass} to={DEEP_CRM_APP_PATH}>{tc('access.chooseInSettings')}</Link>
        ) : tc('access.askAdmin')}
      </li>
    )
  }
  if (readiness.state === 'not_synced' || readiness.state === 'needs_reauthorization') {
    return (
      <li data-testid="agent-access-deep-crm-doorway">
        {tc('access.notSynced', { team: sessionTeamName })}{' '}
        {readiness.viewer.canConfigure ? (
          <Link className={linkClass} to={DEEP_CRM_APP_PATH}>{tc('access.openApp')}</Link>
        ) : tc('access.askAdminToSync')}
      </li>
    )
  }
  if (isDeepCrmNotConfigured(readiness)) {
    return <li data-testid="agent-access-deep-crm-doorway">{tc('access.notConfigured')}</li>
  }
  return null
}

type AgentAccessTabProps = {
  agent: AgentRecord
  builtIn: boolean
  canEdit: boolean
}

/**
 * Access, opened from Advanced: who may use this agent (and, for a team
 * agent, whether its members may start their own chat with it) and who owns it, then
 * everything it may use, one kind per section — the tools and
 * apps it may call (grouped by category, every group closed at rest), its
 * cloud browser, its email address, and where the grants that live on another
 * object are made: a computer's own Agents tab, an app's Agents with access,
 * the research service's page. Those rows become one shared control on both
 * sides when the connection pages land; until then the doorway is the answer.
 */
export const AgentAccessTab = ({ agent, builtIn, canEdit }: AgentAccessTabProps) => {
  const { t } = useTranslation('agentPage')
  const diagnosticCapability = useAccessCheckCapability()
  const canCheckAccess = diagnosticCapability.data?.allowed === true && !diagnosticCapability.isError
  const [checkOpen, setCheckOpen] = useState(false)
  const hasCapabilityGrants = !builtIn
    || ['dashboard-designer', 'cfo', 'app-release-agent'].includes(agent.systemSlug ?? '')
  return (
    <PageBody>
      {builtIn && !hasCapabilityGrants ? <BuiltInAgentNote /> : null}
      {builtIn ? null : (
        <>
          <Section title={t('access.whoMayUse')}>
            <div className="grid gap-3">
              <p className="text-sm text-[color:var(--tx2)]" data-testid="agent-access-people">
                {t(agent.visibility === 'private' ? 'access.privateAgent' : 'access.sharedAgent')}{' '}
                {t('access.visibilityFixed')}
              </p>
              {/* A spawned helper is reached through its parent, so only a top-level team agent has the switch. */}
              {agent.visibility === 'team' && !agent.parentAgentId
                ? <AgentMemberChatSetting agent={agent} readOnly={!canEdit} /> : null}
            </div>
          </Section>
          <Section title={t('access.whoMayChange')}>
            <AgentOwnershipState agent={agent} />
          </Section>
        </>
      )}
      <Section
        actions={canCheckAccess ? (
          <button className="admin-button admin-button-secondary admin-button-compact"
            data-testid="agent-check-access" onClick={() => setCheckOpen(true)} type="button">
            {t('access.checkAccess')}
          </button>
        ) : undefined}
        description={canEdit
          ? t('access.editDescription')
          : t('access.readDescription')}
        title={t('access.toolsAndApps')}
      >
        {/* Every agent's list goes through one component, read-only included, so
            a reader and an editor never see two different catalogues. */}
        <AgentAvailableTools agent={agent} editable={!builtIn} />
      </Section>
      {canCheckAccess ? (
        <CheckAccessDialog agentId={agent.id} onClose={() => setCheckOpen(false)} open={checkOpen} />
      ) : null}

      {!hasCapabilityGrants ? null : (
        <Section title={t('access.cloudBrowser')}>
          <div className="grid gap-3">
            <AgentBrowserGrantSwitch agent={agent} />
            {agent.browserEnabled && !builtIn ? <AgentBrowserPanel agent={agent} heading={false} /> : null}
            {!agent.browserEnabled ? (
              <p className="text-sm text-[color:var(--tx2)]">
                {t('access.noBrowser')}
              </p>
            ) : null}
          </div>
        </Section>
      )}

      <Section title={t('access.email')}>
        <AgentEmailSection agentId={agent.id} followsName={agent.agentKind === 'personal_assistant'} key={agent.id} />
      </Section>

      {/* A Clients channel takes a team agent, or its owner's Personal Assistant on a personal number. */}
      {builtIn || (agent.visibility !== 'team' && agent.agentKind !== 'personal_assistant') ? null : (
        <Section description={t('access.clientsChannels.intro')} title={t('access.clientsChannels.title')}>
          <AgentClientsChannels agentId={agent.id} />
        </Section>
      )}

      {!hasCapabilityGrants ? null : (
        <Section title={t('access.computersAppsResearch')}>
          <ul className="grid gap-2 text-sm text-[color:var(--tx2)]">
            <li>
              {t('access.computerGrant')}{' '}
              <Link className={linkClass} to={COMPUTERS_PATH}>{t('access.openComputers')}</Link>
            </li>
            <li>
              {t('access.appGrant')}{' '}
              <Link className={linkClass} to="/admin/apps">{t('access.openApps')}</Link>
            </li>
            <li>
              {t('access.accountGrant')}{' '}
              <Link className={linkClass} to="/settings/accounts">{t('access.openAccounts')}</Link>
            </li>
            <li>
              {t('access.researchGrant')}{' '}
              <Link className={linkClass} to="/admin/apps/deep-water?tab=agents">{t('access.openResearch')}</Link>
            </li>
            {!builtIn ? <DeepCrmAccessRows agent={agent} /> : null}
          </ul>
        </Section>
      )}
    </PageBody>
  )
}
