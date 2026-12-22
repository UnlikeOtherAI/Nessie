import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import type { useAgentDesignAssistant } from '../../../components/features/agents/page/useAgentDesignAssistant'
import { agentDisplayName } from '../../../facades/agents/agent-display-name'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { useAgentDesignerAgent } from '../../../facades/designer/agent-designer-identity'
import type { DesignerPageContext } from '../../../facades/designer/types'
import { isAppStoreApp } from '../../../lib/app-store-app'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { rememberBillingReturn } from '../../../navigation/billing-return'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { textField } from './AdminFields'

type Chat = ReturnType<typeof useAgentDesignAssistant>

export function AgentAssistant({ frame, assistant, describe, configure, pageContext, footer }: {
  frame: AccountFrame; assistant: Chat; describe: (text: string) => void
  configure?: () => void; pageContext?: DesignerPageContext; footer: AdminItem[]
}) {
  const { t, i18n } = useTranslation('agents')
  const { t: common } = useTranslation('common')
  const { me } = useAuthSession()
  const [turn, advance] = useState(0)
  const designer = useAgentDesignerAgent()
  const name = designer ? agentDisplayName(designer, t) : t('designer.chat.name')
  const { chat, continuingInChat, onContinueInChat } = assistant
  const items = [...frame.items]
  const intro = pageContext ? [t('designer.chat.pageIntro', pageContext),
    pageContext.actions.length ? t('designer.chat.pageAction',
      { action: new Intl.ListFormat(i18n.language).format(pageContext.actions) }) : t('designer.chat.pageExplain')]
    : [t('designer.chat.guidedIntro'), t('designer.chat.guidedDetails')]
  items.push({ id: 'designer', kind: 'row', label: name, avatar: true, detail: intro.join('\n\n') })
  if (pageContext) items.push({ id: 'continue', kind: 'button', disabled: continuingInChat || chat.streaming,
    label: t(continuingInChat ? 'designer.chat.opening' : 'designer.chat.continue'), run: onContinueInChat })
  chat.messages.forEach((message, index) => {
    if (!message.content.trim()) return
    items.push({ id: 'turn-' + index, kind: 'message', value: message.content, copy: common('copy'), meta: '',
      label: message.role === 'user' ? userDisplayLabel(me?.user.displayName) : name })
  })
  if (chat.thinking) items.push({ id: 'thinking', kind: 'loading', label: chat.status || common('loading') })
  const exhausted = chat.error?.code === 'CREDITS_EXHAUSTED'
  if (chat.error && !exhausted) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: t('designer.chatFailed') })
  if (chat.error && configure) items.push({ id: 'configure', kind: 'button',
    label: t('designer.configureManually'), run: configure })
  const controls: AdminItem[] = [textField('message-' + turn, t('designer.chat.placeholder'), chat.input,
    chat.setInput, { kind: 'area', disabled: chat.streaming })]
  if (chat.streaming) controls.push({ id: 'stop', kind: 'button', label: t('designer.chat.stop'), run: chat.stop })
  else controls.push({ id: 'send', kind: 'button', label: t('designer.chat.send'), disabled: !chat.input.trim(),
    run: () => { describe(chat.input); chat.setInput(''); advance(old => old + 1) } })
  if (exhausted) return <Funding frame={{ ...frame, items }} footer={[...controls, ...footer]} />
  return <AdminContent {...frame} items={[...items, ...controls, ...footer]} />
}

function Funding({ frame, footer }: { frame: AccountFrame; footer: AdminItem[] }) {
  const { t: billing } = useTranslation('billing')
  const { state } = useAdminList()
  const capability = useUoaBillingCapability({ pollForAttention: true })
  const location = useLocation()
  const open = useOpenRoute()
  const items = [...frame.items]
  items.push({ id: 'credits', kind: 'notice', tone: 'warning', label: billing('recovery.creditsExhausted') })
  const pending = state(capability, billing('recovery.unavailable'), 'billing-')
  if (pending) items.push(...pending)
  else if (!capability.data?.canManageBilling) items.push({ id: 'member', kind: 'notice', label: billing('recovery.member') })
  else if (isAppStoreApp()) items.push({ id: 'support', kind: 'button', label: billing('recovery.contactSupport'),
    run: () => void openExternalUrl('mailto:support@nessie.works') })
  else items.push({ id: 'billing', kind: 'button', label: billing('recovery.manage'),
    run: () => { rememberBillingReturn(location.pathname); void open('/admin/billing') } })
  return <AdminContent {...frame} items={[...items, ...footer]} />
}
