import { ApiClientError } from '@nessie/client-core'
import { z } from 'zod'
import { assertCurrentTeamContent, scopedContentStorageKey,
  type TeamContentContext } from '../../lib/team-content-context'

export const CreationInputSchema = z.object({
  name: z.string().min(1).max(100), slug: z.string().min(2).max(63).optional(),
  idempotencyKey: z.string().min(8).max(200), organizationWide: z.boolean().optional(),
  region: z.enum(['UK', 'US', 'EUROPE']).optional(),
})
export type CreateInput = z.infer<typeof CreationInputSchema>
const PendingCreationSchema = z.object({
  version: z.literal(1), path: z.enum(['/api/teams/organizations', '/api/teams/teams']),
  input: CreationInputSchema, createdAt: z.number().finite(),
})
export type PendingCreation = z.infer<typeof PendingCreationSchema>

const prefix = (context: TeamContentContext) => scopedContentStorageKey('creation:v1:', context)
const entryKey = (context: TeamContentContext, id: string) => {
  const base = prefix(context)
  if (!base) throw new DOMException('No team is admitted.', 'AbortError')
  return base + encodeURIComponent(id)
}

/** Each intent has its own key, so another tab cannot overwrite a pending one. */
export const retainCreation = (context: TeamContentContext, value: PendingCreation): void => {
  assertCurrentTeamContent(context)
  const validated = PendingCreationSchema.parse(value)
  const key = entryKey(context, validated.input.idempotencyKey)
  const existing = localStorage.getItem(key)
  if (existing) {
    const prior = PendingCreationSchema.parse(JSON.parse(existing))
    if (prior.path !== validated.path || JSON.stringify(prior.input) !== JSON.stringify(validated.input)) {
      throw new ApiClientError('The original creation request is still pending.', 'CREATION_KEY_CONFLICT', 409)
    }
    return
  }
  const bytes = JSON.stringify(validated)
  localStorage.setItem(key, bytes)
  if (localStorage.getItem(key) !== bytes) throw new Error('The creation request could not be retained.')
}

export const pendingCreation = (context: TeamContentContext): PendingCreation | null => {
  const base = prefix(context)
  if (!base) return null
  try {
    const values: PendingCreation[] = []
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (!key?.startsWith(base)) continue
      try {
        const parsed = PendingCreationSchema.safeParse(JSON.parse(localStorage.getItem(key) ?? 'null'))
        if (parsed.success) values.push(parsed.data)
      } catch { /* An unrelated damaged entry cannot hide another retained request. */ }
    }
    return values.sort((a, b) => a.createdAt - b.createdAt)[0] ?? null
  } catch { return null }
}

export const finishCreation = (context: TeamContentContext, id: string): void => {
  localStorage.removeItem(entryKey(context, id))
}

const inFlight = new Map<string, Promise<unknown>>()
/** The rail and phone header can mount the same recovery doorway together. */
export const runCreationOnce = async <T>(
  context: TeamContentContext, id: string, work: () => Promise<T>,
): Promise<T> => {
  const key = `${context.generation}:${id}`
  const existing = inFlight.get(key)
  if (existing) return existing as Promise<T>
  const promise = work()
  inFlight.set(key, promise)
  try { return await promise }
  finally { if (inFlight.get(key) === promise) inFlight.delete(key) }
}

/** These refusals happen before creation and permit correcting the form. */
export const creationInputRefused = (error: unknown): boolean => error instanceof ApiClientError
  && ['ORG_SLUG_TAKEN', 'TEAM_SLUG_TAKEN', 'VALIDATION_ERROR'].includes(error.code ?? '')

export const retryableCreationFailure = (error: unknown): boolean =>
  error instanceof TypeError || error instanceof SyntaxError || error instanceof ApiClientError
    && (error.status >= 500 || [408, 429].includes(error.status) || error.code === 'INVALID_RESPONSE')

const waitForRetry = (delayMs: number, signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  const abort = () => { clearTimeout(timer); reject(new DOMException('The content context changed.', 'AbortError')) }
  const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, delayMs)
  if (signal.aborted) abort()
  else signal.addEventListener('abort', abort, { once: true })
})

/** No new key, saved bearer, or ambient account is used by a retry. */
export const recoverCreation = async <T>(
  context: TeamContentContext,
  request: () => Promise<T>,
  pause = waitForRetry,
): Promise<T> => {
  for (let attempt = 0; ; attempt += 1) {
    assertCurrentTeamContent(context)
    try {
      const result = await request()
      assertCurrentTeamContent(context)
      return result
    } catch (error) {
      assertCurrentTeamContent(context)
      if (!retryableCreationFailure(error)) throw error
      await pause(Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5)), context.signal)
    }
  }
}
