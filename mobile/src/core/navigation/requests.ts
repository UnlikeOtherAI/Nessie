import { NATIVE_UUID_RE } from '@nessie/screen-bar'
import { pathnameOf, queryOf } from './address'

/** What a native list or menu asks to create, as the address that creates it. */
export const creationAddress = (value: string): string | null => {
  switch (value) {
    case 'message': return '/channels/new'
    case 'channel': case 'project': case 'ticket': case 'website': return `/compose/${value}`
    case 'agent': return '/admin/agents/new'
  }
  const project = /^channel:([a-zA-Z0-9_-]+)$/.exec(value)?.[1]
  return project ? `/compose/channel?projectId=${project}` : null
}

/** `channel/thread/root/message`, four ids: the conversation that holds the message, opened at it. */
export const messageAddress = (value: string): string | null => {
  const parts = value.split('/')
  const [channelId, threadId, rootMessageId, messageId] = parts
  if (parts.length !== 4 || !parts.every(part => NATIVE_UUID_RE.test(part))) return null
  if (!channelId || !threadId || !rootMessageId || !messageId) return null
  const thread = `/channels/${channelId}/threads/${threadId}`
  return `${rootMessageId === messageId ? thread : `${thread}/replies/${rootMessageId}`}?message=${messageId}`
}

/**
 * Where a confirmed sheet leaves the person, when that is not the screen
 * beneath: a deleted contact list cannot stay open.
 */
export const confirmedAddress = (sheet: string, beneath: string | null): string | null => {
  if (pathnameOf(sheet) !== '/compose/clients-list') return null
  const deleted = new URLSearchParams(queryOf(sheet)).get('delete')
  const open = beneath === null ? null : new URLSearchParams(queryOf(beneath)).get('list')
  return deleted && deleted === open ? '/comms/customers?view=people' : null
}
