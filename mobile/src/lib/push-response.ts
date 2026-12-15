import { pathFromPushData } from './push-navigation'

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined

const requestFromResponse = (response: unknown) => record(record(record(response)?.notification)?.request)

export const pushResponseKey = (response: unknown): string | null => {
  const action = record(response)?.actionIdentifier
  const request = requestFromResponse(response)
  const id = request?.identifier
  if (typeof action !== 'string' || !action || typeof id !== 'string' || !id
    || !record(request?.content)) return null
  return JSON.stringify([id, action])
}

/**
 * Resolves the exact internal destination from every native transport shape.
 * Direct APNs and FCM delivery encode data in `body` so Expo exposes it through
 * `content.data`; the raw payload fallback keeps already-delivered legacy APNs
 * cards actionable after the sender contract was corrected.
 */
export const pathFromNotificationResponse = (response: unknown): string | null => {
  const request = requestFromResponse(response)
  const trigger = record(request?.trigger)
  const payload = trigger?.type === 'push' ? record(trigger.payload) : undefined
  const candidates = [record(request?.content)?.data, payload?.body, payload]

  for (const data of candidates) {
    const fields = record(data)
    const path = fields && pathFromPushData(fields)
    if (path) return path
  }
  return null
}

export const createPushTapConsumer = (
  clearRetained: (key: string) => void,
): ((response: unknown) => string | null) => {
  const claimed = new Set<string>()
  return (response) => {
    const key = pushResponseKey(response)
    if (!key) return null
    const alreadyClaimed = claimed.has(key)
    if (!alreadyClaimed) {
      claimed.add(key)
      if (claimed.size > 128) {
        const oldest = claimed.values().next().value
        if (oldest !== undefined) claimed.delete(oldest)
      }
    }
    clearRetained(key)
    return alreadyClaimed ? null : pathFromNotificationResponse(response)
  }
}
