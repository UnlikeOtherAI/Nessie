import { SsoIntentSchema } from '@nessie/schemas/enterprise-sso'
import { fieldsOf, textOf } from '../navigation/read'
import { refusedAnswer, type SignInProblem } from './problems'

export type BrowserEntryHost = {
  apiOrigin: string
  /** A body makes it a POST. */
  fetch(url: string, body?: object): Promise<Response>
  /** Opens an address in the system's own browser, outside this app. */
  openBrowser(url: string): Promise<unknown>
  report(error: unknown): void
}

/** The intent of an organisation's own sign-in link, or null when the link is broken. */
export const organisationIntent = (value: string | null): string | null =>
  SsoIntentSchema.safeParse(value).data ?? null

/**
 * Takes an organisation's sign-in link to the browser, where it is finished.
 * The server names the page. The intent is good for one sign-in, so no report
 * carries it, nor the address it is part of. Returns what stopped it.
 */
export const openInBrowser = async (host: BrowserEntryHost, ssoIntent: string): Promise<SignInProblem | null> => {
  let response: Response
  try {
    response = await host.fetch(`${host.apiOrigin}/api/auth/enterprise-sso/browser-entry`, { ssoIntent })
  } catch {
    return { reason: 'offline' }
  }
  const body = fieldsOf(await response.json().catch(() => null))
  if (!response.ok) {
    return refusedAnswer(
      response.status, textOf(fieldsOf(body.error).code) || null, response.headers.get('retry-after'))
  }
  const address = textOf(fieldsOf(body.data).browserSignInUrl)
  try {
    if (!address.startsWith('https://') && !address.startsWith('http://')) throw new Error('no page')
    await host.openBrowser(address)
    return null
  } catch {
    // The system repeats the address in its own error.
    host.report(new Error('The browser did not open for an organisation’s sign-in.'))
    return { reason: 'failed' }
  }
}
