import { isAdminRole, type KnowledgePageSummary, type SecretRecord } from '@nessie/schemas'

import { userDisplayLabel } from '../../lib/user-display-label'
import { parseLoginDescription, type LoginDetails } from './login-record'

/**
 * What the Safe draws, worked out from rows existing reads return. Pure, so its
 * rules are tested without a browser.
 */

export type SafeLogin = LoginDetails & { reference: string; updatedAt: string }

/** Live secrets of the parents' project as logins, by what they are for. Metadata only: no read returns a value. */
export const safeLogins = (secrets: readonly SecretRecord[], projectId: string): SafeLogin[] =>
  secrets
    .filter((secret) => secret.scopeType === 'project' && secret.scopeId === projectId && secret.status === 'active')
    .map((secret) => ({
      ...parseLoginDescription(secret.description, secret.provider ?? secret.name),
      reference: secret.reference,
      updatedAt: secret.rotatedAt ?? secret.updatedAt,
    }))
    .sort((left, right) => left.for.localeCompare(right.for))

/** Every file of the space, newest first; the folders a work team keeps there are not shown. */
export const safeDocuments = (pages: readonly KnowledgePageSummary[]): KnowledgePageSummary[] =>
  pages
    .filter((page) => page.kind !== 'folder' && page.status !== 'archived' && !page.deletedAt)
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))

/** What the roster says of one person, whichever source answered (`GET /api/people?team=`). */
export type RosterPerson = {
  displayName?: string | null
  orgRole?: string | null
  teamRole?: string | null
  userId?: string
}

export type SafePerson = { name: string; parent: boolean; userId: string }

/** The family's people who have signed in, parents first. */
export const safePeople = (rows: readonly RosterPerson[]): SafePerson[] =>
  rows
    .filter((row): row is RosterPerson & { userId: string } => typeof row.userId === 'string')
    .map((row) => ({
      name: userDisplayLabel(row.displayName ?? null),
      parent: isAdminRole(row.orgRole ?? '') || isAdminRole(row.teamRole ?? ''),
      userId: row.userId,
    }))
    .sort((left, right) => Number(right.parent) - Number(left.parent) || left.name.localeCompare(right.name))
