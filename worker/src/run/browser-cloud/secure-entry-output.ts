import {
  documentHoldsSecureEntry,
  findLiveSessionsForRun,
  loadSecureEntryScrub,
  topLevelDocument,
  type CdpClient,
  type CloudBrowserDeps,
  type SecureEntryScrub,
} from '@nessie/browser-cloud'
import type { Prisma, PrismaClient } from '@prisma/client'

import type { BrowserToolContext, BrowserToolOutcome } from './browser-tool-access.js'

/**
 * What a browser verb hands a model never carries a password a person entered
 * through a secure-entry card (docs/plans/2026-10-05-finance-agent/
 * handoff-and-secure-entry.md → "The scrub"). It is applied where that text
 * is assembled:
 *
 * - an observation's node names and values, before their byte bound
 *   (`sessionScrub`, handed to `observeBrowser`);
 * - every verb's whole result — the address, the title, tab lists, a
 *   download's file name, an error — where `cloudBrowserTool` settles it
 *   (`scrubVerbOutput`), so a new verb cannot forget it;
 * - a saved tab's address and title (`captureSessionTabs`).
 *
 * The values are opened with the deployment ring the worker built its browser
 * dependencies with (`CloudBrowserDeps.encryptionSecret`). The scrub is
 * exact-match: a page that transforms the value before showing it defeats it,
 * which is why a password field's own value is withheld outright and
 * `browser_download` refuses on the document the value went into.
 */

/** A value that cannot be checked is a value that cannot be masked: return nothing of the page. */
export const SECURE_ENTRY_UNCHECKABLE =
  'A password entered into this browser cannot be checked against what came back, so nothing from the page '
  + 'is returned. Close the browser with browser_close and open it again.'

/** The scrub for one session, for an observation of it. */
export const sessionScrub = (
  deps: Pick<CloudBrowserDeps, 'encryptionSecret'>,
  prisma: Pick<PrismaClient, 'browserSecretFill'> | Prisma.TransactionClient,
  sessionId: string,
): Promise<SecureEntryScrub> =>
  loadSecureEntryScrub(prisma, { encryptionSecret: deps.encryptionSecret, sessionIds: [sessionId] })

/**
 * A verb's text with every value entered into any browser the run holds
 * masked. Fails closed: when the entries cannot be read, the text is withheld.
 */
export const scrubVerbOutput = async (
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  text: string,
): Promise<string> => {
  try {
    const sessions = await findLiveSessionsForRun(deps.prisma, context.run.id)
    const scrub = await loadSecureEntryScrub(deps.prisma, {
      encryptionSecret: deps.encryptionSecret,
      sessionIds: sessions.map((session) => session.id),
    })
    return scrub(text)
  } catch {
    return SECURE_ENTRY_UNCHECKABLE
  }
}

/**
 * `browser_download` on the document a value was entered into: refused until
 * the tab moves to another document. Page script holds the value there and can
 * build a request from it, and a downloaded file is read back whole — no
 * exact-match scrub reaches inside it.
 */
export const filledDocumentRefusal = async (
  prisma: Pick<PrismaClient, 'browserSecretFill'> | Prisma.TransactionClient,
  input: { cdp: CdpClient; sessionId: string },
): Promise<BrowserToolOutcome | null> => {
  const entered = await prisma.browserSecretFill.count({ where: { consumedSessionId: input.sessionId } })
  if (entered === 0) return null
  const page = await topLevelDocument(input.cdp)
  if (page && !(await documentHoldsSecureEntry(prisma, { loaderId: page.loaderId, sessionId: input.sessionId }))) {
    return null
  }
  return {
    output: 'A password was entered into this page, so nothing is downloaded from it until the tab moves on to '
      + 'another page.',
    success: false,
  }
}
