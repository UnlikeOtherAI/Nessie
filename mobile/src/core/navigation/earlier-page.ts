import { PRODUCT_DOMAIN } from '../../lib/variant-identity'

/**
 * What the web page of an earlier build kept on the phone: a signed-in session,
 * the page's storage and the saved releases of the web app. The browser's
 * module knows where a web engine keeps them, so it does the work, on the files
 * alone: starting an engine for it would hold the main thread.
 */
export type EarlierPage = {
  /** The page had folders of its own, which go whole. */
  removePageFolders?(): Promise<void>
  /** iOS: the page shared its cookies with the app's own requests. These are the sites they are kept for, by name. */
  pageSites?(): Promise<string[]>
  removePageSites?(sites: string[]): Promise<void>
}

type Mark = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> }

const DONE = 'nessie.native.earlier-page-removed.v1'

/**
 * Whether a site is one of Nessie's own: a server this app is set up for, or,
 * when that is the hosted product, any subdomain of it, as organisations have.
 * A server of somebody else's domain counts alone, never the domain around it.
 */
export const nessieSites = (servers: readonly string[]): ((name: string) => boolean) => {
  const hosts = servers.map(server => new URL(server).hostname)
  const within = `.${PRODUCT_DOMAIN}`
  const hosted = hosts.some(host => host.endsWith(within))
  return name => {
    // A cookie for a domain and its subdomains starts with a dot.
    const site = name.replace(/^\./, '').toLowerCase()
    return hosts.includes(site) || (hosted && (site === PRODUCT_DOMAIN || site.endsWith(within)))
  }
}

/** Runs until it has worked once on this install. A failure is thrown, and the next start tries again. */
export const removeEarlierPage = async (
  page: EarlierPage, mark: Mark, isNessie: (name: string) => boolean,
): Promise<void> => {
  if (await mark.getItem(DONE) !== null) return
  if (!page.removePageFolders) return
  await page.removePageFolders()
  if (page.pageSites && page.removePageSites) {
    const sites = (await page.pageSites()).filter(isNessie)
    if (sites.length > 0) {
      await page.removePageSites(sites)
      // The cookie store reports no failure, so what is left is counted.
      if ((await page.pageSites()).some(isNessie)) throw new Error('Some data of the earlier web page is still here.')
    }
  }
  await mark.setItem(DONE, 'yes')
}
