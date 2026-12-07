import type { MicrosoftGraphClient } from './client.js'
import { FLAGGED_FOLDER, microsoftFolderIdFor } from './mail-folders.js'
import {
  conversationFilter, IMMUTABLE_MAIL_IDS, MAIL_FOLDERS, MAIL_MESSAGES, mailPages, mailPathId, mailQuery,
  messagePath, type GraphMailMessage,
} from './mail-graph.js'

export type MicrosoftMailOrganiseInput = {
  folder?: string
  uidValidity?: number
  threadIds: string[]
  action: 'mark_read' | 'mark_unread' | 'flag' | 'unflag' | 'archive' | 'trash' | 'move' | 'labels'
  targetFolder?: string
  addLabelIds?: string[]
  removeLabelIds?: string[]
}

const categoryUpdate = (message: GraphMailMessage, input: MicrosoftMailOrganiseInput): string[] | undefined => {
  const current = message.categories ?? []
  const categories = new Map(current.map((name) => [name.toLowerCase(), name]))
  for (const name of input.removeLabelIds ?? []) categories.delete(name.toLowerCase())
  for (const name of input.addLabelIds ?? []) {
    if (!categories.has(name.toLowerCase())) categories.set(name.toLowerCase(), name)
  }
  const updated = [...categories.values()]
  return JSON.stringify(updated) === JSON.stringify(current) ? undefined : updated
}

const patchFor = (message: GraphMailMessage, input: MicrosoftMailOrganiseInput): object | undefined => {
  switch (input.action) {
    case 'mark_read': return message.isRead === true ? undefined : { isRead: true }
    case 'mark_unread': return message.isRead === false ? undefined : { isRead: false }
    case 'flag': return message.flag?.flagStatus === 'flagged' ? undefined : { flag: { flagStatus: 'flagged' } }
    case 'unflag': return message.flag?.flagStatus === 'notFlagged' ? undefined : { flag: { flagStatus: 'notFlagged' } }
    case 'labels': {
      const categories = categoryUpdate(message, input)
      return categories ? { categories } : undefined
    }
    default: return undefined
  }
}

export const organiseMicrosoftThreads = async (
  client: MicrosoftGraphClient, accessToken: string, input: MicrosoftMailOrganiseInput,
): Promise<{ updatedCount: number; threadIds: string[] }> => {
  const target = input.action === 'archive' || input.action === 'trash' ? input.action : input.targetFolder
  const moves = ['archive', 'trash', 'move'].includes(input.action)
  if (moves && (!target || ['all', FLAGGED_FOLDER].includes(target.toLowerCase()))) {
    throw new Error('[comms-microsoft] Moving mail requires a real destination folder')
  }
  if (input.threadIds.length > 100) throw new Error('[comms-microsoft] Too many mail conversations')
  const destinationId = moves && target ? await microsoftFolderIdFor(client, accessToken, target) : undefined
  const selected = input.folder?.toLowerCase()
  const sourceId = input.folder && selected !== 'all' && selected !== FLAGGED_FOLDER
    ? await microsoftFolderIdFor(client, accessToken, input.folder) : undefined
  const endpoint = sourceId ? MAIL_FOLDERS + '/' + mailPathId(sourceId) + '/messages' : MAIL_MESSAGES

  const changed: string[] = []
  for (const threadId of new Set(input.threadIds)) {
    const url = mailQuery(endpoint, {
      $filter: conversationFilter(threadId) + (selected === FLAGGED_FOLDER ? " and flag/flagStatus eq 'flagged'" : ''),
      $select: 'id,conversationId,isRead,flag,parentFolderId,categories',
      $top: '100',
    })
    const messages = new Map<string, GraphMailMessage>()
    let more = false
    for await (const page of mailPages<GraphMailMessage>(client, accessToken, url, 'messages.organiseList')) {
      for (const message of page.value ?? []) {
        if (message.id && message.conversationId === threadId) messages.set(message.id, message)
      }
      more = Boolean(page['@odata.nextLink'])
    }
    if (more) throw new Error('[comms-microsoft] Graph returned too many pages for this conversation')
    let updated = false
    for (const [id, message] of messages) {
      if (selected === FLAGGED_FOLDER && message.flag?.flagStatus !== 'flagged') continue
      if (destinationId) {
        if (message.parentFolderId === destinationId) continue
        await client.mailRequest<void>(accessToken, 'messages.move', messagePath(id) + '/move', {
          method: 'POST', body: { destinationId }, headers: { Prefer: IMMUTABLE_MAIL_IDS },
        })
      } else {
        const body = patchFor(message, input)
        if (!body) continue
        await client.mailRequest<void>(accessToken, 'messages.organisePatch', messagePath(id), {
          method: 'PATCH', body, headers: { Prefer: IMMUTABLE_MAIL_IDS },
        })
      }
      updated = true
    }
    if (updated) changed.push(threadId)
  }
  return { updatedCount: changed.length, threadIds: changed }
}
