import type { EmailTriggerSetupOptions, MailAutomationAction, MailAutomationSettings } from '@nessie/schemas'

type IncomingActions = EmailTriggerSetupOptions['accounts'][number]['incomingMailActions']
type Routing = Pick<MailAutomationSettings, 'defaultAction' | 'folderActions'>

/**
 * How this trigger takes new Inbox email: as the mailbox's incoming reader,
 * as an owner's private watch (which needs Inbox to be No action), or as a
 * Clients responder.
 */
export type InboxRole = 'reader' | 'watch' | 'clients'

/**
 * Who already answers new Inbox email ahead of this agent, and the one change
 * to the mailbox's saved folder choices that hands it over. Structural only:
 * the same saved choices the setup writer refuses on, read the same way.
 */
export const inboxHandover = (incoming: IncomingActions, agentId: string, role: InboxRole):
  { blocker: MailAutomationAction; next: (routing: Routing) => Routing } | null => {
  const inboxFolderId = incoming.inboxFolderId ?? 'INBOX'
  if (role === 'reader') {
    const inboxOverride = incoming.inboxFolderAction !== 'inherit' && incoming.inboxFolderAction !== agentId
    const otherRoot = incoming.defaultAction !== 'none' && incoming.defaultAction !== agentId
    if (!inboxOverride && !otherRoot) return null
    return {
      blocker: inboxOverride ? incoming.inboxFolderAction : incoming.defaultAction,
      next: (routing) => ({
        defaultAction: otherRoot ? agentId : routing.defaultAction,
        folderActions: inboxOverride ? Object.fromEntries(Object.entries(routing.folderActions)
          .filter(([folderId]) => folderId !== inboxFolderId)) : routing.folderActions,
      }),
    }
  }
  const taken = incoming.inboxEffectiveAction !== 'none'
    && (role === 'watch' || incoming.inboxEffectiveAction !== agentId || incoming.inboxReaderHasTrigger)
  return taken ? {
    blocker: incoming.inboxEffectiveAction,
    next: (routing) => ({ ...routing, folderActions: { ...routing.folderActions, [inboxFolderId]: 'none' } }),
  } : null
}
