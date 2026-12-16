import { lazy, Suspense, useState } from 'react'

import { isRepositorySetupChannel, type RepositorySetupChannel } from '../../../../lib/repository-setup-channel'
import type { OpenThreadOptions } from '../useReplyThread'
import { ExecutorLeaseIndicator } from '../../executors/ExecutorLeaseIndicator'
import type { AgentRecord } from '../../../../lib/api-client'

const ExecutorRunLauncherDialog = lazy(() => import('../../executors/ExecutorRunLauncherDialog')
  .then(module => ({ default: module.ExecutorRunLauncherDialog })))

type ExecutorRunLauncherInput = {
  agents: AgentRecord[]
  message: string
  onLaunched: () => void
  repository?: {
    channel: RepositorySetupChannel
    agentId: string
    dismiss: () => void
    reply: (messageId: string, options: OpenThreadOptions) => void
  }
  projectId?: string
  threadId?: string
}

// Capturing the draft at the explicit launcher click keeps the normal composer
// independent: a direct executor run never silently sends its text twice.
export const useExecutorRunLauncher = ({
  agents,
  message,
  onLaunched,
  repository,
  projectId,
  threadId,
}: ExecutorRunLauncherInput) => {
  const [initialContent, setInitialContent] = useState('')
  const [open, setOpen] = useState(false)

  // A trigger link can select an already-bound agent, never a Computer
  // or instruction. The person still confirms the normal Local apps grant.
  const setup = threadId && repository && isRepositorySetupChannel(repository.channel)
    && agents.some(agent => agent.id === repository.agentId) ? repository : null
  return {
    dialog: open || setup ? (
      <Suspense fallback={null}><ExecutorRunLauncherDialog
        agents={agents}
        initialContent={initialContent}
        repositoryAgentId={setup?.agentId}
        onClose={setup?.dismiss ?? (() => setOpen(false))}
        onLaunched={setup ? id => setup.reply(id, { focusComposer: true, replace: true }) : onLaunched}
        open
        projectId={projectId}
        threadId={threadId}
      /></Suspense>
    ) : null,
    // What a launch of local apps leaves behind in this conversation, for the
    // person who launched it; the server answers everyone else with nothing.
    // Asked only where the launcher itself is offered, since only it opens one.
    // This is the main composer, whose posts are top-level: it shows only a
    // lease covering the whole thread. A room's launch carries in its own
    // reply thread, and the reply panel shows that one.
    leaseIndicator: agents.length > 0 && threadId
      ? <ExecutorLeaseIndicator agents={agents} rootMessageId={null} threadId={threadId} />
      : null,
    open: agents.length > 0 && threadId
      ? () => {
          setInitialContent(message)
          setOpen(true)
        }
      : undefined,
  }
}
