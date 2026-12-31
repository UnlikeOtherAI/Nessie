import type { ConnectedMailFolder, ConnectedMailFolderRole } from '@nessie/schemas'

import { withImap, type MailboxClientOptions, type MailboxEndpoints } from './mailbox-client.js'
import { ImapError, type ImapSession } from './imap.js'

const decodeFolderName = (name: string): string => name.replace(/&([A-Za-z0-9+,]*)-/gu, (_match, encoded: string) => {
  if (!encoded) return '&'
  const bytes = Buffer.from(encoded.replaceAll(',', '/'), 'base64')
  if (bytes.length % 2 !== 0) return name
  for (let offset = 0; offset < bytes.length; offset += 2) {
    const first = bytes[offset] ?? 0
    bytes[offset] = bytes[offset + 1] ?? 0
    bytes[offset + 1] = first
  }
  return bytes.toString('utf16le')
})

type ListedFolder = { id: string; name: string; attributes: Set<string>; delimiter: string | null }

const parseList = (responses: readonly { text: string; literals: readonly Buffer[] }[]): ListedFolder[] =>
  responses.flatMap((response) => {
    const match = /^\* LIST \(([^)]*)\) (NIL|"(?:[^"\\]|\\.)*") (.*)$/iu.exec(response.text)
    if (!match) return []
    const raw = response.literals[0]?.toString('utf8') ?? (match[3] ?? '')
    const id = raw.startsWith('"') ? raw.slice(1, -1).replace(/\\(["\\])/gu, '$1') : raw.trim()
    if (!id || id.length > 500) return []
    const quoted = match[2] ?? 'NIL'
    return [{
      id,
      name: decodeFolderName(id),
      attributes: new Set((match[1] ?? '').toUpperCase().split(/\s+/).filter(Boolean)),
      delimiter: quoted.startsWith('"') ? quoted.slice(1, -1).replace(/\\(["\\])/gu, '$1') : null,
    }]
  })

/** Provider LIST responses are structural folder identity and special-use flags. */
export const mailboxFoldersFromList = (
  responses: readonly { text: string; literals: readonly Buffer[] }[],
): Array<{ id: string; name: string; excluded: boolean }> => {
  const listed = parseList(responses)
  // Known by role or by its conventional name: a copy of what was sent is not new mail on either kind of server.
  const roles = folderRoles(listed)
  return listed.filter((folder) => !folder.attributes.has('\\NOSELECT')).map((folder) => ({
    id: folder.id,
    name: folder.name,
    excluded: ['junk', 'trash', 'sent'].includes(roles.get(folder.id) ?? 'custom'),
  }))
}

const listFromSession = async (session: Pick<ImapSession, 'capabilities' | 'run'>) => {
  const capabilities = await session.capabilities()
  const parts = ['LIST ', { literal: '' }, ' ', { literal: '*' }]
  if (capabilities.has('SPECIAL-USE')) parts.push(' RETURN (SPECIAL-USE)')
  return (await session.run(parts)).untagged
}

/** Request advertised roles: ordinary LIST may omit special-use attributes. */
export const mailboxFoldersFromSession = async (
  session: Pick<ImapSession, 'capabilities' | 'run'>,
): Promise<Array<{ id: string; name: string; excluded: boolean }>> =>
  mailboxFoldersFromList(await listFromSession(session))

/** Provider LIST is authoritative. No synthetic Inbox/Spam rows or name guessing. */
export const listMailboxFolders = async (
  endpoints: MailboxEndpoints, options: MailboxClientOptions,
): Promise<Array<{ id: string; name: string; excluded: boolean }>> =>
  withImap(endpoints, options, mailboxFoldersFromSession)

/** Roles in the order a folder list shows them; `junk` is the contract's name for spam. */
const ROLE_ORDER: ConnectedMailFolderRole[] = [
  'inbox', 'flagged', 'drafts', 'sent', 'archive', 'junk', 'trash', 'custom',
]

const ROLE_ATTRIBUTES: Array<[string, ConnectedMailFolderRole]> = [
  ['\\INBOX', 'inbox'], ['\\FLAGGED', 'flagged'], ['\\DRAFTS', 'drafts'], ['\\SENT', 'sent'],
  ['\\ARCHIVE', 'archive'], ['\\JUNK', 'junk'], ['\\TRASH', 'trash'],
]

/**
 * Conventional names, for servers without RFC 6154 roles. These are folder
 * identifiers mail products create, not words read out of anybody's mail.
 */
const ROLE_NAMES: Partial<Record<ConnectedMailFolderRole, string[]>> = {
  flagged: ['starred', 'flagged'],
  drafts: ['drafts', 'draft', 'koncepty', 'entwürfe', 'brouillons', 'borradores', 'bozze'],
  sent: ['sent', 'sent items', 'sent messages', 'sent mail', 'odeslané', 'odeslaná pošta', 'gesendet',
    'gesendete elemente', 'envoyés', 'éléments envoyés', 'enviados', 'posta inviata'],
  archive: ['archive', 'archives', 'archiv', 'archivo', 'archivio'],
  junk: ['spam', 'junk', 'junk e-mail', 'junk email', 'nevyžádaná pošta', 'indésirables', 'correo no deseado',
    'posta indesiderata'],
  trash: ['trash', 'bin', 'deleted', 'deleted items', 'deleted messages', 'koš', 'papierkorb', 'corbeille',
    'papelera', 'cestino'],
}

/** Only a top-level folder, or one directly under INBOX or [Gmail], may be recognised by name. */
const conventionalName = (folder: ListedFolder): string => {
  const parts = folder.delimiter ? folder.name.split(folder.delimiter) : [folder.name]
  const namespaced = parts.length === 2 && ['inbox', '[gmail]', '[google mail]'].includes(parts[0]!.toLowerCase())
  return (namespaced ? parts[1]! : folder.name).normalize('NFC').toLowerCase()
}

const isSelectable = (folder: ListedFolder): boolean =>
  !folder.attributes.has('\\NOSELECT') && !folder.attributes.has('\\NONEXISTENT')

/** Each role is given once: an advertised role first, then a conventional name. */
const folderRoles = (folders: readonly ListedFolder[]): Map<string, ConnectedMailFolderRole> => {
  const roles = new Map<string, ConnectedMailFolderRole>()
  const taken = new Set<ConnectedMailFolderRole>()
  const give = (folder: ListedFolder, role: ConnectedMailFolderRole): void => {
    if (roles.has(folder.id) || taken.has(role)) return
    roles.set(folder.id, role)
    taken.add(role)
  }
  for (const folder of folders.filter(isSelectable)) {
    if (folder.id.toUpperCase() === 'INBOX') give(folder, 'inbox')
    for (const [attribute, role] of ROLE_ATTRIBUTES) if (folder.attributes.has(attribute)) give(folder, role)
  }
  for (const role of ROLE_ORDER) {
    for (const name of ROLE_NAMES[role] ?? []) {
      const folder = folders.find((candidate) => isSelectable(candidate) && !roles.has(candidate.id)
        && conventionalName(candidate) === name)
      if (folder) give(folder, role)
    }
  }
  return roles
}

const MAX_STATUS_FOLDERS = 100

/** STATUS is one command per folder; a refusal leaves that folder without counts. */
const folderStatus = async (
  session: Pick<ImapSession, 'run'>, id: string,
): Promise<{ unreadCount: number; totalCount?: number }> => {
  try {
    const result = await session.run(['STATUS ', { literal: id }, ' (MESSAGES UNSEEN)'])
    const line = result.untagged.find((response) => /^\*\s+STATUS\b/i.test(response.text))?.text ?? ''
    const counts = /\(([^()]*)\)\s*$/.exec(line)?.[1] ?? ''
    const total = /\bMESSAGES\s+(\d+)/i.exec(counts)?.[1]
    return {
      unreadCount: Number(/\bUNSEEN\s+(\d+)/i.exec(counts)?.[1] ?? 0),
      ...(total === undefined ? {} : { totalCount: Number(total) }),
    }
  } catch (error) {
    if (error instanceof ImapError && error.kind === 'protocol') return { unreadCount: 0 }
    throw error
  }
}

export const normalizedMailboxFoldersFromSession = async (
  session: Pick<ImapSession, 'capabilities' | 'run'>,
  options: { counts?: boolean } = {},
): Promise<ConnectedMailFolder[]> => {
  const listed = parseList(await listFromSession(session))
  const roles = folderRoles(listed)
  const rank = (id: string): number => ROLE_ORDER.indexOf(roles.get(id) ?? 'custom')
  const folders: ConnectedMailFolder[] = []
  let statuses = 0
  for (const folder of [...listed].sort((left, right) => rank(left.id) - rank(right.id))) {
    const selectable = isSelectable(folder)
    const count = options.counts !== false && selectable && statuses < MAX_STATUS_FOLDERS
    if (count) statuses += 1
    folders.push({
      id: folder.id,
      name: folder.name,
      role: roles.get(folder.id) ?? 'custom',
      selectable,
      ...(count ? await folderStatus(session, folder.id) : { unreadCount: 0 }),
    })
  }
  return folders
}

export const listNormalizedMailboxFolders = async (
  endpoints: MailboxEndpoints, options: MailboxClientOptions,
): Promise<ConnectedMailFolder[]> =>
  withImap(endpoints, options, (session) => normalizedMailboxFoldersFromSession(session))
