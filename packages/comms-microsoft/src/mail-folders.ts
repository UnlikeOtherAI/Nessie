import type { MicrosoftGraphClient, MicrosoftMailFolder, MicrosoftWellKnownMailFolder } from './client.js'
import { MicrosoftApiError } from './errors.js'
import { MAIL_FOLDERS, mailCount, mailPages, mailQuery } from './mail-graph.js'

const FOLDER_ROLES = {
  inbox: 'inbox',
  drafts: 'drafts',
  sentitems: 'sent',
  archive: 'archive',
  deleteditems: 'trash',
  junkemail: 'junk',
} as const satisfies Record<MicrosoftWellKnownMailFolder, string>

export type MicrosoftMailFolderSummary = {
  id: string
  name: string
  role: typeof FOLDER_ROLES[MicrosoftWellKnownMailFolder] | 'flagged' | 'custom'
  unreadCount: number
  totalCount?: number
  selectable: boolean
}

type GraphFolder = MicrosoftMailFolder & { unreadItemCount?: number; totalItemCount?: number }
export const FLAGGED_FOLDER = 'flagged'
export const EXCLUDED_EXTERNAL_WELL_KNOWN_FOLDERS: readonly MicrosoftWellKnownMailFolder[] = [
  'drafts',
  'junkemail',
  'deleteditems',
]

export const isExcludedExternalFolderName = (folder: string): boolean => {
  const name = folder.trim().toLowerCase()
  return name === 'draft' || name === 'drafts' || name === 'spam' || name === 'junk'
    || name === 'junkemail' || name === 'trash' || name === 'deleteditems'
}

const knownName = (folder: string): MicrosoftWellKnownMailFolder | undefined => {
  const name = folder.toLowerCase()
  switch (name) {
    case 'sent': return 'sentitems'
    case 'trash': return 'deleteditems'
    case 'spam':
    case 'junk': return 'junkemail'
    default: return Object.hasOwn(FOLDER_ROLES, name) ? name as MicrosoftWellKnownMailFolder : undefined
  }
}

export const microsoftFolderIdFor = (
  client: MicrosoftGraphClient, accessToken: string, folder: string, signal?: AbortSignal,
): Promise<string> => {
  const known = knownName(folder)
  return known ? client.wellKnownFolderId(accessToken, known, signal) : Promise.resolve(folder)
}

export const listMicrosoftFolders = async (
  client: MicrosoftGraphClient, accessToken: string,
): Promise<MicrosoftMailFolderSummary[]> => {
  const found = new Map<string, GraphFolder>()
  // The v1.0 folder resource can omit wellKnownName. Resolve opaque IDs through
  // the locale-independent endpoints instead of matching display names.
  for await (const page of mailPages<GraphFolder>(client, accessToken,
    mailQuery(MAIL_FOLDERS, { $top: '100' }), 'mailFolders.list')) {
    for (const folder of page.value ?? []) {
      if (folder.id) found.set(folder.id, folder)
    }
  }

  const roles = new Map<string, MicrosoftMailFolderSummary['role']>()
  for (const folder of found.values()) {
    const known = knownName(folder.wellKnownName ?? folder.id ?? '')
    if (folder.id && known) roles.set(folder.id, FOLDER_ROLES[known])
  }
  const declared = new Set(roles.values())
  if (roles.size < found.size) {
    await Promise.all((Object.keys(FOLDER_ROLES) as MicrosoftWellKnownMailFolder[]).map(async (known) => {
      const role = FOLDER_ROLES[known]
      if (declared.has(role)) return
      try {
        const id = await microsoftFolderIdFor(client, accessToken, known)
        roles.set(id, role)
      } catch (error) {
        if (!(error instanceof MicrosoftApiError && error.status === 404)) throw error
      }
    }))
  }

  const result: MicrosoftMailFolderSummary[] = []
  for (const [id, folder] of found) {
    result.push({
      id,
      name: (folder.displayName || id).slice(0, 500),
      role: roles.get(id) ?? 'custom',
      unreadCount: mailCount(folder.unreadItemCount),
      ...(folder.totalItemCount === undefined ? {} : { totalCount: mailCount(folder.totalItemCount) }),
      selectable: true,
    })
  }
  return [...result, { id: FLAGGED_FOLDER, name: 'Flagged', role: 'flagged', unreadCount: 0, selectable: true }]
}
