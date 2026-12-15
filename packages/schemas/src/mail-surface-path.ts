import type { MailPresentToolInput } from './connected-mail.js'

export const reviewUrlForMailPresentation = (input: MailPresentToolInput): string => {
  const account = encodeURIComponent(input.accountId)
  const base = `/channels/inbox/mail/${input.source}/${account}`
  const query = new URLSearchParams()
  if (input.folder) query.set('folder', input.folder)
  if (input.mode === 'account') return query.size > 0 ? `${base}?${query.toString()}` : base
  if (input.mode === 'thread' && input.threadId) {
    return `${base}/threads/${encodeURIComponent(input.threadId)}${query.size > 0 ? `?${query.toString()}` : ''}`
  }
  if (input.threadId) query.set('threadId', input.threadId)
  if (input.draftId) query.set('draftId', input.draftId)
  const suffix = query.size > 0 ? `?${query.toString()}` : ''
  return `${base}/compose${suffix}`
}
