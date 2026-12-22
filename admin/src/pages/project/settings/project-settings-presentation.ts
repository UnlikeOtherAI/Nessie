/**
 * What Project › Settings says when the server refuses a change.
 *
 * The API's own messages were written for its logs — they name "executors",
 * "knowledge spaces" and the sign-in provider's product — so each refusal a
 * person can meet here is said again in the page's words, by code, with the
 * place that fixes it where there is one. Unknown codes receive a localised
 * generic refusal rather than rendering untranslated server prose.
 * Pure, so the words are pinned without rendering React.
 */

import { ApiClientError } from '@nessie/client-core'
import i18n from '../../../i18n/i18n'

export type ProjectVisibility = 'public' | 'protected'

const errorCode = (cause: unknown): string | undefined =>
  cause instanceof ApiClientError ? cause.code : undefined

const projectText = (key: string): string =>
  i18n.t(key, { ns: 'projects' })

/** A refused save on General or People. */
export const projectChangeRefusal = (cause: unknown): string => {
  switch (errorCode(cause)) {
    case 'TEAM_NAME_MANAGED_BY_SSO':
      return projectText('projectSettings.changeRefusal.teamNameManaged')
    case 'TEAM_PROJECT_MEMBERSHIP_MANAGED_BY_SSO':
      return projectText('projectSettings.changeRefusal.membershipManaged')
    case 'PROJECT_ABBREVIATION_TAKEN':
      return projectText('projectSettings.changeRefusal.abbreviationTaken')
    case 'PROJECT_ABBREVIATION_INVALID':
      return projectText('projectSettings.changeRefusal.abbreviationInvalid')
    case 'PROJECT_NOT_FOUND':
      return projectText('projectSettings.unavailable')
    default:
      return projectText('projectSettings.changeRefusal.generic')
  }
}

export type DeleteBlock = {
  /** Where the person fixes it, when there is a page for that here. */
  doorway?: { label: string; to: string }
  sentence: string
}

type ServerBlock = { code?: unknown; message?: unknown }

const serverBlocks = (cause: unknown): ServerBlock[] => {
  if (!(cause instanceof ApiClientError)) return []
  const details = cause.details as { blocks?: unknown } | undefined
  return Array.isArray(details?.blocks) ? (details.blocks as ServerBlock[]) : []
}

const blockFor = (projectId: string, block: ServerBlock): DeleteBlock => {
  switch (block.code) {
    case 'PROJECT_HAS_KNOWLEDGE':
      return {
        doorway: { label: projectText('projectSettings.delete.openDocuments'), to: `/projects/${projectId}/docs` },
        sentence: projectText('projectSettings.delete.hasDocuments'),
      }
    case 'PROJECT_HAS_EXECUTORS':
      return {
        doorway: { label: projectText('projectSettings.delete.openComputers'), to: '/admin/computers' },
        sentence: projectText('projectSettings.delete.hasComputers'),
      }
    case 'PROJECT_HAS_EXTERNAL_TEAMS':
      return {
        sentence: projectText('projectSettings.delete.mirrorsTeam'),
      }
    default:
      return {
        sentence: projectText('projectSettings.delete.genericBlock'),
      }
  }
}

/**
 * Why a delete was refused, one line per reason. The route sends every
 * blocking family at once so nobody is sent round the loop once per family;
 * a refusal without that list is still said, in one line.
 */
export const projectDeleteRefusal = (projectId: string, cause: unknown): DeleteBlock[] => {
  const blocks = serverBlocks(cause)
  if (blocks.length > 0) return blocks.map((block) => blockFor(projectId, block))
  if (errorCode(cause) === 'PROJECT_NOT_EMPTY') {
    return [{ sentence: projectText('projectSettings.delete.notEmpty') }]
  }
  return [{ sentence: projectText('projectSettings.delete.failed') }]
}
