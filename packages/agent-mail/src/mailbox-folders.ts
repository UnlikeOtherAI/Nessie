import { withImap, type MailboxClientOptions, type MailboxEndpoints } from './mailbox-client.js'
import type { ImapSession } from './imap.js'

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

/** Provider LIST responses are structural folder identity and special-use flags. */
export const mailboxFoldersFromList = (
  responses: readonly { text: string; literals: readonly Buffer[] }[],
): Array<{ id: string; name: string; excluded: boolean }> => responses.flatMap((response) => {
    const match = /^\* LIST \(([^)]*)\) (?:NIL|"(?:[^"\\]|\\.)*") (.*)$/iu.exec(response.text)
    if (!match || /(?:^|\s)\\Noselect(?:\s|$)/iu.test(match[1] ?? '')) return []
    const raw = response.literals[0]?.toString('utf8') ?? (match[2] ?? '')
    const id = raw.startsWith('"') ? raw.slice(1, -1).replace(/\\(["\\])/gu, '$1') : raw.trim()
    if (!id || id.length > 500) return []
    return [{ id, name: decodeFolderName(id), excluded: /(?:^|\s)\\(?:Junk|Trash|Sent)(?:\s|$)/iu.test(match[1] ?? '') }]
  })

/** Request advertised roles: ordinary LIST may omit special-use attributes. */
export const mailboxFoldersFromSession = async (
  session: Pick<ImapSession, 'capabilities' | 'run'>,
): Promise<Array<{ id: string; name: string; excluded: boolean }>> => {
  const capabilities = await session.capabilities()
  const parts = ['LIST ', { literal: '' }, ' ', { literal: '*' }]
  if (capabilities.has('SPECIAL-USE')) parts.push(' RETURN (SPECIAL-USE)')
  const result = await session.run(parts)
  return mailboxFoldersFromList(result.untagged)
}

/** Provider LIST is authoritative. No synthetic Inbox/Spam rows or name guessing. */
export const listMailboxFolders = async (
  endpoints: MailboxEndpoints, options: MailboxClientOptions,
): Promise<Array<{ id: string; name: string; excluded: boolean }>> =>
  withImap(endpoints, options, mailboxFoldersFromSession)
