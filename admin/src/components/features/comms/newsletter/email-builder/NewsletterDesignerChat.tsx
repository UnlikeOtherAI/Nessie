import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { ChatMessage } from '../../../../../facades/designer/hooks'
import { DesignerChat } from '../../../agents/designer/DesignerChat'

/** The newsletter designer's identity here; its portrait comes from the directory once it is an agent of its own. */
const DESIGNER = { id: 'newsletter-designer', name: 'Newsletter designer', role: 'writer' }

/**
 * The designer beside the canvas: the Agent Designer's chat panel, which
 * every designer in Nessie shares, told what this screen is and what it can
 * do here. While the section is a mock it answers with one honest sentence;
 * the real one edits the email through the same functions the panel calls.
 */
export const NewsletterDesignerChat = ({ campaignName, onClose }: { campaignName: string; onClose: () => void }) => {
  const { t } = useTranslation('commsNewsletter')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [thinking, setThinking] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current) }, [])
  const send = (text: string) => {
    setMessages((previous) => [...previous, { content: text, role: 'user' }])
    setThinking(true)
    timer.current = window.setTimeout(() => {
      setThinking(false)
      setMessages((previous) => [...previous, { content: t('builder.designer.mockReply'), role: 'assistant' }])
    }, 700)
  }
  return (
    <DesignerChat
      error={null}
      identity={{
        agent: DESIGNER, name: t('builder.designer.name'), placeholder: t('builder.designer.placeholder'),
        // Not "Send": on this screen that word belongs to the newsletter.
        send: t('builder.designer.ask'),
      }}
      input={input}
      messages={messages}
      onClose={onClose}
      onInputChange={setInput}
      onSend={send}
      onStop={() => setThinking(false)}
      pageContext={{
        actions: [t('builder.designer.actions.blocks'), t('builder.designer.actions.words'), t('builder.designer.actions.style'), t('builder.designer.actions.template')],
        description: t('builder.designer.description'),
        title: t('builder.designer.title', { name: campaignName }),
      }}
      status={null}
      streaming={false}
      thinking={thinking}
    />
  )
}
