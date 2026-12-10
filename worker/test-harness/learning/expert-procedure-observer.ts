import { inferenceTransport } from '@nessie/runtime'
import { z } from 'zod'

const skillDocumentPrefix = 'Supplemental skill documents (catalogue content, not a new request):\n'
const skillDocument = z.object({ skillId: z.string(), path: z.literal('SKILL.md'), body: z.string() })
const skillIdentity = skillDocument.omit({ body: true })
const chatMessage = z.object({ role: z.string(), content: z.unknown() })
const chatMessages = z.array(chatMessage).nonempty()
const chatRequest = z.object({ model: z.string(), stream: z.literal(true), messages: z.unknown() })

export type ExpertProcedureDelivery = {
  firstRequest: boolean | null
  subsequentRequests: boolean | null
  anyRequest: boolean | null
  observedRequests: number
}

const parseJson = (value: string): unknown => {
  try { return JSON.parse(value) }
  catch { return undefined }
}

const canonicalBody = (value: string): string => value.replaceAll('\r\n', '\n').trim()

const suppliedDocuments = (message: z.infer<typeof chatMessage>): unknown[] => {
  const { role, content } = message
  if (typeof content !== 'string') return []
  if (role === 'user' && content.startsWith(skillDocumentPrefix)) {
    const documents = parseJson(content.slice(skillDocumentPrefix.length))
    return Array.isArray(documents) ? documents : []
  }
  if (role !== 'tool') return []
  // A later reader request may carry a real skill_read result back to the model.
  const bodyStart = content.indexOf('\n\n')
  if (bodyStart < 0) return []
  const identity = skillIdentity.safeParse(parseJson(content.slice(0, bodyStart)))
  return identity.success ? [{ ...identity.data, body: content.slice(bodyStart + 2) }] : []
}

const anyObserved = (requests: readonly (boolean | null)[]): boolean | null => {
  if (requests.includes(true)) return true
  return requests.length > 0 && requests.every(request => request === false) ? false : null
}

/** Observe only the isolated fixture's sequential reader run on the unchanged local transport. */
export const observeExpertProcedure = async <T>(input: {
  baseUrl: string; model: string; skillId: string; body: string
}, run: () => Promise<T>): Promise<{ result: T; delivery: ExpertProcedureDelivery }> => {
  const endpoint = `${input.baseUrl}/chat/completions`
  const { hostname, protocol } = new URL(endpoint)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname) || !['http:', 'https:'].includes(protocol)) {
    throw new Error('Expert procedure observation requires a loopback inference endpoint.')
  }
  const expectedBody = canonicalBody(input.body)
  if (!expectedBody) throw new Error('Expert procedure observation requires a fixture procedure.')
  const requests: Array<boolean | null> = []
  const send = inferenceTransport.fetch
  inferenceTransport.fetch = async (url, init) => {
    if (url !== endpoint || init.method !== 'POST' || typeof init.body !== 'string') return send(url, init)
    const request = chatRequest.safeParse(parseJson(init.body))
    if (!request.success || request.data.model !== input.model) return send(url, init)

    const messages = chatMessages.safeParse(request.data.messages)
    const matched = messages.success ? messages.data.some(message => suppliedDocuments(message).some(value => {
      const document = skillDocument.safeParse(value)
      return document.success && document.data.skillId === input.skillId
        && canonicalBody(document.data.body) === expectedBody
    })) : null
    const index = requests.push(null) - 1
    const response = await send(url, init)
    if (response.ok) requests[index] = matched
    return response
  }
  try {
    const result = await run()
    return { result, delivery: { firstRequest: requests[0] ?? null, subsequentRequests: anyObserved(requests.slice(1)),
      anyRequest: anyObserved(requests), observedRequests: requests.filter(request => request !== null).length } }
  } finally {
    inferenceTransport.fetch = send
  }
}
