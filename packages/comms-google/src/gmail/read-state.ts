import { GMAIL_API_BASE, requestJson, type FetchLike } from '../http.js'

/** Removing UNREAD on displayed messages never marks a newly arrived reply. */
export const markGmailMessagesRead = async (
  fetchImpl: FetchLike, accessToken: string, messageIds: readonly string[],
): Promise<void> => {
  if (messageIds.length < 1 || messageIds.length > 50 || new Set(messageIds).size !== messageIds.length
    || messageIds.some((id) => !id || id.length > 500)) throw new Error('Invalid mail selection')
  const url = `${GMAIL_API_BASE}/messages/batchModify`
  const response = await fetchImpl(url, {
    method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ids: messageIds, removeLabelIds: ['UNREAD'] }),
  })
  // Gmail batchModify succeeds with an empty response, including HTTP 204.
  if (!response.ok) await requestJson(async () => response, 'messages.batchModify', url)
}

