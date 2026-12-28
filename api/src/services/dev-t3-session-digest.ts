import { asRecord, type FlatMessage } from './dev-t3-local-session.js'

/** What a program reads of a T3 session: its messages within a text budget, and the questions waiting for an answer. */

const PAGE_CHARACTERS = 40_000
const MESSAGE_CHARACTERS = 8_000
const SHORTEST_CUT = 300
export const FULL_MESSAGE_CHARACTERS = 100_000

export type DigestMessage = { messageId: string; from: string; at: string | null; text: string; cutFrom?: number }

/**
 * Every message of the page stays, because the next cursor starts after the page: dropping one would lose it for
 * good. Long ones are cut harder until the page fits, and `cutFrom` gives the length of the whole text.
 */
export function digestT3Messages(messages: readonly FlatMessage[], budget = PAGE_CHARACTERS): DigestMessage[] {
  const total = (cut: number) => messages.reduce((sum, message) => sum + Math.min(message.text.length, cut), 0)
  let cut = MESSAGE_CHARACTERS
  while (cut > SHORTEST_CUT && total(cut) > budget) cut = Math.max(SHORTEST_CUT, Math.floor(cut * 0.7))
  return messages.map(message => ({
    messageId: message.id,
    from: message.kind,
    at: message.at,
    text: message.text.slice(0, cut),
    ...(message.text.length > cut ? { cutFrom: message.text.length } : {}),
  }))
}

export type PendingT3Request = {
  requestId: string
  kind: 'question' | 'approval' | 'other'
  prompt?: string
  reason?: string
  questions?: Array<{
    id: string
    question: string
    header?: string
    multiSelect?: true
    options: Array<{ value: string; label: string; description?: string }>
  }>
}

const text = (value: unknown) => typeof value === 'string' && value ? value : undefined

/** The run holds only a request's id and state; the wording is in the conversation item that asked. */
export function pendingT3Requests(runtimeRequests: readonly unknown[], items: readonly unknown[]): PendingT3Request[] {
  const asked = new Map<string, Record<string, unknown>>()
  for (const raw of items) {
    const item = asRecord(asRecord(raw)?.item)
    const type = text(item?.type)
    if (!item || !type || !['approval_request', 'user_input_request', 'secret_request'].includes(type)) continue
    const requestId = text(item.requestId) ?? text(item.id)
    if (requestId) asked.set(requestId, item)
  }
  return runtimeRequests.flatMap((raw): PendingT3Request[] => {
    const request = asRecord(raw)
    const requestId = text(request?.id)
    if (!request || !requestId || request.status !== 'pending') return []
    const item = asked.get(requestId)
    const prompt = text(item?.prompt)
    const reason = text(item?.reason)
    const shared = { requestId, ...(prompt ? { prompt } : {}), ...(reason ? { reason } : {}) }
    if (item?.type === 'user_input_request') {
      const questions = (Array.isArray(item.questions) ? item.questions : []).flatMap(entry => {
        const question = asRecord(entry)
        const id = text(question?.id)
        if (!question || !id) return []
        const options = (Array.isArray(question.options) ? question.options : []).flatMap(choice => {
          const option = asRecord(choice)
          const value = text(option?.value) ?? text(option?.label)
          const description = text(option?.description)
          return value ? [{ value, label: text(option?.label) ?? value, ...(description ? { description } : {}) }] : []
        })
        const header = text(question.header)
        return [{ id, question: text(question.question) ?? '', ...(header ? { header } : {}),
          ...(question.multiSelect === true ? { multiSelect: true as const } : {}), options }]
      })
      return [{ ...shared, kind: 'question', questions }]
    }
    return [{ ...shared, kind: item?.type === 'approval_request' ? 'approval' : 'other' }]
  })
}
