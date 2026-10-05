import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { AgentRecord } from '../../../../lib/api-client'
import { Section } from '../../../shared/PageBody'
import { AgentNameRoleFields } from '../page/AgentConfigFields'
import type { AgentConfigForm } from '../page/useAgentConfigForm'
import { CapabilitySection } from './CapabilitySection'
import { useAgentWebAccess } from './useAgentWebAccess'
import { WebAccessSwitch } from './WebAccessSwitch'

type SimpleAgentSettingsProps = {
  agent: AgentRecord
  form: AgentConfigForm
  /** The line under the level cards: where a plan or a missing model is decided. */
  modelDoorways: ReactNode
  onOpenAdvanced: () => void
}

/** The web switch for an agent that exists: it saves at once, like the Access tab's own. */
const AgentWebAccess = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agentSetup')
  const web = useAgentWebAccess(agent)
  if (!web.ready) return null
  const status = web.failure
    ? { text: web.failure, tone: 'danger' as const }
    : web.value === 'mixed'
      ? { text: t('web.mixed'), tone: 'muted' as const }
      : web.saved && !web.saving
        ? { text: t('web.saved'), tone: 'muted' as const }
        : null
  return (
    <Section title={t('web.title')}>
      <WebAccessSwitch disabled={web.saving} onChange={web.set} status={status} value={web.value} />
    </Section>
  )
}

/**
 * An agent's Settings, Simple: its name and role, how capable it is, and
 * whether it may use the web
 * (docs/plans/2026-10-05-agent-setup-modes.md → "An agent's Settings tab").
 *
 * Name, role and the level are the page form's and save with its Save bar;
 * web access is the Access tab's and saves at once. Everything else is said
 * to be in Advanced rather than left for a person to wonder about.
 */
export const SimpleAgentSettings = ({ agent, form, modelDoorways, onOpenAdvanced }: SimpleAgentSettingsProps) => {
  const { t } = useTranslation('agentSetup')
  const { t: pageT } = useTranslation('agentPage')
  return (
    <>
      <Section title={pageT('settings.nameAndRole')}>
        <AgentNameRoleFields form={form} readOnly={false} sideBySide />
      </Section>
      <Section description={t('capability.description')} title={t('capability.title')}>
        <CapabilitySection agentId={agent.id} form={form} onOpenAdvanced={onOpenAdvanced} />
        {modelDoorways}
      </Section>
      <AgentWebAccess agent={agent} />
      <p className="text-sm leading-6 text-[color:var(--tx2)]">
        {t('settings.more')}{' '}
        <button
          className="text-[color:var(--lnk)] hover:underline"
          data-testid="agent-open-advanced"
          onClick={onOpenAdvanced}
          type="button"
        >
          {t('simple.openAdvanced')}
        </button>
      </p>
    </>
  )
}
