import type { TFunction } from 'i18next'
import type { ActivityRef, DelegatedTicketOwner } from '@nessie/schemas'
import type { ActivityItem, ActivityThing } from '../../../lib/activity-feed'

/**
 * The words a change needs that are not the Activity group's own: what a
 * status and a priority are called, how a day is written, and who a person or
 * an agent is. The group supplies them from the screen it stands on, so this
 * file stays a pure function of a change and can be checked without a render.
 */
export type ActivityWords = {
  t: TFunction<'common'>
  projects: TFunction<'projects'>
  date: (day: string) => string
  /** A person or an agent a change names, by name; "someone" when no directory names them. */
  who: (ref: Extract<ActivityRef, { kind: 'agent' | 'user' }>) => string
  /** Somebody's own assistant, attributed to its owner as every ticket surface does. */
  delegated: (owner: DelegatedTicketOwner) => string
}

/** What a change names, in words. A thing with no name now reads as untitled, never as blank. */
export const activityRefName = (ref: ActivityRef, words: ActivityWords): string => {
  switch (ref.kind) {
    case 'column':
    case 'epic':
    case 'file':
    case 'label':
    case 'type':
      return ref.name || words.t('activity.untitled')
    case 'user':
    case 'agent':
      return words.who(ref)
    case 'delegated':
      return words.delegated(ref.owner)
    case 'status':
      return words.projects(`task.status.${ref.value}`)
    case 'priority':
      return words.projects(`taskDialog.priority.${ref.value}`)
    case 'date':
      return words.date(ref.value)
  }
}

const list = (refs: readonly ActivityRef[], words: ActivityWords): string =>
  refs.map((ref) => activityRefName(ref, words)).join(', ')

/**
 * What happened, as the verb phrase after the author's name: "moved it from To
 * do to In progress". Each side is named only when the change has it, so a
 * cleared type or a set due date reads as what it was rather than as a change
 * to "none".
 */
export const activityChange = (item: ActivityItem, words: ActivityWords, thing: ActivityThing): string => {
  const { t } = words
  const say = (key: string, params?: Record<string, string>) => t(`activity.change.${key}`, params)
  const from = item.from === null ? null : activityRefName(item.from, words)
  const to = item.to === null ? null : activityRefName(item.to, words)
  // A change with both sides says "from … to …"; with one, it says which; with
  // neither, that it changed.
  const fromTo = (noun: string) => from !== null && to !== null ? say(`${noun}.fromTo`, { from, to })
    : to !== null ? say(`${noun}.to`, { to })
      : from !== null ? say(`${noun}.from`, { from }) : say(`${noun}.none`)

  switch (item.kind) {
    case 'created':
      return say('created', { thing: t(`activity.thing.${thing}`) })
    case 'moved':
      return fromTo('moved')
    case 'status_changed':
      return fromTo('status')
    case 'priority_changed':
      return fromTo('priority')
    case 'type_changed':
      return fromTo('type')
    case 'epic_changed':
      return fromTo('epic')
    case 'assigned':
      return to === null ? say('assigned.none') : say('assigned.to', { to })
    case 'unassigned':
      return from === null ? say('assigned.none') : say('unassigned.from', { from })
    case 'labels_changed': {
      const added = list(item.added, words)
      const removed = list(item.removed, words)
      // Two independent clauses, so no language needs a plural to agree with a count.
      return [
        added ? say('labels.added', { added }) : '',
        removed ? say('labels.removed', { removed }) : '',
      ].filter(Boolean).join(' ') || say('labels.none')
    }
    case 'description_edited':
      return say('description_edited')
    case 'work':
      return '' // The work history presenter supplies the complete line.
    case 'comment_added':
      return say('comment_added')
    case 'comment_edited':
      return say('comment_edited')
    case 'comment_deleted':
      return say('comment_deleted')
    case 'file_added':
      return item.added.length ? say('file.added', { files: list(item.added, words) }) : say('file.addedNone')
    case 'file_removed':
      return item.removed.length ? say('file.removed', { files: list(item.removed, words) }) : say('file.removedNone')
    case 'repository_feedback':
    case 'repository_feedback_sent':
    case 'repository_feedback_unverified':
    case 'repository_feedback_partial':
      return say(item.kind)
    case 'checklist_updated':
      return say('checklist_updated')
    case 'evals_updated':
      return say('evals_updated')
    case 'dependencies_changed':
      return say('dependencies_changed')
    case 'schedule_changed':
      return fromTo('schedule')
    case 'version_saved':
      return say('version_saved', { version: String(item.versionNumber) })
    case 'renamed':
      return say('renamed')
    case 'archived':
      return say('archived')
    case 'restored':
      return say('restored')
    case 'published':
      return say('published')
  }
}
