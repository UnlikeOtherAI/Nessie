import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'

import { useCloneAgent } from '../../../../facades/agents/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type { AgentRecord } from '../../../../lib/api-client'
import { useToasts } from '../../../../providers/ToastProvider'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { useAgentStorePublication } from '../../../../facades/agent-store/publish-hooks'
import { agentPublishHref } from '../../agent-store/agent-store-view'
import { useAgentDmDoorway } from '../../../../providers/useDirectConversationNavigation'
import { AgentAvatarQuickEdit, type AgentAvatarContext } from '../AgentAvatarQuickEdit'
import { privateAgentHomeChannelId } from '../PrivateAgentHomeLink'

type AgentPageHeaderProps = {
  agent: AgentRecord
  /** The unsaved name, role and instructions, so a generated picture fits the draft. */
  avatarContext?: AgentAvatarContext
  builtIn: boolean
  canEdit: boolean
  onBack: () => void
}

/**
 * The agent page's title row, the same on every tab and in every state: Back,
 * the agent's picture, its name, and the page's actions — Open conversation,
 * the one filled button on the page, with publishing or a copy beside it.
 * Its state, description and the tab strip sit below the header's rule
 * (`AgentPageIntro`).
 */
export function useAgentHeaderActions({ agent, builtIn, canEdit }: Pick<AgentPageHeaderProps, 'agent' | 'builtIn' | 'canEdit'>) {
  const { t } = useTranslation('agentPage')
  const navigate = useOpenRoute()
  const { pushToast } = useToasts()
  const conversationDoorway = useAgentDmDoorway()
  const cloneAgent = useCloneAgent()
  const home = privateAgentHomeChannelId(agent)
  // Only somebody who manages the agent is offered the store; nobody else's page asks.
  const store = useAgentStorePublication(agent.id, canEdit && !builtIn)
  const { t: storeT } = useTranslation('agentStore')
  const notPublishable = store.data && !store.data.publishable ? store.data.notPublishableReason : null
  const notPublishableTitle = notPublishable ? {
    built_in: storeT('doorway.notPublishableBuiltIn'),
    external_product: storeT('doorway.notPublishableExternal'),
    helper: storeT('doorway.notPublishableHelper'),
    local_model: storeT('doorway.notPublishableLocal'),
    not_yours_to_edit: storeT('doorway.notPublishableNotYours'),
  }[notPublishable] : undefined

  const openConversation = () => {
    if (home) {
      void navigate(`/channels/${home}`)
      return
    }
    conversationDoorway.open(agent.id, (error) => pushToast({
      body: formErrorMessage(error, t('header.openConversationFailed')),
      title: t('header.noConversationOpened'),
    }))
  }
  const copyAgent = () => {
    cloneAgent.mutate(agent.id, {
      onError: (error) => pushToast({
        body: formErrorMessage(error, t('header.copyFailed')),
        title: t('header.noCopyMade'),
      }),
      onSuccess: (copy) => void navigate(`/admin/agents/${copy.id}`),
    })
  }

  const actions: PageHeaderAction[] = [
    // A built-in agent is copied by nobody (the clone route refuses one), and a
    // private one is already its owner's alone.
    ...(!canEdit && !builtIn && agent.visibility !== 'private' ? [{
      disabled: cloneAgent.isPending,
      id: 'copy-agent',
      label: cloneAgent.isPending ? t('header.copying') : t('header.createCopy'),
      onSelect: copyAgent,
      priority: 60,
    } satisfies PageHeaderAction] : []),
    // Publishing starts where a person is standing when the thought arrives:
    // on the agent. A reason it cannot be published is said on the control.
    ...(canEdit && !builtIn ? [{
      disabled: Boolean(notPublishable),
      id: 'publish-to-store',
      label: storeT('doorway.publish'),
      onSelect: () => void navigate(agentPublishHref(agent.id)),
      priority: 40,
      ...(notPublishableTitle ? { title: notPublishableTitle } : {}),
    } satisfies PageHeaderAction] : []),
    ...(!builtIn || agent.dmAddressable ? [{
      disabled: conversationDoorway.isPending,
      id: 'open-conversation',
      label: t('header.openConversation'),
      onSelect: openConversation,
      primary: true,
      priority: 100,
    } satisfies PageHeaderAction] : []),
  ]

  return { t, actions }
}

export const AgentPageHeader = ({ agent, avatarContext, builtIn, canEdit, onBack }: AgentPageHeaderProps) => {
  const { t, actions } = useAgentHeaderActions({ agent, builtIn, canEdit })
  return (
    <ScreenHeader
      actions={actions}
      backLabel={t('header.backToAgents')}
      leading={<AgentAvatarQuickEdit agent={agent} avatarContext={avatarContext} canEdit={canEdit} />}
      onBack={onBack}
      title={agent.name}
    />
  )
}
