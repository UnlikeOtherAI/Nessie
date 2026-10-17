import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import type { ReactNode } from 'react'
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
import { AgentIdentityBlock } from '../AgentIdentityBlock'
import { agentOwnershipLabel } from '../AgentOwnershipState'
import { useAgentEditViewer } from '../agent-edit-authority'
import { privateAgentHomeChannelId } from '../PrivateAgentHomeLink'

type AgentPageHeaderProps = {
  agent: AgentRecord
  /** The unsaved name, role and instructions, so a generated picture fits the draft. */
  avatarContext?: AgentAvatarContext
  builtIn: boolean
  canEdit: boolean
  onBack: () => void
  tabs?: ReactNode
  /** Configuration that does not use activity, ownership or conversation actions. */
  focused?: boolean
}

/**
 * The agent's identity, on every tab and every state of the page: its
 * picture, name, role and state in words, who manages it, Stop while a run is
 * live, and the way into a conversation with it. Somebody who does not manage
 * it is told whom to ask, and offered a copy of their own to change instead.
 */
export const AgentPageHeader = ({
  agent,
  avatarContext,
  builtIn,
  canEdit,
  onBack,
  tabs,
  focused = false,
}: AgentPageHeaderProps) => {
  const { t } = useTranslation('agentPage')
  const navigate = useOpenRoute()
  const viewer = useAgentEditViewer()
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

  const manager = builtIn ? t('builtIn.provided') : agentOwnershipLabel(agent, viewer)

  return (
    <ScreenHeader
      actions={focused ? [] : actions}
      backLabel={t('header.backToAgents')}
      leading={<AgentAvatarQuickEdit agent={agent} avatarContext={avatarContext} canEdit={canEdit} />}
      onBack={onBack}
      subtitleContent={focused ? undefined :
        // The identity block the drawer renders too, with its heading withheld
        // because this header owns the screen's single `h1`.
        <AgentIdentityBlock agent={agent} avatar={false} canEditAvatar={canEdit} headingLevel="none">
          <p className="mt-1 text-xs text-[color:var(--tx3)]" data-testid="agent-manager">
            {manager}
            {!canEdit && !builtIn ? ` · ${t('about.askManager')}` : ''}
          </p>
        </AgentIdentityBlock>
      }
      tabs={tabs}
      title={agent.name}
    />
  )
}
