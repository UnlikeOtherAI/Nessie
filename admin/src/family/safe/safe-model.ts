import { isAdminRole, sanitizeHttpUrl, type KnowledgePageSummary, type SecretRecord } from '@nessie/schemas'

import { userDisplayLabel } from '../../lib/user-display-label'

/**
 * What the Safe draws, worked out from rows existing reads return. Pure, so its
 * rules are tested without a browser.
 */

/**
 * A login in the Safe is one secret of the parents' project
 * (docs/secret-management-spec.md → "Login details"): its value is the
 * password, what it is for is its description, and the user name, web address
 * and note are the secret's own fields. A secret saved on Access keys reads the
 * same way, with its name when it has no description.
 */
export type SafeLogin = {
  for: string
  note: string
  reference: string
  updatedAt: string
  userName: string
  viewerMayManage: boolean
  webAddress: string
}

/** Live secrets of the parents' project as logins, by what they are for. Metadata only: no read returns a value. */
export const safeLogins = (secrets: readonly SecretRecord[], projectId: string): SafeLogin[] =>
  secrets
    .filter((secret) => secret.scopeType === 'project' && secret.scopeId === projectId && secret.status === 'active')
    .map((secret) => ({
      for: secret.description?.trim() || secret.provider || secret.name,
      note: secret.note ?? '',
      reference: secret.reference,
      updatedAt: secret.rotatedAt ?? secret.updatedAt,
      userName: secret.userName ?? '',
      viewerMayManage: secret.viewerMayManage,
      webAddress: secret.webAddress ?? '',
    }))
    .sort((left, right) => left.for.localeCompare(right.for))

/** A web address the card may link to: the server keeps only http and https ones, and this checks again. */
export const loginHref = (webAddress: string): string | null => sanitizeHttpUrl(webAddress)

/**
 * The secret's key: `LOGIN_`, what it is for in capitals (letters and digits
 * only, accents dropped), and a random tail, so two logins for the same thing
 * never collide. A family never sees it.
 */
export const loginSecretName = (forWhat: string, random: () => string = () =>
  Math.random().toString(36).slice(2, 8)): string => {
  const stem = forWhat.normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60)
  const tail = random().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'X'
  return ['LOGIN', stem, tail].filter(Boolean).join('_')
}

/** Every file of the space, newest first; the folders a work team keeps there are not shown. */
export const safeDocuments = (pages: readonly KnowledgePageSummary[]): KnowledgePageSummary[] =>
  pages
    .filter((page) => page.kind !== 'folder' && page.status !== 'archived' && !page.deletedAt)
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))

/** What the roster says of one person, whichever source answered (`GET /api/v1/identity/people?team=`). */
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
