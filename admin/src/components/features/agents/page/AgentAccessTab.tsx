import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useIsOwner } from '../../../../facades/auth/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { COMPUTERS_PATH } from '../../../../navigation/computers'
import { PageBody, Section } from '../../../shared/PageBody'
import { CheckAccessDialog } from '../../accounts/CheckAccessDialog'
import { AgentBrowserPanel } from '../../browser-cloud/AgentBrowserPanel'
import { AgentAvailableTools } from '../AgentAvailableTools'
import { AgentEmailSection } from '../AgentEmailSection'
import { ToolPicker } from '../designer/ToolPicker'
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

type AgentAccessTabProps = {
  agent: AgentRecord
  builtIn: boolean
  canEdit: boolean
}

/**
 * Access: everything this agent may use, one kind per section — the tools and
 * apps it may call (grouped by category, every group closed at rest), its
 * cloud browser, its email address, and where the grants that live on another
 * object are made: a computer's own Agents tab, an app's Agents with access,
 * the research service's page. Those rows become one shared control on both
 * sides when the connection pages land; until then the doorway is the answer.
 */
export const AgentAccessTab = ({ agent, builtIn, canEdit }: AgentAccessTabProps) => {
  const { t } = useTranslation('agentPage')
  // Claiming, changing and deleting an agent's address are the organisation
  // owner's (the mailbox routes' `requireOwner`), whoever else may edit it.
  const isOwner = useIsOwner()
  const [checkOpen, setCheckOpen] = useState(false)
  return (
    <PageBody>
      {builtIn ? <BuiltInAgentNote /> : null}
      <Section
        // "Why can't it reach …?" answered step by step, with the page that fixes each.
        actions={(
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            data-testid="agent-check-access"
            onClick={() => setCheckOpen(true)}
            type="button"
          >
            {t('access.checkAccess')}
          </button>
        )}
        description={canEdit
          ? t('access.editDescription')
          : t('access.readDescription')}
        title={t('access.toolsAndApps')}
      >
        {/* Every agent's list goes through one component, read-only included, so
            a reader and an editor never see two different catalogues. */}
        <AgentAvailableTools agent={agent} editable={!builtIn} />
      </Section>
      <CheckAccessDialog agentId={agent.id} onClose={() => setCheckOpen(false)} open={checkOpen} />

      {builtIn ? null : (
        <Section title={t('access.cloudBrowser')}>
          {agent.browserEnabled ? (
            <AgentBrowserPanel agent={agent} heading={false} />
          ) : (
            <p className="text-sm text-[color:var(--tx2)]">
              {t('access.noBrowser')}
            </p>
          )}
        </Section>
      )}

      {builtIn ? null : (
        <Section title={t('access.emailAddress')}>
          <AgentEmailSection agentId={agent.id} canManage={isOwner} />
        </Section>
      )}

      {builtIn ? null : (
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
              {t('access.researchGrant')}{' '}
              <Link className={linkClass} to="/admin/apps/deep-water?tab=agents">{t('access.openResearch')}</Link>
            </li>
          </ul>
        </Section>
      )}
    </PageBody>
  )
}
