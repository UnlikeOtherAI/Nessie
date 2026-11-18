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
 * `POST /api/channels/conversations` branches on. So the picker offers exactly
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
 * `dmAddressable` is every agent the server lets this reader start their own
 * one-to-one conversation with, at member level: a DM-homed system agent, a
 * private agent (listed to its owner alone), and a team agent whose members
 * may start a chat (listed to its team's members, a supervised member only
 * when it is on their list). Opening your own conversation is not placement,
 * so none of them carries an admin gate on the server. Every other agent keeps
 * the gate this picker has always applied — `POST /api/channels/conversations`
 * refuses to place one for a caller without organisation admin standing, and
 * offering an option that always fails would be worse than omitting it.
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
  options: { isAdmin: boolean },
): AgentRecord[] =>
  agents.filter((agent) =>
    (agent.dmAddressable === true)
    || (options.isAdmin && agent.systemManaged !== true))

/**
 * An agent that never joins a conversation with others: addressing it always
 * opens its home with the reader (a system agent, the Personal Assistant, a
 * private agent). A team agent whose members may start a chat is not one —
 * an admin may still add it to a conversation with other people.
 */
export const onlyChatsOneToOne = (agent: Pick<AgentRecord, 'systemManaged' | 'visibility'>): boolean =>
  agent.systemManaged === true || agent.visibility === 'private'

/**
 * Whether this reader can start a conversation with the agent only on its own:
 * always for one that never joins others, and for everybody but an admin for
 * every agent, since placing an agent beside other people is an admin's act.
 */
export const startsOneToOneOnly = (
  agent: Pick<AgentRecord, 'systemManaged' | 'visibility'>,
  options: { isAdmin: boolean },
): boolean => onlyChatsOneToOne(agent) || !options.isAdmin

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
