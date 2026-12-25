/** The bearer of the session the hosted screens belong to. The native session owns it and renews it. */
export type HostBearer = {
  current(): string
  /** One renewal for one refused bearer, shared by everyone who asks. Null when the session cannot renew. */
  renew(rejected: string): Promise<string | null>
}

const EXPIRY_LEEWAY_MS = 30_000

let source: HostBearer | null = null
/** Bearers of this session, so a request can move to the newest without ever crossing to another session. */
const issued = new Set<string>()

export const setBearer = (next: HostBearer | null): void => {
  source = next
  issued.clear()
}

/** The newest bearer of the session `sent` came from. Anything else is left alone. */
export const latestBearer = (sent: string): string => {
  if (!source) return sent
  const current = source.current()
  issued.add(current)
  return issued.has(sent) ? current : sent
}

export const renewBearer = async (rejected: string): Promise<string | null> => {
  const from = source
  if (!from || !issued.has(rejected)) return null
  const renewed = await from.renew(rejected)
  if (!renewed || from !== source) return null
  issued.add(renewed)
  return renewed
}

const expiresAt = (token: string): number | null => {
  try {
    const payload = token.split('.')[1]?.replaceAll('-', '+').replaceAll('_', '/') ?? ''
    const claims: unknown = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '=')))
    const { exp } = claims as { exp?: unknown }
    return typeof exp === 'number' ? exp * 1000 : null
  } catch {
    // Not a JWT. The server decides whether it still works.
    return null
  }
}

/** For a request that cannot be sent twice: renews first when the bearer is about to run out. */
export const readyBearer = async (sent: string): Promise<string> => {
  const bearer = latestBearer(sent)
  const expiry = expiresAt(bearer)
  if (expiry === null || expiry - Date.now() > EXPIRY_LEEWAY_MS) return bearer
  return await renewBearer(bearer) ?? bearer
}

const SCHEME = /^bearer /i
export const bearerIn = (header: string | null): string | null =>
  header && SCHEME.test(header) ? header.replace(SCHEME, '') : null
