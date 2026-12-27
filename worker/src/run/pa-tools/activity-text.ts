import { readTicketActorDisplay, type TicketPersonNames } from '@nessie/team-admin'
import type {
  ActivityActor,
  ActivityPageEnd,
  ActivityRef,
  ActivityRetention,
  DocumentActivityEntry,
  TicketActivityEntry,
} from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { toolPersonReader } from '../person-displays.js'

/**
 * A history page in words, for `ticket_activity` and `kb_page_activity`
 * (docs/standards/history-reads.md). The page is the same one the browser
 * reads; this only says it. Two things it must never do: call a list that
 * stopped early complete, or leave a change without its author.
 */

/** Who a page's people and agents are called, for the run that reads them. */
export type ActivityNames = {
  agents: ReadonlyMap<string, string>
  people: ReadonlyMap<string, string | null>
}

const NO_NAMES: ActivityNames = { agents: new Map(), people: new Map() }

export const activityNamesFor = async (
  context: BuiltinToolRuntimeContext,
  input: { organizationId: string; teamId: string; viewerUserId: string | null },
  actors: readonly ActivityActor[],
  personNames: TicketPersonNames = toolPersonReader(context),
): Promise<ActivityNames> => {
  const userIds = actors.flatMap((actor) => actor.kind === 'user' ? [actor.userId] : [])
  const agentIds = actors.flatMap((actor) => actor.kind === 'agent' ? [actor.agentId] : [])
  if (userIds.length === 0 && agentIds.length === 0) return NO_NAMES
  const people = await personNames(userIds)
  const displays = await readTicketActorDisplay(context.prisma, { ...input, agentIds, personNames })
  const agents = new Map<string, string>()
  for (const [id, display] of displays) if (display.kind === 'agent') agents.set(id, display.name)
  return { agents, people }
}

const personText = (userId: string, names: ActivityNames): string => {
  const name = names.people.get(userId)
  return name ? `${name} (person userId=${userId})` : `person userId=${userId}`
}

export const activityActorText = (actor: ActivityActor, names: ActivityNames): string => {
  switch (actor.kind) {
    case 'user':
      return personText(actor.userId, names)
    case 'agent': {
      const name = names.agents.get(actor.agentId)
      return name ? `${name} (agent agentId=${actor.agentId})` : `agent agentId=${actor.agentId}`
    }
    case 'delegated':
      return personText(actor.owner.userId, names)
    case 'source':
      return 'a connected board'
    case 'system':
      return 'Nessie'
    case 'unavailable':
      return 'an author that can no longer be identified'
  }
}

const quoted = (name: string): string => `"${name || 'untitled'}"`

/** What a change names: a thing by what it is called now, a person, or the value the row recorded. */
export const activityRefText = (ref: ActivityRef, names: ActivityNames): string => {
  switch (ref.kind) {
    case 'column':
    case 'epic':
    case 'file':
    case 'label':
    case 'type':
      return quoted(ref.name)
    case 'user':
      return personText(ref.userId, names)
    case 'agent': {
      const name = names.agents.get(ref.agentId)
      return name ? `${name} (agent agentId=${ref.agentId})` : `agent agentId=${ref.agentId}`
    }
    case 'delegated':
      return personText(ref.owner.userId, names)
    case 'date':
    case 'priority':
    case 'status':
      return ref.value
  }
}

const fromTo = (verb: string, from: ActivityRef | null, to: ActivityRef | null, names: ActivityNames): string => {
  const side = (ref: ActivityRef | null): string => ref === null ? 'none' : activityRefText(ref, names)
  if (from === null && to === null) return verb
  return to === null ? `${verb} from ${side(from)} to none`
    : from === null ? `${verb} to ${side(to)}` : `${verb} from ${side(from)} to ${side(to)}`
}

/** One change to a ticket, as "who — what". */
export const ticketActivityText = (entry: TicketActivityEntry, names: ActivityNames): string => {
  const list = (refs: readonly ActivityRef[]): string => refs.map((ref) => activityRefText(ref, names)).join(', ')
  const what: string = (() => {
    switch (entry.kind) {
      case 'work':
        return 'updated ticket work'
      case 'created':
        return 'created the ticket'
      case 'moved':
        return fromTo('moved the ticket', entry.from, entry.to, names)
      case 'status_changed':
        return fromTo('changed the status', entry.from, entry.to, names)
      case 'priority_changed':
        return fromTo('changed the priority', entry.from, entry.to, names)
      case 'type_changed':
        return fromTo('changed the type', entry.from, entry.to, names)
      case 'epic_changed':
        return fromTo('changed the epic', entry.from, entry.to, names)
      case 'assigned':
        return entry.to === null ? 'changed the assignment' : `assigned the ticket to ${activityRefText(entry.to, names)}`
      case 'unassigned':
        return entry.from === null ? 'changed the assignment'
          : `unassigned ${activityRefText(entry.from, names)}`
      case 'labels_changed':
        return [
          entry.added.length ? `added labels ${list(entry.added)}` : '',
          entry.removed.length ? `removed labels ${list(entry.removed)}` : '',
        ].filter(Boolean).join('; ') || 'changed the labels'
      case 'description_edited':
        return 'edited the description'
      case 'comment_added':
        return 'added a comment (read it with ticket_comment_list)'
      case 'comment_edited':
        return 'edited a comment'
      case 'comment_deleted':
        return 'deleted a comment'
      case 'file_added':
        return entry.added.length ? `added files ${list(entry.added)} (read one with attachment_read)`
          : 'added a file'
      case 'file_removed':
        return entry.removed.length ? `removed ${list(entry.removed)}` : 'removed a file'
      case 'repository_feedback':
        return 'verified a pull request update'
      case 'repository_feedback_sent':
        return 'sent pull request feedback to the original writer'
      case 'repository_feedback_unverified':
        return 'could not verify the pull request'
      case 'repository_feedback_partial':
        return 'verified part of the pull request update'
      case 'checklist_updated':
        return 'updated the checklist'
      case 'evals_updated':
        return 'updated the evals'
      case 'dependencies_changed':
        return 'changed what the ticket depends on'
      case 'schedule_changed':
        return fromTo('changed the due date', entry.from, entry.to, names)
    }
  })()
  return `${activityActorText(entry.actor, names)} — ${what}`
}

export const documentActivityText = (entry: DocumentActivityEntry, names: ActivityNames): string => {
  const who = activityActorText(entry.actor, names)
  switch (entry.kind) {
    case 'created':
      return `${who} — created the document`
    case 'version_saved':
      return `${who} — saved version ${entry.versionNumber}${entry.note ? ` ("${entry.note}")` : ''}`
    case 'renamed':
      return `${who} — renamed the document`
    case 'moved':
      return `${who} — moved the document`
    case 'archived':
      return `${who} — archived the document`
    case 'restored':
      return `${who} — restored the document`
    case 'published':
      return `${who} — published the document`
  }
}

type HistoryEnd = { end: ActivityPageEnd; next: string | null; retention: ActivityRetention }

/** How a page says it ended: a further page is owed, the record is complete, or the history stops here. */
export const activityEndText = (page: HistoryEnd, thing: 'document' | 'ticket'): string => page.end === 'page'
  ? `More: pass before=${page.next} for older changes.`
  : activityCloseText(page, thing)

/** The last line of a history that has no further page. */
export const activityCloseText = (page: HistoryEnd, thing: 'document' | 'ticket'): string => {
  const retained = page.retention.kind === 'with_thing'
    ? `Changes are kept for as long as the ${thing} exists.`
    : 'Saved versions are kept for as long as the document exists. Renames, moves, archiving, restoring and '
      + `publishing are kept for a limited time: none before ${page.retention.at.slice(0, 10)} are on record.`
  if (page.end === 'unavailable') {
    return 'History stops here: an older change names something you can no longer read or that no longer exists. '
      + 'It is not listed and nothing older is either. Do not report that nothing happened before this point.'
  }
  return `End of history: nothing older is on record. ${retained}`
}
