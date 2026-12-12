/**
 * A link that must survive signing in.
 *
 * A program connecting to Nessie sends the person to the Programs page with a
 * one-shot instruction in the address: `?authorize=` when ChatGPT or Claude
 * signs in through OAuth, `?code=` when a CLI agent printed a device code.
 * Signed out, the shell sends them to `/login` first, and before this they
 * landed on `/channels` afterwards — with the program still waiting on a
 * decision nobody was shown, and nothing on screen saying so.
 *
 * Deliberately only these links. Returning every signed-out deep link after
 * sign-in would also return the *next* person to sign in on this device to the
 * last person's page; a program's sign-in is different because the person who
 * clicked it is, by construction, the one now signing in to answer it.
 */

const CONTINUABLE_PATH = /^\/(?:settings|admin\/personal)\/security$/
const CONTINUABLE_INTENTS = ['authorize', 'code'] as const
const MAX_CONTINUATION_LENGTH = 512

/** Router state the shell hands `/login` with, when the arrival is one of these. */
export type SignInContinuationState = { continueTo: string }

const continuable = (pathname: string, search: string): boolean => {
  if (/^\/site-agent\/sign-in\/[A-Za-z0-9_-]{3,128}$/.test(pathname)) {
    const params = new URLSearchParams(search)
    return /^[0-9a-f-]{36}$/i.test(params.get('attempt') ?? '')
  }
  const params = new URLSearchParams(search)
  if (pathname === '/settings/accounts') {
    return params.size === 2 && params.get('tab') === 'tickets'
      && /^[A-Za-z0-9_-]{43}$/.test(params.get('boardState') ?? '')
  }
  if (!CONTINUABLE_PATH.test(pathname)) return false
  return CONTINUABLE_INTENTS.some((name) => params.has(name))
}

export const signInContinuationState = (
  location: { pathname: string; search: string },
): SignInContinuationState | undefined =>
  continuable(location.pathname, location.search)
    ? { continueTo: `${location.pathname}${location.search}` }
    : undefined

/**
 * The path to continue to after sign-in, read back from router state and
 * checked again: state can be written by anything that navigates, so only a
 * same-origin path to one of these links is honoured.
 */
export const signInContinuationOf = (state: unknown): string | null => {
  if (typeof state !== 'object' || state === null) return null
  const value = (state as { continueTo?: unknown }).continueTo
  if (typeof value !== 'string' || value.length > MAX_CONTINUATION_LENGTH) return null
  if (!value.startsWith('/') || value.startsWith('//')) return null
  const queryAt = value.indexOf('?')
  if (queryAt < 0) return null
  return continuable(value.slice(0, queryAt), value.slice(queryAt)) ? value : null
}
