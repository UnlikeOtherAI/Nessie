import { userDisplayLabel } from './user-display-label'
import type { AgentVisibility } from '@nessie/schemas'

import type { AgentRecord, UserRecord } from './api-client'

/** A person from either Nessie's user list or the live UOA team roster. */
export type RecipientUser = Pick<UserRecord, 'id' | 'displayName'>
  & Partial<Pick<UserRecord, 'email' | 'avatarUrl' | 'avatarAttachmentId'>>
  & { uoaSub?: string }

/**
 * The "New message" address book.
 *
 * The Direct-messages list is a list of *conversations* — a row appears once
 * its channel carries a message. The address book is the opposite question:
 * everything you can start a conversation with. That includes the app's own
 * agents, which the conversations list has no row for until you have written
 * to them, and which the default agent list omits entirely because it excludes
 * every `systemManaged` row.
 *
 * Selection is structural, never a name or a hand-written slug:
 * `AgentRecord.dmAddressable` is the server's own answer to "does addressing
 * this agent resolve to a home DM", the same predicate
 * `POST /api/v1/messaging/channels/conversations` branches on. So the picker offers exactly
 * what the route accepts.
 */

export type RecipientKind = 'agent' | 'user'

export type Recipient = {
  id: string
  kind: RecipientKind
}

export type RecipientOption = Recipient & {
  agentVisibility?: AgentVisibility
  category: 'person' | 'private agent' | 'shared agent'
  detail?: string
  label: string
  user?: RecipientUser
}

export const recipientKey = (recipient: Recipient): string =>
  `${recipient.kind}:${recipient.id}`

export const matchesRecipientQuery = (
  option: RecipientOption,
  query: string,
): boolean => {
  const term = query.trim().toLowerCase()
  if (!term) {
    return true
  }
  return `${option.label} ${option.detail ?? ''} ${option.category}`.toLowerCase().includes(term)
}

/**
 * The agents a person may address.
 *
 * A DM-homed system agent is addressable by everybody, and a private agent by
 * its owner — the only person the server lists it to: opening your own home DM
 * is not placement, so neither carries an admin gate on the server. Ordinary
 * agents keep the gate this picker has always applied — `POST
 * /api/v1/messaging/channels/conversations` refuses to bind one for a caller without
 * organisation admin standing, and offering an option that always fails would
 * be worse than omitting it.
 *
 * **Owner OR admin**, and the route says the same thing in the same commit
 * (`requireOrgAdmin` there, `isAdmin` here). It used to be owner-only on both
 * sides, which is how an organisation admin starting a direct message saw no
 * shared agents at all — one of the three symptoms the visibility change was
 * opened for. If these two ever disagree again the symptom is the worse
 * direction: a picker offering a recipient the route then refuses with a 403.
 */
export const selectAddressableAgents = (
  agents: AgentRecord[],
  options: { isAdmin: boolean; viewerUserId?: string },
): AgentRecord[] =>
  agents.filter((agent) =>
    (agent.dmAddressable === true)
    // An admin opened it to the team's people: each may start their own chat with it.
    || (agent.memberConversations === true)
    || (options.isAdmin && agent.systemManaged !== true)
    || (Boolean(options.viewerUserId) && agent.ownerUserId === options.viewerUserId && agent.systemManaged !== true))

export const buildRecipientOptions = (input: {
  agents: AgentRecord[]
  limit: number
  query: string
  selectedKeys: Set<string>
  /** The reader, when they are offered too, and the label that marks them. */
  self?: { label: string; userId: string } | null
  users: RecipientUser[]
}): RecipientOption[] => {
  const userOptions: RecipientOption[] = input.users.map((user) => ({
    category: 'person',
    detail: user.email ?? undefined,
    id: user.id,
    kind: 'user',
    label: input.self?.userId === user.id ? input.self.label : userDisplayLabel(user.displayName),
    user,
  }))
  const agentOptions: RecipientOption[] = input.agents.map((agent) => ({
    agentVisibility: agent.visibility,
    category: agent.visibility === 'private' ? 'private agent' : 'shared agent',
    detail: agent.role,
    id: agent.id,
    kind: 'agent',
    label: agent.name,
  }))

  return [...userOptions, ...agentOptions]
    .filter((option) => !input.selectedKeys.has(recipientKey(option)))
    .filter((option) => matchesRecipientQuery(option, input.query))
    .slice(0, input.limit)
}
