import type { MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useHref, useLocation } from 'react-router-dom'
import { useAgentDocuments } from '../../../../facades/agents/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { agentDocumentsPath, hasDocumentsHome } from './channel-files-doorway'

/** The way to the agent's documents: a link in name and behaviour, opened through the navigation framework. */
const DocumentsAnchor = ({ label, to, onOpen }: { label: string; to: string; onOpen?: () => void }) => {
  const href = useHref(to)
  const navigate = useOpenRoute()
  const { key, pathname } = useLocation()
  const state = pathname.startsWith('/channels/') ? { interfaceChatOriginKey: key } : undefined
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    // A modified click is the browser's: a new tab, a new window, a download.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onOpen?.()
    void navigate(to, { state })
  }
  return (
    <a
      className={[
        'inline-flex min-h-11 items-center gap-1 text-sm text-[color:var(--lnk)]',
        'underline-offset-2 hover:underline',
      ].join(' ')}
      data-testid="channel-files-agent-documents"
      href={href}
      onClick={open}
    >
      {label}
      <Icon name="chevronRight" size="sm" />
    </a>
  )
}

/** Resolve the same readable home from Files, a member row or an author's sheet. */
export const AgentDocumentsLink = ({ agent, onOpen }: { agent: AgentRecord; onOpen?: () => void }) => {
  const { t } = useTranslation('channels')
  const docs = useAgentDocuments(hasDocumentsHome(agent) ? agent.id : undefined)
  const path = !docs.isPlaceholderData && docs.isSuccess ? agentDocumentsPath(agent, docs.data) : null
  return path ? <DocumentsAnchor label={t('files.agentDocuments', { name: agent.name })} to={path} onOpen={onOpen} /> : null
}
