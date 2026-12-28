import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { TemplateAgentForm } from '../../components/features/agent-templates/TemplateAgentForm'
import { TemplateReadState } from '../../components/features/agent-templates/TemplateReadState'
import { agentTemplatePath } from '../../components/features/agent-templates/agent-template-view'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { useAgentTemplate } from '../../facades/agent-templates/hooks'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { useOpenRoute } from '../../navigation/useOpenRoute'

/**
 * `/admin/advanced/agent-templates/:key/agents/:memberId` and
 * `…/:key/add-agent` — one agent of a template, or the form that adds one
 * (docs/standards/agent-templates.md). A page of its own, because an agent is
 * its instructions, and those need the room.
 */
export const AgentTemplateAgentPage = () => {
  const { t } = useTranslation('agentStore')
  const navigate = useOpenRoute()
  const phoneNavigation = usePhoneNavigation()
  const isSuperAdmin = useIsSuperAdmin()
  const { key = '', memberId } = useParams<{ key?: string; memberId?: string }>()
  const template = useAgentTemplate(key, isSuperAdmin)
  const detail = isSuperAdmin ? template.data : undefined
  const agent = memberId ? detail?.draft.agents.find((candidate) => candidate.id === memberId) : undefined
  const parent = agentTemplatePath(key)

  const back = () => {
    if (phoneNavigation) {
      phoneNavigation.performBack()
      return
    }
    void navigate(parent)
  }
  const title = agent?.name ?? (memberId ? t('templates.title') : t('templates.agent.addTitle'))
  const message = (text: string, testId: string) => (
    <p className="py-10 text-center text-sm text-[color:var(--tx3)]" data-testid={testId}>{text}</p>
  )

  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="agent-template-agent-page">
      <ScreenHeader onBack={back} title={title} />
      <PageBody>
        {!isSuperAdmin ? message(t('templates.notSuperUser'), 'templates-not-superuser')
          : !detail ? <TemplateReadState query={template} />
            : memberId && !agent ? message(t('templates.agent.notFound'), 'template-agent-missing') : (
              <div className="grid gap-4">
                <p className="text-sm text-[color:var(--tx2)]">
                  {t(memberId ? 'templates.agent.editIntro' : 'templates.agent.addIntro')}
                </p>
                <TemplateAgentForm detail={detail} key={memberId ?? 'new'}
                  onDone={() => void navigate(parent, { replace: true })}
                  {...(memberId ? { memberId } : {})} />
              </div>
            )}
      </PageBody>
    </div>
  )
}
